import { createHash, createHmac, randomUUID } from 'node:crypto'
import {
  loginResponseSchema,
  type Account,
  type ListContentsResponse,
  type LoginResponse,
  type PlanStatus,
} from '@rebomi/api-contract'
import { createDb, eq, inArray, schema, sql, userOwnedTables, type Db, type SQL } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from './app.js'
import { identityHash } from './auth/deleted-identities.js'
import type { IdentityVerifier } from './auth/providers.js'
import { signAccessToken } from './auth/tokens.js'
import type { JobQueue } from './jobs.js'

/*
 * 계정 삭제가 무엇을 지우는가 (account.md ACC-5, architecture.md §8).
 *
 * 요청의 모양과 확인 이메일의 규칙은 account.test.ts 가 본다. 여기서는 계정에 딸린 테이블을
 * 스키마에서 뽑아 하나씩 확인하고, 지운 뒤의 로그인과 토큰을 본다. 지운 계정이 남기는 단 하나의
 * 흔적(신원 해시와 체험 시작 시각, billing.md BILL-8)과 다시 가입한 계정의 체험도 여기서 본다.
 */

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'test-secret-test-secret-test-secret-0123'
/** 서버 비밀 값이 바뀐 뒤의 서버. */
const OTHER_SECRET = 'other-secret-other-secret-other-secret-9'
const ORIGIN = 'http://localhost:3000'

const noJobs: JobQueue = {
  enqueueContentProcess: () => Promise.resolve(),
  enqueueImportProcess: () => Promise.resolve(),
}

/**
 * 제공자 검증기의 더블. 신원 토큰 자리에 `subject|email` 을 받는다 — 서명 검증은
 * auth.test.ts 가 본다.
 */
const fakeGoogle: IdentityVerifier = (idToken) => {
  const [subject, email] = idToken.split('|')
  return Promise.resolve({ subject: subject!, email: email!, emailVerified: true, name: null })
}

let db: Db
const createdUserIds: string[] = []
const createdEmails: string[] = []
const createdLlmCallIds: string[] = []
/** 이 테스트가 쓴 제공자 식별자. 지운 계정이 남긴 `deleted_identities` 행을 끝나고 치운다. */
const usedSubjects: string[] = []

function newSubject(): string {
  const subject = randomUUID()
  usedSubjects.push(subject)
  return subject
}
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
  if (createdEmails.length > 0) {
    await db.drizzle.delete(schema.users).where(inArray(schema.users.email, createdEmails))
  }
  if (createdLlmCallIds.length > 0) {
    await db.drizzle.delete(schema.llmCalls).where(inArray(schema.llmCalls.id, createdLlmCallIds))
  }
  if (usedSubjects.length > 0) {
    const hashes = usedSubjects.flatMap((subject) =>
      [JWT_SECRET, OTHER_SECRET].flatMap((secret) =>
        schema.AUTH_PROVIDERS.map((provider) => identityHash(secret, provider, subject)),
      ),
    )
    await db.drizzle
      .delete(schema.deletedIdentities)
      .where(inArray(schema.deletedIdentities.identityHash, hashes))
  }
  await db.close()
})

function newApp(options: { jwtSecret?: string; now?: () => Date } = {}): FastifyInstance {
  const app = buildApp({
    db,
    corsOrigins: [ORIGIN],
    auth: {
      jwtSecret: options.jwtSecret ?? JWT_SECRET,
      // Apple 자리에도 같은 더블을 쓴다 — 제공자 이름만 다르다.
      verifiers: { google: fakeGoogle, apple: fakeGoogle },
      secureCookies: false,
    },
    jobs: noJobs,
    now: options.now,
  })
  apps.push(app)
  return app
}

