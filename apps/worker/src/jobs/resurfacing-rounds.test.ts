import { randomUUID } from 'node:crypto'
import type { ResurfacingFrequency } from '@rebomi/core'
import { asc, createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { FetchPageError, type FetchedPage } from '../fetch-page.js'
import { startWorker, type Worker } from '../index.js'
import { createResurfacingRoundsHandler } from './resurfacing-rounds.js'

/*
 * 재노출 회차 생성 (resurfacing.md RES-1·RES-3·RES-6). 실제 Postgres를 쓰고 시각은 주입한다.
 *
 * 핸들러는 원래 모든 사용자를 훑는다. 여기서는 `userIds` 로 이 테스트가 만든 사용자만 보게
 * 한다 — 같은 DB를 쓰는 다른 테스트의 사용자를 건드리지 않는다.
 */

const connectionString = process.env.DATABASE_URL

const { contents, resurfacingFolders, resurfacingRoundItems, resurfacingRounds, users } = schema

const DAY_MS = 24 * 60 * 60 * 1000

// 2026-12-07은 월요일이다.
const seoul = (iso: string) => new Date(`${iso}+09:00`)
const MONDAY_9AM = seoul('2026-12-07T09:00:00')

let db: Db
let worker: Worker | undefined
const createdUserIds: string[] = []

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
  await db.close()
})

async function newUser(
  values: { frequency?: ResurfacingFrequency; timezone?: string | null } = {},
): Promise<string> {
  const [user] = await db.drizzle
    .insert(users)
    .values({
      email: `rounds-${randomUUID()}@example.com`,
      timezone: values.timezone === undefined ? 'Asia/Seoul' : values.timezone,
      ...(values.frequency ? { resurfacingFrequency: values.frequency } : {}),
    })
    .returning()
  createdUserIds.push(user!.id)
  return user!.id
}

/** 기본은 30일 전에 직접 저장한 콘텐츠 — 후보다. */
async function newContent(
  userId: string,
  values: Partial<typeof contents.$inferInsert> = {},
): Promise<string> {
  const url = `https://${randomUUID()}.example.com/post`
  const [row] = await db.drizzle
    .insert(contents)
    .values({
      userId,
      url,
      normalizedUrl: url,
      domain: new URL(url).hostname,
      source: 'web',
      resurfacingIncluded: true,
      savedAt: new Date(MONDAY_9AM.getTime() - 30 * DAY_MS),
      ...values,
    })
    .returning()
  return row!.id
}

const run = (userIds: string[], now: Date) =>
  createResurfacingRoundsHandler({ db, now: () => now, log: () => {}, userIds })()

async function roundsOf(userId: string) {
  return db.drizzle
    .select()
    .from(resurfacingRounds)
    .where(eq(resurfacingRounds.userId, userId))
    .orderBy(asc(resurfacingRounds.roundDate))
}

async function itemsOf(roundId: string): Promise<string[]> {
  const rows = await db.drizzle
    .select()
    .from(resurfacingRoundItems)
    .where(eq(resurfacingRoundItems.roundId, roundId))
    .orderBy(asc(resurfacingRoundItems.position))
  return rows.map((row) => row.contentId)
}

