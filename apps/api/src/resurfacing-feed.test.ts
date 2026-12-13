import { randomUUID } from 'node:crypto'
import {
  contentSchema,
  resurfacingCardSchema,
  resurfacingFeedSchema,
  type Content,
  type ResurfacingCard,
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

const { contents, events, resurfacingFolders, resurfacingRoundItems, resurfacingRounds, users } =
  schema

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

describe('DELETE /resurfacing/cards/:contentId/action — 카드 처리 되돌리기 (RES-5, #206)', () => {
  const undo = (app: FastifyInstance, token: string | null, contentId: string) =>
    app.inject({
      method: 'DELETE',
      url: `/resurfacing/cards/${contentId}/action`,
      headers: auth(token),
    })

  async function undoOk(
    app: FastifyInstance,
    token: string,
    contentId: string,
  ): Promise<ResurfacingCard> {
    const response = await undo(app, token, contentId)
    expect(response.statusCode).toBe(200)
    return resurfacingCardSchema.parse(response.json())
  }

  async function oneCard(path: string) {
    const app = newApp()
    const user = await newUser()
    const content = await save(app, user.token, path)
    const roundId = await newRound(user.id, '2026-12-04', [content.id])
    return { app, user, content, roundId }
  }

  const UNHANDLED = {
    handledAt: null,
    handledAction: null,
    prevSnoozedAt: null,
    prevChoice: null,
    prevIncluded: null,
  }

  const setResurfacing = (app: FastifyInstance, token: string, id: string, included: boolean) =>
    app.inject({
      method: 'PUT',
      url: `/contents/${id}/resurfacing`,
      payload: { included },
      headers: auth(token),
    })

  it('나중에 다시 보기를 되돌리면 카드가 처리 전 상태로 피드에 다시 나온다', async () => {
    const app = newApp()
    const user = await newUser()
    const a = await save(app, user.token, 'undo-snooze-a')
    const b = await save(app, user.token, 'undo-snooze-b')
    const roundId = await newRound(user.id, '2026-12-04', [a.id, b.id])
    const before = await feedOf(app, user.token)

    await actOk(app, user.token, a.id, 'snooze')
    expect(idsOf(await feedOf(app, user.token))).toEqual([b.id])
    const card = await undoOk(app, user.token, a.id)

    expect(card).toEqual({ content: a, openedAt: null })
    // 피드가 처리하기 전과 같다 — 자리도 그대로다.
    expect(await feedOf(app, user.token)).toEqual(before)
    expect((await rowOf(a.id)).resurfacingSnoozedAt).toBeNull()
    expect((await cardsOf(roundId))[0]).toMatchObject(UNHANDLED)
  })

  it('전에 눌러 둔 "나중에"가 있으면 그 날짜로 돌아간다', async () => {
    const { app, user, content } = await oneCard('undo-snooze-earlier')
    const earlier = new Date('2026-11-20T00:00:00.000Z')
    await db.drizzle
      .update(contents)
      .set({ resurfacingSnoozedAt: earlier })
      .where(eq(contents.id, content.id))

    await actOk(app, user.token, content.id, 'snooze')
    expect((await rowOf(content.id)).resurfacingSnoozedAt).not.toEqual(earlier)
    await undoOk(app, user.token, content.id)

    expect((await rowOf(content.id)).resurfacingSnoozedAt).toEqual(earlier)
  })

  it('원문을 연 카드는 연 시각을 그대로 갖고 돌아온다', async () => {
    const { app, user, content } = await oneCard('undo-opened')
    await actOk(app, user.token, content.id, 'open')
    const [opened] = (await feedOf(app, user.token)).cards

    await actOk(app, user.token, content.id, 'snooze')
    const card = await undoOk(app, user.token, content.id)

    expect(card).toEqual(opened)
    expect(card.openedAt).not.toBeNull()
  })

  it('재노출 중단을 되돌리면 카드가 다시 나오고 재노출 포함 여부가 처리 전 값이다', async () => {
    const { app, user, content, roundId } = await oneCard('undo-stop')

    const stopped = await actOk(app, user.token, content.id, 'stop')
    expect(stopped.resurfacingIncluded).toBe(false)
    const card = await undoOk(app, user.token, content.id)

    expect(card).toEqual({ content, openedAt: null })
    expect(card.content.resurfacingIncluded).toBe(true)
    const row = await rowOf(content.id)
    expect(row.resurfacingChoice).toBeNull()
    expect(row.resurfacingIncluded).toBe(true)
    expect(idsOf(await feedOf(app, user.token))).toEqual([content.id])
    expect((await cardsOf(roundId))[0]).toMatchObject(UNHANDLED)
  })

  it('직접 포함시켜 둔 콘텐츠의 중단을 되돌리면 "포함"으로 돌아간다', async () => {
    const { app, user, content } = await oneCard('undo-stop-included')
    await setResurfacing(app, user.token, content.id, true)

    await actOk(app, user.token, content.id, 'stop')
    await undoOk(app, user.token, content.id)

    const row = await rowOf(content.id)
    expect(row.resurfacingChoice).toBe('included')
    expect(row.resurfacingIncluded).toBe(true)
  })

  it('처리한 뒤에 사용자가 따로 바꾼 값은 건드리지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const stopped = await save(app, user.token, 'undo-changed-stop')
    const snoozed = await save(app, user.token, 'undo-changed-snooze')
    await newRound(user.id, '2026-12-04', [stopped.id, snoozed.id])

    // 중단한 뒤 다른 화면에서 다시 포함시켰다.
    await actOk(app, user.token, stopped.id, 'stop')
    await setResurfacing(app, user.token, stopped.id, true)
    // "나중에"를 누른 뒤 다시 볼 날이 따로 바뀌었다.
    await actOk(app, user.token, snoozed.id, 'snooze')
    const later = new Date('2027-01-01T00:00:00.000Z')
    await db.drizzle
      .update(contents)
      .set({ resurfacingSnoozedAt: later })
      .where(eq(contents.id, snoozed.id))

    await undoOk(app, user.token, stopped.id)
    await undoOk(app, user.token, snoozed.id)

    expect(await rowOf(stopped.id)).toMatchObject({
      resurfacingChoice: 'included',
      resurfacingIncluded: true,
    })
    expect((await rowOf(snoozed.id)).resurfacingSnoozedAt).toEqual(later)
    // 카드는 둘 다 돌아온다.
    expect(idsOf(await feedOf(app, user.token))).toEqual([stopped.id, snoozed.id])
  })

  it('삭제로 처리한 카드: 휴지통에 있는 동안은 구분되는 오류이고, 복구한 뒤에는 피드에 돌아온다', async () => {
    const { app, user, content, roundId } = await oneCard('undo-trash')
    await actOk(app, user.token, content.id, 'trash')

    const refused = await undo(app, user.token, content.id)

    expect(refused.statusCode).toBe(409)
    expect(errorCode(refused)).toBe('RESURFACING_CARD_IN_TRASH')
    expect((await cardsOf(roundId))[0]!.handledAction).toBe('trashed')

    // 복구만으로는 카드가 돌아오지 않는다.
    const restored = await app.inject({
      method: 'POST',
      url: `/contents/${content.id}/restore`,
      headers: auth(user.token),
    })
    expect(restored.statusCode).toBe(200)
    expect((await feedOf(app, user.token)).cards).toEqual([])

    const card = await undoOk(app, user.token, content.id)

    expect(card).toEqual({ content, openedAt: null })
    expect(idsOf(await feedOf(app, user.token))).toEqual([content.id])
    expect((await cardsOf(roundId))[0]).toMatchObject(UNHANDLED)
  })

  it('다른 액션으로 처리한 카드도 콘텐츠가 휴지통에 있으면 되돌리지 않는다', async () => {
    const { app, user, content, roundId } = await oneCard('undo-snoozed-then-trashed')
    await actOk(app, user.token, content.id, 'snooze')
    await app.inject({
      method: 'POST',
      url: `/contents/${content.id}/trash`,
      headers: auth(user.token),
    })

    const refused = await undo(app, user.token, content.id)

    expect(refused.statusCode).toBe(409)
    expect(errorCode(refused)).toBe('RESURFACING_CARD_IN_TRASH')
    expect((await cardsOf(roundId))[0]!.handledAction).toBe('snoozed')
    expect((await rowOf(content.id)).resurfacingSnoozedAt).not.toBeNull()
  })

  it('지나간 회차의 카드는 구분되는 오류이고 바뀌지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const old = await save(app, user.token, 'undo-old-round')
    const current = await save(app, user.token, 'undo-current-round')
    const older = await newRound(user.id, '2026-12-02', [old.id])
    await actOk(app, user.token, old.id, 'snooze')
    await newRound(user.id, '2026-12-04', [current.id])

    const response = await undo(app, user.token, old.id)

    expect(response.statusCode).toBe(409)
    expect(errorCode(response)).toBe('RESURFACING_ROUND_PASSED')
    expect((await cardsOf(older))[0]!.handledAction).toBe('snoozed')
    expect((await rowOf(old.id)).resurfacingSnoozedAt).not.toBeNull()
    expect(idsOf(await feedOf(app, user.token))).toEqual([current.id])
  })

  it('남의 카드, 회차에 들어간 적 없는 콘텐츠, 없는 것은 구분 없이 404이고 바뀌지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const other = await newUser()
    const notInRound = await save(app, user.token, 'undo-not-in-round')
    const theirs = await save(app, other.token, 'undo-their-card')
    const theirRound = await newRound(other.id, '2026-12-04', [theirs.id])
    await actOk(app, other.token, theirs.id, 'stop')

    const bodies: unknown[] = []
    for (const id of [theirs.id, notInRound.id, randomUUID(), 'not-a-uuid']) {
      const response = await undo(app, user.token, id)
      expect(response.statusCode).toBe(404)
      expect(errorCode(response)).toBe('NOT_FOUND')
      bodies.push(response.json())
    }

    // 남의 카드인지 없는 카드인지 응답으로 알 수 없다.
    expect(new Set(bodies.map((body) => JSON.stringify(body))).size).toBe(1)
    expect((await cardsOf(theirRound))[0]!.handledAction).toBe('stopped')
    expect((await rowOf(theirs.id)).resurfacingChoice).toBe('stopped')
  })

  it('처리한 적 없는 카드에 보내면 아무것도 바꾸지 않고 그 카드를 준다', async () => {
    const { app, user, content, roundId } = await oneCard('undo-unhandled')
    await actOk(app, user.token, content.id, 'open')
    const before = await feedOf(app, user.token)
    const rowBefore = await rowOf(content.id)

    const card = await undoOk(app, user.token, content.id)

    expect(card).toEqual(before.cards[0])
    expect(await feedOf(app, user.token)).toEqual(before)
    expect(await rowOf(content.id)).toEqual(rowBefore)
    expect((await cardsOf(roundId))[0]).toMatchObject(UNHANDLED)
  })

  it('같은 되돌리기를 두 번 보내도 결과가 같다', async () => {
    for (const action of ['snooze', 'stop'] as const) {
      const { app, user, content, roundId } = await oneCard(`undo-twice-${action}`)
      await actOk(app, user.token, content.id, action)

      const first = await undo(app, user.token, content.id)
      const rowAfterFirst = await rowOf(content.id)
      const second = await undo(app, user.token, content.id)

      expect(first.statusCode).toBe(200)
      expect(second.statusCode).toBe(200)
      expect(second.json()).toEqual(first.json())
      expect(await rowOf(content.id)).toEqual(rowAfterFirst)
      expect((await cardsOf(roundId))[0]).toMatchObject(UNHANDLED)
      expect(idsOf(await feedOf(app, user.token))).toEqual([content.id])
    }
  })

  it('되돌린 카드는 다시 처리할 수 있다', async () => {
    const { app, user, content, roundId } = await oneCard('undo-then-act')
    await actOk(app, user.token, content.id, 'snooze')
    await undoOk(app, user.token, content.id)

    await actOk(app, user.token, content.id, 'stop')

    expect((await cardsOf(roundId))[0]).toMatchObject({
      handledAction: 'stopped',
      prevChoice: null,
      prevIncluded: true,
    })
    expect((await feedOf(app, user.token)).cards).toEqual([])
  })

  describe('처리 전 값을 남기기 전에 처리한 카드', () => {
    /** #206 이전처럼 처리 기록만 있고 처리 전 값이 없는 카드로 만든다. */
    async function forgetPrevious(roundId: string) {
      await db.drizzle
        .update(resurfacingRoundItems)
        .set({ prevSnoozedAt: null, prevChoice: null, prevIncluded: null })
        .where(eq(resurfacingRoundItems.roundId, roundId))
    }

    it('나중에 다시 보기는 다시 볼 날을 비우고, 재노출 중단은 정한 적 없음으로 돌린다', async () => {
      const app = newApp()
      const user = await newUser()
      const snoozed = await save(app, user.token, 'legacy-snooze')
      const stopped = await save(app, user.token, 'legacy-stop')
      const roundId = await newRound(user.id, '2026-12-04', [snoozed.id, stopped.id])
      await actOk(app, user.token, snoozed.id, 'snooze')
      await actOk(app, user.token, stopped.id, 'stop')
      await forgetPrevious(roundId)

      await undoOk(app, user.token, snoozed.id)
      const card = await undoOk(app, user.token, stopped.id)

      expect((await rowOf(snoozed.id)).resurfacingSnoozedAt).toBeNull()
      // 직접 저장한 콘텐츠의 기본값은 포함이다.
      expect(card.content.resurfacingIncluded).toBe(true)
      expect(await rowOf(stopped.id)).toMatchObject({
        resurfacingChoice: null,
        resurfacingIncluded: true,
      })
      expect(idsOf(await feedOf(app, user.token))).toEqual([snoozed.id, stopped.id])
    })
  })

  it('가져온 콘텐츠의 중단을 "정한 적 없음"으로 되돌리면 포함 여부는 지금의 폴더 설정을 따른다', async () => {
    const app = newApp()
    const user = await newUser()
    const seedImported = async (folder: string) => {
      const url = `https://example.com/${randomUUID()}`
      const [row] = await db.drizzle
        .insert(contents)
        .values({
          userId: user.id,
          url,
          normalizedUrl: url,
          domain: 'example.com',
          source: 'import',
          importedFolder: folder,
          resurfacingIncluded: true,
        })
        .returning()
      return row!.id
    }
    const kept = await seedImported('읽을 것')
    const dropped = await seedImported('빼는 폴더')
    await db.drizzle.insert(resurfacingFolders).values([
      { userId: user.id, folder: '읽을 것' },
      { userId: user.id, folder: '빼는 폴더' },
    ])
    await newRound(user.id, '2026-12-04', [kept, dropped])
    await actOk(app, user.token, kept, 'stop')
    await actOk(app, user.token, dropped, 'stop')

    // 중단해 둔 사이에 폴더 하나를 재노출에서 뺐다. 중단한 콘텐츠는 그때 따라가지 못했다.
    const changed = await app.inject({
      method: 'PUT',
      url: '/resurfacing/settings',
      payload: { includedFolders: ['읽을 것'] },
      headers: auth(user.token),
    })
    expect(changed.statusCode).toBe(200)

    expect((await undoOk(app, user.token, kept)).content.resurfacingIncluded).toBe(true)
    expect((await undoOk(app, user.token, dropped)).content.resurfacingIncluded).toBe(false)
    expect(await rowOf(dropped)).toMatchObject({
      resurfacingChoice: null,
      resurfacingIncluded: false,
    })
  })

  it('되돌려도 처리했다는 계측 기록은 지우지 않고, 되돌리기는 따로 기록하지 않는다', async () => {
    const { app, user, content } = await oneCard('undo-events')
    await actOk(app, user.token, content.id, 'snooze')

    await undoOk(app, user.token, content.id)
    await undoOk(app, user.token, content.id)

    expect(await eventsOf(user.id, 'resurfacing_snoozed')).toHaveLength(1)
  })

  it('로그인하지 않으면 401이다', async () => {
    const { app, content } = await oneCard('undo-anonymous')

    expect((await undo(app, null, content.id)).statusCode).toBe(401)
  })
})
