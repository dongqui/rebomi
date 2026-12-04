import { randomUUID } from 'node:crypto'
import { EVENT_TYPES, type EventType } from '@rebomi/core'
import { asc, createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from './app.js'
import { signAccessToken } from './auth/tokens.js'
import { countReuse, purgeExpiredEvents, recordEvents } from './events.js'
import type { JobQueue } from './jobs.js'

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'test-secret-test-secret-test-secret-0123'

const { events, contents, users } = schema

/** 잡은 이 테스트의 관심이 아니다. 넣은 것으로 친다. */
const noJobs: JobQueue = {
  enqueueContentProcess: () => Promise.resolve(),
  enqueueImportProcess: () => Promise.resolve(),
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
    await db.drizzle.delete(users).where(inArray(users.id, createdUserIds))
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

async function newUser(): Promise<{ id: string; token: string }> {
  const [user] = await db.drizzle
    .insert(users)
    .values({ email: `events-${randomUUID()}@example.com` })
    .returning()
  createdUserIds.push(user!.id)
  return { id: user!.id, token: await signAccessToken(JWT_SECRET, user!.id, new Date()) }
}

const call = (
  app: FastifyInstance,
  token: string | null,
  method: 'POST' | 'DELETE',
  url: string,
  payload?: unknown,
) =>
  app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload: payload as object }),
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })

async function saveUrl(app: FastifyInstance, token: string, path: string, extra: object = {}) {
  const response = await call(app, token, 'POST', '/contents', {
    url: `https://example.com/${path}`,
    source: 'web',
    ...extra,
  })
  return (response.json() as { content: { id: string } }).content.id
}

/** 그 사용자의 이벤트를 남은 순서대로. */
async function eventsOf(userId: string) {
  const rows = await db.drizzle
    .select()
    .from(events)
    .where(eq(events.userId, userId))
    .orderBy(asc(events.occurredAt), asc(events.type))
  return rows.map(({ type, contentId, properties }) => ({ type, contentId, properties }))
}

const typesOf = async (userId: string) => (await eventsOf(userId)).map((event) => event.type)

describe('저장의 계측 (capture.md §6)', () => {
  it('새로 저장하면 시도와 완료가 남고, 완료에는 결과와 추출 수준이 있다', async () => {
    const app = newApp()
    const user = await newUser()

    const id = await saveUrl(app, user.token, 'new', { source: 'extension', body: '본문이다' })

    expect(await eventsOf(user.id)).toEqual([
      { type: 'save_attempted', contentId: null, properties: { source: 'extension' } },
      {
        type: 'save_completed',
        contentId: id,
        properties: { status: 'created', source: 'extension', extractionLevel: 'full' },
      },
    ])
  })

  it('이미 저장한 URL과 휴지통에서 되살린 저장도 결과가 구분돼 남는다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await saveUrl(app, user.token, 'again')

    await saveUrl(app, user.token, 'again')
    await call(app, user.token, 'POST', `/contents/${id}/trash`)
    await saveUrl(app, user.token, 'again')

    const completed = (await eventsOf(user.id)).filter((e) => e.type === 'save_completed')
    expect(completed.map((e) => e.properties.status).sort()).toEqual(
      ['created', 'duplicate', 'restored'].sort(),
    )
    expect(completed.every((e) => e.contentId === id)).toBe(true)
    expect(completed.every((e) => e.properties.extractionLevel === 'metadata_only')).toBe(true)
  })

  it('거부된 저장은 시도만 남고 완료는 남지 않는다', async () => {
    const app = newApp()
    const user = await newUser()

    const notHttp = await call(app, user.token, 'POST', '/contents', {
      url: 'ftp://example.com/x',
      source: 'web',
    })
    const malformed = await call(app, user.token, 'POST', '/contents', { source: 'nope' })

    expect(notHttp.statusCode).toBe(400)
    expect(malformed.statusCode).toBe(400)
    expect(await eventsOf(user.id)).toEqual([
      { type: 'save_attempted', contentId: null, properties: { source: 'web' } },
      { type: 'save_attempted', contentId: null, properties: { source: null } },
    ])
  })

  it('로그인하지 않은 저장 요청은 처리 전에 거부된다 — 남길 사용자가 없다', async () => {
    const app = newApp()

    const response = await call(app, null, 'POST', '/contents', {
      url: 'https://example.com/x',
      source: 'web',
    })

    // 기록은 사용자에 묶인다(`user_id` 는 비울 수 없다). 인증에서 끝나면 기록할 것이 없다.
    expect(response.statusCode).toBe(401)
  })

  it('주소·제목·본문은 기록에 남지 않는다', async () => {
    const app = newApp()
    const user = await newUser()

    await saveUrl(app, user.token, 'secret-path-zzz', { title: '비밀제목', body: '비밀본문' })

    const dump = JSON.stringify(await eventsOf(user.id))
    for (const text of ['secret-path-zzz', '비밀제목', '비밀본문']) {
      expect(dump).not.toContain(text)
    }
  })
})

