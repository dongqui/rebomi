import { randomUUID } from 'node:crypto'
import { createDb, eq, schema, type Db } from '@rebomi/db'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fetchPage } from '../fetch-page.js'
import {
  FIXTURE_ADDRESS,
  html,
  startFixtureServer,
  type FixtureServer,
} from '../testing/fixture-server.js'
import { ARTICLE_HTML } from '../testing/pages.js'
import { createContentProcessHandler } from './content-process.js'
import { createLinkCheckHandler } from './link-check.js'

/*
 * 링크 생존 확인 (import.md IMP-5). 실제 Postgres와 로컬 픽스처 서버를 쓰고 시각은 주입한다.
 * 큐는 쓰지 않는다 — 핸들러를 직접 부르고, 넣은 잡은 기록만 한다.
 */

const connectionString = process.env.DATABASE_URL

const { contents, users } = schema

const DAY_MS = 24 * 60 * 60 * 1000
const T0 = new Date('2026-12-01T00:00:00.000Z')
const after = (days: number, extraMs = 0) => new Date(T0.getTime() + days * DAY_MS + extraMs)

let db: Db
let server: FixtureServer
const createdUserIds: string[] = []

/** 픽스처 주소가 지금 어떻게 답하는지. 테스트가 바꾼다. */
let status = 404
let clock = T0
let processed: string[] = []
let summarized: string[] = []

const localFetch = (url: string) => fetchPage(url, { allowedAddresses: [FIXTURE_ADDRESS] })

beforeAll(async () => {
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL이 없습니다. `cp .env.example .env` 후 docker compose로 DB를 띄우세요.',
    )
  }
  db = createDb(connectionString)
  server = await startFixtureServer()
  server.on('/page', (_request, response) => {
    if (status === 200) return html(response, ARTICLE_HTML)
    response.writeHead(status)
    response.end()
  })
  // 응답하지 않는다 — 시간 초과가 된다.
  server.on('/slow', () => {})
})

beforeEach(() => {
  status = 404
  clock = T0
  processed = []
  summarized = []
})

afterAll(async () => {
  for (const id of createdUserIds) await db.drizzle.delete(users).where(eq(users.id, id))
  await db.close()
  await server.close()
})

async function saveContent(
  values: Partial<typeof contents.$inferInsert> = {},
  path = '/page',
): Promise<string> {
  const [user] = await db.drizzle
    .insert(users)
    .values({ email: `link-${randomUUID()}@example.com` })
    .returning()
  createdUserIds.push(user!.id)

  const url = `${server.url(path)}?${randomUUID()}`
  const [row] = await db.drizzle
    .insert(contents)
    .values({
      userId: user!.id,
      url,
      normalizedUrl: url,
      domain: '127.0.0.1',
      source: 'import',
      resurfacingIncluded: false,
      ...values,
    })
    .returning()
  return row!.id
}

async function contentOf(id: string) {
  const [row] = await db.drizzle.select().from(contents).where(eq(contents.id, id))
  return row!
}

const log = () => {}

/** 콘텐츠 처리 잡을 한 번 돌린다(마지막 시도로). 사라진 페이지면 생존 확인이 시작된다. */
async function processOnce(id: string): Promise<void> {
  const handler = createContentProcessHandler({ db, fetchPage: localFetch, now: () => clock, log })
  await handler({ contentId: id }, { retryCount: 0, isLast: true })
}

/** 그 시각에 주기 실행을 한 번 돌린다. */
async function checkAt(at: Date, id: string, timeoutMs?: number) {
  clock = at
  const handler = createLinkCheckHandler({
    db,
    fetchPage: timeoutMs
      ? (url) => fetchPage(url, { allowedAddresses: [FIXTURE_ADDRESS], timeoutMs })
      : localFetch,
    enqueueProcess: async (contentId) => void processed.push(contentId),
    enqueueSummary: async (contentId) => void summarized.push(contentId),
    now: () => clock,
    contentIds: [id],
    log,
  })
  return handler()
}

