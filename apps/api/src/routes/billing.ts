import { createHash, timingSafeEqual } from 'node:crypto'
import rateLimit from '@fastify/rate-limit'
import {
  ERROR_CODES,
  billingConfigJsonSchema,
  planStatusJsonSchema,
  type BillingConfig,
} from '@rebomi/api-contract'
import { DEFAULT_ENTITLEMENT_ID, syncSubscription, type BillingProvider } from '@rebomi/billing'
import { eq, inArray, schema, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { errorBody } from '../errors.js'
import { readPlanStatus } from '../plan-status.js'

const { billingWebhookEvents, users } = schema

/**
 * 한 사용자가 구독 동기화를 부를 수 있는 횟수. 결제 직후에 몇 번 다시 부르는 것은 받고,
 * 결제 서비스를 끝없이 두드리는 것은 막는다.
 */
export const BILLING_SYNC_RATE_LIMIT = { max: 20, timeWindowMs: 60_000 } as const

/** 웹훅 한 번이 다시 읽는 계정의 최대 수. 정상 이벤트는 한두 개다. */
const WEBHOOK_MAX_USERS = 20

export type BillingDeps = {
  /** 구독 권한을 읽는 결제 서비스. 없으면 결제가 꺼진 것이다 — 동기화와 웹훅이 503이다. */
  provider: BillingProvider | null
  /**
   * RevenueCat 웹훅의 Authorization 헤더로 올 값. 없으면 웹훅을 받지 않는다(503) —
   * 확인할 수 없는 요청으로 요금제를 바꾸지 않는다.
   */
  webhookAuthorization: string | null
  /** 클라이언트에 내려 줄 공개 설정. `enabled` 는 `provider` 가 있는지로 정한다. */
  config: Omit<BillingConfig, 'enabled'>
}

export type BillingRouteDeps = {
  db: Db
  billing?: BillingDeps | null
  /** 지금 시각. 테스트가 만료를 넘길 수 있게 주입받는다. */
  now?: () => Date
}

/*
 * RevenueCat 웹훅의 본문에서 읽는 부분
 * (https://www.revenuecat.com/docs/integrations/webhooks/event-types-and-fields, 2026-12-07
 * 확인). 계정을 가리키는 필드만 읽는다 — 상품, 금액, 만료 시각은 읽지 않고 RevenueCat에 다시
 * 묻는다. 이벤트 종류마다 있는 필드가 다르다: 구독 이벤트는 `app_user_id`·
 * `original_app_user_id`·`aliases`, 이전(`TRANSFER`)은 `transferred_from`·`transferred_to` 다.
 */
const userIds = z.array(z.string()).nullish()
const webhookBodySchema = z.object({
  event: z.object({
    id: z.string().min(1).max(200),
    type: z.string().min(1).max(100),
    app_user_id: z.string().nullish(),
    original_app_user_id: z.string().nullish(),
    aliases: userIds,
    transferred_from: userIds,
    transferred_to: userIds,
  }),
})

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** 길이가 달라도 걸리는 시간이 같게 비교한다. */
function sameSecret(given: string, expected: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(given), digest(expected))
}

const DEFAULT_CONFIG: Omit<BillingConfig, 'enabled'> = {
  monthlyPriceLabel: null,
  paddle: null,
  revenueCat: { entitlementId: DEFAULT_ENTITLEMENT_ID, iosApiKey: null, androidApiKey: null },
}

/**
 * 결제 (billing.md BILL-4, architecture.md §7 "구독 상태").
 *
 * 서버는 결제를 하지 않는다 — 웹은 Paddle, 앱은 스토어가 하고 RevenueCat이 그 구매를 하나의
 * 권한으로 모은다. 여기서는 그 권한을 읽어 요금제에 맞춘다. 무엇이 계기였든(결제 직후의
 * 동기화 요청, 웹훅) 하는 일은 같다: RevenueCat에서 그 계정의 지금 상태를 읽어 덮어쓴다.
 *
 * 결제가 설정되지 않은 서버에서도 경로는 있다. 설정은 `enabled: false` 로 답하고 동기화와
 * 웹훅은 503이다.
 */