async function newUser(): Promise<{ id: string; email: string; token: string }> {
  const email = `delete-${randomUUID()}@example.com`
  const [user] = await db.drizzle.insert(schema.users).values({ email }).returning()
  createdUserIds.push(user!.id)
  return { id: user!.id, email, token: await signAccessToken(JWT_SECRET, user!.id, new Date()) }
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

const deleteMe = (app: FastifyInstance, token: string, email: string) =>
  app.inject({ method: 'POST', url: '/me/delete', payload: { email }, headers: bearer(token) })

type ErrorBody = { error: { code: string } }

/**
 * 계정에 딸린 테이블과, 계정을 지운 뒤 그 행이 어떻게 되는가.
 *
 * - `deleted`: 행이 지워진다.
 * - `detached`: 행은 남고 계정·콘텐츠 참조만 빈다. 본문도 요약도 없는 숫자뿐인 기록이어야 한다.
 *
 * 스키마의 참조 제약에서 뽑은 목록(`userOwnedTables`)과 이 표가 다르면 테스트가 실패한다 —
 * 사용자에 딸린 테이블을 새로 만들면 여기에 적고 아래 `fill` 에서 한 행을 만들어야 한다.
 */
const OWNED: Record<string, 'deleted' | 'detached'> = {
  contents: 'deleted',
  content_bodies: 'deleted',
  content_chunks: 'deleted',
  auth_identities: 'deleted',
  refresh_tokens: 'deleted',
  events: 'deleted',
  imports: 'deleted',
  resurfacing_folders: 'deleted',
  resurfacing_rounds: 'deleted',
  resurfacing_round_items: 'deleted',
  ai_usage: 'deleted',
  inquiries: 'deleted',
  push_devices: 'deleted',
  resurfacing_round_pushes: 'deleted',
  subscriptions: 'deleted',
  ai_batch_items: 'deleted',
  llm_calls: 'detached',
}

const tables = userOwnedTables()

/** 계정에 딸린 모든 테이블에 한 행 이상을 만든다. */
async function fill(userId: string): Promise<{ subject: string; refreshTokenHash: string }> {
  const [imported] = await db.drizzle
    .insert(schema.imports)
    .values({ userId, total: 1, registered: 1, duplicates: 0, skipped: 0 })
    .returning({ id: schema.imports.id })
  const slug = randomUUID()
  const contents = await db.drizzle
    .insert(schema.contents)
    .values(
      (['kept', 'trashed', 'imported'] as const).map((name) => ({
        userId,
        url: `https://example.com/${slug}-${name}`,
        normalizedUrl: `https://example.com/${slug}-${name}`,
        domain: 'example.com',
        source: 'web' as const,
        note: '메모',
        summary: '한눈에 보기',
        summaryPoints: ['좀 더 보기'],
        resurfacingIncluded: true,
        ...(name === 'trashed' ? { archiveState: 'trashed' as const, trashedAt: new Date() } : {}),
        ...(name === 'imported' ? { importId: imported!.id, importedFolder: '읽을 것' } : {}),
      })),
    )
    .returning({ id: schema.contents.id })
  await db.drizzle
    .insert(schema.contentBodies)
    .values(contents.map((row) => ({ contentId: row.id, text: '본문' })))
  await db.drizzle.insert(schema.contentChunks).values({
    contentId: contents[0]!.id,
    userId,
    chunkIndex: 0,
    source: 'body',
    text: '본문',
    startOffset: 0,
    endOffset: 2,
    embedding: Array.from({ length: 1024 }, () => 0.1),
    model: 'test-model',
  })

  const subject = newSubject()
  await db.drizzle.insert(schema.authIdentities).values({ userId, provider: 'google', subject })
  const refreshTokenHash = randomUUID()
  await db.drizzle.insert(schema.refreshTokens).values({
    userId,
    tokenHash: refreshTokenHash,
    expiresAt: new Date(Date.now() + 60_000),
  })
  await db.drizzle.insert(schema.events).values({
    userId,
    type: 'content_saved',
    contentId: contents[0]!.id,
    occurredAt: new Date(),
  })
  await db.drizzle.insert(schema.resurfacingFolders).values({ userId, folder: '읽을 것' })
  const [round] = await db.drizzle
    .insert(schema.resurfacingRounds)
    .values({ userId, roundDate: '2026-12-01' })
    .returning({ id: schema.resurfacingRounds.id })
  await db.drizzle
    .insert(schema.resurfacingRoundItems)
    .values({ roundId: round!.id, contentId: contents[0]!.id, position: 0 })
  await db.drizzle.insert(schema.aiUsage).values({ userId, period: 'trial', count: 3 })
  await db.drizzle.insert(schema.inquiries).values({ userId, message: '문의', client: 'web' })
  const [device] = await db.drizzle
    .insert(schema.pushDevices)
    .values({
      userId,
      token: `ExponentPushToken[${randomUUID().replaceAll('-', '')}]`,
      platform: 'android',
    })
    .returning({ id: schema.pushDevices.id })
  await db.drizzle
    .insert(schema.resurfacingRoundPushes)
    .values({ roundId: round!.id, deviceId: device!.id })
  await db.drizzle.insert(schema.subscriptions).values({
    userId,
    store: 'paddle',
    productId: 'monthly',
    expiresAt: new Date(Date.now() + 60_000),
    willRenew: true,
    syncedAt: new Date(),
  })
  // 배치를 기다리는 항목 (billing.md BILL-6). 배치 자체는 계정에 딸린 것이 아니다.
  await db.drizzle.insert(schema.aiBatchItems).values({
    kind: 'summary',
    contentId: contents[2]!.id,
    userId,
    inputHash: 'hash',
    estimatedTokens: 1,
  })
  const [call] = await db.drizzle
    .insert(schema.llmCalls)
    .values({
      userId,
      contentId: contents[0]!.id,
      purpose: 'summary',
      model: 'test-model',
      inputTokens: 1,
      outputTokens: 1,
      costMicroUsd: 1,
    })
    .returning({ id: schema.llmCalls.id })
  createdLlmCallIds.push(call!.id)

  return { subject, refreshTokenHash }
}

/**
 * 한 계정의 행을 테이블마다 가리키는 조건. 계정을 지우기 전에 만든다 — 위쪽 테이블의 키
 * (콘텐츠 ID, 회차 ID …)를 값으로 쥐고 있어, 지운 뒤에도 같은 행을 찾을 수 있다.
 */
async function rowsOf(userId: string): Promise<Map<string, SQL>> {
  const byName = new Map(tables.map((table) => [table.name, table]))
  const clauses = new Map<string, SQL>()

  const clauseOf = async (name: string): Promise<SQL> => {
    const known = clauses.get(name)
    if (known) return known
    const parts: SQL[] = []
    for (const reference of byName.get(name)!.references) {
      const keys =
        reference.parent === 'users'
          ? [userId]
          : await keysOf(reference.parent, reference.parentColumn)
      if (keys.length > 0) parts.push(sql`${sql.identifier(reference.column)}::text in ${keys}`)
    }
    const clause = parts.length > 0 ? sql`(${sql.join(parts, sql` or `)})` : sql`false`
    clauses.set(name, clause)
    return clause
  }

  const keysOf = async (name: string, column: string): Promise<string[]> => {
    const result = await db.drizzle.execute<{ key: string }>(
      sql`select ${sql.identifier(column)}::text as key from ${sql.identifier(name)} where ${await clauseOf(name)}`,
    )
    return result.rows.map((row) => row.key)
  }

  for (const table of tables) await clauseOf(table.name)
  return clauses
}

/** 테이블마다 그 조건에 걸리는 행의 수. */
async function counts(rows: Map<string, SQL>): Promise<Record<string, number>> {
  const result: Record<string, number> = {}
  for (const [name, clause] of rows) {
    const counted = await db.drizzle.execute<{ n: string }>(
      sql`select count(*) as n from ${sql.identifier(name)} where ${clause}`,
    )
    result[name] = Number(counted.rows[0]!.n)
  }
  return result
}

const zeros = () => Object.fromEntries(Object.keys(OWNED).map((name) => [name, 0]))

describe('계정 삭제 — 계정에 딸린 테이블 전부 (ACC-5)', () => {
  it('스키마에서 계정에 딸린 테이블은 이 테스트가 아는 것이 전부다', () => {
    expect(tables.map((table) => table.name).sort()).toEqual(Object.keys(OWNED).sort())
  })

  it('계정을 지우면 딸린 테이블 어디에도 그 계정의 행이 남지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    await fill(user.id)
    const rows = await rowsOf(user.id)
    const before = await counts(rows)
    // 테이블마다 지워질 것이 실제로 있었다.
    for (const name of Object.keys(OWNED)) expect(before[name], name).toBeGreaterThan(0)
    expect(before.contents).toBe(3)
    expect(before.content_bodies).toBe(3)

    const res = await deleteMe(app, user.token, user.email)

    expect(res.statusCode).toBe(204)
    expect(await counts(rows)).toEqual(zeros())
    expect(await db.drizzle.$count(schema.users, eq(schema.users.id, user.id))).toBe(0)
  })

  it('비용 기록은 행이 남되 계정도 콘텐츠도 가리키지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    await fill(user.id)
    const calls = await db.drizzle
      .select({ id: schema.llmCalls.id })
      .from(schema.llmCalls)
      .where(eq(schema.llmCalls.userId, user.id))
    expect(calls).toHaveLength(1)

    await deleteMe(app, user.token, user.email)

    const left = await db.drizzle
      .select({ userId: schema.llmCalls.userId, contentId: schema.llmCalls.contentId })
      .from(schema.llmCalls)
      .where(eq(schema.llmCalls.id, calls[0]!.id))
    expect(left).toEqual([{ userId: null, contentId: null }])
  })

  it('다른 사용자의 행은 어느 테이블에서도 그대로다', async () => {
    const app = newApp()
    const user = await newUser()
    const other = await newUser()
    await fill(user.id)
    await fill(other.id)
    const theirs = await rowsOf(other.id)
    const before = await counts(theirs)

    expect((await deleteMe(app, user.token, user.email)).statusCode).toBe(204)

    expect(await counts(theirs)).toEqual(before)
    expect(await db.drizzle.$count(schema.users, eq(schema.users.id, other.id))).toBe(1)
    // 남의 비용 기록은 여전히 그 사람과 그 콘텐츠를 가리킨다.
    expect(before.llm_calls).toBe(1)
  })

  it('확인 이메일이 다르면 어느 테이블에서도 지워지지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    await fill(user.id)
    const rows = await rowsOf(user.id)
    const before = await counts(rows)

    const res = await deleteMe(app, user.token, 'someone-else@example.com')

    expect(res.statusCode).toBe(400)
    expect(res.json<ErrorBody>().error.code).toBe('ACCOUNT_EMAIL_MISMATCH')
    expect(await counts(rows)).toEqual(before)
    expect(await db.drizzle.$count(schema.users, eq(schema.users.id, user.id))).toBe(1)
  })

  it('대기 명단 응답은 계정과 무관한 데이터라 같은 이메일이어도 남는다', async () => {
    const app = newApp()
    const user = await newUser()
    const responseId = randomUUID()
    await db.drizzle.insert(schema.waitlistResponses).values({
      id: responseId,
      email: user.email,
      locale: 'ko',
      headline: schema.WAITLIST_HEADLINES[0],
      hero: schema.WAITLIST_HEROES[0],
    })

    await deleteMe(app, user.token, user.email)

    const where = eq(schema.waitlistResponses.id, responseId)
    expect(await db.drizzle.$count(schema.waitlistResponses, where)).toBe(1)
    await db.drizzle.delete(schema.waitlistResponses).where(where)
  })
})

