import rateLimit from '@fastify/rate-limit'
import {
  DATA_EXPORT_VERSION,
  ERROR_CODES,
  accountJsonSchema,
  dataExportJsonSchema,
  deleteAccountRequestSchema,
  planStatusJsonSchema,
  updateAccountLocaleRequestSchema,
  updateAccountNameRequestSchema,
  type Account,
  type DataExport,
  type PlanStatus,
} from '@rebomi/api-contract'
import {
  AI_LIMITS,
  aiUsagePeriod,
  nextAiLimitResetAt,
  planAt,
  trialDaysLeft,
  trialEndsAt,
} from '@rebomi/core'
import { and, desc, eq, ne, schema, sql, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { clearRefreshCookie } from '../auth/refresh-cookie.js'
import { errorBody } from '../errors.js'

type UserRow = typeof schema.users.$inferSelect

/** 내보내기가 DB에서 한 번에 읽는 콘텐츠 수. 보관함이 커도 한 질의가 끝없이 커지지 않는다. */
export const EXPORT_BATCH_SIZE = 500

/**
 * 한 사용자가 내보내기를 받을 수 있는 횟수. 보관함 전체를 읽는 요청이라 반복해 부르는 것을
 * 막는다.
 */
export const EXPORT_RATE_LIMIT = { max: 5, timeWindowMs: 10 * 60_000 } as const

function toAccount(row: UserRow, now: Date): Account {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    plan: planAt(row, now),
    locale: row.locale,
  }
}

export type AccountRouteDeps = {
  db: Db
  /** 지금 시각. 테스트가 체험 만료와 달의 경계를 넘길 수 있게 주입받는다. */
  now?: () => Date
  /** 갱신 토큰 쿠키에 Secure 를 붙일지 (계정 삭제가 그 쿠키를 지운다). 운영에서 true. */
  secureCookies?: boolean
}

/**
 * 내 계정 정보 (mypage.md MY-2~5). 대상은 늘 액세스 토큰의 사용자다 — 경로에 사용자 ID가
 * 없으므로 다른 사용자의 정보를 보거나 고칠 방법이 없다.
 */