describe('회차 만들기', () => {
  it('회차와 노출 기록을 저장하고 콘텐츠에 재노출 시각을 적는다', async () => {
    const userId = await newUser()
    const contentId = await newContent(userId)

    const result = await run([userId], MONDAY_9AM)

    expect(result.created).toBe(1)
    const rounds = await roundsOf(userId)
    expect(rounds).toHaveLength(1)
    expect(rounds[0]).toMatchObject({ roundDate: '2026-12-07' })
    expect(rounds[0]!.createdAt.toISOString()).toBe(MONDAY_9AM.toISOString())
    expect(await itemsOf(rounds[0]!.id)).toEqual([contentId])

    const [content] = await db.drizzle.select().from(contents).where(eq(contents.id, contentId))
    expect(content!.lastResurfacedAt?.toISOString()).toBe(MONDAY_9AM.toISOString())
  })

  it('한 회차는 5개까지다', async () => {
    const userId = await newUser()
    for (let i = 0; i < 7; i += 1) await newContent(userId)

    await run([userId], MONDAY_9AM)

    const [round] = await roundsOf(userId)
    expect(await itemsOf(round!.id)).toHaveLength(5)
  })

  it('후보가 하나도 없으면 회차를 만들지 않는다', async () => {
    const userId = await newUser()
    // 저장한 지 7일이 안 됐다.
    await newContent(userId, { savedAt: new Date(MONDAY_9AM.getTime() - 2 * DAY_MS) })
    // 휴지통에 있다.
    await newContent(userId, {
      archiveState: 'trashed',
      trashedAt: new Date(MONDAY_9AM.getTime() - DAY_MS),
    })
    // 링크 소멸이다.
    await newContent(userId, { linkState: 'dead' })
    // 재노출을 중단했다.
    await newContent(userId, { resurfacingChoice: 'stopped', resurfacingIncluded: false })

    const result = await run([userId], MONDAY_9AM)

    expect(result.created).toBe(0)
    expect(await roundsOf(userId)).toHaveLength(0)
  })

  it('콘텐츠가 하나도 없는 사용자도 오류 없이 넘어간다', async () => {
    const userId = await newUser()

    expect((await run([userId], MONDAY_9AM)).created).toBe(0)
    expect(await roundsOf(userId)).toHaveLength(0)
  })

  it('같은 회차가 두 번 만들어지지 않는다 — 같은 날 다시 돌아도, 동시에 돌아도', async () => {
    const userId = await newUser()
    for (let i = 0; i < 8; i += 1) await newContent(userId)

    const [first, second] = await Promise.all([
      run([userId], MONDAY_9AM),
      run([userId], MONDAY_9AM),
    ])
    const later = await run([userId], seoul('2026-12-07T09:15:00'))

    expect(first.created + second.created).toBe(1)
    expect(later.created).toBe(0)
    const rounds = await roundsOf(userId)
    expect(rounds).toHaveLength(1)
    expect(await itemsOf(rounds[0]!.id)).toHaveLength(5)
  })

  it('이미 재노출한 콘텐츠는 다음 회차에 다시 고르지 않는다', async () => {
    const userId = await newUser({ frequency: 'daily' })
    const ids = new Set<string>()
    for (let i = 0; i < 7; i += 1) ids.add(await newContent(userId))

    await run([userId], MONDAY_9AM)
    await run([userId], seoul('2026-12-08T09:00:00'))

    const rounds = await roundsOf(userId)
    expect(rounds.map((round) => round.roundDate)).toEqual(['2026-12-07', '2026-12-08'])
    const monday = await itemsOf(rounds[0]!.id)
    const tuesday = await itemsOf(rounds[1]!.id)
    expect(monday).toHaveLength(5)
    // 남은 둘뿐이다 — 월요일에 나간 다섯은 14일이 지나지 않았다.
    expect(tuesday).toHaveLength(2)
    expect(tuesday.filter((id) => monday.includes(id))).toEqual([])
  })
})