describe('검색의 계측 (search.md §6)', () => {
  it('검색을 실행하면 결과 수가 남고 검색어 원문은 남지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    await saveUrl(app, user.token, 'a', { title: '재노출과 망각곡선' })
    await saveUrl(app, user.token, 'b', { title: '재노출 설계' })

    const response = await call(app, user.token, 'POST', '/search', { query: '재노출  설계' })

    expect(response.statusCode).toBe(200)
    const [executed] = (await eventsOf(user.id)).filter((e) => e.type === 'search_executed')
    expect(executed).toEqual({
      type: 'search_executed',
      contentId: null,
      properties: {
        resultCount: 1,
        hasMore: false,
        offset: 0,
        termCount: 2,
        queryLength: 7,
        mode: 'keyword',
      },
    })
    expect(JSON.stringify(executed)).not.toContain('재노출')
  })

  it('결과가 없는 검색도 결과 수 0으로 남는다', async () => {
    const app = newApp()
    const user = await newUser()

    await call(app, user.token, 'POST', '/search', { query: '없는말' })

    const [executed] = await eventsOf(user.id)
    expect(executed?.properties.resultCount).toBe(0)
  })

  describe('POST /events — 결과에서 원문 열기', () => {
    it('내 콘텐츠와 순위를 남기고 204다', async () => {
      const app = newApp()
      const user = await newUser()
      const id = await saveUrl(app, user.token, 'opened')

      const response = await call(app, user.token, 'POST', '/events', {
        type: 'search_result_opened',
        contentId: id,
        position: 3,
      })

      expect(response.statusCode).toBe(204)
      expect((await eventsOf(user.id)).at(-1)).toEqual({
        type: 'search_result_opened',
        contentId: id,
        properties: { position: 3 },
      })
    })

    it('남의 콘텐츠와 없는 콘텐츠는 404이고 남지 않는다', async () => {
      const app = newApp()
      const me = await newUser()
      const other = await newUser()
      const theirs = await saveUrl(app, other.token, 'theirs')

      for (const contentId of [theirs, randomUUID()]) {
        const response = await call(app, me.token, 'POST', '/events', {
          type: 'search_result_opened',
          contentId,
          position: 1,
        })
        expect(response.statusCode).toBe(404)
      }
      expect(await eventsOf(me.id)).toEqual([])
    })

    it('모르는 종류와 서버가 스스로 남기는 종류는 400이다', async () => {
      const app = newApp()
      const user = await newUser()
      const id = await saveUrl(app, user.token, 'forged')

      for (const type of ['unknown', 'save_completed', 'content_trashed']) {
        const response = await call(app, user.token, 'POST', '/events', {
          type,
          contentId: id,
          position: 1,
        })
        expect(response.statusCode).toBe(400)
      }
      expect(await typesOf(user.id)).toEqual(['save_attempted', 'save_completed'])
    })

    it('정리 화면에 들어온 것은 콘텐츠 없이 남는다 (library.md §6)', async () => {
      const app = newApp()
      const user = await newUser()

      const response = await call(app, user.token, 'POST', '/events', { type: 'tidy_viewed' })

      expect(response.statusCode).toBe(204)
      expect(await eventsOf(user.id)).toEqual([
        { type: 'tidy_viewed', contentId: null, properties: {} },
      ])
    })

    it('로그인하지 않으면 401이다', async () => {
      const response = await call(newApp(), null, 'POST', '/events', {
        type: 'search_result_opened',
        contentId: randomUUID(),
        position: 1,
      })
      expect(response.statusCode).toBe(401)
    })
  })
})