describe('계정 삭제 — 지운 뒤의 토큰 (ACC-5)', () => {
  it('지운 계정의 액세스 토큰은 어느 경로에서도 401이다', async () => {
    const app = newApp()
    const user = await newUser()
    await deleteMe(app, user.token, user.email)

    const requests = [
      { method: 'GET', url: '/me' },
      { method: 'GET', url: '/me/plan' },
      { method: 'GET', url: '/me/export' },
      { method: 'GET', url: '/contents' },
      { method: 'POST', url: '/contents', payload: { url: 'https://example.com/ghost' } },
      { method: 'POST', url: '/search', payload: { query: '유령' } },
      { method: 'POST', url: '/events', payload: { type: 'content_opened' } },
      { method: 'POST', url: '/inquiries', payload: { message: '문의', client: 'web' } },
      { method: 'GET', url: '/resurfacing/settings' },
      {
        method: 'PUT',
        url: '/push/devices',
        payload: { token: 'ExponentPushToken[ghost]', platform: 'android' },
      },
      { method: 'POST', url: '/me/delete', payload: { email: user.email } },
    ] as const
    for (const request of requests) {
      const res = await app.inject({ ...request, headers: bearer(user.token) })
      expect(res.statusCode, `${request.method} ${request.url}`).toBe(401)
      expect(res.json<ErrorBody>().error.code).toBe('UNAUTHORIZED')
    }
    expect(await db.drizzle.$count(schema.contents, eq(schema.contents.userId, user.id))).toBe(0)
  })

  it('지운 계정의 갱신 토큰으로는 새 액세스 토큰을 받을 수 없다', async () => {
    const app = newApp()
    const email = `delete-${randomUUID()}@example.com`
    createdEmails.push(email)
    const login = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { provider: 'google', idToken: `${newSubject()}|${email}` },
    })
    const session = login.json<LoginResponse>()

    expect((await deleteMe(app, session.accessToken, email)).statusCode).toBe(204)

    const refresh = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      payload: { refreshToken: session.refreshToken },
    })
    expect(refresh.statusCode).toBe(401)
    expect(refresh.json<ErrorBody>().error.code).toBe('REFRESH_TOKEN_INVALID')
  })

  it('웹의 갱신 토큰 쿠키를 지우라고 답하고, 그 쿠키는 더 쓸 수 없다', async () => {
    const app = newApp()
    const email = `delete-${randomUUID()}@example.com`
    createdEmails.push(email)
    const login = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { provider: 'google', idToken: `${newSubject()}|${email}`, session: 'cookie' },
    })
    const cookie = login.cookies.find((item) => item.name === 'rebomi_refresh')
    expect(cookie?.value).toBeTruthy()

    const res = await deleteMe(app, login.json<LoginResponse>().accessToken, email)

    expect(res.statusCode).toBe(204)
    expect(res.cookies.find((item) => item.name === 'rebomi_refresh')).toMatchObject({
      value: '',
      maxAge: 0,
      path: '/auth',
      httpOnly: true,
    })
    const refresh = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      headers: { origin: ORIGIN },
      cookies: { rebomi_refresh: cookie!.value },
    })
    expect(refresh.statusCode).toBe(401)
  })

  it('확인 이메일이 달라 지우지 않았으면 쿠키도 그대로 둔다', async () => {
    const app = newApp()
    const user = await newUser()

    const res = await deleteMe(app, user.token, 'someone-else@example.com')

    expect(res.statusCode).toBe(400)
    expect(res.cookies).toEqual([])
  })
})