describe('넣기 직전의 링크 확인 (RES-9)', () => {
  const gone = () => new FetchPageError('permanent', 'http_status', 'gone', { status: 404 })
  const blocked = () => new FetchPageError('permanent', 'http_status', 'blocked', { status: 403 })

  /** 콘텐츠별로 정해 둔 실패를 내는 가짜 요청. 정하지 않은 주소는 살아 있다. */
  async function fetcherFor(failures: Map<string, () => Error>) {
    const rows = await db.drizzle
      .select({ id: contents.id, url: contents.url })
      .from(contents)
      .where(inArray(contents.id, [...failures.keys()]))
    const byUrl = new Map(rows.map((row) => [row.url, failures.get(row.id)!]))
    const fetched: string[] = []
    const fetchPage = (url: string): Promise<FetchedPage> => {
      fetched.push(url)
      const fail = byUrl.get(url)
      return fail ? Promise.reject(fail()) : Promise.resolve({ url, html: '<html></html>' })
    }
    return { fetchPage, fetched }
  }

  const runWith = (
    userId: string,
    fetchPage: (url: string) => Promise<FetchedPage>,
    now = MONDAY_9AM,
  ) =>
    createResurfacingRoundsHandler({
      db,
      fetchPage,
      now: () => now,
      log: () => {},
      userIds: [userId],
    })()

  const contentOf = async (id: string) =>
    (await db.drizzle.select().from(contents).where(eq(contents.id, id)))[0]!

  it('사라진 링크는 회차에 넣지 않고 소멸 후보로 둔다', async () => {
    const userId = await newUser()
    const alive = await newContent(userId)
    const dead = await newContent(userId)
    const { fetchPage } = await fetcherFor(new Map([[dead, gone]]))

    const result = await runWith(userId, fetchPage)

    expect(result.created).toBe(1)
    const [round] = await roundsOf(userId)
    expect(await itemsOf(round!.id)).toEqual([alive])

    const row = await contentOf(dead)
    expect(row.linkState).toBe('ok')
    expect(row.linkGoneSince?.toISOString()).toBe(MONDAY_9AM.toISOString())
    expect(row.linkNextCheckAt?.toISOString()).toBe(
      new Date(MONDAY_9AM.getTime() + DAY_MS).toISOString(),
    )
    expect(row.lastResurfacedAt).toBeNull()
    expect((await contentOf(alive)).linkGoneSince).toBeNull()
  })

  it('뺀 자리는 다른 후보로 채운다', async () => {
    const userId = await newUser()
    const ids: string[] = []
    for (let i = 0; i < 7; i += 1) ids.push(await newContent(userId))
    const dead = ids.slice(0, 2)
    const { fetchPage } = await fetcherFor(new Map(dead.map((id) => [id, gone])))

    await runWith(userId, fetchPage)

    const [round] = await roundsOf(userId)
    const items = await itemsOf(round!.id)
    expect(items).toHaveLength(5)
    expect(items.filter((id) => dead.includes(id))).toEqual([])
  })

  it('후보가 모자라면 있는 만큼만 넣고, 모두 사라졌으면 회차를 만들지 않는다', async () => {
    const few = await newUser()
    const kept = await newContent(few)
    const lost = [await newContent(few), await newContent(few)]
    const none = await newUser()
    const allLost = [await newContent(none), await newContent(none)]
    const { fetchPage } = await fetcherFor(new Map([...lost, ...allLost].map((id) => [id, gone])))

    await runWith(few, fetchPage)
    const result = await runWith(none, fetchPage)

    const [round] = await roundsOf(few)
    expect(await itemsOf(round!.id)).toEqual([kept])
    expect(result.created).toBe(0)
    expect(await roundsOf(none)).toHaveLength(0)
  })

  it('확인하지 못한 링크는 살아 있는 것으로 보고 넣는다', async () => {
    const userId = await newUser()
    const contentId = await newContent(userId)
    const { fetchPage } = await fetcherFor(new Map([[contentId, blocked]]))

    await runWith(userId, fetchPage)

    const [round] = await roundsOf(userId)
    expect(await itemsOf(round!.id)).toEqual([contentId])
    expect((await contentOf(contentId)).linkGoneSince).toBeNull()
  })

  it('서버가 가져온 적 없는 콘텐츠(저장한 쪽이 본문을 보냈다)도 확인한다', async () => {
    const userId = await newUser()
    const contentId = await newContent(userId, {
      source: 'extension',
      extractionLevel: 'full',
      metadataStatus: 'done',
    })
    const { fetchPage, fetched } = await fetcherFor(new Map([[contentId, gone]]))

    const result = await runWith(userId, fetchPage)

    expect(fetched).toHaveLength(1)
    expect(result.created).toBe(0)
    expect((await contentOf(contentId)).linkGoneSince).not.toBeNull()
  })

  it('이미 소멸 후보인 콘텐츠가 또 사라져 있어도 확인 일정을 바꾸지 않는다', async () => {
    const userId = await newUser()
    const since = new Date(MONDAY_9AM.getTime() - 2 * DAY_MS)
    const next = new Date(MONDAY_9AM.getTime() + DAY_MS)
    const contentId = await newContent(userId, {
      linkGoneSince: since,
      linkGoneChecks: 1,
      linkNextCheckAt: next,
    })
    const { fetchPage } = await fetcherFor(new Map([[contentId, gone]]))

    const result = await runWith(userId, fetchPage)

    expect(result.created).toBe(0)
    const row = await contentOf(contentId)
    expect(row.linkGoneSince?.toISOString()).toBe(since.toISOString())
    expect(row.linkGoneChecks).toBe(1)
    expect(row.linkNextCheckAt?.toISOString()).toBe(next.toISOString())
  })
})

