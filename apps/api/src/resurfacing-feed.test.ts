import { randomUUID } from 'node:crypto'
import {
  contentSchema,
  resurfacingFeedSchema,
  type Content,
  type ResurfacingFeed,
} from '@rebomi/api-contract'
import { and, asc, createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildApp, signAccessToken, type JobQueue } from './index.js'

/*
 * 홈 재노출 피드와 카드 액션 (resurfacing.md RES-4, RES-5). 실제 Postgres를 쓴다.
 *
 * 회차는 워커가 만든다. 여기서는 회차 행을 직접 넣고 피드와 액션만 본다 — 액션이 남긴 값으로
 * 다음 선정이 달라지는 것은 워커 테스트와 e2e가 본다.
 */

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'test-secret-test-secret-test-secret-0123'

const { contents, events, resurfacingRoundItems, resurfacingRounds, users } = schema

const jobs: JobQueue = {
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
    jobs,
  })
  apps.push(app)
  return app
}

async function newUser(): Promise<{ id: string; token: string }> {
  const [user] = await db.drizzle
    .insert(users)
    .values({ email: `feed-${randomUUID()}@example.com` })
    .returning()
  createdUserIds.push(user!.id)
  return { id: user!.id, token: await signAccessToken(JWT_SECRET, user!.id, new Date()) }
}

const auth = (token: string | null) => (token ? { authorization: `Bearer ${token}` } : {})

async function save(app: FastifyInstance, token: string, path: string): Promise<Content> {
  const response = await app.inject({
    method: 'POST',
    url: '/contents',
    payload: { url: `https://example.com/${path}`, source: 'web' },
    headers: auth(token),
  })
  expect(response.statusCode).toBe(201)
  return contentSchema.parse((response.json() as { content: unknown }).content)
}

/** 워커가 만든 것처럼 회차를 넣는다. */
async function newRound(userId: string, date: string, contentIds: string[]): Promise<string> {
  const [round] = await db.drizzle
    .insert(resurfacingRounds)
    .values({ userId, roundDate: date })
    .returning()
  await db.drizzle
    .insert(resurfacingRoundItems)
    .values(contentIds.map((contentId, position) => ({ roundId: round!.id, contentId, position })))
  return round!.id
}

async function feedOf(app: FastifyInstance, token: string): Promise<ResurfacingFeed> {
  const response = await app.inject({
    method: 'GET',
    url: '/resurfacing/feed',
    headers: auth(token),
  })
  expect(response.statusCode).toBe(200)
  return resurfacingFeedSchema.parse(response.json())
}

const act = (app: FastifyInstance, token: string | null, contentId: string, action: string) =>
  app.inject({
    method: 'POST',
    url: `/resurfacing/cards/${contentId}/${action}`,
    headers: auth(token),
  })

async function actOk(
  app: FastifyInstance,
  token: string,
  contentId: string,
  action: string,
): Promise<Content> {
  const response = await act(app, token, contentId, action)
  expect(response.statusCode).toBe(200)
  return contentSchema.parse(response.json())
}

const errorCode = (response: { json(): unknown }): string =>
  (response.json() as { error: { code: string } }).error.code

const rowOf = async (id: string) =>
  (await db.drizzle.select().from(contents).where(eq(contents.id, id)))[0]!

const cardsOf = (roundId: string) =>
  db.drizzle
    .select()
    .from(resurfacingRoundItems)
    .where(eq(resurfacingRoundItems.roundId, roundId))
    .orderBy(asc(resurfacingRoundItems.position))

const eventsOf = (userId: string, type: string) =>
  db.drizzle
    .select()
    .from(events)
    .where(and(eq(events.userId, userId), eq(events.type, type)))

const idsOf = (feed: ResurfacingFeed) => feed.cards.map((card) => card.content.id)

