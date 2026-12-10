import { randomUUID } from 'node:crypto'
import {
  billingConfigSchema,
  planStatusSchema,
  type BillingConfig,
  type PlanStatus,
} from '@rebomi/api-contract'
import {
  createFakeBillingProvider,
  type FakeBillingProvider,
  type PaidEntitlement,
} from '@rebomi/billing'
import { createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildApp, type BillingDeps } from './app.js'
import { signAccessToken } from './auth/tokens.js'
import type { JobQueue } from './jobs.js'
import { BILLING_SYNC_RATE_LIMIT } from './routes/billing.js'

/*
 * 결제 경로 (billing.md BILL-4, architecture.md §7 "구독 상태"). 실제 Postgres를 쓰고 결제
 * 서비스(RevenueCat)는 가짜다. 웹훅 본문의 모양은 RevenueCat 문서의 예시를 따랐다
 * (https://www.revenuecat.com/docs/integrations/webhooks/sample-events, 2026-12-07).
 */

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'test-secret-test-secret-test-secret-0123'
const WEBHOOK_AUTH = 'webhook-auth-webhook-auth-webhook-auth-01'

const noJobs: JobQueue = {
  enqueueContentProcess: () => Promise.reject(new Error('결제 경로는 잡을 넣지 않는다')),
  enqueueImportProcess: () => Promise.reject(new Error('결제 경로는 잡을 넣지 않는다')),
}

/** 가입 시각. 체험은 12월 15일 9시에 끝난다. */
const JOINED = new Date('2026-12-01T09:00:00Z')
const NOW = new Date('2026-12-07T09:00:00Z')
const at = (iso: string) => new Date(iso)

const PUBLIC_CONFIG: BillingDeps['config'] = {
  monthlyPriceLabel: '월 6,900원',
  paddle: { environment: 'sandbox', clientToken: 'test_token', priceId: 'pri_test' },
  revenueCat: { entitlementId: 'paid', iosApiKey: 'ios_public', androidApiKey: null },
}

let db: Db
const createdUserIds: string[] = []
const createdEventIds: string[] = []
let apps: FastifyInstance[] = []

beforeAll(() => {
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL이 없습니다. `cp .env.example .env` 후 docker compose로 DB를 띄우세요.',
    )
  }
  db = createDb(connectionString)
})

afterEach(async () => {
  for (const app of apps) await app.close()
  apps = []
})

afterAll(async () => {
  if (createdUserIds.length > 0) {
    await db.drizzle.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
  }
  if (createdEventIds.length > 0) {
    await db.drizzle
      .delete(schema.billingWebhookEvents)
      .where(inArray(schema.billingWebhookEvents.id, createdEventIds))
  }
  await db.close()
})

function appWith(billing: BillingDeps | null | undefined, now: Date = NOW): FastifyInstance {
  const app = buildApp({
    db,
    corsOrigins: ['http://localhost:3000'],
    auth: { jwtSecret: JWT_SECRET, verifiers: {}, secureCookies: false },
    jobs: noJobs,
    now: () => now,
    billing,
  })
  apps.push(app)
  return app
}

const configured = (provider: FakeBillingProvider): BillingDeps => ({
  provider,
  webhookAuthorization: WEBHOOK_AUTH,
  config: PUBLIC_CONFIG,
})

async function newUser(values: { paidSince?: Date } = {}): Promise<{ id: string; token: string }> {
  const [user] = await db.drizzle
    .insert(schema.users)
    .values({
      email: `billing-${randomUUID()}@example.com`,
      trialStartedAt: JOINED,
      paidSince: values.paidSince,
    })
    .returning()
  createdUserIds.push(user!.id)
  return { id: user!.id, token: await signAccessToken(JWT_SECRET, user!.id, new Date()) }
}

const monthly = (over: Partial<PaidEntitlement> = {}): PaidEntitlement => ({
  store: 'paddle',
  productId: 'monthly',
  expiresAt: at('2027-01-07T09:00:00Z'),
  willRenew: true,
  billingIssueAt: null,
  managementUrl: 'https://customer-portal.paddle.com/cpl_test',
  ...over,
})

