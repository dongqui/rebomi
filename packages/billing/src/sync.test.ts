import { randomUUID } from 'node:crypto'
import { createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFakeBillingProvider } from './fake.js'
import type { PaidEntitlement } from './provider.js'
import { syncSubscription } from './sync.js'

/*
 * 구독 상태를 결제 서비스에서 다시 읽어 맞추는 규칙 (architecture.md §7 "구독 상태").
 * 실제 Postgres를 쓰고 결제 서비스는 가짜다. 시각은 주입한다.
 */

const connectionString = process.env.DATABASE_URL

const { events, subscriptions, users } = schema

/** 가입 시각. 체험은 12월 15일 9시에 끝난다. */
const JOINED = new Date('2026-12-01T09:00:00Z')
const at = (iso: string) => new Date(iso)

let db: Db
const createdUserIds: string[] = []

beforeAll(() => {
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL이 없습니다. `cp .env.example .env` 후 docker compose로 DB를 띄우세요.',
    )
  }
  db = createDb(connectionString)
})

afterAll(async () => {
  if (createdUserIds.length > 0) {
    await db.drizzle.delete(users).where(inArray(users.id, createdUserIds))
  }
  await db.close()
})

async function newUser(values: { paidSince?: Date } = {}): Promise<string> {
  const [user] = await db.drizzle
    .insert(users)
    .values({
      email: `billing-sync-${randomUUID()}@example.com`,
      trialStartedAt: JOINED,
      paidSince: values.paidSince,
    })
    .returning()
  createdUserIds.push(user!.id)
  return user!.id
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

async function paidSinceOf(userId: string): Promise<Date | null> {
  const [row] = await db.drizzle
    .select({ paidSince: users.paidSince })
    .from(users)
    .where(eq(users.id, userId))
  return row!.paidSince
}

async function subscriptionOf(userId: string) {
  const [row] = await db.drizzle
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId))
  return row ?? null
}

async function startedEventsOf(userId: string) {
  const rows = await db.drizzle
    .select({ type: events.type, properties: events.properties })
    .from(events)
    .where(eq(events.userId, userId))
  return rows.filter((row) => row.type === 'subscription_started').map((row) => row.properties)
}

describe('syncSubscription — 유료가 된다', () => {
  it('체험 중에 결제하면 유료가 되고, 체험 → 유료 전환이 한 번 기록된다', async () => {
    const userId = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(userId, monthly(), at('2026-12-07T09:00:00Z'))
    const now = () => at('2026-12-07T09:00:05Z')

    const result = await syncSubscription({ db, provider, now }, userId)

    expect(result).toEqual({ status: 'synced', paid: true, started: true, ended: false })
    expect(await paidSinceOf(userId)).toEqual(at('2026-12-07T09:00:05Z'))
    expect(await subscriptionOf(userId)).toMatchObject({
      store: 'paddle',
      productId: 'monthly',
      expiresAt: at('2027-01-07T09:00:00Z'),
      willRenew: true,
      billingIssueAt: null,
      managementUrl: 'https://customer-portal.paddle.com/cpl_test',
      syncedAt: at('2026-12-07T09:00:00Z'),
    })
    expect(await startedEventsOf(userId)).toEqual([{ from: 'trial', store: 'paddle', first: true }])
  })

  it('체험이 끝난 뒤에 결제하면 읽기 전용 → 유료 전환으로 기록된다', async () => {
    const userId = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(userId, monthly({ store: 'app_store', expiresAt: at('2027-02-01T00:00:00Z') }))

    await syncSubscription({ db, provider, now: () => at('2027-01-01T00:00:00Z') }, userId)

    expect(await startedEventsOf(userId)).toEqual([
      { from: 'read_only', store: 'app_store', first: true },
    ])
  })

  it('같은 구독의 갱신은 전환으로 세지 않고, 유료가 된 시각도 바꾸지 않는다', async () => {
    const userId = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(userId, monthly(), at('2026-12-07T09:00:00Z'))
    await syncSubscription({ db, provider, now: () => at('2026-12-07T09:00:05Z') }, userId)

    // 한 달 뒤 갱신됐다: 끝나는 시각만 한 달 밀린다.
    provider.set(
      userId,
      monthly({ expiresAt: at('2027-02-07T09:00:00Z') }),
      at('2027-01-07T08:59:00Z'),
    )
    const result = await syncSubscription(
      { db, provider, now: () => at('2027-01-07T08:59:05Z') },
      userId,
    )

    expect(result).toEqual({ status: 'synced', paid: true, started: false, ended: false })
    expect(await paidSinceOf(userId)).toEqual(at('2026-12-07T09:00:05Z'))
    expect((await subscriptionOf(userId))?.expiresAt).toEqual(at('2027-02-07T09:00:00Z'))
    expect(await startedEventsOf(userId)).toHaveLength(1)
  })

  it('같은 상태를 여러 번 맞춰도 결과가 같다', async () => {
    const userId = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(userId, monthly(), at('2026-12-07T09:00:00Z'))
    const deps = { db, provider, now: () => at('2026-12-07T09:00:05Z') }

    await syncSubscription(deps, userId)
    await syncSubscription(deps, userId)
    await Promise.all([syncSubscription(deps, userId), syncSubscription(deps, userId)])

    expect(await paidSinceOf(userId)).toEqual(at('2026-12-07T09:00:05Z'))
    expect(await startedEventsOf(userId)).toHaveLength(1)
  })
})

