import {
  ERROR_CODES,
  accountJsonSchema,
  updateAccountNameRequestSchema,
  type Account,
  type PlanName,
} from '@rebomi/api-contract'
import { eq, schema, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { errorBody } from '../errors.js'

type UserRow = typeof schema.users.$inferSelect

/**
 * 요금제 상태는 아직 저장하지 않는다 — billing의 요금제 상태 작업(Issue #96)이 만든다.
 * 그 전에는 모두 무료로 돌려준다.
 */
const PLAN_UNTIL_BILLING: PlanName = 'free'

function toAccount(row: UserRow): Account {
  return { id: row.id, email: row.email, name: row.name, plan: PLAN_UNTIL_BILLING }
}

export type AccountRouteDeps = {
  db: Db
}

/**
 * 내 계정 정보 (mypage.md MY-2~5). 대상은 늘 액세스 토큰의 사용자다 — 경로에 사용자 ID가
 * 없으므로 다른 사용자의 정보를 보거나 고칠 방법이 없다.
 */
export function registerAccountRoutes(app: FastifyInstance, deps: AccountRouteDeps): void {
  const { db } = deps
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
    return reply.status(200).send(toAccount(row))
  })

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
      return reply.status(200).send(toAccount(row))
    },
  )
}
