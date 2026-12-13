import { randomUUID } from 'node:crypto'
import {
  ACCOUNT_NAME_MAX_LENGTH,
  accountSchema,
  dataExportSchema,
  type Account,
  type DataExport,
} from '@rebomi/api-contract'
import { createDb, eq, inArray, schema, sql, type Db, type SQL } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from './app.js'
import { identityHash } from './auth/deleted-identities.js'
import { signAccessToken } from './auth/tokens.js'
import type { JobQueue } from './jobs.js'
import { EXPORT_BATCH_SIZE, EXPORT_RATE_LIMIT } from './routes/account.js'

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'test-secret-test-secret-test-secret-0123'

const noJobs: JobQueue = {
  enqueueContentProcess: () => Promise.reject(new Error('계정 경로는 잡을 넣지 않는다')),
  enqueueImportProcess: () => Promise.reject(new Error('계정 경로는 잡을 넣지 않는다')),
}

let db: Db
const createdUserIds: string[] = []
/** 이 테스트가 계정에 붙인 제공자 식별자. */
const usedSubjects: string[] = []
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
  // 지운 계정이 남긴 신원 기록 (billing.md BILL-8).
  if (usedSubjects.length > 0) {
    await db.drizzle.delete(schema.deletedIdentities).where(
      inArray(
        schema.deletedIdentities.identityHash,
        usedSubjects.map((subject) => identityHash(JWT_SECRET, 'google', subject)),
      ),
    )
  }
  await db.close()
})

function newApp(): FastifyInstance {
  const app = buildApp({
    db,
    corsOrigins: ['http://localhost:3000'],
    auth: { jwtSecret: JWT_SECRET, verifiers: {}, secureCookies: false },
    jobs: noJobs,
  })
  apps.push(app)
  return app
}

async function newUser(name?: string): Promise<{ id: string; email: string; token: string }> {
  const email = `account-${randomUUID()}@example.com`
  const [user] = await db.drizzle.insert(schema.users).values({ email, name }).returning()
  createdUserIds.push(user!.id)
  return { id: user!.id, email, token: await signAccessToken(JWT_SECRET, user!.id, new Date()) }
}

const auth = (token: string | null) => (token ? { authorization: `Bearer ${token}` } : {})

const getMe = (app: FastifyInstance, token: string | null) =>
  app.inject({ method: 'GET', url: '/me', headers: auth(token) })

const putName = (app: FastifyInstance, token: string | null, payload: unknown) =>
  app.inject({ method: 'PUT', url: '/me/name', payload: payload as object, headers: auth(token) })

type ErrorBody = { error: { code: string; details?: { code: string }[] } }

