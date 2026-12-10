import { randomUUID } from 'node:crypto'
import {
  createFakeBillingProvider,
  syncSubscription,
  type FakeBillingProvider,
  type PaidEntitlement,
} from '@rebomi/billing'
import { QUEUES } from '@rebomi/core'
import { createDb, eq, inArray, schema, sql, type Db } from '@rebomi/db'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { BILLING_RECONCILE_CRON, startWorker, type Worker } from '../index.js'
import { createAiBacklogHandler } from './ai-backlog.js'
import { createBillingReconcileHandler } from './billing-reconcile.js'

/*
 * 끝난 구독의 주기 확인 (billing.md BILL-4, architecture.md §7 "구독 상태")과, 결제로 요금제가
 * 바뀐 뒤 AI 대기 실행이 하는 일. 실제 Postgres를 쓰고 결제 서비스는 가짜다. 시각은 주입한다.
 * 다른 테스트 파일이 같은 DB를 쓰므로 핸들러는 이 파일이 만든 사용자만 본다.
 */

const connectionString = process.env.DATABASE_URL

const { billingWebhookEvents, contentBodies, contents, subscriptions, users } = schema

/** 가입한 지 오래돼 체험이 끝난 계정이다. */
const LONG_AGO = new Date('2026-01-01T00:00:00Z')
const PAID_AT = new Date('2026-12-07T09:00:00Z')
const EXPIRES_AT = new Date('2027-01-07T09:00:00Z')
const AFTER_EXPIRY = new Date('2027-01-07T09:50:00Z')
const at = (iso: string) => new Date(iso)

let db: Db
let worker: Worker | undefined
const createdUserIds: string[] = []
const createdEventIds: string[] = []

beforeAll(() => {
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL이 없습니다. `cp .env.example .env` 후 docker compose로 DB를 띄우세요.',
    )
  }
  db = createDb(connectionString)
})

afterEach(async () => {
  await worker?.destroy()
  worker = undefined
})

afterAll(async () => {
  if (createdUserIds.length > 0) {
    await db.drizzle.delete(users).where(inArray(users.id, createdUserIds))
  }
  if (createdEventIds.length > 0) {
    await db.drizzle
      .delete(billingWebhookEvents)
      .where(inArray(billingWebhookEvents.id, createdEventIds))
  }
  await db.close()
})

const monthly = (over: Partial<PaidEntitlement> = {}): PaidEntitlement => ({
  store: 'app_store',
  productId: 'monthly',
  expiresAt: EXPIRES_AT,
  willRenew: true,
  billingIssueAt: null,
  managementUrl: null,
  ...over,
})

async function newUser(): Promise<string> {
  const [user] = await db.drizzle
    .insert(users)
    .values({ email: `billing-reconcile-${randomUUID()}@example.com`, trialStartedAt: LONG_AGO })
    .returning()
  createdUserIds.push(user!.id)
  return user!.id
}

/** 결제해 유료가 된 계정. 구독은 `EXPIRES_AT` 에 끝나거나 갱신된다. */
async function newSubscriber(provider: FakeBillingProvider): Promise<string> {
  const userId = await newUser()
  provider.set(userId, monthly(), PAID_AT)
  await syncSubscription({ db, provider, now: () => PAID_AT }, userId)
  return userId
}

async function paidSinceOf(userId: string): Promise<Date | null> {
  const [row] = await db.drizzle
    .select({ paidSince: users.paidSince })
    .from(users)
    .where(eq(users.id, userId))
  return row!.paidSince
}

async function expiresAtOf(userId: string): Promise<Date | null | undefined> {
  const [row] = await db.drizzle
    .select({ expiresAt: subscriptions.expiresAt })
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId))
  return row?.expiresAt
}

function reconcile(
  provider: FakeBillingProvider,
  userIds: string[],
  now: Date,
  log: (message: string, context?: unknown) => void = () => {},
) {
  return createBillingReconcileHandler({ db, provider, now: () => now, log, userIds })()
}

async function addContent(
  userId: string,
  values: Partial<typeof contents.$inferInsert> = {},
): Promise<string> {
  const url = `https://example.com/${randomUUID()}`
  const [row] = await db.drizzle
    .insert(contents)
    .values({
      userId,
      url,
      normalizedUrl: url,
      title: '제목',
      domain: 'example.com',
      source: 'web',
      resurfacingIncluded: false,
      metadataStatus: 'done',
      extractionLevel: 'full',
      ...values,
    })
    .returning()
  await db.drizzle.insert(contentBodies).values({ contentId: row!.id, text: '본문' })
  return row!.id
}

async function contentOf(id: string) {
  const [row] = await db.drizzle.select().from(contents).where(eq(contents.id, id))
  return row!
}