export function registerAccountRoutes(app: FastifyInstance, deps: AccountRouteDeps): void {
  const { db } = deps
  const now = deps.now ?? (() => new Date())
  const response = { 200: accountJsonSchema } as Record<number, unknown>

  /** 토큰은 유효한데 계정이 없다 — 그 사이에 계정이 삭제됐다. */
  const gone = () => errorBody(ERROR_CODES.UNAUTHORIZED, '인증이 필요합니다')

  /** `GET /me` — 이름(없으면 null), 이메일, 요금제 이름. */
  app.get('/me', { preHandler: app.requireAuth, schema: { response } }, async (request, reply) => {
    const [row] = await db.drizzle
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, request.userId))
    if (!row) return reply.status(401).send(gone())
    return reply.status(200).send(toAccount(row, now()))
  })

  /**
   * `GET /me/plan` — 요금제, 체험의 남은 날, AI 처리 수와 한도 (billing.md §6).
   *
   * 요금제는 저장된 사실(체험 시작, 유료가 된 시각)과 지금 시각으로 정한다 — 체험이
   * 끝났다고 행을 고치는 잡이 없다. AI 처리 수는 지금의 집계 기간 것만 본다: 체험은
   * 기간 전체, 유료는 이번 달(UTC). 달이 바뀌면 기간이 바뀌어 0부터 센다.
   */
  app.get(
    '/me/plan',
    {
      preHandler: app.requireAuth,
      schema: { response: { 200: planStatusJsonSchema } as Record<number, unknown> },
    },
    async (request, reply) => {
      const [row] = await db.drizzle
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, request.userId))
      if (!row) return reply.status(401).send(gone())

      const at = now()
      const plan = planAt(row, at)
      const period = aiUsagePeriod(plan, at)
      let used = 0
      if (period) {
        const [usage] = await db.drizzle
          .select({ count: schema.aiUsage.count })
          .from(schema.aiUsage)
          .where(and(eq(schema.aiUsage.userId, request.userId), eq(schema.aiUsage.period, period)))
        used = usage?.count ?? 0
      }

      const status: PlanStatus = {
        plan,
        trial:
          plan === 'trial'
            ? {
                endsAt: trialEndsAt(row.trialStartedAt).toISOString(),
                daysLeft: trialDaysLeft(row.trialStartedAt, at),
              }
            : null,
        ai:
          plan === 'free'
            ? null
            : {
                used,
                limit: AI_LIMITS[plan],
                resetsAt: plan === 'paid' ? nextAiLimitResetAt(at).toISOString() : null,
              },
      }
      return reply.status(200).send(status)
    },
  )

  /**
   * `GET /me/export` — 내 데이터를 JSON 파일 하나로 내려받는다 (account.md ACC-4).
   *
   * 보관함의 콘텐츠 전부다: 링크, 제목, 저장일, 메모, 요약. 휴지통의 콘텐츠는 넣지 않는다.
   * 요금제를 보지 않는다. 브라우저가 파일로 받도록 `Content-Disposition` 을 붙인다.
   *
   * DB는 `EXPORT_BATCH_SIZE` 개씩 (저장일, id) 순서의 다음 묶음을 읽는다. 응답은 한 문서로
   * 모아 보낸다 — 항목은 본문 없이 짧은 글뿐이다. 요청 제한 플러그인을 이 경로에만 걸려고
   * 별도 스코프에 등록한다.
   */
  app.register(async (scope) => {
    await scope.register(rateLimit, {
      max: EXPORT_RATE_LIMIT.max,
      timeWindow: EXPORT_RATE_LIMIT.timeWindowMs,
      // 인증(preHandler) 뒤에 세야 사용자별로 셀 수 있다.
      hook: 'preHandler',
      keyGenerator: (request) => request.userId || request.ip,
      // 던진 것은 공통 에러 핸들러가 429 `RATE_LIMITED` 로 바꾼다 (errors.ts).
      errorResponseBuilder: () => Object.assign(new Error('rate limited'), { statusCode: 429 }),
    })

    scope.get(
      '/me/export',
      {
        preHandler: app.requireAuth,
        schema: { response: { 200: dataExportJsonSchema } as Record<number, unknown> },
      },
      async (request, reply) => {
        const at = now()
        const mine = and(
          eq(schema.contents.userId, request.userId),
          ne(schema.contents.archiveState, 'trashed'),
        )
        const contents: DataExport['contents'] = []
        // 다음 묶음의 시작점. 저장일은 마이크로초까지 문자열로 쥔다 — JS의 Date는 밀리초까지만
        // 담아서, 그것으로 이어 읽으면 같은 밀리초에 저장된 행을 건너뛴다.
        let last: { savedAtText: string; id: string } | null = null
        for (;;) {
          const rows: {
            id: string
            url: string
            title: string | null
            savedAt: Date
            savedAtText: string
            note: string | null
            summary: string | null
            summaryPoints: string[] | null
          }[] = await db.drizzle
            .select({
              id: schema.contents.id,
              url: schema.contents.url,
              title: schema.contents.title,
              savedAt: schema.contents.savedAt,
              savedAtText: sql<string>`to_char(${schema.contents.savedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
              note: schema.contents.note,
              summary: schema.contents.summary,
              summaryPoints: schema.contents.summaryPoints,
            })
            .from(schema.contents)
            .where(
              last
                ? and(
                    mine,
                    sql`(${schema.contents.savedAt}, ${schema.contents.id}) < (${last.savedAtText}::timestamptz, ${last.id}::uuid)`,
                  )
                : mine,
            )
            .orderBy(desc(schema.contents.savedAt), desc(schema.contents.id))
            .limit(EXPORT_BATCH_SIZE)

          for (const row of rows) {
            contents.push({
              url: row.url,
              title: row.title,
              savedAt: row.savedAt.toISOString(),
              note: row.note,
              summary: row.summary,
              summaryPoints: row.summaryPoints ?? [],
            })
          }
          const tail = rows.at(-1)
          if (rows.length < EXPORT_BATCH_SIZE || !tail) break
          last = { savedAtText: tail.savedAtText, id: tail.id }
        }

        const body: DataExport = {
          format: 'rebomi-export',
          version: DATA_EXPORT_VERSION,
          exportedAt: at.toISOString(),
          contents,
        }
        return reply
          .status(200)
          .header(
            'content-disposition',
            `attachment; filename="rebomi-export-${at.toISOString().slice(0, 10)}.json"`,
          )
          .header('cache-control', 'no-store')
          .send(body)
      },
    )
  })

  /**
   * `POST /me/delete` — 계정과 데이터를 지운다 (account.md ACC-5).
   *
   * 확인으로 받은 이메일이 계정의 이메일과 같을 때만 지운다. `users` 행을 지우면 그 계정의
   * 콘텐츠(휴지통 포함)·본문·요약·메모, 로그인 신원, 갱신 토큰, 행동 기록, 가져오기 기록,
   * 재노출 설정·회차, AI 처리 수가 참조 제약(cascade)으로 함께 지워진다. LLM 비용 기록
   * (`llm_calls`)은 계정·콘텐츠 참조만 비우고 남는다 — 본문도 요약도 없는 비용 숫자다.
   *
   * 지우는 것은 `delete from users` 한 문장이다 — 딸린 행까지 함께 지워지거나 아무것도
   * 지워지지 않는다. 계정에 딸린 테이블의 목록은 `@rebomi/db` 의 `userOwnedTables()` 이고
   * account-delete.test.ts 가 테이블마다 확인한다.
   *
   * 바로 지우고 되돌릴 수 없다. 이미 발급된 액세스 토큰은 `requireAuth` 가 계정을 확인하므로
   * 그 순간부터 401이다. 웹의 갱신 토큰 쿠키는 지우라고 답한다 — 쿠키로 로그인하지 않은
   * 클라이언트에게는 뜻이 없는 헤더다.
   */
  app.post('/me/delete', { preHandler: app.requireAuth }, async (request, reply) => {
    const { email } = deleteAccountRequestSchema.parse(request.body)
    const [row] = await db.drizzle
      .select({ email: schema.users.email })
      .from(schema.users)
      .where(eq(schema.users.id, request.userId))
    if (!row) return reply.status(401).send(gone())
    if (row.email.trim().toLowerCase() !== email.toLowerCase()) {
      return reply
        .status(400)
        .send(
          errorBody(ERROR_CODES.ACCOUNT_EMAIL_MISMATCH, '입력한 이메일이 계정의 이메일과 다릅니다'),
        )
    }
    await db.drizzle.delete(schema.users).where(eq(schema.users.id, request.userId))
    clearRefreshCookie(reply, deps.secureCookies ?? false)
    return reply.status(204).send()
  })

  /**
   * `PUT /me/locale` — 화면 언어를 알린다 (`ko` / `en`, summary.md SUM-2). 바뀐 계정 정보를
   * 돌려준다. 이후에 만드는 요약부터 이 언어다. 같은 값을 다시 보내도 된다.
   */
  app.put(
    '/me/locale',
    { preHandler: app.requireAuth, schema: { response } },
    async (request, reply) => {
      const { locale } = updateAccountLocaleRequestSchema.parse(request.body)
      const [row] = await db.drizzle
        .update(schema.users)
        .set({ locale })
        .where(eq(schema.users.id, request.userId))
        .returning()
      if (!row) return reply.status(401).send(gone())
      return reply.status(200).send(toAccount(row, now()))
    },
  )

  /**
   * `PUT /me/name` — 이름을 고친다. 앞뒤 공백을 떼고 1~50자다. 바뀐 계정 정보를 돌려준다.
   *
   * 빈 이름과 긴 이름은 400 `VALIDATION_FAILED` 이고 `details[0].code` 가 `too_small` /
   * `too_big` 으로 갈린다.
   */
  app.put(
    '/me/name',
    { preHandler: app.requireAuth, schema: { response } },
    async (request, reply) => {
      const { name } = updateAccountNameRequestSchema.parse(request.body)
      const [row] = await db.drizzle
        .update(schema.users)
        .set({ name })
        .where(eq(schema.users.id, request.userId))
        .returning()
      if (!row) return reply.status(401).send(gone())
      return reply.status(200).send(toAccount(row, now()))
    },
  )
}