describe('빈도 (RES-6)', () => {
  /** 일요일부터 토요일까지 매일 오전 9시에 돌린 뒤 회차가 만들어진 날짜들. */
  async function weekOf(frequency: ResurfacingFrequency | undefined): Promise<string[]> {
    const userId = await newUser({ frequency })
    // 날마다 고를 것이 남도록 넉넉히 둔다.
    for (let i = 0; i < 36; i += 1) await newContent(userId)

    for (const day of ['06', '07', '08', '09', '10', '11', '12']) {
      await run([userId], seoul(`2026-12-${day}T09:00:00`))
    }
    return (await roundsOf(userId)).map((round) => round.roundDate)
  }

  it('정한 적 없으면 주 3회 — 월·수·금에 만들어진다', async () => {
    expect(await weekOf(undefined)).toEqual(['2026-12-07', '2026-12-09', '2026-12-11'])
  })

  it('주 1회는 월요일에만 만들어진다', async () => {
    expect(await weekOf('weekly')).toEqual(['2026-12-07'])
  })

  it('매일은 날마다 만들어진다', async () => {
    expect(await weekOf('daily')).toEqual([
      '2026-12-06',
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
    ])
  })

  it('끄면 만들어지지 않는다', async () => {
    expect(await weekOf('off')).toEqual([])
  })

  it('빈도를 바꾸면 다음 회차부터 반영되고, 끄면 선정이 멈춘다', async () => {
    const userId = await newUser({ frequency: 'weekly' })
    for (let i = 0; i < 20; i += 1) await newContent(userId)
    const setFrequency = (frequency: ResurfacingFrequency) =>
      db.drizzle.update(users).set({ resurfacingFrequency: frequency }).where(eq(users.id, userId))

    await run([userId], seoul('2026-12-07T09:00:00')) // 월 — 주 1회라 만든다
    await run([userId], seoul('2026-12-08T09:00:00')) // 화 — 만들지 않는다
    await setFrequency('daily')
    await run([userId], seoul('2026-12-09T09:00:00')) // 수 — 매일이라 만든다
    await setFrequency('off')
    await run([userId], seoul('2026-12-10T09:00:00')) // 목 — 껐다
    await run([userId], seoul('2026-12-11T09:00:00')) // 금 — 껐다

    expect((await roundsOf(userId)).map((round) => round.roundDate)).toEqual([
      '2026-12-07',
      '2026-12-09',
    ])
  })
})