describe('syncSubscription — 유료가 끝난다', () => {
  it('해지를 예약하면 끝나는 시각까지 유료이고, 지나면 읽기 전용이 된다. 구독의 기록은 남는다', async () => {
    const userId = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(userId, monthly(), at('2026-12-07T09:00:00Z'))
    await syncSubscription({ db, provider, now: () => at('2026-12-07T09:00:05Z') }, userId)

    provider.set(userId, monthly({ willRenew: false }), at('2026-12-20T00:00:00Z'))
    const reserved = await syncSubscription(
      { db, provider, now: () => at('2026-12-20T00:00:05Z') },
      userId,
    )
    expect(reserved).toMatchObject({ paid: true, ended: false })
    expect(await paidSinceOf(userId)).not.toBeNull()
    expect((await subscriptionOf(userId))?.willRenew).toBe(false)

    provider.set(userId, monthly({ willRenew: false }), at('2027-01-07T09:00:01Z'))
    const expired = await syncSubscription(
      { db, provider, now: () => at('2027-01-07T09:00:05Z') },
      userId,
    )
    expect(expired).toEqual({ status: 'synced', paid: false, started: false, ended: true })
    expect(await paidSinceOf(userId)).toBeNull()
    expect(await subscriptionOf(userId)).toMatchObject({
      expiresAt: at('2027-01-07T09:00:00Z'),
      willRenew: false,
    })
  })

  it('끝나는 바로 그 시각부터 유료가 아니다', async () => {
    const userId = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(userId, monthly())

    const result = await syncSubscription(
      { db, provider, now: () => at('2027-01-07T09:00:00Z') },
      userId,
    )

    expect(result).toMatchObject({ paid: false, started: false })
    expect(await paidSinceOf(userId)).toBeNull()
    expect(await startedEventsOf(userId)).toEqual([])
  })

  it('끝난 뒤에 다시 결제하면 다시 유료가 되고, 첫 구독이 아닌 전환으로 기록된다', async () => {
    const userId = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(userId, monthly(), at('2026-12-07T09:00:00Z'))
    await syncSubscription({ db, provider, now: () => at('2026-12-07T09:00:05Z') }, userId)
    provider.set(userId, monthly({ willRenew: false }), at('2027-01-08T00:00:00Z'))
    await syncSubscription({ db, provider, now: () => at('2027-01-08T00:00:05Z') }, userId)

    provider.set(
      userId,
      monthly({ store: 'play_store', expiresAt: at('2027-04-01T00:00:00Z') }),
      at('2027-03-01T00:00:00Z'),
    )
    await syncSubscription({ db, provider, now: () => at('2027-03-01T00:00:05Z') }, userId)

    expect(await paidSinceOf(userId)).toEqual(at('2027-03-01T00:00:05Z'))
    expect(await startedEventsOf(userId)).toEqual([
      { from: 'trial', store: 'paddle', first: true },
      { from: 'read_only', store: 'play_store', first: false },
    ])
  })

  it('권한이 사라지면(다른 계정으로 이전) 읽기 전용이 되고 구독의 기록도 지운다', async () => {
    const userId = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(userId, monthly(), at('2026-12-07T09:00:00Z'))
    await syncSubscription({ db, provider, now: () => at('2026-12-07T09:00:05Z') }, userId)

    provider.set(userId, null, at('2026-12-08T00:00:00Z'))
    const result = await syncSubscription(
      { db, provider, now: () => at('2026-12-08T00:00:05Z') },
      userId,
    )

    expect(result).toEqual({ status: 'synced', paid: false, started: false, ended: true })
    expect(await paidSinceOf(userId)).toBeNull()
    expect(await subscriptionOf(userId)).toBeNull()
  })
})