const DAY_MS = 24 * 60 * 60 * 1000
const LONG_AGO = new Date('2026-01-01T00:00:00.000Z')

async function signIn(
  app: FastifyInstance,
  subject: string,
  email: string,
  provider: 'google' | 'apple' = 'google',
) {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { provider, idToken: `${subject}|${email}` },
  })
  expect(res.statusCode).toBe(200)
  return loginResponseSchema.parse(res.json())
}

function newEmail(): string {
  const email = `delete-${randomUUID()}@example.com`
  createdEmails.push(email)
  return email
}

const planOf = async (app: FastifyInstance, token: string) =>
  (await app.inject({ method: 'GET', url: '/me', headers: bearer(token) })).json<Account>().plan

const setTrialStart = (userId: string, trialStartedAt: Date) =>
  db.drizzle.update(schema.users).set({ trialStartedAt }).where(eq(schema.users.id, userId))

async function trialStartOf(userId: string): Promise<Date> {
  const [row] = await db.drizzle
    .select({ trialStartedAt: schema.users.trialStartedAt })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
  return row!.trialStartedAt
}

/** 그 신원이 남긴 행. 없으면 빈 배열이다. */
const remembered = (
  subject: string,
  provider: 'google' | 'apple' = 'google',
  secret = JWT_SECRET,
) =>
  db.drizzle
    .select()
    .from(schema.deletedIdentities)
    .where(eq(schema.deletedIdentities.identityHash, identityHash(secret, provider, subject)))