describe('GET /me — 내 계정 정보 (MY-2, MY-4, MY-5)', () => {
  it('이름이 없으면 null, 이메일, 요금제 이름을 돌려준다', async () => {
    const app = newApp()
    const user = await newUser()

    const res = await getMe(app, user.token)

    expect(res.statusCode).toBe(200)
    const body = res.json<Account>()
    expect(accountSchema.parse(body)).toEqual(body)
    expect(body).toEqual({
      id: user.id,
      email: user.email,
      name: null,
      plan: 'trial',
      locale: null,
      loginProviders: [],
    })
  })

  /** 계정에 로그인 수단을 붙인다. `at` 은 붙은 시각이다. */
  async function attach(userId: string, provider: 'google' | 'apple', at: Date): Promise<string> {
    const subject = `subject-${randomUUID()}`
    await db.drizzle
      .insert(schema.authIdentities)
      .values({ userId, provider, subject, email: `hidden-${subject}@example.com`, createdAt: at })
    return subject
  }

  it.each(['google', 'apple'] as const)(
    '%s 로 로그인한 계정은 로그인 수단이 그것 하나다 (MY-8)',
    async (provider) => {
      const app = newApp()
      const user = await newUser()
      await attach(user.id, provider, new Date('2026-12-01T00:00:00Z'))

      const body = accountSchema.parse((await getMe(app, user.token)).json())

      expect(body.loginProviders).toEqual([provider])
    },
  )

  it('둘 다 붙은 계정은 붙은 순서로 둘 다 돌려준다', async () => {
    const app = newApp()
    const appleFirst = await newUser()
    // 넣은 순서와 붙은 시각을 어긋나게 둔다 — 순서는 붙은 시각을 따른다.
    await attach(appleFirst.id, 'google', new Date('2026-12-02T00:00:00Z'))
    await attach(appleFirst.id, 'apple', new Date('2026-12-01T00:00:00Z'))
    const googleFirst = await newUser()
    await attach(googleFirst.id, 'google', new Date('2026-12-01T00:00:00Z'))
    await attach(googleFirst.id, 'apple', new Date('2026-12-02T00:00:00Z'))

    expect((await getMe(app, appleFirst.token)).json<Account>().loginProviders).toEqual([
      'apple',
      'google',
    ])
    expect((await getMe(app, googleFirst.token)).json<Account>().loginProviders).toEqual([
      'google',
      'apple',
    ])
  })

  it('로그인 수단은 이름뿐이다 — 제공자가 준 식별자와 이메일, 다른 계정의 수단은 없다', async () => {
    const app = newApp()
    const user = await newUser()
    const subject = await attach(user.id, 'google', new Date('2026-12-01T00:00:00Z'))
    const other = await newUser()
    await attach(other.id, 'apple', new Date('2026-11-01T00:00:00Z'))

    const res = await getMe(app, user.token)

    expect(res.json<Account>().loginProviders).toEqual(['google'])
    expect(Object.keys(res.json<Account>()).sort()).toEqual(
      ['email', 'id', 'locale', 'loginProviders', 'name', 'plan'].sort(),
    )
    expect(res.body).not.toContain(subject)
  })

  it('이름과 화면 언어를 고친 응답에도 로그인 수단이 있다', async () => {
    const app = newApp()
    const user = await newUser()
    await attach(user.id, 'apple', new Date('2026-12-01T00:00:00Z'))

    const renamed = await putName(app, user.token, { name: '동진' })
    const localized = await app.inject({
      method: 'PUT',
      url: '/me/locale',
      payload: { locale: 'en' },
      headers: auth(user.token),
    })

    expect(accountSchema.parse(renamed.json()).loginProviders).toEqual(['apple'])
    expect(accountSchema.parse(localized.json()).loginProviders).toEqual(['apple'])
  })

  it('저장된 이름을 돌려준다', async () => {
    const app = newApp()
    const user = await newUser('동진')

    expect((await getMe(app, user.token)).json<Account>().name).toBe('동진')
  })

  it('로그인하지 않으면 401 UNAUTHORIZED', async () => {
    const res = await getMe(newApp(), null)

    expect(res.statusCode).toBe(401)
    expect(res.json<ErrorBody>().error.code).toBe('UNAUTHORIZED')
  })

  it('토큰의 계정이 사라졌으면 401', async () => {
    const app = newApp()
    const user = await newUser()
    await db.drizzle.delete(schema.users).where(eq(schema.users.id, user.id))

    const res = await getMe(app, user.token)

    expect(res.statusCode).toBe(401)
    expect(res.json<ErrorBody>().error.code).toBe('UNAUTHORIZED')
  })
})