describe('GET /resurfacing/feed — 홈의 재노출 카드 (RES-4)', () => {
  it('회차가 만들어진 적 없으면 round 가 null이고 카드가 없다', async () => {
    const app = newApp()
    const user = await newUser()
    await save(app, user.token, 'no-round')

    expect(await feedOf(app, user.token)).toEqual({ round: null, cards: [] })
  })

  it('가장 최근 회차의 카드가 회차의 순서대로 나온다', async () => {
    const app = newApp()
    const user = await newUser()
    const a = await save(app, user.token, 'a')
    const b = await save(app, user.token, 'b')
    const c = await save(app, user.token, 'c')
    await newRound(user.id, '2026-12-02', [a.id])
    const latest = await newRound(user.id, '2026-12-04', [c.id, b.id])

    const feed = await feedOf(app, user.token)

    expect(feed.round).toMatchObject({ id: latest, date: '2026-12-04', total: 2 })
    expect(idsOf(feed)).toEqual([c.id, b.id])
    expect(feed.cards[0]).toEqual({ content: c, openedAt: null })
  })

  it('다섯 개짜리 회차는 다섯 장이 나온다', async () => {
    const app = newApp()
    const user = await newUser()
    const ids: string[] = []
    for (let i = 0; i < 5; i += 1) ids.push((await save(app, user.token, `five-${i}`)).id)
    await newRound(user.id, '2026-12-04', ids)

    const feed = await feedOf(app, user.token)

    expect(idsOf(feed)).toEqual(ids)
    expect(feed.round?.total).toBe(5)
  })

  it('처리한 카드는 빠지고, 모두 처리하면 회차는 있는데 카드가 없다', async () => {
    const app = newApp()
    const user = await newUser()
    const a = await save(app, user.token, 'done-a')
    const b = await save(app, user.token, 'done-b')
    const c = await save(app, user.token, 'done-c')
    const roundId = await newRound(user.id, '2026-12-04', [a.id, b.id, c.id])

    await actOk(app, user.token, a.id, 'snooze')
    expect(idsOf(await feedOf(app, user.token))).toEqual([b.id, c.id])

    await actOk(app, user.token, b.id, 'stop')
    await actOk(app, user.token, c.id, 'trash')
    const feed = await feedOf(app, user.token)

    expect(feed.cards).toEqual([])
    expect(feed.round).toMatchObject({ id: roundId, total: 3 })
  })

  it('다른 화면에서 삭제하거나 재노출을 중단한 콘텐츠도 피드에서 빠진다', async () => {
    const app = newApp()
    const user = await newUser()
    const kept = await save(app, user.token, 'kept')
    const trashed = await save(app, user.token, 'trashed-elsewhere')
    const stopped = await save(app, user.token, 'stopped-elsewhere')
    await newRound(user.id, '2026-12-04', [kept.id, trashed.id, stopped.id])

    await app.inject({
      method: 'POST',
      url: `/contents/${trashed.id}/trash`,
      headers: auth(user.token),
    })
    await app.inject({
      method: 'PUT',
      url: `/contents/${stopped.id}/resurfacing`,
      payload: { included: false },
      headers: auth(user.token),
    })

    expect(idsOf(await feedOf(app, user.token))).toEqual([kept.id])
  })

  it('다른 사용자의 회차는 보이지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const other = await newUser()
    const theirs = await save(app, other.token, 'theirs')
    await newRound(other.id, '2026-12-04', [theirs.id])

    expect(await feedOf(app, user.token)).toEqual({ round: null, cards: [] })
  })

  it('로그인하지 않으면 401이다', async () => {
    const response = await newApp().inject({ method: 'GET', url: '/resurfacing/feed' })

    expect(response.statusCode).toBe(401)
  })
})