describe('삭제의 계측 (library.md §6)', () => {
  const only = async (userId: string, ...types: EventType[]) =>
    (await eventsOf(userId)).filter((e) => (types as string[]).includes(e.type))

  it('삭제하면 한 번 남고, 이미 휴지통인 것을 다시 삭제해도 더 남지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await saveUrl(app, user.token, 'trash-me')

    await call(app, user.token, 'POST', `/contents/${id}/trash`)
    await call(app, user.token, 'POST', `/contents/${id}/trash`)

    expect(await only(user.id, EVENT_TYPES.CONTENT_TRASHED)).toEqual([
      { type: 'content_trashed', contentId: id, properties: { bulk: false } },
    ])
  })

  it('복구는 삭제로 남지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await saveUrl(app, user.token, 'restore-me')

    await call(app, user.token, 'POST', `/contents/${id}/trash`)
    await call(app, user.token, 'POST', `/contents/${id}/restore`)

    expect(await only(user.id, EVENT_TYPES.CONTENT_TRASHED)).toHaveLength(1)
  })

  it('일괄 삭제는 이번에 휴지통으로 간 콘텐츠마다 남는다', async () => {
    const app = newApp()
    const user = await newUser()
    const a = await saveUrl(app, user.token, 'bulk-a')
    const b = await saveUrl(app, user.token, 'bulk-b')
    const already = await saveUrl(app, user.token, 'bulk-already')
    await call(app, user.token, 'POST', `/contents/${already}/trash`)

    await call(app, user.token, 'POST', '/contents/bulk-trash', {
      ids: [a, b, already, randomUUID()],
    })

    const bulk = (await only(user.id, EVENT_TYPES.CONTENT_TRASHED)).filter(
      (e) => e.properties.bulk === true,
    )
    expect(bulk.map((e) => e.contentId).sort()).toEqual([a, b].sort())
  })

  it('완전히 지우기와 휴지통 비우기는 콘텐츠마다 남고, 콘텐츠가 사라져도 기록은 남는다', async () => {
    const app = newApp()
    const user = await newUser()
    const one = await saveUrl(app, user.token, 'gone-one')
    const two = await saveUrl(app, user.token, 'gone-two')
    const three = await saveUrl(app, user.token, 'gone-three')
    for (const id of [one, two, three]) await call(app, user.token, 'POST', `/contents/${id}/trash`)

    await call(app, user.token, 'DELETE', `/contents/${one}`)
    await call(app, user.token, 'DELETE', '/contents/trash')

    const deleted = await only(user.id, EVENT_TYPES.CONTENT_DELETED)
    expect(deleted.find((e) => e.contentId === one)?.properties).toEqual({ emptiedTrash: false })
    expect(
      deleted
        .filter((e) => e.properties.emptiedTrash === true)
        .map((e) => e.contentId)
        .sort(),
    ).toEqual([two, three].sort())
    expect(await db.drizzle.$count(contents, eq(contents.userId, user.id))).toBe(0)
  })

  it('휴지통에 없는 것을 완전히 지우려다 거부되면 남지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await saveUrl(app, user.token, 'not-in-trash')

    const response = await call(app, user.token, 'DELETE', `/contents/${id}`)

    expect(response.statusCode).toBe(409)
    expect(await only(user.id, EVENT_TYPES.CONTENT_DELETED)).toEqual([])
  })
})

describe('recordEvents', () => {
  it('남기지 못해도 던지지 않고 로그로 알린다', async () => {
    const warnings: unknown[] = []

    await recordEvents(
      db,
      // 없는 사용자 — 참조 제약으로 실패한다.
      [{ userId: randomUUID(), type: EVENT_TYPES.SAVE_ATTEMPTED }],
      { warn: (context) => warnings.push(context) },
    )

    expect(warnings).toHaveLength(1)
  })

  it('계정을 지우면 그 계정의 기록도 지워진다', async () => {
    const [user] = await db.drizzle
      .insert(users)
      .values({ email: `events-gone-${randomUUID()}@example.com` })
      .returning()
    await recordEvents(db, [{ userId: user!.id, type: EVENT_TYPES.SAVE_ATTEMPTED }])
    expect(await db.drizzle.$count(events, eq(events.userId, user!.id))).toBe(1)

    await db.drizzle.delete(users).where(eq(users.id, user!.id))

    expect(await db.drizzle.$count(events, eq(events.userId, user!.id))).toBe(0)
  })
})

