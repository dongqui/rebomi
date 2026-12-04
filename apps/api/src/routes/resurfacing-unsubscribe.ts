import rateLimit from '@fastify/rate-limit'
import { ERROR_CODES } from '@rebomi/api-contract'
import { EVENT_TYPES } from '@rebomi/core'
import { and, eq, schema, type Db } from '@rebomi/db'
import { UNSUBSCRIBE_PATH, verifyUnsubscribeToken } from '@rebomi/mail'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { errorBody } from '../errors.js'
import { recordEvents } from '../events.js'

const { users } = schema

/**
 * 한 출처(IP)가 수신 거부를 부를 수 있는 횟수. 인증이 없는 경로라 제한을 둔다. 사람은 메일마다
 * 한두 번 누른다.
 */
export const UNSUBSCRIBE_RATE_LIMIT = { max: 30, timeWindowMs: 60_000 } as const

/** 원클릭 수신 거부의 본문은 `List-Unsubscribe=One-Click` 한 줄이다. */
const BODY_LIMIT_BYTES = 1024

export type ResurfacingUnsubscribe = {
  /** 수신 거부 토큰의 서명 키. 워커가 같은 키로 서명한다. */
  secret: string
  /** 웹의 주소. 있으면 결과 화면에 재노출 설정으로 가는 링크를 넣는다. */
  webBaseUrl?: string
}

export type ResurfacingUnsubscribeRouteDeps = {
  db: Db
  /** 없으면 어떤 토큰도 확인할 수 없다 — 모든 요청이 올바르지 않은 링크로 답한다. */
  unsubscribe?: ResurfacingUnsubscribe | null
}

type Lang = 'ko' | 'en'
type Query = { token?: unknown; lang?: unknown }

const PAGE_COPY = {
  ko: {
    doneTitle: '메일 수신을 껐어요',
    doneBody:
      '재노출 메일을 더 보내지 않아요. 홈의 “오늘의 재발견”은 그대로예요. 다시 받으려면 재노출 설정에서 “메일로도 받기”를 켜 주세요.',
    settings: '재노출 설정 열기',
    invalidTitle: '링크를 확인할 수 없어요',
    invalidBody:
      '수신 거부 링크가 올바르지 않아요. 메일의 링크를 다시 눌러 보시거나, Rebomi의 재노출 설정에서 “메일로도 받기”를 꺼 주세요.',
  },
  en: {
    doneTitle: 'Email is turned off',
    doneBody:
      'We won’t send resurfacing emails anymore. “Today’s finds” on your home stays as it is. To get them again, turn on email in your resurfacing settings.',
    settings: 'Open resurfacing settings',
    invalidTitle: 'We couldn’t check this link',
    invalidBody:
      'This unsubscribe link isn’t valid. Try the link in the email again, or turn off email in your resurfacing settings in Rebomi.',
  },
} as const