describe('끝난 구독의 확인', () => {
  it('웹훅 없이도 끝난 구독은 읽기 전용이 된다', async () => {
    const provider = createFakeBillingProvider()
    const userId = await newSubscriber(provider)
    // 해지를 예약했고 그대로 끝났다. 만료 웹훅은 오지 않았다.
    provider.set(userId, monthly({ willRenew: false }), AFTER_EXPIRY)

    const result = await reconcile(provider, [userId], AFTER_EXPIRY)

    expect(result).toEqual({ checked: 1, ended: 1, failed: 0 })
    expect(await paidSinceOf(userId)).toBeNull()
    expect(await expiresAtOf(userId)).toEqual(EXPIRES_AT)
  })

  it('끝날 시각이 지났어도 갱신됐으면 유료가 이어지고 새 만료 시각이 적힌다', async () => {
    const provider = createFakeBillingProvider()
    const userId = await newSubscriber(provider)
    const renewed = at('2027-02-07T09:00:00Z')
    provider.set(userId, monthly({ expiresAt: renewed }), AFTER_EXPIRY)

    const result = await reconcile(provider, [userId], AFTER_EXPIRY)

    expect(result).toEqual({ checked: 1, ended: 0, failed: 0 })
    expect(await paidSinceOf(userId)).toEqual(PAID_AT)
    expect(await expiresAtOf(userId)).toEqual(renewed)
  })

  it('아직 끝나지 않은 구독과 이미 읽기 전용인 계정은 결제 서비스에 묻지 않는다', async () => {
    const provider = createFakeBillingProvider()
    const active = await newSubscriber(provider)
    const ended = await newSubscriber(provider)
    provider.set(ended, monthly({ willRenew: false }), AFTER_EXPIRY)
    await reconcile(provider, [ended], AFTER_EXPIRY)
    provider.lookups.length = 0

    const beforeExpiry = await reconcile(provider, [active], at('2027-01-07T08:50:00Z'))
    const again = await reconcile(provider, [ended], at('2027-01-07T10:50:00Z'))

    expect(beforeExpiry).toEqual({ checked: 0, ended: 0, failed: 0 })
    expect(again).toEqual({ checked: 0, ended: 0, failed: 0 })
    expect(provider.lookups).toEqual([])
  })

  it('결제 서비스를 읽지 못하면 유료로 둔 채 다음 실행에서 다시 본다', async () => {
    const provider = createFakeBillingProvider()
    const userId = await newSubscriber(provider)
    provider.set(userId, monthly({ willRenew: false }), AFTER_EXPIRY)

    provider.failWith(new Error('revenuecat responded 503'))
    expect(await reconcile(provider, [userId], AFTER_EXPIRY)).toEqual({
      checked: 1,
      ended: 0,
      failed: 1,
    })
    expect(await paidSinceOf(userId)).toEqual(PAID_AT)

    provider.failWith(null)
    expect(await reconcile(provider, [userId], at('2027-01-07T10:50:00Z'))).toEqual({
      checked: 1,
      ended: 1,
      failed: 0,
    })
    expect(await paidSinceOf(userId)).toBeNull()
  })

  it('결제가 넣지 않은 유료(구독 기록이 없는 계정)는 보지 않는다', async () => {
    const provider = createFakeBillingProvider()
    const userId = await newUser()
    await db.drizzle.update(users).set({ paidSince: PAID_AT }).where(eq(users.id, userId))

    expect(await reconcile(provider, [userId], AFTER_EXPIRY)).toEqual({
      checked: 0,
      ended: 0,
      failed: 0,
    })
    expect(await paidSinceOf(userId)).toEqual(PAID_AT)
  })

  it('로그에는 수만 남긴다', async () => {
    const provider = createFakeBillingProvider()
    const userId = await newSubscriber(provider)
    provider.set(userId, monthly({ willRenew: false }), AFTER_EXPIRY)
    const logged: unknown[][] = []

    await reconcile(provider, [userId], AFTER_EXPIRY, (...args) => void logged.push(args))

    expect(logged).toEqual([
      ['worker: billing-reconcile done', { checked: 1, ended: 1, failed: 0 }],
    ])
  })
})