describe('GET /me/export — 데이터 내보내기 (ACC-4)', () => {
  const NOW = new Date('2026-12-03T10:20:30.000Z')

  function exportApp(): FastifyInstance {
    const app = buildApp({
      db,
      corsOrigins: ['http://localhost:3000'],
      auth: { jwtSecret: JWT_SECRET, verifiers: {}, secureCookies: false },
      jobs: noJobs,
      now: () => NOW,
    })
    apps.push(app)
    return app
  }

  const getExport = (app: FastifyInstance, token: string | null) =>
    app.inject({ method: 'GET', url: '/me/export', headers: auth(token) })

  async function save(
    userId: string,
    slug: string,
    values: Partial<typeof schema.contents.$inferInsert> = {},
  ): Promise<void> {
    const url = `https://example.com/${slug}`
    await db.drizzle.insert(schema.contents).values({
      userId,
      url,
      normalizedUrl: url,
      domain: 'example.com',
      source: 'web',
      resurfacingIncluded: true,
      ...values,
    })
  }

  it('보관함의 모든 콘텐츠가 저장일이 최근인 것부터 든 JSON 파일을 받는다', async () => {
    const app = exportApp()
    const user = await newUser()
    await save(user.id, 'old', {
      title: '옛 글',
      note: '다시 읽기',
      summary: '한눈에 보기',
      summaryPoints: ['하나', '둘', '셋'],
      summaryStatus: 'done',
      savedAt: new Date('2026-11-01T00:00:00.000Z'),
    })
    await save(user.id, 'new', { savedAt: new Date('2026-12-01T00:00:00.000Z') })

    const res = await getExport(app, user.token)

    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('application/json')
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename="rebomi-export-2026-12-03.json"',
    )
    const body = res.json<DataExport>()
    expect(dataExportSchema.parse(body)).toEqual(body)
    expect(body).toEqual({
      format: 'rebomi-export',
      version: 1,
      exportedAt: NOW.toISOString(),
      contents: [
        {
          url: 'https://example.com/new',
          title: null,
          savedAt: '2026-12-01T00:00:00.000Z',
          note: null,
          summary: null,
          summaryPoints: [],
        },
        {
          url: 'https://example.com/old',
          title: '옛 글',
          savedAt: '2026-11-01T00:00:00.000Z',
          note: '다시 읽기',
          summary: '한눈에 보기',
          summaryPoints: ['하나', '둘', '셋'],
        },
      ],
    })
  })

  it('휴지통의 콘텐츠는 넣지 않는다', async () => {
    const app = exportApp()
    const user = await newUser()
    await save(user.id, 'kept')
    await save(user.id, 'trashed', { archiveState: 'trashed', trashedAt: new Date() })

    const body = (await getExport(app, user.token)).json<DataExport>()

    expect(body.contents.map((item) => item.url)).toEqual(['https://example.com/kept'])
  })

  it('다른 사용자의 데이터가 섞이지 않는다', async () => {
    const app = exportApp()
    const mine = await newUser()
    const other = await newUser()
    await save(mine.id, 'mine')
    await save(other.id, 'theirs', { note: '남의 메모' })

    const body = (await getExport(app, mine.token)).json<DataExport>()

    expect(body.contents.map((item) => item.url)).toEqual(['https://example.com/mine'])
    expect(JSON.stringify(body)).not.toContain('남의 메모')
  })

  it('저장한 것이 없으면 빈 목록이다', async () => {
    const app = exportApp()
    const user = await newUser()

    const res = await getExport(app, user.token)

    expect(res.statusCode).toBe(200)
    expect(res.json<DataExport>().contents).toEqual([])
  })

  it('체험이 끝난 읽기 전용 계정도 받는다', async () => {
    const app = exportApp()
    const user = await newUser()
    await db.drizzle
      .update(schema.users)
      .set({ trialStartedAt: new Date('2026-01-01T00:00:00.000Z') })
      .where(eq(schema.users.id, user.id))
    await save(user.id, 'read_only')

    const res = await getExport(app, user.token)

    expect(res.statusCode).toBe(200)
    expect(res.json<DataExport>().contents).toHaveLength(1)
  })

  it('한 번에 읽는 묶음보다 많아도 빠짐없이, 겹침 없이, 최근 것부터 든다', async () => {
    const app = exportApp()
    const user = await newUser()
    const total = EXPORT_BATCH_SIZE * 2 + 3
    // 저장일이 같은 것이 묶음의 경계에 걸리도록 셋씩 같은 시각에 둔다.
    const base = Date.parse('2026-06-01T00:00:00.000Z')
    await db.drizzle.insert(schema.contents).values(
      Array.from({ length: total }, (_, n) => ({
        userId: user.id,
        url: `https://example.com/many-${n}`,
        normalizedUrl: `https://example.com/many-${n}`,
        domain: 'example.com',
        source: 'web' as const,
        resurfacingIncluded: true,
        savedAt: new Date(base + Math.floor(n / 3) * 60_000),
      })),
    )

    // 같은 밀리초 안에서 마이크로초만 다른 저장일도 건너뛰지 않는다.
    await db.drizzle.execute(
      sql`update contents set saved_at = saved_at + (('x' || substr(md5(id::text), 1, 4))::bit(16)::int % 1000) * interval '1 microsecond' where user_id = ${user.id}`,
    )

    const body = (await getExport(app, user.token)).json<DataExport>()

    expect(body.contents).toHaveLength(total)
    expect(new Set(body.contents.map((item) => item.url)).size).toBe(total)
    const times = body.contents.map((item) => Date.parse(item.savedAt))
    expect(times).toEqual([...times].sort((a, b) => b - a))
  })

  it('받은 응답은 캐시하지 않는다', async () => {
    const res = await getExport(exportApp(), (await newUser()).token)

    expect(res.headers['cache-control']).toBe('no-store')
  })

  it('로그인하지 않으면 401 UNAUTHORIZED', async () => {
    const res = await getExport(exportApp(), null)

    expect(res.statusCode).toBe(401)
    expect(res.json<ErrorBody>().error.code).toBe('UNAUTHORIZED')
  })

  it('한 사용자가 한도를 넘겨 받으면 429 RATE_LIMITED이고, 다른 사용자와 다른 경로는 막히지 않는다', async () => {
    const app = exportApp()
    const busy = await newUser()
    const other = await newUser()
    for (let n = 0; n < EXPORT_RATE_LIMIT.max; n += 1) {
      expect((await getExport(app, busy.token)).statusCode).toBe(200)
    }

    const res = await getExport(app, busy.token)

    expect(res.statusCode).toBe(429)
    expect(res.json<ErrorBody>().error.code).toBe('RATE_LIMITED')
    expect((await getExport(app, other.token)).statusCode).toBe(200)
    expect((await getMe(app, busy.token)).statusCode).toBe(200)
  })

  it('로그인하지 않은 요청은 한도를 넘겨도 401이다', async () => {
    const app = exportApp()
    for (let n = 0; n < EXPORT_RATE_LIMIT.max + 1; n += 1) {
      expect((await getExport(app, null)).statusCode).toBe(401)
    }
  })
})