const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

const sync = (app: FastifyInstance, token: string | null) =>
  app.inject({ method: 'POST', url: '/billing/sync', headers: token ? bearer(token) : {} })

async function planOf(app: FastifyInstance, token: string): Promise<PlanStatus> {
  const response = await app.inject({ method: 'GET', url: '/me/plan', headers: bearer(token) })
  expect(response.statusCode).toBe(200)
  return planStatusSchema.parse(response.json())
}

/** RevenueCat이 보내는 구독 이벤트의 모양. 읽지 않는 필드도 실제처럼 싣는다. */
function lifecycleEvent(
  type: string,
  appUserId: string,
  over: Record<string, unknown> = {},
): { api_version: string; event: Record<string, unknown> & { id: string } } {
  const id = randomUUID()
  createdEventIds.push(id)
  return {
    api_version: '1.0',
    event: {
      event_timestamp_ms: 1_796_634_000_000,
      product_id: 'monthly',
      period_type: 'NORMAL',
      purchased_at_ms: 1_796_634_000_000,
      expiration_at_ms: 1_799_312_400_000,
      environment: 'PRODUCTION',
      entitlement_id: null,
      entitlement_ids: ['paid'],
      presented_offering_id: null,
      transaction_id: 'txn_test',
      original_transaction_id: 'txn_test',
      is_family_share: false,
      country_code: 'KR',
      app_user_id: appUserId,
      aliases: [appUserId],
      original_app_user_id: appUserId,
      currency: 'KRW',
      price: 4.99,
      price_in_purchased_currency: 6900,
      store: 'PADDLE',
      type,
      id,
      app_id: 'app_test',
      ...over,
    },
  }
}

const webhook = (
  app: FastifyInstance,
  payload: unknown,
  authorization: string | null = WEBHOOK_AUTH,
) =>
  app.inject({
    method: 'POST',
    url: '/billing/webhooks/revenuecat',
    payload: payload as Record<string, unknown>,
    headers: authorization === null ? {} : { authorization },
  })

async function paidSinceOf(userId: string): Promise<Date | null> {
  const [row] = await db.drizzle
    .select({ paidSince: schema.users.paidSince })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
  return row!.paidSince
}

async function startedEventsOf(userId: string) {
  const rows = await db.drizzle
    .select({ type: schema.events.type, properties: schema.events.properties })
    .from(schema.events)
    .where(eq(schema.events.userId, userId))
  return rows.filter((row) => row.type === 'subscription_started').map((row) => row.properties)
}

describe('GET /billing/config', () => {
  it('로그인 없이 공개 설정을 받는다', async () => {
    const response = await appWith(configured(createFakeBillingProvider())).inject({
      method: 'GET',
      url: '/billing/config',
    })

    expect(response.statusCode).toBe(200)
    expect(billingConfigSchema.parse(response.json())).toEqual<BillingConfig>({
      enabled: true,
      ...PUBLIC_CONFIG,
    })
  })

  it('결제가 설정되지 않은 서버는 enabled: false 이고 값이 비어 있다', async () => {
    const response = await appWith(undefined).inject({ method: 'GET', url: '/billing/config' })

    expect(response.statusCode).toBe(200)
    expect(billingConfigSchema.parse(response.json())).toEqual<BillingConfig>({
      enabled: false,
      monthlyPriceLabel: null,
      paddle: null,
      revenueCat: { entitlementId: 'paid', iosApiKey: null, androidApiKey: null },
    })
  })

  it('비밀값(웹훅 인증 값)은 응답에 없다', async () => {
    const response = await appWith(configured(createFakeBillingProvider())).inject({
      method: 'GET',
      url: '/billing/config',
    })

    expect(response.body).not.toContain(WEBHOOK_AUTH)
  })
})