describe('시각 — 사용자 시간대의 오전 8시', () => {
  it('8시 전에는 만들지 않고 8시부터 만든다', async () => {
    const userId = await newUser()
    await newContent(userId)

    expect((await run([userId], seoul('2026-12-07T07:45:00'))).created).toBe(0)
    expect(await roundsOf(userId)).toHaveLength(0)

    expect((await run([userId], seoul('2026-12-07T08:00:00'))).created).toBe(1)
    expect((await roundsOf(userId))[0]).toMatchObject({ roundDate: '2026-12-07' })
  })

  it('같은 순간이라도 시간대가 다른 사용자는 자기 8시에 만들어진다', async () => {
    const seoulUser = await newUser({ timezone: 'Asia/Seoul', frequency: 'daily' })
    const newYorkUser = await newUser({ timezone: 'America/New_York', frequency: 'daily' })
    await newContent(seoulUser)
    await newContent(newYorkUser)

    // 서울 월요일 08:00 = 뉴욕 일요일 18:00. 뉴욕 사용자는 일요일의 회차가 만들어진다.
    await run([seoulUser, newYorkUser], seoul('2026-12-07T08:00:00'))
    expect((await roundsOf(seoulUser)).map((r) => r.roundDate)).toEqual(['2026-12-07'])
    expect((await roundsOf(newYorkUser)).map((r) => r.roundDate)).toEqual(['2026-12-06'])
  })

  it('뉴욕 사용자는 뉴욕의 오전 8시가 돼야 그날의 회차가 만들어진다', async () => {
    const userId = await newUser({ timezone: 'America/New_York', frequency: 'weekly' })
    await newContent(userId)

    // 뉴욕 월요일 07:45 (EST)
    expect((await run([userId], new Date('2026-12-07T07:45:00-05:00'))).created).toBe(0)
    // 뉴욕 월요일 08:00
    expect((await run([userId], new Date('2026-12-07T08:00:00-05:00'))).created).toBe(1)
    expect((await roundsOf(userId)).map((r) => r.roundDate)).toEqual(['2026-12-07'])
  })

  it('시간대를 아직 받지 못한 사용자는 기본 시간대(서울)의 8시다', async () => {
    const userId = await newUser({ timezone: null })
    await newContent(userId)

    expect((await run([userId], seoul('2026-12-07T07:45:00'))).created).toBe(0)
    expect((await run([userId], seoul('2026-12-07T08:15:00'))).created).toBe(1)
  })
})

describe('가져온 폴더 (RES-3)', () => {
  const imported = (folder: string | null) => ({
    source: 'import' as const,
    resurfacingIncluded: false,
    importedFolder: folder,
  })

  it('가져온 콘텐츠는 기본으로 후보가 아니다', async () => {
    const userId = await newUser()
    await newContent(userId, imported('Bookmarks bar / 개발'))

    expect((await run([userId], MONDAY_9AM)).created).toBe(0)
  })

  it('폴더를 포함시키면 그 폴더의 콘텐츠만 후보가 된다', async () => {
    const userId = await newUser()
    const inFolder = await newContent(userId, imported('Bookmarks bar / 개발'))
    await newContent(userId, imported('Bookmarks bar / 요리'))
    await newContent(userId, imported(null))
    await db.drizzle.insert(resurfacingFolders).values({ userId, folder: 'Bookmarks bar / 개발' })

    await run([userId], MONDAY_9AM)

    const [round] = await roundsOf(userId)
    expect(await itemsOf(round!.id)).toEqual([inFolder])
  })

  it('콘텐츠별로 정한 것이 폴더 설정을 이긴다', async () => {
    const userId = await newUser()
    const folder = 'Bookmarks bar / 개발'
    // 포함된 폴더에 있지만 중단했다.
    await newContent(userId, { ...imported(folder), resurfacingChoice: 'stopped' })
    // 포함되지 않은 폴더에 있지만 하나만 포함시켰다.
    const picked = await newContent(userId, {
      ...imported('Bookmarks bar / 요리'),
      resurfacingChoice: 'included',
      resurfacingIncluded: true,
    })
    await db.drizzle.insert(resurfacingFolders).values({ userId, folder })

    await run([userId], MONDAY_9AM)

    const [round] = await roundsOf(userId)
    expect(await itemsOf(round!.id)).toEqual([picked])
  })
})