describe('재활용 집계 (product.md §8) — 사용자·콘텐츠·주 단위 1건', () => {
  // 다른 테스트의 기록과 섞이지 않는 먼 과거의 주들. 2020-06-01은 월요일이다.
  const WEEK1 = { from: new Date('2020-06-01T00:00:00Z'), to: new Date('2020-06-08T00:00:00Z') }
  const TWO_WEEKS = { from: WEEK1.from, to: new Date('2020-06-15T00:00:00Z') }

  async function act(userId: string, contentId: string | null, type: EventType, at: string) {
    await db.drizzle.insert(events).values({ userId, contentId, type, occurredAt: new Date(at) })
  }

  /** 이 테스트가 만든 것만 세도록, 시작 전의 수를 뺀다. */
  async function counter(range: { from: Date; to: Date }) {
    const before = await countReuse(db, range)
    return async () => (await countReuse(db, range)) - before
  }

  it('한 사용자가 한 콘텐츠에 한 주 동안 여러 번, 여러 종류의 행동을 해도 1건이다', async () => {
    const user = await newUser()
    const content = randomUUID()
    const added = await counter(WEEK1)

    await act(user.id, content, EVENT_TYPES.SEARCH_RESULT_OPENED, '2020-06-01T00:00:00Z')
    await act(user.id, content, EVENT_TYPES.SEARCH_RESULT_OPENED, '2020-06-03T10:00:00Z')
    await act(user.id, content, EVENT_TYPES.RESURFACING_ORIGINAL_OPENED, '2020-06-05T10:00:00Z')
    await act(user.id, content, EVENT_TYPES.RESURFACING_SNOOZED, '2020-06-07T23:59:59Z')

    expect(await added()).toBe(1)
    // 행동은 합치지 않고 모두 남아 있다.
    expect(await db.drizzle.$count(events, eq(events.userId, user.id))).toBe(4)
  })

  it('콘텐츠가 다르거나 사용자가 다르거나 주가 다르면 따로 센다', async () => {
    const me = await newUser()
    const other = await newUser()
    const content = randomUUID()
    const added = await counter(TWO_WEEKS)

    await act(me.id, content, EVENT_TYPES.SEARCH_RESULT_OPENED, '2020-06-02T10:00:00Z')
    await act(me.id, randomUUID(), EVENT_TYPES.SEARCH_RESULT_OPENED, '2020-06-02T10:00:00Z')
    await act(other.id, content, EVENT_TYPES.SEARCH_RESULT_OPENED, '2020-06-02T10:00:00Z')
    await act(me.id, content, EVENT_TYPES.SEARCH_RESULT_OPENED, '2020-06-08T00:00:00Z')

    expect(await added()).toBe(4)
  })

  it('삭제·저장·검색 실행은 재활용이 아니다', async () => {
    const user = await newUser()
    const content = randomUUID()
    const added = await counter(WEEK1)

    await act(user.id, content, EVENT_TYPES.CONTENT_TRASHED, '2020-06-02T10:00:00Z')
    await act(user.id, content, EVENT_TYPES.CONTENT_DELETED, '2020-06-02T10:00:00Z')
    await act(user.id, content, EVENT_TYPES.SAVE_COMPLETED, '2020-06-02T10:00:00Z')
    await act(user.id, null, EVENT_TYPES.SEARCH_EXECUTED, '2020-06-02T10:00:00Z')

    expect(await added()).toBe(0)
  })

  it('기간의 시작은 포함하고 끝은 포함하지 않는다', async () => {
    const user = await newUser()
    const added = await counter(WEEK1)

    await act(user.id, randomUUID(), EVENT_TYPES.SEARCH_RESULT_OPENED, '2020-05-31T23:59:59Z')
    await act(user.id, randomUUID(), EVENT_TYPES.SEARCH_RESULT_OPENED, '2020-06-01T00:00:00Z')
    await act(user.id, randomUUID(), EVENT_TYPES.SEARCH_RESULT_OPENED, '2020-06-08T00:00:00Z')

    expect(await added()).toBe(1)
  })
})

describe('보관 기간 (1년)', () => {
  it('1년이 지난 기록만 지운다', async () => {
    const user = await newUser()
    // 다른 테스트의 기록을 건드리지 않도록 "지금"을 먼 과거로 둔다.
    const now = new Date('2019-06-01T00:00:00Z')
    const at = (iso: string) => ({
      userId: user.id,
      type: EVENT_TYPES.SAVE_ATTEMPTED,
      occurredAt: new Date(iso),
    })
    await db.drizzle
      .insert(events)
      .values([at('2018-05-31T00:00:00Z'), at('2018-06-01T00:00:00Z'), at('2019-05-01T00:00:00Z')])

    expect(await purgeExpiredEvents(db, now)).toBe(1)

    const left = await db.drizzle.select().from(events).where(eq(events.userId, user.id))
    expect(left.map((row) => row.occurredAt.toISOString()).sort()).toEqual([
      '2018-06-01T00:00:00.000Z',
      '2019-05-01T00:00:00.000Z',
    ])
  })
})