describe('POST /me/delete — 계정과 데이터 삭제 (ACC-5)', () => {
  const deleteMe = (app: FastifyInstance, token: string | null, payload: unknown) =>
    app.inject({
      method: 'POST',
      url: '/me/delete',
      payload: payload as object,
      headers: auth(token),
    })

  /** 계정에 딸린 것을 한 벌 만든다: 콘텐츠(보관함·휴지통)와 본문, 로그인 신원, 갱신 토큰, 행동 기록. */
  async function fill(userId: string, slug: string): Promise<{ subject: string }> {
    const rows = await db.drizzle
      .insert(schema.contents)
      .values(
        ['kept', 'trashed'].map((name) => ({
          userId,
          url: `https://example.com/${slug}-${name}`,
          normalizedUrl: `https://example.com/${slug}-${name}`,
          domain: 'example.com',
          source: 'web' as const,
          note: '메모',
          summary: '요약',
          resurfacingIncluded: true,
          ...(name === 'trashed'
            ? { archiveState: 'trashed' as const, trashedAt: new Date() }
            : {}),
        })),
      )
      .returning({ id: schema.contents.id })
    await db.drizzle
      .insert(schema.contentBodies)
      .values(rows.map((row) => ({ contentId: row.id, text: '본문' })))
    const subject = randomUUID()
    usedSubjects.push(subject)
    await db.drizzle.insert(schema.authIdentities).values({ userId, provider: 'google', subject })
    await db.drizzle.insert(schema.refreshTokens).values({
      userId,
      tokenHash: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000),
    })
    await db.drizzle.insert(schema.events).values({
      userId,
      type: 'content_saved',
      occurredAt: new Date(),
    })
    return { subject }
  }

  /** 그 계정에 딸린 행의 수. */
  async function leftovers(userId: string): Promise<Record<string, number>> {
    const count = async (table: Parameters<typeof db.drizzle.$count>[0], where: SQL) =>
      db.drizzle.$count(table, where)
    return {
      users: await count(schema.users, eq(schema.users.id, userId)),
      contents: await count(schema.contents, eq(schema.contents.userId, userId)),
      identities: await count(schema.authIdentities, eq(schema.authIdentities.userId, userId)),
      refreshTokens: await count(schema.refreshTokens, eq(schema.refreshTokens.userId, userId)),
      events: await count(schema.events, eq(schema.events.userId, userId)),
    }
  }

  const NOTHING = { users: 0, contents: 0, identities: 0, refreshTokens: 0, events: 0 }

  it('계정을 지우면 콘텐츠(휴지통 포함)·본문·로그인 정보·행동 기록이 DB에 남지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    await fill(user.id, 'gone')
    const contentIds = (
      await db.drizzle
        .select({ id: schema.contents.id })
        .from(schema.contents)
        .where(eq(schema.contents.userId, user.id))
    ).map((row) => row.id)

    const res = await deleteMe(app, user.token, { email: user.email })

    expect(res.statusCode).toBe(204)
    expect(await leftovers(user.id)).toEqual(NOTHING)
    expect(
      await db.drizzle.$count(
        schema.contentBodies,
        inArray(schema.contentBodies.contentId, contentIds),
      ),
    ).toBe(0)
  })

  it('확인 이메일은 앞뒤 공백과 대소문자를 가리지 않는다', async () => {
    const app = newApp()
    const user = await newUser()

    const res = await deleteMe(app, user.token, { email: `  ${user.email.toUpperCase()} ` })

    expect(res.statusCode).toBe(204)
    expect((await leftovers(user.id)).users).toBe(0)
  })

  it('이메일이 다르면 400 ACCOUNT_EMAIL_MISMATCH 이고 아무것도 지워지지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const other = await newUser()
    await fill(user.id, 'mismatch')

    const res = await deleteMe(app, user.token, { email: other.email })

    expect(res.statusCode).toBe(400)
    expect(res.json<ErrorBody>().error.code).toBe('ACCOUNT_EMAIL_MISMATCH')
    expect(await leftovers(user.id)).toEqual({
      users: 1,
      contents: 2,
      identities: 1,
      refreshTokens: 1,
      events: 1,
    })
    expect((await leftovers(other.id)).users).toBe(1)
  })

  it('이메일을 보내지 않으면 400 VALIDATION_FAILED 이고 지워지지 않는다', async () => {
    const app = newApp()
    const user = await newUser()

    const res = await deleteMe(app, user.token, {})

    expect(res.statusCode).toBe(400)
    expect(res.json<ErrorBody>().error.code).toBe('VALIDATION_FAILED')
    expect((await leftovers(user.id)).users).toBe(1)
  })

  it('다른 사용자의 데이터는 그대로다', async () => {
    const app = newApp()
    const user = await newUser()
    const other = await newUser()
    await fill(user.id, 'mine')
    await fill(other.id, 'theirs')

    await deleteMe(app, user.token, { email: user.email })

    expect(await leftovers(other.id)).toEqual({
      users: 1,
      contents: 2,
      identities: 1,
      refreshTokens: 1,
      events: 1,
    })
  })

  it('지운 뒤 그 토큰으로는 계정 정보를 볼 수 없다', async () => {
    const app = newApp()
    const user = await newUser()
    await deleteMe(app, user.token, { email: user.email })

    expect((await getMe(app, user.token)).statusCode).toBe(401)
    expect((await deleteMe(app, user.token, { email: user.email })).statusCode).toBe(401)
  })

  it('LLM 비용 기록은 계정 참조만 비우고 남는다', async () => {
    const app = newApp()
    const user = await newUser()
    const [call] = await db.drizzle
      .insert(schema.llmCalls)
      .values({
        userId: user.id,
        purpose: 'summary',
        model: 'test-model',
        inputTokens: 1,
        outputTokens: 1,
        costMicroUsd: 1,
      })
      .returning({ id: schema.llmCalls.id })

    await deleteMe(app, user.token, { email: user.email })

    const [left] = await db.drizzle
      .select({ userId: schema.llmCalls.userId })
      .from(schema.llmCalls)
      .where(eq(schema.llmCalls.id, call!.id))
    expect(left).toEqual({ userId: null })
    await db.drizzle.delete(schema.llmCalls).where(eq(schema.llmCalls.id, call!.id))
  })

  it('로그인하지 않으면 401 UNAUTHORIZED', async () => {
    const res = await deleteMe(newApp(), null, { email: 'a@example.com' })

    expect(res.statusCode).toBe(401)
    expect(res.json<ErrorBody>().error.code).toBe('UNAUTHORIZED')
  })
})

