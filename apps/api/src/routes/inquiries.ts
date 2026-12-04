import rateLimit from '@fastify/rate-limit'
import {
  ERROR_CODES,
  createInquiryRequestSchema,
  createInquiryResponseJsonSchema,
  type CreateInquiryRequest,
} from '@rebomi/api-contract'
import { eq, schema, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { errorBody } from '../errors.js'
import type { MailMessage, MailSender } from '../mail/sender.js'

const { inquiries, users } = schema

/**
 * 한 사용자가 문의를 보낼 수 있는 횟수. 문의마다 운영자에게 메일이 가므로 반복해 보내는
 * 것을 막는다. 거부된 요청(검증 실패)도 센다.
 */
export const INQUIRY_RATE_LIMIT = { max: 5, timeWindowMs: 10 * 60_000 } as const

/**
 * 2000자가 전부 JSON 이스케이프(`\uXXXX`, 글자당 6바이트)로 와도 들어가는 크기다.
 */
const BODY_LIMIT_BYTES = 16 * 1024

/** 운영자에게 문의를 전달하는 설정. 발송기와 받는 주소가 모두 있어야 보낸다. */
export type InquiryMail = {
  sender: MailSender
  /** 운영자의 주소. */
  to: string
}

export type InquiryRouteDeps = {
  db: Db
  /** 없으면 문의를 저장만 하고 메일은 보내지 않는다. */
  mail?: InquiryMail | null
}

/** 운영자가 받는 메일. 답장은 사용자의 계정 이메일로 간다. */
export function inquiryMailMessage(input: {
  to: string
  inquiryId: string
  accountEmail: string
  inquiry: CreateInquiryRequest
}): MailMessage {
  const { inquiry } = input
  return {
    to: input.to,
    // 제목에는 사용자가 쓴 글을 넣지 않는다 — 고정된 값(클라이언트 종류)뿐이다.
    subject: `[Rebomi 문의] ${inquiry.client}`,
    text: [
      inquiry.message,
      '',
      '---',
      `계정: ${input.accountEmail}`,
      `클라이언트: ${inquiry.client}`,
      `앱 버전: ${inquiry.appVersion ?? '(알 수 없음)'}`,
      `문의 ID: ${input.inquiryId}`,
    ].join('\n'),
    replyTo: input.accountEmail,
  }
}

/**
 * 문의 접수 (mypage.md MY-6).
 *
 * 요청 제한 플러그인을 이 경로에만 걸려고 별도 스코프에 등록한다.
 */
export function registerInquiryRoutes(app: FastifyInstance, deps: InquiryRouteDeps): void {
  const { db } = deps
  const mail = deps.mail ?? null

  app.register(async (scope) => {
    await scope.register(rateLimit, {
      max: INQUIRY_RATE_LIMIT.max,
      timeWindow: INQUIRY_RATE_LIMIT.timeWindowMs,
      // 인증(preHandler) 뒤에 세야 사용자별로 셀 수 있다. 기본값(onRequest)은 인증보다 앞이다.
      hook: 'preHandler',
      // 사용자별로 센다 — 같은 주소를 쓰는 다른 사용자를 막지 않는다. 사용자를 모르면 주소.
      keyGenerator: (request) => request.userId || request.ip,
      // 던진 것은 공통 에러 핸들러가 429 `RATE_LIMITED` 로 바꾼다 (errors.ts).
      errorResponseBuilder: () => Object.assign(new Error('rate limited'), { statusCode: 429 }),
    })

    /**
     * `POST /inquiries` — 문의를 저장하고 운영자의 메일로도 보낸다. 201 `{ id }`.
     *
     * 저장이 먼저다. 메일은 그 뒤에 보내고, 실패해도 문의는 남으며 응답은 201이다 —
     * 운영자는 DB에서 볼 수 있고, 사용자에게 다시 쓰게 할 이유가 없다. 메일 설정이 없는
     * 서버(로컬 등)도 같다.
     *
     * 문의 내용과 이메일은 로그에 남기지 않는다. 로그에는 문의 ID만 쓴다.
     */
    scope.post(
      '/inquiries',
      {
        // 요청 제한의 preHandler는 이 뒤에 붙는다 — 인증되지 않은 요청은 세기 전에 401이다.
        preHandler: app.requireAuth,
        bodyLimit: BODY_LIMIT_BYTES,
        schema: { response: { 201: createInquiryResponseJsonSchema } as Record<number, unknown> },
      },
      async (request, reply) => {
        const inquiry = createInquiryRequestSchema.parse(request.body)

        const [account] = await db.drizzle
          .select({ email: users.email })
          .from(users)
          .where(eq(users.id, request.userId))
        // 토큰은 유효한데 계정이 없다 — 그 사이에 계정이 삭제됐다.
        if (!account) {
          return reply.status(401).send(errorBody(ERROR_CODES.UNAUTHORIZED, '인증이 필요합니다'))
        }

        const [row] = await db.drizzle
          .insert(inquiries)
          .values({
            userId: request.userId,
            message: inquiry.message,
            client: inquiry.client,
            appVersion: inquiry.appVersion ?? null,
          })
          .returning({ id: inquiries.id })
        const inquiryId = row!.id

        if (!mail) {
          request.log.warn({ inquiryId }, 'api: inquiry mail skipped (not configured)')
        } else {
          try {
            await mail.sender.send(
              inquiryMailMessage({
                to: mail.to,
                inquiryId,
                accountEmail: account.email,
                inquiry,
              }),
            )
          } catch {
            // 오류 객체는 싣지 않는다 — 발송기가 무엇을 메시지에 넣었는지 여기서는 알 수 없다.
            request.log.error({ inquiryId }, 'api: inquiry mail failed')
          }
        }

        return reply.status(201).send({ id: inquiryId })
      },
    )
  })
}