const langOf = (value: unknown): Lang => (value === 'en' ? 'en' : 'ko')

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function page(lang: Lang, title: string, body: string, link?: { href: string; label: string }) {
  return [
    '<!doctype html>',
    `<html lang="${lang}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex">',
    `<title>${escapeHtml(title)} — Rebomi</title>`,
    '</head>',
    `<body style="margin:0;padding:48px 24px;font-family:-apple-system,'Segoe UI',sans-serif;color:#1f1f1f;line-height:1.6">`,
    '<main style="max-width:480px;margin:0 auto">',
    `<h1 style="font-size:20px;margin:0 0 12px">${escapeHtml(title)}</h1>`,
    `<p style="margin:0 0 20px">${escapeHtml(body)}</p>`,
    ...(link
      ? [`<p style="margin:0"><a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a></p>`]
      : []),
    '</main>',
    '</body>',
    '</html>',
  ].join('\n')
}

function sendPage(reply: FastifyReply, status: number, html: string) {
  return (
    reply
      .status(status)
      .header('content-type', 'text/html; charset=utf-8')
      // 주소에 토큰이 있다. 남기지도, 다른 곳으로 흘리지도 않는다.
      .header('cache-control', 'no-store')
      .header('referrer-policy', 'no-referrer')
      .header('x-robots-tag', 'noindex')
      .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'")
      .send(html)
  )
}

/**
 * 재노출 메일의 수신 거부 (resurfacing.md §5 "이메일": 메일 아래의 링크, 로그인 없이 한 번에
 * 꺼진다).
 *
 * 로그인이 없다 — 링크의 서명된 토큰이 권한이다 (`@rebomi/mail` 의 `unsubscribe.ts`). 이
 * 경로가 할 수 있는 일은 그 사용자의 `resurfacing_email_enabled` 를 끄는 것 하나다. 다시
 * 켜는 것은 로그인한 재노출 설정에서만 한다.
 *
 * - `GET` — 메일의 링크. 누르면 바로 꺼지고 결과를 알리는 작은 HTML 화면이 나온다. 확인 단계를
 *   두지 않는다(한 번에 꺼져야 한다). 그래서 링크를 미리 열어 보는 메일 보안 검사가 수신을 끌
 *   수도 있다 — 다시 켜는 길이 설정에 있고, 끄지 못하는 쪽보다 낫다고 봤다. `HEAD` 는 받지
 *   않는다.
 * - `POST` — 메일 프로그램의 "수신 거부" 버튼 (RFC 8058, `List-Unsubscribe-Post`). 본문은
 *   읽지 않는다. 성공은 본문 없는 204.
 *
 * 같은 링크를 다시 눌러도 결과가 같다. 이미 꺼져 있어도, 그 사이 계정이 지워졌어도 "껐다"고
 * 답한다 — 서명이 맞는 토큰에는 계정이 있는지 알려 주지 않는다. 서명이 틀리면 400이고 이유를
 * 가르지 않는다.
 *
 * 클라이언트(web·mobile·extension)가 부르는 경로가 아니라서 `api-contract` 에 없다.
 */
export function registerResurfacingUnsubscribeRoutes(
  app: FastifyInstance,
  deps: ResurfacingUnsubscribeRouteDeps,
): void {
  const { db } = deps
  const unsubscribe = deps.unsubscribe ?? null

  /** 토큰이 맞으면 수신을 끄고 true. 틀리면 false. */
  async function turnOff(
    token: unknown,
    via: 'mail_link' | 'mail_client',
    log: FastifyInstance['log'],
  ): Promise<boolean> {
    if (!unsubscribe || typeof token !== 'string' || token.length > 200) return false
    const userId = verifyUnsubscribeToken(unsubscribe.secret, token)
    if (!userId) return false

    const changed = await db.drizzle
      .update(users)
      .set({ resurfacingEmailEnabled: false })
      .where(and(eq(users.id, userId), eq(users.resurfacingEmailEnabled, true)))
      .returning({ id: users.id })

    // 계측: 알림 해제 (resurfacing.md §6). 실제로 꺼졌을 때만 남긴다.
    if (changed.length > 0) {
      await recordEvents(
        db,
        [{ userId, type: EVENT_TYPES.RESURFACING_EMAIL_DISABLED, properties: { via } }],
        log,
      )
    }
    return true
  }

  app.register(async (scope) => {
    await scope.register(rateLimit, {
      max: UNSUBSCRIBE_RATE_LIMIT.max,
      timeWindow: UNSUBSCRIBE_RATE_LIMIT.timeWindowMs,
      // 던진 것은 공통 에러 핸들러가 429 `RATE_LIMITED` 로 바꾼다 (errors.ts).
      errorResponseBuilder: () => Object.assign(new Error('rate limited'), { statusCode: 429 }),
    })

    // 메일 프로그램은 폼(`application/x-www-form-urlencoded` 또는 `multipart/form-data`)으로
    // 보낸다. 무엇이 오든 본문은 읽지 않고 버린다 — 이 스코프에만 건다.
    scope.removeAllContentTypeParsers()
    scope.addContentTypeParser('*', (_request, payload, done) => {
      payload.resume()
      payload.once('end', () => done(null, undefined))
      payload.once('error', (error) => done(error))
    })

    scope.get<{ Querystring: Query }>(
      UNSUBSCRIBE_PATH,
      { exposeHeadRoute: false },
      async (request, reply) => {
        const lang = langOf(request.query.lang)
        const copy = PAGE_COPY[lang]

        if (!(await turnOff(request.query.token, 'mail_link', request.log))) {
          return sendPage(reply, 400, page(lang, copy.invalidTitle, copy.invalidBody))
        }

        const link = unsubscribe?.webBaseUrl
          ? {
              href: `${unsubscribe.webBaseUrl.replace(/\/+$/, '')}/app/resurfacing`,
              label: copy.settings,
            }
          : undefined
        return sendPage(reply, 200, page(lang, copy.doneTitle, copy.doneBody, link))
      },
    )

    scope.post<{ Querystring: Query }>(
      UNSUBSCRIBE_PATH,
      { bodyLimit: BODY_LIMIT_BYTES },
      async (request, reply) => {
        if (!(await turnOff(request.query.token, 'mail_client', request.log))) {
          return reply
            .status(400)
            .send(errorBody(ERROR_CODES.VALIDATION_FAILED, '요청이 올바르지 않습니다'))
        }
        return reply.status(204).send()
      },
    )
  })
}
