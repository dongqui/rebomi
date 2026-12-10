import { randomUUID } from 'node:crypto'
import { planStatusSchema, type PlanStatus } from '@rebomi/api-contract'
import { AI_LIMITS } from '@rebomi/core'
import { createDb, inArray, schema, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from './app.js'
import { signAccessToken } from './auth/tokens.js'
import type { JobQueue } from './jobs.js'

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'test-secret-test-secret-test-secret-0123'

const noJobs: JobQueue = {
  enqueueContentProcess: () => Promise.reject(new Error('요금제 경로는 잡을 넣지 않는다')),
  enqueueImportProcess: () => Promise.reject(new Error('요금제 경로는 잡을 넣지 않는다')),
}

/** 가입 시각. 토큰이 만료되지 않도록 실제 시각에서 멀지 않은 과거·미래를 `now` 로만 넘긴다. */
const JOINED = new Date('2026-12-01T09:00:00Z')
const at = (iso: string) => new Date(iso)

let db: Db
const createdUserIds: string[] = []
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
  await db.close()
})

/** `now` 는 요금제 판정에만 쓰인다 — 토큰 검증은 실제 시각으로 한다. */
function appAt(now: Date): FastifyInstance {
  const app = buildApp({
    db,
    corsOrigins: ['http://localhost:3000'],
    auth: { jwtSecret: JWT_SECRET, verifiers: {}, secureCookies: false },
    jobs: noJobs,
    now: () => now,
  })
  apps.push(app)
  return app
}

async function newUser(
  values: { trialStartedAt?: Date; paidSince?: Date } = {},
): Promise<{ id: string; token: string }> {
  const [user] = await db.drizzle
    .insert(schema.users)
    .values({
      email: `plan-${randomUUID()}@example.com`,
      trialStartedAt: values.trialStartedAt ?? JOINED,
      paidSince: values.paidSince,
    })
    .returning()
  createdUserIds.push(user!.id)
  return { id: user!.id, token: await signAccessToken(JWT_SECRET, user!.id, new Date()) }
}

const used = (userId: string, period: string, count: number) =>
  db.drizzle.insert(schema.aiUsage).values({ userId, period, count })