describe('POST /billing/sync', () => {
  it('결제를 마친 사용자는 즉시 유료가 되고 구독 정보가 함께 온다', async () => {
    const user = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(user.id, monthly(), NOW)
    const app = appWith(configured(provider))

    const response = await sync(app, user.token)

    expect(response.statusCode).toBe(200)
    const status = planStatusSchema.parse(response.json())
    expect(status.plan).toBe('paid')
    expect(status.trial).toBeNull()
    expect(status.ai).toEqual({ used: 0, limit: 1000, resetsAt: '2027-01-01T00:00:00.000Z' })
    expect(status.subscription).toEqual({
      store: 'paddle',
      status: 'active',
      expiresAt: '2027-01-07T09:00:00.000Z',
      willRenew: true,
      billingIssue: false,
      managementUrl: 'https://customer-portal.paddle.com/cpl_test',
    })
    // 조회도 같은 것을 준다.
    expect(await planOf(app, user.token)).toEqual(status)
    expect(provider.lookups).toEqual([user.id])
    expect(await startedEventsOf(user.id)).toEqual([
      { from: 'trial', store: 'paddle', first: true },
    ])
  })

  it('결제 서비스가 그 구매를 모르면(결제 실패·취소) 요금제는 그대로다', async () => {
    const user = await newUser()
    const app = appWith(configured(createFakeBillingProvider()))

    const response = await sync(app, user.token)

    expect(response.statusCode).toBe(200)
    const status = planStatusSchema.parse(response.json())
    expect(status.plan).toBe('trial')
    expect(status.subscription).toBeNull()
    expect(await paidSinceOf(user.id)).toBeNull()
    expect(await startedEventsOf(user.id)).toEqual([])
  })

  it('남의 구독으로 유료가 될 수 없다 — 본문에 무엇을 보내도 토큰의 계정만 본다', async () => {
    const payer = await newUser()
    const other = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(payer.id, monthly(), NOW)
    const app = appWith(configured(provider))

    const response = await app.inject({
      method: 'POST',
      url: '/billing/sync',
      headers: bearer(other.token),
      payload: { userId: payer.id, app_user_id: payer.id },
    })

    expect(response.statusCode).toBe(200)
    expect(planStatusSchema.parse(response.json()).plan).toBe('trial')
    expect(provider.lookups).toEqual([other.id])
    expect(await paidSinceOf(payer.id)).toBeNull()
  })

  it('결제 서비스를 읽지 못하면 502 BILLING_PROVIDER_FAILED 이고 요금제는 그대로다', async () => {
    const user = await newUser({ paidSince: at('2026-12-02T00:00:00Z') })
    const provider = createFakeBillingProvider()
    provider.failWith(new Error('revenuecat responded 503'))

    const response = await sync(appWith(configured(provider)), user.token)

    expect(response.statusCode).toBe(502)
    expect(response.json()).toMatchObject({ error: { code: 'BILLING_PROVIDER_FAILED' } })
    expect(response.body).not.toContain('revenuecat')
    expect(await paidSinceOf(user.id)).toEqual(at('2026-12-02T00:00:00Z'))
  })

  it('결제가 설정되지 않은 서버는 503 BILLING_NOT_CONFIGURED', async () => {
    const user = await newUser()

    const response = await sync(appWith(null), user.token)

    expect(response.statusCode).toBe(503)
    expect(response.json()).toMatchObject({ error: { code: 'BILLING_NOT_CONFIGURED' } })
  })

  it('로그인하지 않으면 401이고 결제 서비스를 부르지 않는다', async () => {
    const provider = createFakeBillingProvider()

    const response = await sync(appWith(configured(provider)), null)

    expect(response.statusCode).toBe(401)
    expect(provider.lookups).toEqual([])
  })

  it('한 사용자가 너무 자주 부르면 429 RATE_LIMITED', async () => {
    const user = await newUser()
    const provider = createFakeBillingProvider()
    const app = appWith(configured(provider))

    for (let i = 0; i < BILLING_SYNC_RATE_LIMIT.max; i += 1) {
      expect((await sync(app, user.token)).statusCode).toBe(200)
    }
    const blocked = await sync(app, user.token)

    expect(blocked.statusCode).toBe(429)
    expect(blocked.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })
    expect(provider.lookups).toHaveLength(BILLING_SYNC_RATE_LIMIT.max)
  })
})