describe('요금제가 바뀐 뒤의 AI 처리', () => {
  const backlog = (userId: string, now: Date, queued: string[]) =>
    createAiBacklogHandler({
      db,
      now: () => now,
      log: () => {},
      userIds: [userId],
      enqueueSummary: (contentId) => {
        queued.push(contentId)
        return Promise.resolve()
      },
    })()

  it('결제해 유료가 되면 밀린 콘텐츠가 다음 AI 대기 실행에서 요약 큐로 간다', async () => {
    const provider = createFakeBillingProvider()
    const userId = await newUser()
    const waiting = await addContent(userId, { summaryStatus: 'plan_required' })
    const queued: string[] = []

    // 읽기 전용인 동안에는 보내지 않는다.
    await backlog(userId, PAID_AT, queued)
    expect(queued).toEqual([])

    provider.set(userId, monthly(), PAID_AT)
    await syncSubscription({ db, provider, now: () => PAID_AT }, userId)
    const result = await backlog(userId, at('2026-12-07T10:05:00Z'), queued)

    expect(result.requeued).toBe(1)
    expect(queued).toEqual([waiting])
    expect((await contentOf(waiting)).summaryStatus).toBe('pending')
  })

  it('구독이 끝나도 콘텐츠와 이미 만든 요약은 그대로이고, 기다리던 것만 "유료 기능"이 된다', async () => {
    const provider = createFakeBillingProvider()
    const userId = await newSubscriber(provider)
    const summarized = await addContent(userId, {
      summaryStatus: 'done',
      summary: '유료 때 만든 요약',
      summaryPoints: ['하나', '둘', '셋'],
    })
    const waiting = await addContent(userId, { summaryStatus: 'limit_waiting' })
    provider.set(userId, monthly({ willRenew: false }), AFTER_EXPIRY)

    await reconcile(provider, [userId], AFTER_EXPIRY)
    const queued: string[] = []
    await backlog(userId, at('2027-01-07T10:05:00Z'), queued)

    expect(queued).toEqual([])
    expect(await contentOf(summarized)).toMatchObject({
      archiveState: 'saved',
      summaryStatus: 'done',
      summary: '유료 때 만든 요약',
      summaryPoints: ['하나', '둘', '셋'],
    })
    expect((await contentOf(waiting)).summaryStatus).toBe('plan_required')
  })
})

describe('처리한 웹훅 기록의 정리', () => {
  it('90일이 지난 기록만 지운다', async () => {
    const old = `reconcile-test-${randomUUID()}`
    const recent = `reconcile-test-${randomUUID()}`
    createdEventIds.push(old, recent)
    // 사용자를 좁히지 않은 실행만 기록을 지운다. 같은 DB를 쓰는 다른 테스트의 구독과 기록이
    // 걸리지 않게 먼 과거의 시각으로 돌린다 — 그때 끝난 구독도, 그보다 오래된 기록도 없다.
    const now = at('2020-06-01T00:00:00Z')
    await db.drizzle.insert(billingWebhookEvents).values([
      { id: old, type: 'RENEWAL', processedAt: at('2020-03-02T23:59:59Z') },
      { id: recent, type: 'RENEWAL', processedAt: at('2020-03-03T00:00:01Z') },
    ])

    const provider = createFakeBillingProvider()
    const result = await createBillingReconcileHandler({
      db,
      provider,
      now: () => now,
      log: () => {},
    })()
    expect(result.checked).toBe(0)

    const left = await db.drizzle
      .select({ id: billingWebhookEvents.id })
      .from(billingWebhookEvents)
      .where(inArray(billingWebhookEvents.id, [old, recent]))
    expect(left).toEqual([{ id: recent }])
  })
})

describe('주기 실행', () => {
  const schedulesOf = async (queue: string) => {
    const result = await db.drizzle.execute(
      sql`select name, cron from pgboss.schedule where name = ${queue}`,
    )
    return result.rows
  }

  it('기본 큐 이름은 core에 있다', () => {
    expect(QUEUES.BILLING_RECONCILE).toBe('billing-reconcile')
  })

  it('1시간에 한 번 돈다', () => {
    // 분 시 일 월 요일 — 분만 고정이다.
    expect(BILLING_RECONCILE_CRON).toMatch(/^\d{1,2} \* \* \* \*$/)
  })

  it('워커를 띄우면 스케줄이 등록되고, 큐에 잡이 오면 끝난 구독을 읽기 전용으로 바꾼다', async () => {
    const provider = createFakeBillingProvider()
    const userId = await newSubscriber(provider)
    provider.set(userId, monthly({ willRenew: false }), AFTER_EXPIRY)
    const queue = `billing-reconcile-test-${randomUUID()}`
    let done: (() => void) | undefined
    const finished = new Promise<void>((resolve) => {
      done = resolve
    })

    worker = await startWorker({
      connectionString: connectionString!,
      queue: `noop-test-${randomUUID()}`,
      schedule: false,
      log: () => {},
      billingReconcile: {
        queue,
        handler: createBillingReconcileHandler({
          db,
          provider,
          now: () => AFTER_EXPIRY,
          userIds: [userId],
          log: (message) => {
            if (message === 'worker: billing-reconcile done') done?.()
          },
        }),
      },
    })
    expect(await schedulesOf(queue)).toEqual([{ name: queue, cron: BILLING_RECONCILE_CRON }])

    await worker.sendBillingReconcile()
    await finished

    expect(await paidSinceOf(userId)).toBeNull()

    await worker.destroy()
    worker = undefined
    expect(await schedulesOf(queue)).toEqual([])
  }, 30_000)
})