describe('카드 액션이 남긴 값과 다음 선정 (RES-5)', () => {
  const daysAfter = (days: number) => new Date(MONDAY_9AM.getTime() + days * DAY_MS)

  /** 매일 회차를 만드는 사용자와, 월요일 회차에 들어간 콘텐츠 하나. */
  async function resurfacedOnce() {
    const userId = await newUser({ frequency: 'daily' })
    const contentId = await newContent(userId)
    await run([userId], MONDAY_9AM)
    expect(await roundsOf(userId)).toHaveLength(1)
    return { userId, contentId }
  }

  const update = (contentId: string, values: Partial<typeof contents.$inferInsert>) =>
    db.drizzle.update(contents).set(values).where(eq(contents.id, contentId))

  it('"나중에 다시 보기"한 콘텐츠는 7일이 지나기 전에는 고르지 않고, 지나면 다시 고른다', async () => {
    const { userId, contentId } = await resurfacedOnce()
    // 회차가 만들어진 날 저녁에 눌렀다.
    const snoozedAt = seoul('2026-12-07T20:00:00')
    await update(contentId, { resurfacingSnoozedAt: snoozedAt, resurfacingConfirmedAt: snoozedAt })

    // 6일 뒤 오전 — 아직이다.
    expect((await run([userId], daysAfter(6))).created).toBe(0)
    // 7일 뒤 오전 9시 — 누른 지 6일 13시간이라 아직이다.
    expect((await run([userId], daysAfter(7))).created).toBe(0)
    // 누른 지 꼭 7일이 지난 뒤 — 14일을 기다리지 않고 다시 후보다.
    expect((await run([userId], seoul('2026-12-14T20:00:00'))).created).toBe(1)

    const rounds = await roundsOf(userId)
    expect(rounds.map((round) => round.roundDate)).toEqual(['2026-12-07', '2026-12-14'])
    expect(await itemsOf(rounds[1]!.id)).toEqual([contentId])
  })

  it('"재노출 중단"한 콘텐츠는 아무리 지나도 다시 고르지 않는다', async () => {
    const { userId, contentId } = await resurfacedOnce()
    await update(contentId, {
      resurfacingChoice: 'stopped',
      resurfacingIncluded: false,
      resurfacingConfirmedAt: MONDAY_9AM,
    })

    for (const days of [7, 14, 30, 365]) {
      expect((await run([userId], daysAfter(days))).created).toBe(0)
    }
    expect(await roundsOf(userId)).toHaveLength(1)
  })

  it('원문을 연 콘텐츠는 풀에 남는다 — 14일 뒤 다시 고른다', async () => {
    const { userId, contentId } = await resurfacedOnce()
    await update(contentId, { resurfacingConfirmedAt: seoul('2026-12-07T20:00:00') })

    expect((await run([userId], daysAfter(13))).created).toBe(0)
    expect((await run([userId], daysAfter(14))).created).toBe(1)

    const rounds = await roundsOf(userId)
    expect(await itemsOf(rounds[1]!.id)).toEqual([contentId])
  })

  it('최근 7일 안에 확인한 콘텐츠는 고르지 않는다', async () => {
    const userId = await newUser({ frequency: 'daily' })
    const contentId = await newContent(userId)
    // 재노출된 지는 오래됐지만 어제 확인했다.
    await update(contentId, {
      lastResurfacedAt: new Date(MONDAY_9AM.getTime() - 30 * DAY_MS),
      resurfacingConfirmedAt: new Date(MONDAY_9AM.getTime() - DAY_MS),
    })

    expect((await run([userId], MONDAY_9AM)).created).toBe(0)
    expect((await run([userId], daysAfter(6))).created).toBe(1)
  })

  it('삭제한 콘텐츠는 다시 고르지 않는다', async () => {
    const { userId, contentId } = await resurfacedOnce()
    await update(contentId, { archiveState: 'trashed', trashedAt: MONDAY_9AM })

    expect((await run([userId], daysAfter(30))).created).toBe(0)
  })
})

describe('주기 실행', () => {
  it('큐에 잡이 오면 워커가 회차를 만든다', async () => {
    const userId = await newUser()
    await newContent(userId)

    worker = await startWorker({
      connectionString: connectionString!,
      queue: `noop-test-${randomUUID()}`,
      schedule: false,
      log: () => {},
      resurfacingRounds: {
        queue: `resurfacing-rounds-test-${randomUUID()}`,
        schedule: false,
        handler: createResurfacingRoundsHandler({
          db,
          now: () => MONDAY_9AM,
          log: () => {},
          userIds: [userId],
        }),
      },
    })
    await worker.sendResurfacingRounds()

    const deadline = Date.now() + 20_000
    while ((await roundsOf(userId)).length === 0) {
      if (Date.now() > deadline) throw new Error('워커가 회차를 만들지 않았습니다')
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    expect(await roundsOf(userId)).toHaveLength(1)
  }, 30_000)
})