describe('syncSubscription — 건드리지 않는 것', () => {
  it('결제가 넣지 않은 유료는 결제가 거두지 않는다 — 권한도 구독 기록도 없으면 그대로 둔다', async () => {
    const granted = at('2026-12-02T00:00:00Z')
    const userId = await newUser({ paidSince: granted })
    const provider = createFakeBillingProvider()

    const result = await syncSubscription(
      { db, provider, now: () => at('2026-12-07T00:00:00Z') },
      userId,
    )

    expect(result).toEqual({ status: 'synced', paid: true, started: false, ended: false })
    expect(await paidSinceOf(userId)).toEqual(granted)
  })

  it('결제한 적 없는 계정은 그대로 체험·읽기 전용이다', async () => {
    const userId = await newUser()
    const provider = createFakeBillingProvider()

    const result = await syncSubscription(
      { db, provider, now: () => at('2026-12-07T00:00:00Z') },
      userId,
    )

    expect(result).toEqual({ status: 'synced', paid: false, started: false, ended: false })
    expect(await subscriptionOf(userId)).toBeNull()
  })

  it('늦게 도착한 옛 답은 새 상태를 덮어쓰지 않는다', async () => {
    const userId = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(userId, monthly({ willRenew: false }), at('2026-12-20T00:00:00Z'))
    await syncSubscription({ db, provider, now: () => at('2026-12-20T00:00:05Z') }, userId)

    // 해지 예약 전의 답이 뒤늦게 온다.
    provider.set(userId, monthly({ willRenew: true }), at('2026-12-19T00:00:00Z'))
    const result = await syncSubscription(
      { db, provider, now: () => at('2026-12-20T00:00:10Z') },
      userId,
    )

    expect(result).toEqual({ status: 'stale' })
    expect((await subscriptionOf(userId))?.willRenew).toBe(false)
  })

  it('결제 서비스를 읽지 못하면 던지고 아무것도 바꾸지 않는다', async () => {
    const userId = await newUser()
    const provider = createFakeBillingProvider()
    provider.set(userId, monthly(), at('2026-12-07T09:00:00Z'))
    await syncSubscription({ db, provider, now: () => at('2026-12-07T09:00:05Z') }, userId)

    provider.failWith(new Error('revenuecat responded 503'))
    await expect(
      syncSubscription({ db, provider, now: () => at('2027-06-01T00:00:00Z') }, userId),
    ).rejects.toThrow('revenuecat responded 503')

    expect(await paidSinceOf(userId)).toEqual(at('2026-12-07T09:00:05Z'))
  })

  it('없는 계정은 no_user 이고 구독 기록을 만들지 않는다', async () => {
    const ghost = randomUUID()
    const provider = createFakeBillingProvider()
    provider.set(ghost, monthly())

    expect(await syncSubscription({ db, provider }, ghost)).toEqual({ status: 'no_user' })
    expect(await subscriptionOf(ghost)).toBeNull()
  })
})