async function getPlan(now: Date, token: string | null): Promise<PlanStatus> {
  const response = await appAt(now).inject({
    method: 'GET',
    url: '/me/plan',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
  expect(response.statusCode).toBe(200)
  return planStatusSchema.parse(response.json())
}

describe('GET /me/plan — 체험', () => {
  it('가입한 사용자는 체험이고 남은 날과 AI 처리 수가 조회된다 — 한도는 없다(null)', async () => {
    const user = await newUser()
    await used(user.id, 'trial', 12)

    expect(await getPlan(at('2026-12-03T09:00:00Z'), user.token)).toEqual({
      plan: 'trial',
      trial: { endsAt: '2026-12-15T09:00:00.000Z', daysLeft: 12 },
      ai: { used: 12, limit: null, resetsAt: null },
      subscription: null,
    })
  })

  it('가입 직후에는 14일이 남고 AI 처리 수는 0이다', async () => {
    const user = await newUser()

    const status = await getPlan(JOINED, user.token)

    expect(status.trial?.daysLeft).toBe(14)
    expect(status.ai?.used).toBe(0)
  })

  it('14일째의 마지막 순간까지 체험이다', async () => {
    const user = await newUser()

    const status = await getPlan(at('2026-12-15T08:59:59Z'), user.token)

    expect(status.plan).toBe('trial')
    expect(status.trial?.daysLeft).toBe(1)
  })

  it('체험의 AI 처리 수가 예전 한도(300)를 넘어도 그대로 세고 한도는 없다', async () => {
    const user = await newUser()
    await used(user.id, 'trial', 512)

    const status = await getPlan(at('2026-12-03T09:00:00Z'), user.token)

    expect(status.ai).toEqual({ used: 512, limit: null, resetsAt: null })
  })

  it('15일째부터 읽기 전용이고 체험과 AI 항목이 없다', async () => {
    const user = await newUser()
    await used(user.id, 'trial', 40)

    expect(await getPlan(at('2026-12-15T09:00:00Z'), user.token)).toEqual({
      plan: 'read_only',
      trial: null,
      ai: null,
      subscription: null,
    })
  })

  it('체험의 AI 처리 수는 달이 바뀌어도 이어서 센다', async () => {
    const user = await newUser({ trialStartedAt: at('2026-12-25T00:00:00Z') })
    await used(user.id, 'trial', 7)

    const status = await getPlan(at('2027-01-02T00:00:00Z'), user.token)

    expect(status.plan).toBe('trial')
    expect(status.ai?.used).toBe(7)
  })

  it('가입할 때 체험 시작이 따로 주어지지 않으면 가입 시각부터 센다', async () => {
    const [user] = await db.drizzle
      .insert(schema.users)
      .values({ email: `plan-${randomUUID()}@example.com` })
      .returning()
    createdUserIds.push(user!.id)

    expect(Math.abs(user!.trialStartedAt.getTime() - user!.createdAt.getTime())).toBeLessThan(1000)
    expect(user!.paidSince).toBeNull()
  })
})

describe('GET /me/plan — 유료', () => {
  it('유료는 이번 달의 AI 처리 수와 월 한도, 한도가 돌아오는 날이 조회된다', async () => {
    const user = await newUser({ paidSince: at('2026-12-02T00:00:00Z') })
    await used(user.id, '2026-12', 250)

    expect(await getPlan(at('2026-12-20T00:00:00Z'), user.token)).toEqual({
      plan: 'paid',
      trial: null,
      ai: { used: 250, limit: AI_LIMITS.paid, resetsAt: '2027-01-01T00:00:00.000Z' },
      subscription: null,
    })
  })

  it('달이 바뀌면 AI 처리 수를 0부터 다시 센다', async () => {
    const user = await newUser({ paidSince: at('2026-12-02T00:00:00Z') })
    await used(user.id, '2026-12', 250)

    const december = await getPlan(at('2026-12-31T23:59:59Z'), user.token)
    const january = await getPlan(at('2027-01-01T00:00:00Z'), user.token)

    expect(december.ai?.used).toBe(250)
    expect(january.ai).toEqual({
      used: 0,
      limit: AI_LIMITS.paid,
      resetsAt: '2027-02-01T00:00:00.000Z',
    })
  })

  it('체험 중에 유료가 되면 체험 때 쓴 수는 월 집계에 들어가지 않는다', async () => {
    const user = await newUser({ paidSince: at('2026-12-05T00:00:00Z') })
    await used(user.id, 'trial', 120)
    await used(user.id, '2026-12', 3)

    const status = await getPlan(at('2026-12-06T00:00:00Z'), user.token)

    expect(status.plan).toBe('paid')
    expect(status.trial).toBeNull()
    expect(status.ai?.used).toBe(3)
  })
})

describe('GET /me/plan — 접근', () => {
  it('다른 사용자의 사용량은 보이지 않는다', async () => {
    const mine = await newUser()
    const other = await newUser()
    await used(other.id, 'trial', 99)

    const status = await getPlan(at('2026-12-03T09:00:00Z'), mine.token)

    expect(status.ai?.used).toBe(0)
  })

  it('토큰이 없으면 401이다', async () => {
    const response = await appAt(JOINED).inject({ method: 'GET', url: '/me/plan' })

    expect(response.statusCode).toBe(401)
  })
})

describe('GET /me — 요금제 이름', () => {
  it('체험 중이면 trial, 끝나면 read_only, 유료면 paid다', async () => {
    const trial = await newUser()
    const paid = await newUser({ paidSince: at('2026-12-02T00:00:00Z') })
    const planOf = async (now: Date, token: string) => {
      const response = await appAt(now).inject({
        method: 'GET',
        url: '/me',
        headers: { authorization: `Bearer ${token}` },
      })
      return (response.json() as { plan: string }).plan
    }

    expect(await planOf(at('2026-12-03T00:00:00Z'), trial.token)).toBe('trial')
    expect(await planOf(at('2026-12-16T00:00:00Z'), trial.token)).toBe('read_only')
    expect(await planOf(at('2027-03-01T00:00:00Z'), paid.token)).toBe('paid')
  })
})

describe('ai_usage', () => {
  it('계정을 지우면 사용량도 지워진다', async () => {
    const [user] = await db.drizzle
      .insert(schema.users)
      .values({ email: `plan-${randomUUID()}@example.com` })
      .returning()
    await used(user!.id, 'trial', 5)

    await db.drizzle.delete(schema.users).where(inArray(schema.users.id, [user!.id]))

    const rows = await db.drizzle
      .select()
      .from(schema.aiUsage)
      .where(inArray(schema.aiUsage.userId, [user!.id]))
    expect(rows).toEqual([])
  })
})