describe('GET /me/plan — 구독', () => {
  it('결제한 적 없는 계정은 subscription 이 null이다', async () => {
    const user = await newUser()

    expect((await planOf(appWith(null), user.token)).subscription).toBeNull()
  })

  it('해지를 예약한 구독은 끝나는 시각까지 유료이고 willRenew 가 false다', async () => {
    const user = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(
      user.id,
      monthly({ willRenew: false, store: 'app_store', managementUrl: null }),
      NOW,
    )
    const app = appWith(configured(provider))
    await sync(app, user.token)

    const status = await planOf(app, user.token)

    expect(status.plan).toBe('paid')
    expect(status.subscription).toMatchObject({
      store: 'app_store',
      status: 'active',
      willRenew: false,
      expiresAt: '2027-01-07T09:00:00.000Z',
      managementUrl: null,
    })
  })

  it('결제에 실패한 구독은 billingIssue 가 true다', async () => {
    const user = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(user.id, monthly({ billingIssueAt: at('2026-12-07T08:00:00Z') }), NOW)
    const app = appWith(configured(provider))
    await sync(app, user.token)

    expect((await planOf(app, user.token)).subscription?.billingIssue).toBe(true)
  })

  it('구독이 끝나면 읽기 전용이 되고, 끝난 구독의 모습은 남는다', async () => {
    const user = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(user.id, monthly({ willRenew: false }), NOW)
    await sync(appWith(configured(provider)), user.token)

    const later = at('2027-01-07T09:00:01Z')
    provider.set(user.id, monthly({ willRenew: false }), later)
    const app = appWith(configured(provider), later)
    const status = planStatusSchema.parse((await sync(app, user.token)).json())

    expect(status.plan).toBe('read_only')
    expect(status.ai).toBeNull()
    expect(status.subscription).toMatchObject({ status: 'expired', willRenew: false })
  })
})

describe('POST /billing/webhooks/revenuecat — 인증', () => {
  it('Authorization 헤더가 설정한 값과 같아야 받는다', async () => {
    const user = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(user.id, monthly(), NOW)
    const app = appWith(configured(provider))
    const payload = lifecycleEvent('INITIAL_PURCHASE', user.id)

    for (const wrong of [null, '', 'wrong', `${WEBHOOK_AUTH}x`, `Basic ${WEBHOOK_AUTH}`]) {
      const response = await webhook(app, payload, wrong)
      expect(response.statusCode).toBe(401)
    }
    expect(provider.lookups).toEqual([])
    expect(await paidSinceOf(user.id)).toBeNull()

    expect((await webhook(app, payload)).statusCode).toBe(200)
    expect(await paidSinceOf(user.id)).toEqual(NOW)
  })

  it('값 앞에 Bearer 가 붙어 와도 받는다', async () => {
    const user = await newUser()
    const provider = createFakeBillingProvider()
    const app = appWith(configured(provider))

    const response = await webhook(
      app,
      lifecycleEvent('RENEWAL', user.id),
      `Bearer ${WEBHOOK_AUTH}`,
    )

    expect(response.statusCode).toBe(200)
  })

  it('웹훅 인증 값이 설정되지 않았으면 어떤 요청도 받지 않는다 (503)', async () => {
    const user = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(user.id, monthly(), NOW)
    const app = appWith({ provider, webhookAuthorization: null, config: PUBLIC_CONFIG })

    for (const authorization of [null, '', 'Bearer ', WEBHOOK_AUTH]) {
      const response = await webhook(
        app,
        lifecycleEvent('INITIAL_PURCHASE', user.id),
        authorization,
      )
      expect(response.statusCode).toBe(503)
    }
    expect(await paidSinceOf(user.id)).toBeNull()
  })

  it('결제가 설정되지 않은 서버는 503이다', async () => {
    const response = await webhook(appWith(null), lifecycleEvent('TEST', 'x'))

    expect(response.statusCode).toBe(503)
    expect(response.json()).toMatchObject({ error: { code: 'BILLING_NOT_CONFIGURED' } })
  })

  it('모양이 다른 본문은 400이다', async () => {
    const app = appWith(configured(createFakeBillingProvider()))

    expect((await webhook(app, { api_version: '1.0' })).statusCode).toBe(400)
    expect((await webhook(app, { event: { type: 'RENEWAL' } })).statusCode).toBe(400)
  })
})