describe('PUT /me/name — 이름 수정 (MY-3)', () => {
  it('이름을 고치면 다음 조회에 반영된다', async () => {
    const app = newApp()
    const user = await newUser('옛 이름')

    const res = await putName(app, user.token, { name: '새 이름' })

    expect(res.statusCode).toBe(200)
    expect(res.json<Account>()).toEqual({
      id: user.id,
      email: user.email,
      name: '새 이름',
      plan: 'trial',
      locale: null,
      loginProviders: [],
    })
    expect((await getMe(app, user.token)).json<Account>().name).toBe('새 이름')
  })

  it('앞뒤 공백을 떼고 저장한다', async () => {
    const app = newApp()
    const user = await newUser()

    await putName(app, user.token, { name: '  동진  ' })

    expect((await getMe(app, user.token)).json<Account>().name).toBe('동진')
  })

  it('50자는 저장되고 51자는 too_big 으로 거부된다', async () => {
    const app = newApp()
    const user = await newUser('그대로')
    const max = '가'.repeat(ACCOUNT_NAME_MAX_LENGTH)

    expect((await putName(app, user.token, { name: max })).statusCode).toBe(200)

    const res = await putName(app, user.token, { name: `${max}가` })
    expect(res.statusCode).toBe(400)
    const body = res.json<ErrorBody>()
    expect(body.error.code).toBe('VALIDATION_FAILED')
    expect(body.error.details?.[0]?.code).toBe('too_big')
    expect((await getMe(app, user.token)).json<Account>().name).toBe(max)
  })

  it('빈 이름과 공백뿐인 이름은 too_small 로 거부되고 이름은 그대로다', async () => {
    const app = newApp()
    const user = await newUser('그대로')

    for (const name of ['', '   ']) {
      const res = await putName(app, user.token, { name })
      expect(res.statusCode).toBe(400)
      const body = res.json<ErrorBody>()
      expect(body.error.code).toBe('VALIDATION_FAILED')
      expect(body.error.details?.[0]?.code).toBe('too_small')
    }
    expect((await getMe(app, user.token)).json<Account>().name).toBe('그대로')
  })

  it('name 이 없는 요청은 400', async () => {
    const app = newApp()
    const user = await newUser()

    expect((await putName(app, user.token, {})).statusCode).toBe(400)
  })

  it('로그인하지 않으면 401 UNAUTHORIZED', async () => {
    const res = await putName(newApp(), null, { name: '동진' })

    expect(res.statusCode).toBe(401)
    expect(res.json<ErrorBody>().error.code).toBe('UNAUTHORIZED')
  })

  it('다른 사용자의 이름은 바뀌지 않는다 — 대상은 늘 토큰의 사용자다', async () => {
    const app = newApp()
    const me = await newUser('나')
    const other = await newUser('남')

    await putName(app, me.token, { name: '바꾼 나', id: other.id, userId: other.id })

    expect((await getMe(app, other.token)).json<Account>().name).toBe('남')
    expect((await getMe(app, me.token)).json<Account>().name).toBe('바꾼 나')
  })
})