export function registerBillingRoutes(app: FastifyInstance, deps: BillingRouteDeps): void {
  const { db } = deps
  const billing = deps.billing ?? null
  const provider = billing?.provider ?? null
  const now = deps.now ?? (() => new Date())

  const notConfigured = () =>
    errorBody(ERROR_CODES.BILLING_NOT_CONFIGURED, '결제가 아직 준비되지 않았습니다')

  /** `GET /billing/config` — 결제 화면에 필요한 공개 설정. 로그인 없이 받는다. */
  app.get(
    '/billing/config',
    { schema: { response: { 200: billingConfigJsonSchema } as Record<number, unknown> } },
    async (_request, reply) => {
      const config: BillingConfig = {
        ...(billing?.config ?? DEFAULT_CONFIG),
        enabled: provider !== null,
      }
      return reply.status(200).send(config)
    },
  )

  /**
   * `POST /billing/sync` — 내 구독을 결제 서비스에서 다시 읽어 요금제를 맞추고, `GET /me/plan`
   * 과 같은 모양으로 답한다. 클라이언트가 결제를 마친 직후에 부른다 — 웹훅을 기다리지 않는다.
   *
   * 본문이 없다. 대상은 늘 액세스 토큰의 사용자다 — 남의 구독을 건드릴 방법이 없고, 클라이언트가
   * "결제했다"고 말해도 믿지 않는다. 결제 서비스가 그 구매를 알아야 유료가 된다.
   *
   * 결제 서비스를 읽지 못하면 502 `BILLING_PROVIDER_FAILED` 이고 요금제는 그대로다.
   */
  app.register(async (scope) => {
    await scope.register(rateLimit, {
      max: BILLING_SYNC_RATE_LIMIT.max,
      timeWindow: BILLING_SYNC_RATE_LIMIT.timeWindowMs,
      // 인증(preHandler) 뒤에 세야 사용자별로 셀 수 있다.
      hook: 'preHandler',
      keyGenerator: (request) => request.userId || request.ip,
      // 던진 것은 공통 에러 핸들러가 429 `RATE_LIMITED` 로 바꾼다 (errors.ts).
      errorResponseBuilder: () => Object.assign(new Error('rate limited'), { statusCode: 429 }),
    })

    scope.post(
      '/billing/sync',
      {
        preHandler: app.requireAuth,
        schema: { response: { 200: planStatusJsonSchema } as Record<number, unknown> },
      },
      async (request, reply) => {
        if (!provider) return reply.status(503).send(notConfigured())

        try {
          await syncSubscription({ db, provider, now }, request.userId)
        } catch (error) {
          // 오류의 이름과 메시지만 남긴다 — 제공자는 메시지에 키나 본문을 넣지 않는다.
          request.log.warn(
            { reason: error instanceof Error ? `${error.name}: ${error.message}` : 'unknown' },
            'billing sync failed',
          )
          return reply
            .status(502)
            .send(
              errorBody(
                ERROR_CODES.BILLING_PROVIDER_FAILED,
                '구독 상태를 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요',
              ),
            )
        }

        const status = await readPlanStatus(db, request.userId, now())
        if (!status) {
          return reply.status(401).send(errorBody(ERROR_CODES.UNAUTHORIZED, '인증이 필요합니다'))
        }
        return reply.status(200).send(status)
      },
    )
  })

  /**
   * `POST /billing/webhooks/revenuecat` — RevenueCat이 구독의 변화(갱신, 해지, 만료, 환불,
   * 결제 실패, 계정 간 이전)를 알린다.
   *
   * - **인증**: RevenueCat 대시보드의 웹훅 설정에 넣은 Authorization 헤더 값이 그대로 온다.
   *   설정한 값과 다르면 401이다. 값 앞에 `Bearer ` 가 붙어 와도 받는다.
   * - **이벤트의 내용을 믿지 않는다**: 이벤트에서는 어느 계정인지만 읽고, 그 계정의 지금 상태를
   *   RevenueCat에서 다시 읽어 맞춘다. 이벤트가 뒤바뀌어 와도, 놓친 이벤트가 있어도 결과가 같다.
   * - **멱등**: 처리를 마친 이벤트의 `id` 를 적어 둔다. 같은 `id` 가 다시 오면(RevenueCat의
   *   재시도와 중복 전달) 아무것도 하지 않고 200이다.
   * - **실패**: 다시 읽지 못하면 500으로 답하고 `id` 를 적지 않는다 — RevenueCat이 다시 보낸다
   *   (200이 아니면 5번까지). 우리 계정이 아닌 ID(테스트 이벤트, 익명 ID)는 건너뛰고 200이다.
   *
   * 로그에는 이벤트의 `id` 와 종류만 남긴다.
   */
  app.post('/billing/webhooks/revenuecat', async (request, reply) => {
    const expected = billing?.webhookAuthorization ?? null
    if (!provider || !expected) return reply.status(503).send(notConfigured())

    const given = request.headers.authorization ?? ''
    if (!sameSecret(given, expected) && !sameSecret(given, `Bearer ${expected}`)) {
      return reply.status(401).send(errorBody(ERROR_CODES.UNAUTHORIZED, '인증이 필요합니다'))
    }

    const { event } = webhookBodySchema.parse(request.body)

    const [seen] = await db.drizzle
      .select({ id: billingWebhookEvents.id })
      .from(billingWebhookEvents)
      .where(eq(billingWebhookEvents.id, event.id))
    if (seen) return reply.status(200).send({ ok: true })

    const candidates = [
      event.app_user_id,
      event.original_app_user_id,
      ...(event.aliases ?? []),
      ...(event.transferred_from ?? []),
      ...(event.transferred_to ?? []),
    ].filter((id): id is string => typeof id === 'string' && UUID.test(id))
    const ids = [...new Set(candidates.map((id) => id.toLowerCase()))].slice(0, WEBHOOK_MAX_USERS)

    const known =
      ids.length > 0
        ? await db.drizzle.select({ id: users.id }).from(users).where(inArray(users.id, ids))
        : []

    // 하나라도 실패하면 던진다 — 500이 나가고 RevenueCat이 같은 `id` 로 다시 보낸다.
    for (const user of known) await syncSubscription({ db, provider, now }, user.id)

    await db.drizzle
      .insert(billingWebhookEvents)
      .values({ id: event.id, type: event.type, processedAt: now() })
      .onConflictDoNothing()

    request.log.info(
      { eventId: event.id, type: event.type, users: known.length },
      'billing webhook processed',
    )
    return reply.status(200).send({ ok: true })
  })
}