describe('계정 삭제 — 같은 제공자 계정으로 다시 로그인 (ACC-5)', () => {
  it('새 계정이다 — ID가 다르고 보관함이 비어 있다', async () => {
    const app = newApp()
    const subject = newSubject()
    const email = newEmail()
    const first = await signIn(app, subject, email)
    await fill(first.user.id)

    expect((await deleteMe(app, first.accessToken, email)).statusCode).toBe(204)
    const second = await signIn(app, subject, email)

    expect(second.user.id).not.toBe(first.user.id)
    expect(second.user.email).toBe(email)
    for (const archiveState of ['saved', 'trashed']) {
      const list = await app.inject({
        method: 'GET',
        url: `/contents?archiveState=${archiveState}`,
        headers: bearer(second.accessToken),
      })
      expect(list.statusCode).toBe(200)
      expect(list.json<ListContentsResponse>().items).toEqual([])
    }
    // 지운 계정의 토큰은 새 계정의 것이 아니다.
    const old = await app.inject({ method: 'GET', url: '/me', headers: bearer(first.accessToken) })
    expect(old.statusCode).toBe(401)
  })
})

/*
 * 다시 가입한 계정에는 체험을 다시 주지 않는다 (billing.md BILL-8, Issue #220). 새 계정의 체험
 * 시작 시각은 같은 신원으로 지운 계정의 것을 이어받는다.
 */