describe('링크 소멸의 판정', () => {
  it('처리할 때 사라져 있으면 소멸 후보가 되고 하루 뒤 확인이 잡힌다. 아직 소멸은 아니다', async () => {
    const id = await saveContent()

    await processOnce(id)

    expect(await contentOf(id)).toMatchObject({
      linkState: 'ok',
      linkGoneSince: T0,
      linkGoneChecks: 0,
      linkNextCheckAt: after(1),
      metadataStatus: 'failed',
    })
  })

  it('하루·3일·7일째의 세 번 모두 사라져 있으면 링크 소멸이 된다', async () => {
    const id = await saveContent()
    await processOnce(id)

    expect(await checkAt(after(1), id)).toMatchObject({ checked: 1, dead: 0 })
    expect(await contentOf(id)).toMatchObject({ linkState: 'ok', linkGoneChecks: 1 })
    expect((await contentOf(id)).linkNextCheckAt).toEqual(after(3))

    expect(await checkAt(after(3), id)).toMatchObject({ checked: 1, dead: 0 })
    expect(await contentOf(id)).toMatchObject({ linkState: 'ok', linkGoneChecks: 2 })
    expect((await contentOf(id)).linkNextCheckAt).toEqual(after(7))

    expect(await checkAt(after(7), id)).toMatchObject({ checked: 1, dead: 1 })
    expect(await contentOf(id)).toMatchObject({
      linkState: 'dead',
      linkGoneSince: null,
      linkNextCheckAt: null,
    })
  })

  it('확인할 때가 되기 전에는 확인하지 않는다', async () => {
    const id = await saveContent()
    await processOnce(id)
    const hits = server.hits('/page')

    expect(await checkAt(after(0, 23 * 60 * 60 * 1000), id)).toMatchObject({ checked: 0 })
    expect(server.hits('/page')).toBe(hits)
  })

  it('두 번 사라져 있다가 살아나면 소멸이 아니고 더 확인하지 않는다', async () => {
    const id = await saveContent()
    await processOnce(id)
    await checkAt(after(1), id)
    await checkAt(after(3), id)

    status = 200
    await checkAt(after(7), id)

    expect(await contentOf(id)).toMatchObject({
      linkState: 'ok',
      linkGoneSince: null,
      linkGoneChecks: 0,
      linkNextCheckAt: null,
    })
  })

  it.each([403, 500, 503])('%i 응답은 처리할 때도 확인할 때도 소멸로 가지 않는다', async (code) => {
    status = code
    const id = await saveContent()
    await processOnce(id)
    expect(await contentOf(id)).toMatchObject({ linkGoneSince: null, linkNextCheckAt: null })

    // 사라진 것을 한 번 본 뒤에 이 응답이 오면 후보에서 빠진다.
    status = 404
    const candidate = await saveContent()
    await processOnce(candidate)
    status = code
    await checkAt(after(1), candidate)

    expect(await contentOf(candidate)).toMatchObject({
      linkState: 'ok',
      linkGoneSince: null,
      linkNextCheckAt: null,
    })
  })

  it('시간 초과는 소멸로 가지 않는다', async () => {
    const id = await saveContent(
      { linkGoneSince: T0, linkGoneChecks: 2, linkNextCheckAt: after(7) },
      '/slow',
    )

    await checkAt(after(7), id, 200)

    expect(await contentOf(id)).toMatchObject({ linkState: 'ok', linkGoneSince: null })
  })

  it('휴지통의 콘텐츠는 확인하지 않는다', async () => {
    const id = await saveContent({
      archiveState: 'trashed',
      trashedAt: T0,
      linkGoneSince: T0,
      linkNextCheckAt: after(1),
    })

    expect(await checkAt(after(1), id)).toMatchObject({ checked: 0 })
  })
})

describe('되살리기', () => {
  it('소멸로 판정된 링크가 살아 있으면 되살리고, 가져온 적 없는 콘텐츠는 처리부터 다시 한다', async () => {
    const id = await saveContent({
      linkState: 'dead',
      metadataStatus: 'failed',
      summaryStatus: 'no_content',
      // 사용자가 다시 확인을 청했다.
      linkNextCheckAt: T0,
    })
    status = 200

    expect(await checkAt(T0, id)).toMatchObject({ checked: 1, revived: 1 })

    expect(await contentOf(id)).toMatchObject({
      linkState: 'ok',
      linkNextCheckAt: null,
      metadataStatus: 'pending',
      summaryStatus: 'pending',
    })
    expect(processed).toEqual([id])
    expect(summarized).toEqual([])
  })

  it('글이 있던 콘텐츠는 되살아나면 요약만 다시 한다', async () => {
    const id = await saveContent({
      linkState: 'dead',
      metadataStatus: 'done',
      extractionLevel: 'full',
      summaryStatus: 'no_content',
      linkNextCheckAt: T0,
    })
    status = 200

    await checkAt(T0, id)

    expect(await contentOf(id)).toMatchObject({ linkState: 'ok', summaryStatus: 'pending' })
    expect(summarized).toEqual([id])
    expect(processed).toEqual([])
  })

  it('여전히 사라져 있으면 소멸 그대로이고 다시 확인을 잡지 않는다', async () => {
    const id = await saveContent({ linkState: 'dead', linkNextCheckAt: T0 })

    expect(await checkAt(T0, id)).toMatchObject({ checked: 1, revived: 0 })

    expect(await contentOf(id)).toMatchObject({
      linkState: 'dead',
      linkNextCheckAt: null,
      linkCheckedAt: T0,
    })
  })
})