describe('PUT /me/locale — 화면 언어 (SUM-2)', () => {
  const putLocale = (app: FastifyInstance, token: string | null, payload: unknown) =>
    app.inject({
      method: 'PUT',
      url: '/me/locale',
      payload: payload as object,
      headers: auth(token),
    })

  it('알려 준 적이 없으면 null이고, 알리면 저장되어 다음 조회에 나온다', async () => {
    const app = newApp()
    const user = await newUser()
    expect((await getMe(app, user.token)).json<Account>().locale).toBeNull()

    const res = await putLocale(app, user.token, { locale: 'en' })

    expect(res.statusCode).toBe(200)
    expect(accountSchema.parse(res.json()).locale).toBe('en')
    expect((await getMe(app, user.token)).json<Account>().locale).toBe('en')
  })

  it('같은 값을 다시 보내도 되고 다른 값으로 바꿀 수 있다', async () => {
    const app = newApp()
    const user = await newUser()

    await putLocale(app, user.token, { locale: 'ko' })
    expect((await putLocale(app, user.token, { locale: 'ko' })).statusCode).toBe(200)
    expect((await putLocale(app, user.token, { locale: 'en' })).json<Account>().locale).toBe('en')
  })

  it('지원하지 않는 언어는 400 VALIDATION_FAILED이고 바뀌지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    await putLocale(app, user.token, { locale: 'ko' })

    for (const payload of [{ locale: 'ja' }, { locale: '' }, {}]) {
      const res = await putLocale(app, user.token, payload)
      expect(res.statusCode).toBe(400)
      expect(res.json<ErrorBody>().error.code).toBe('VALIDATION_FAILED')
    }
    expect((await getMe(app, user.token)).json<Account>().locale).toBe('ko')
  })

  it('다른 사용자의 언어는 바뀌지 않는다', async () => {
    const app = newApp()
    const mine = await newUser()
    const other = await newUser()

    await putLocale(app, mine.token, { locale: 'en' })

    expect((await getMe(app, other.token)).json<Account>().locale).toBeNull()
  })

  it('로그인하지 않으면 401이다', async () => {
    expect((await putLocale(newApp(), null, { locale: 'ko' })).statusCode).toBe(401)
  })
})