describe('POST /billing/webhooks/revenuecat — 구독의 변화', () => {
  it('이벤트의 내용이 아니라 결제 서비스의 지금 상태를 따른다', async () => {
    const user = await newUser()
    const provider = createFakeBillingProvider()
    const app = appWith(configured(provider))

    // 이벤트는 "구매했다"고 하지만 결제 서비스는 권한을 모른다 — 위조됐거나 이미 환불됐다.
    const response = await webhook(app, lifecycleEvent('INITIAL_PURCHASE', user.id))

    expect(response.statusCode).toBe(200)
    expect(provider.lookups).toEqual([user.id])
    expect(await paidSinceOf(user.id)).toBeNull()
  })

  it('갱신: 끝나는 시각이 밀리고, 전환으로 다시 세지 않는다', async () => {
    const user = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(user.id, monthly(), NOW)
    const app = appWith(configured(provider))
    await sync(app, user.token)

    const renewedAt = at('2027-01-07T08:59:00Z')
    provider.set(user.id, monthly({ expiresAt: at('2027-02-07T09:00:00Z') }), renewedAt)
    const later = appWith(configured(provider), renewedAt)
    expect((await webhook(later, lifecycleEvent('RENEWAL', user.id))).statusCode).toBe(200)

    const status = await planOf(later, user.token)
    expect(status.plan).toBe('paid')
    expect(status.subscription?.expiresAt).toBe('2027-02-07T09:00:00.000Z')
    expect(await paidSinceOf(user.id)).toEqual(NOW)
    expect(await startedEventsOf(user.id)).toHaveLength(1)
  })

  it('해지 예약 → 만료: 끝나는 시각까지 유료이고, 만료 이벤트에서 읽기 전용이 된다', async () => {
    const user = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(user.id, monthly(), NOW)
    const app = appWith(configured(provider))
    await sync(app, user.token)

    const cancelledAt = at('2026-12-20T00:00:00Z')
    provider.set(user.id, monthly({ willRenew: false }), cancelledAt)
    const mid = appWith(configured(provider), cancelledAt)
    await webhook(mid, lifecycleEvent('CANCELLATION', user.id, { cancel_reason: 'UNSUBSCRIBE' }))
    expect(await planOf(mid, user.token)).toMatchObject({
      plan: 'paid',
      subscription: { willRenew: false, status: 'active' },
    })

    const expiredAt = at('2027-01-07T09:00:30Z')
    provider.set(user.id, monthly({ willRenew: false }), expiredAt)
    const end = appWith(configured(provider), expiredAt)
    await webhook(end, lifecycleEvent('EXPIRATION', user.id, { expiration_reason: 'UNSUBSCRIBE' }))
    expect(await planOf(end, user.token)).toMatchObject({
      plan: 'read_only',
      subscription: { status: 'expired' },
    })
    expect(await paidSinceOf(user.id)).toBeNull()
  })

  it('환불: 결제 서비스가 권한을 끝낸 시각을 그대로 따른다', async () => {
    const user = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(user.id, monthly(), NOW)
    const app = appWith(configured(provider))
    await sync(app, user.token)

    const refundedAt = at('2026-12-08T00:00:00Z')
    provider.set(user.id, monthly({ willRenew: false, expiresAt: refundedAt }), refundedAt)
    const later = appWith(configured(provider), at('2026-12-08T00:00:05Z'))
    await webhook(
      later,
      lifecycleEvent('CANCELLATION', user.id, { cancel_reason: 'CUSTOMER_SUPPORT', price: -4.99 }),
    )

    // 체험 기간이 남아 있으면 체험으로 돌아간다 — 요금제 판정은 planAt 그대로다.
    expect((await planOf(later, user.token)).plan).toBe('trial')
    expect(await paidSinceOf(user.id)).toBeNull()
  })

  it('순서가 뒤바뀌어 와도 결과는 지금 상태다 — 만료 뒤에 도착한 옛 갱신 이벤트', async () => {
    const user = await newUser()
    const provider = createFakeBillingProvider()
    const expiredAt = at('2027-01-07T09:00:30Z')
    provider.set(user.id, monthly({ willRenew: false }), expiredAt)
    const app = appWith(configured(provider), expiredAt)

    await webhook(app, lifecycleEvent('EXPIRATION', user.id))
    await webhook(app, lifecycleEvent('RENEWAL', user.id))
    await webhook(app, lifecycleEvent('INITIAL_PURCHASE', user.id))

    expect(await paidSinceOf(user.id)).toBeNull()
    expect(await startedEventsOf(user.id)).toEqual([])
  })

  it('이전(TRANSFER): 준 계정과 받은 계정을 모두 다시 읽는다', async () => {
    const from = await newUser()
    const to = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(from.id, monthly(), NOW)
    const app = appWith(configured(provider))
    await sync(app, from.token)
    expect(await paidSinceOf(from.id)).not.toBeNull()

    const movedAt = at('2026-12-08T00:00:00Z')
    provider.set(from.id, null, movedAt)
    provider.set(to.id, monthly(), movedAt)
    const id = randomUUID()
    createdEventIds.push(id)
    const response = await webhook(appWith(configured(provider), movedAt), {
      api_version: '1.0',
      event: {
        app_id: 'app_test',
        event_timestamp_ms: 1_796_688_000_000,
        id,
        store: 'APP_STORE',
        transferred_from: [from.id],
        transferred_to: [to.id],
        type: 'TRANSFER',
        environment: 'PRODUCTION',
      },
    })

    expect(response.statusCode).toBe(200)
    expect(await paidSinceOf(from.id)).toBeNull()
    expect(await paidSinceOf(to.id)).toEqual(movedAt)
  })

  it('우리 계정이 아닌 ID(테스트 이벤트, 익명 ID, 지워진 계정)는 건너뛰고 200이다', async () => {
    const provider = createFakeBillingProvider()
    const app = appWith(configured(provider))

    for (const appUserId of [
      'test_user',
      '$RCAnonymousID:8069238d6049ce87cc529853916d624c',
      randomUUID(),
    ]) {
      const response = await webhook(app, lifecycleEvent('TEST', appUserId))
      expect(response.statusCode).toBe(200)
    }
    expect(provider.lookups).toEqual([])
  })
})