describe('계정 삭제 — 다시 가입한 계정의 체험 (BILL-8)', () => {
  it('체험이 끝난 계정을 지우고 같은 신원으로 다시 로그인하면 새 계정은 읽기 전용이다', async () => {
    const app = newApp()
    const subject = newSubject()
    const email = newEmail()
    const first = await signIn(app, subject, email)
    await setTrialStart(first.user.id, LONG_AGO)
    expect(await planOf(app, first.accessToken)).toBe('read_only')

    expect((await deleteMe(app, first.accessToken, email)).statusCode).toBe(204)
    const second = await signIn(app, subject, email)

    expect(second.user.id).not.toBe(first.user.id)
    expect(await planOf(app, second.accessToken)).toBe('read_only')
    expect(await trialStartOf(second.user.id)).toEqual(LONG_AGO)
    const status = await app.inject({
      method: 'GET',
      url: '/me/plan',
      headers: bearer(second.accessToken),
    })
    expect(status.json<PlanStatus>()).toMatchObject({ plan: 'read_only', trial: null })
  })

  it('제공자 계정의 이메일이 바뀌어도 같은 신원이면 읽기 전용이다', async () => {
    const app = newApp()
    const subject = newSubject()
    const email = newEmail()
    const first = await signIn(app, subject, email)
    await setTrialStart(first.user.id, LONG_AGO)
    await deleteMe(app, first.accessToken, email)

    const second = await signIn(app, subject, newEmail())

    expect(await planOf(app, second.accessToken)).toBe('read_only')
  })

  it('체험 3일째에 지우고 다시 가입하면 남은 날을 이어서 쓴다', async () => {
    const app = newApp()
    const subject = newSubject()
    const email = newEmail()
    const first = await signIn(app, subject, email)
    const startedAt = new Date(Date.now() - 3 * DAY_MS)
    await setTrialStart(first.user.id, startedAt)

    await deleteMe(app, first.accessToken, email)
    const second = await signIn(app, subject, email)

    expect(await planOf(app, second.accessToken)).toBe('trial')
    expect(await trialStartOf(second.user.id)).toEqual(startedAt)
    const status = await app.inject({
      method: 'GET',
      url: '/me/plan',
      headers: bearer(second.accessToken),
    })
    const { trial } = status.json<PlanStatus>()
    expect(trial?.endsAt).toBe(new Date(startedAt.getTime() + 14 * DAY_MS).toISOString())
    expect(trial?.daysLeft).toBe(11)
  })

  it('처음 보는 신원은 전처럼 지금부터 14일 체험이다', async () => {
    const app = newApp()
    const subject = newSubject()
    const before = Date.now()

    const session = await signIn(app, subject, newEmail())

    expect(await planOf(app, session.accessToken)).toBe('trial')
    const startedAt = (await trialStartOf(session.user.id)).getTime()
    expect(Math.abs(startedAt - before)).toBeLessThan(60_000)
    const status = await app.inject({
      method: 'GET',
      url: '/me/plan',
      headers: bearer(session.accessToken),
    })
    const { trial } = status.json<PlanStatus>()
    expect(new Date(trial!.endsAt).getTime()).toBe(startedAt + 14 * DAY_MS)
    expect(await remembered(subject)).toEqual([])
  })

  it('다른 신원으로 가입한 사람의 체험은 남이 지운 계정과 무관하다', async () => {
    const app = newApp()
    const email = newEmail()
    const first = await signIn(app, newSubject(), email)
    await setTrialStart(first.user.id, LONG_AGO)
    await deleteMe(app, first.accessToken, email)

    const other = await signIn(app, newSubject(), newEmail())

    expect(await planOf(app, other.accessToken)).toBe('trial')
  })

  it('기록은 남는다 — 다시 가입한 계정을 또 지우고 가입해도 읽기 전용이고, 더 이른 시작 시각을 둔다', async () => {
    const app = newApp()
    const subject = newSubject()
    const email = newEmail()
    const first = await signIn(app, subject, email)
    await setTrialStart(first.user.id, LONG_AGO)
    await deleteMe(app, first.accessToken, email)

    const second = await signIn(app, subject, email)
    expect(await remembered(subject)).toHaveLength(1)
    // 어떤 이유로 두 번째 계정의 시작 시각이 더 늦어도, 남는 것은 이른 쪽이다.
    await setTrialStart(second.user.id, new Date())
    expect((await deleteMe(app, second.accessToken, email)).statusCode).toBe(204)
    const third = await signIn(app, subject, email)

    expect(await planOf(app, third.accessToken)).toBe('read_only')
    const rows = await remembered(subject)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.trialStartedAt).toEqual(LONG_AGO)
  })

  it('신원이 여럿인 계정은 신원마다 기록을 남긴다 — 어느 쪽으로 다시 가입해도 읽기 전용이다', async () => {
    const app = newApp()
    const google = newSubject()
    const apple = newSubject()
    const email = newEmail()
    const first = await signIn(app, google, email)
    // 같은 이메일의 Apple 신원은 같은 계정에 붙는다 (ACC-7).
    expect((await signIn(app, apple, email, 'apple')).user.id).toBe(first.user.id)
    await setTrialStart(first.user.id, LONG_AGO)

    await deleteMe(app, first.accessToken, email)

    expect(await remembered(google, 'google')).toHaveLength(1)
    expect(await remembered(apple, 'apple')).toHaveLength(1)
    // 제공자 이름도 해시에 들어간다 — 같은 식별자라도 제공자가 다르면 다른 신원이다.
    expect(await remembered(apple, 'google')).toEqual([])
    const second = await signIn(app, apple, newEmail(), 'apple')
    expect(await planOf(app, second.accessToken)).toBe('read_only')
  })

  it('지운 적 있는 신원이 이미 있는 계정에 붙을 때는 그 계정의 체험을 바꾸지 않는다', async () => {
    const app = newApp()
    const subject = newSubject()
    const email = newEmail()
    const first = await signIn(app, subject, email)
    await setTrialStart(first.user.id, LONG_AGO)
    await deleteMe(app, first.accessToken, email)
    // 다른 신원으로 이미 쓰고 있는 계정.
    const otherEmail = newEmail()
    const existing = await signIn(app, newSubject(), otherEmail, 'apple')
    const startedAt = await trialStartOf(existing.user.id)

    const linked = await signIn(app, subject, otherEmail)

    expect(linked.user.id).toBe(existing.user.id)
    expect(await trialStartOf(existing.user.id)).toEqual(startedAt)
  })

  it('확인 이메일이 달라 지우지 않았으면 기록도 남기지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const { subject } = await fill(user.id)

    expect((await deleteMe(app, user.token, 'someone-else@example.com')).statusCode).toBe(400)

    expect(await remembered(subject)).toEqual([])
  })

  it('서버 비밀 값이 바뀌면 예전 기록과 맞지 않는다 — 처음 보는 신원으로 본다', async () => {
    const subject = newSubject()
    const email = newEmail()
    const before = newApp()
    const first = await signIn(before, subject, email)
    await setTrialStart(first.user.id, LONG_AGO)
    await deleteMe(before, first.accessToken, email)

    const after = newApp({ jwtSecret: OTHER_SECRET })
    const second = await signIn(after, subject, email)

    expect(await planOf(after, second.accessToken)).toBe('trial')
  })
})

