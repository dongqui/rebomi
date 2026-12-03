import { randomUUID } from 'node:crypto'
import {
  ACCOUNT_NAME_MAX_LENGTH,
  accountSchema,
  dataExportSchema,
  type Account,
  type DataExport,
} from '@rebomi/api-contract'
import { createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from './app.js'
import { signAccessToken } from './auth/tokens.js'
import type { JobQueue } from './jobs.js'

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'test-secret-test-secret-test-secret-0123'

const noJobs: JobQueue = {
  enqueueContentProcess: () => Promise.reject(new Error('계정 경로는 잡을 넣지 않는다')),
  enqueueImportProcess: () => Promise.reject(new Error('계정 경로는 잡을 넣지 않는다')),
}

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
    })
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

  it('체험이 끝난 무료 사용자도 받는다', async () => {
    const app = exportApp()
    const user = await newUser()
    await db.drizzle
      .update(schema.users)
      .set({ trialStartedAt: new Date('2026-01-01T00:00:00.000Z') })
      .where(eq(schema.users.id, user.id))
    await save(user.id, 'free')

    const res = await getExport(app, user.token)

    expect(res.statusCode).toBe(200)
    expect(res.json<DataExport>().contents).toHaveLength(1)
  })

  it('로그인하지 않으면 401 UNAUTHORIZED', async () => {
    const res = await getExport(exportApp(), null)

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