describe('POST /billing/webhooks/revenuecat — 멱등과 재시도', () => {
  it('같은 id의 이벤트가 다시 오면 아무것도 하지 않고 200이다', async () => {
    const user = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(user.id, monthly(), NOW)
    const app = appWith(configured(provider))
    const payload = lifecycleEvent('INITIAL_PURCHASE', user.id)

    expect((await webhook(app, payload)).statusCode).toBe(200)
    expect((await webhook(app, payload)).statusCode).toBe(200)
    expect((await webhook(app, payload)).statusCode).toBe(200)

    expect(provider.lookups).toEqual([user.id])
    expect(await startedEventsOf(user.id)).toHaveLength(1)
    const [recorded] = await db.drizzle
      .select()
      .from(schema.billingWebhookEvents)
      .where(eq(schema.billingWebhookEvents.id, payload.event.id))
    expect(recorded).toMatchObject({ type: 'INITIAL_PURCHASE', processedAt: NOW })
  })

  it('결제 서비스를 읽지 못하면 500이고, 같은 id의 재시도가 처리된다', async () => {
    const user = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(user.id, monthly(), NOW)
    const app = appWith(configured(provider))
    const payload = lifecycleEvent('INITIAL_PURCHASE', user.id)

    provider.failWith(new Error('revenuecat responded 503'))
    const failed = await webhook(app, payload)
    expect(failed.statusCode).toBe(500)
    expect(failed.body).not.toContain('revenuecat')
    expect(await paidSinceOf(user.id)).toBeNull()

    provider.failWith(null)
    expect((await webhook(app, payload)).statusCode).toBe(200)
    expect(await paidSinceOf(user.id)).toEqual(NOW)
  })
})