describe('계정 삭제 — 남는 기록에서 지운 계정을 되찾을 수 없다 (BILL-8)', () => {
  it('테이블에는 해시, 체험 시작 시각, 만든 시각만 있다', async () => {
    const columns = await db.drizzle.execute<{ column_name: string }>(
      sql`select column_name from information_schema.columns
          where table_schema = current_schema() and table_name = 'deleted_identities'`,
    )
    expect(columns.rows.map((row) => row.column_name).sort()).toEqual([
      'created_at',
      'identity_hash',
      'trial_started_at',
    ])
    // 어느 계정도 가리키지 않는다 — 계정에 딸린 테이블이 아니다.
    expect(tables.map((table) => table.name)).not.toContain('deleted_identities')
  })

  it('남은 행에 사용자 ID·이메일·제공자 이름·제공자 식별자가 없다', async () => {
    const app = newApp()
    const subject = newSubject()
    const email = newEmail()
    const session = await signIn(app, subject, email)
    await setTrialStart(session.user.id, LONG_AGO)

    await deleteMe(app, session.accessToken, email)

    const rows = await remembered(subject)
    expect(rows).toHaveLength(1)
    expect(Object.keys(rows[0]!).sort()).toEqual(['createdAt', 'identityHash', 'trialStartedAt'])
    expect(rows[0]!.identityHash).toMatch(/^[0-9a-f]{64}$/)
    expect(rows[0]!.trialStartedAt).toEqual(LONG_AGO)
    const stored = JSON.stringify(rows[0])
    for (const secret of [subject, email, session.user.id, 'google']) {
      expect(stored).not.toContain(secret)
    }
  })

  it('해시는 신원만으로는 만들 수 없다 — 키 없는 SHA-256도, 비밀 값을 그대로 쓴 HMAC도 아니다', () => {
    const subject = randomUUID()
    const hash = identityHash(JWT_SECRET, 'google', subject)
    const sha256 = (input: string) => createHash('sha256').update(input).digest('hex')

    for (const plain of [
      `google\n${subject}`,
      `google${subject}`,
      `google:${subject}`,
      `google|${subject}`,
      subject,
    ]) {
      expect(hash).not.toBe(sha256(plain))
      // 액세스 토큰 서명 키를 그대로 쓰지 않는다 — 용도를 나눠 끌어낸 키다.
      expect(hash).not.toBe(createHmac('sha256', JWT_SECRET).update(plain).digest('hex'))
    }
  })

  it('같은 신원은 늘 같은 해시이고, 비밀 값·제공자·식별자 어느 하나가 다르면 다른 해시다', () => {
    const subject = randomUUID()
    const hash = identityHash(JWT_SECRET, 'google', subject)

    expect(identityHash(JWT_SECRET, 'google', subject)).toBe(hash)
    expect(identityHash(OTHER_SECRET, 'google', subject)).not.toBe(hash)
    expect(identityHash(JWT_SECRET, 'apple', subject)).not.toBe(hash)
    expect(identityHash(JWT_SECRET, 'google', randomUUID())).not.toBe(hash)
  })
})