describe('POST /resurfacing/cards/:contentId/:action — 카드 액션 (RES-5)', () => {
  async function oneCard(path: string) {
    const app = newApp()
    const user = await newUser()
    const content = await save(app, user.token, path)
    const roundId = await newRound(user.id, '2026-12-04', [content.id])
    return { app, user, content, roundId }
  }

  it('원문 열기: 연 시각이 남고 카드는 피드에 남으며 재노출 대상에서 빠지지 않는다', async () => {
    const { app, user, content, roundId } = await oneCard('open')
    const before = Date.now()

    const result = await actOk(app, user.token, content.id, 'open')

    // 콘텐츠의 어느 축도 바뀌지 않는다 — 풀에 그대로 있다.
    expect(result).toEqual(content)
    const row = await rowOf(content.id)
    expect(row.resurfacingChoice).toBeNull()
    expect(row.resurfacingIncluded).toBe(true)
    expect(row.archiveState).toBe('saved')
    expect(row.resurfacingSnoozedAt).toBeNull()
    expect(row.resurfacingConfirmedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000)

    const feed = await feedOf(app, user.token)
    expect(idsOf(feed)).toEqual([content.id])
    expect(feed.cards[0]!.openedAt).not.toBeNull()
    const [card] = await cardsOf(roundId)
    expect(card).toMatchObject({ handledAt: null, handledAction: null })
    expect(await eventsOf(user.id, 'resurfacing_original_opened')).toHaveLength(1)
  })

  it('원문을 여러 번 열면 처음 연 시각이 남고 열 때마다 기록된다', async () => {
    const { app, user, content, roundId } = await oneCard('open-twice')

    await actOk(app, user.token, content.id, 'open')
    const [first] = await cardsOf(roundId)
    await actOk(app, user.token, content.id, 'open')
    const [second] = await cardsOf(roundId)

    expect(second!.openedAt!.toISOString()).toBe(first!.openedAt!.toISOString())
    expect(await eventsOf(user.id, 'resurfacing_original_opened')).toHaveLength(2)
  })

  it('자세히 보기: 확인만 적고 카드는 남는다', async () => {
    const { app, user, content, roundId } = await oneCard('view')

    expect(await actOk(app, user.token, content.id, 'view')).toEqual(content)

    expect((await rowOf(content.id)).resurfacingConfirmedAt).not.toBeNull()
    const [card] = await cardsOf(roundId)
    expect(card).toMatchObject({ openedAt: null, handledAt: null })
    expect(idsOf(await feedOf(app, user.token))).toEqual([content.id])
  })

  it('나중에 다시 보기: 누른 시각이 남고 카드가 빠지며 콘텐츠는 보관함에 그대로다', async () => {
    const { app, user, content, roundId } = await oneCard('snooze')
    const before = Date.now()

    const result = await actOk(app, user.token, content.id, 'snooze')

    expect(result).toEqual(content)
    const row = await rowOf(content.id)
    expect(row.resurfacingSnoozedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000)
    expect(row.resurfacingChoice).toBeNull()
    expect(row.archiveState).toBe('saved')
    const [card] = await cardsOf(roundId)
    expect(card!.handledAction).toBe('snoozed')
    expect((await feedOf(app, user.token)).cards).toEqual([])
    expect(await eventsOf(user.id, 'resurfacing_snoozed')).toHaveLength(1)
  })

  it('재노출 중단: 재노출 포함 여부가 꺼지고 카드가 빠진다', async () => {
    const { app, user, content, roundId } = await oneCard('stop')

    const result = await actOk(app, user.token, content.id, 'stop')

    expect(result).toEqual({ ...content, resurfacingIncluded: false })
    expect((await rowOf(content.id)).resurfacingChoice).toBe('stopped')
    const [card] = await cardsOf(roundId)
    expect(card!.handledAction).toBe('stopped')
    expect((await feedOf(app, user.token)).cards).toEqual([])
    expect(await eventsOf(user.id, 'resurfacing_stopped')).toHaveLength(1)
  })

  it('삭제하기: 휴지통으로 가고 카드가 빠진다', async () => {
    const { app, user, content, roundId } = await oneCard('trash')

    const result = await actOk(app, user.token, content.id, 'trash')

    expect(result).toMatchObject({ id: content.id, archiveState: 'trashed' })
    const [card] = await cardsOf(roundId)
    expect(card!.handledAction).toBe('trashed')
    expect((await feedOf(app, user.token)).cards).toEqual([])
    const recorded = await eventsOf(user.id, 'content_trashed')
    expect(recorded).toHaveLength(1)
    expect(recorded[0]!.properties).toEqual({ bulk: false, fromResurfacing: true })

    // 휴지통 목록에 있다.
    const list = await app.inject({
      method: 'GET',
      url: '/contents?archiveState=trashed',
      headers: auth(user.token),
    })
    expect((list.json() as { items: { id: string }[] }).items.map((item) => item.id)).toEqual([
      content.id,
    ])
  })

  it('처리한 카드에 다시 보내면 바꾸지 않고 지금의 콘텐츠를 준다 — 기록도 한 번이다', async () => {
    const { app, user, content, roundId } = await oneCard('repeat')

    await actOk(app, user.token, content.id, 'snooze')
    const snoozedAt = (await rowOf(content.id)).resurfacingSnoozedAt
    const again = await actOk(app, user.token, content.id, 'snooze')
    const other = await actOk(app, user.token, content.id, 'trash')

    expect(again).toEqual(content)
    // 이미 처리한 카드라 삭제되지 않는다.
    expect(other.archiveState).toBe('saved')
    expect((await rowOf(content.id)).resurfacingSnoozedAt).toEqual(snoozedAt)
    const [card] = await cardsOf(roundId)
    expect(card!.handledAction).toBe('snoozed')
    expect(await eventsOf(user.id, 'resurfacing_snoozed')).toHaveLength(1)
    expect(await eventsOf(user.id, 'content_trashed')).toHaveLength(0)
  })

  it('여러 회차에 들어간 콘텐츠는 가장 최근 회차의 카드가 대상이다', async () => {
    const app = newApp()
    const user = await newUser()
    const content = await save(app, user.token, 'two-rounds')
    const older = await newRound(user.id, '2026-11-01', [content.id])
    const latest = await newRound(user.id, '2026-12-04', [content.id])

    await actOk(app, user.token, content.id, 'snooze')

    expect((await cardsOf(older))[0]!.handledAt).toBeNull()
    expect((await cardsOf(latest))[0]!.handledAction).toBe('snoozed')
  })

  it('회차에 들어간 적 없는 콘텐츠, 남의 카드, 없는 것, 모르는 액션은 404이고 바뀌지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const other = await newUser()
    const notInRound = await save(app, user.token, 'not-in-round')
    const inRound = await save(app, user.token, 'in-round')
    await newRound(user.id, '2026-12-04', [inRound.id])
    const theirs = await save(app, other.token, 'their-card')
    const theirRound = await newRound(other.id, '2026-12-04', [theirs.id])

    const cases: [string, string][] = [
      [notInRound.id, 'trash'],
      [theirs.id, 'trash'],
      [randomUUID(), 'snooze'],
      ['not-a-uuid', 'snooze'],
      [inRound.id, 'archive'],
    ]
    for (const [id, action] of cases) {
      const response = await act(app, user.token, id, action)
      expect(response.statusCode).toBe(404)
      expect(errorCode(response)).toBe('NOT_FOUND')
    }

    expect((await rowOf(notInRound.id)).archiveState).toBe('saved')
    expect((await rowOf(theirs.id)).archiveState).toBe('saved')
    expect((await cardsOf(theirRound))[0]!.handledAt).toBeNull()
    expect(idsOf(await feedOf(app, user.token))).toEqual([inRound.id])
  })

  it('로그인하지 않으면 401이다', async () => {
    const { app, content } = await oneCard('anonymous')

    expect((await act(app, null, content.id, 'snooze')).statusCode).toBe(401)
  })
})
