import { createHash, randomUUID } from 'node:crypto'
import { chunkText } from '@rebomi/core'
import { asc, createDb, eq, inArray, schema, sql, type Db } from '@rebomi/db'
import { createFakeEmbedder, type Embedder, type FakeEmbedder } from '@rebomi/embedding'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { extractPage } from '../extract.js'
import type {
  SummarizeInput,
  SummarizeResult,
  SummarizeVideoInput,
  Summarizer,
} from '../summarizer/types.js'
import { ARTICLE_HTML } from '../testing/pages.js'
import { createContentEmbedHandler } from './content-embed.js'
import { createContentProcessHandler, type Attempt } from './content-process.js'
import { createContentSummarizeHandler } from './content-summarize.js'

/*
 * 같은 URL의 요약·임베딩을 사용자 간에 재사용하는 규칙의 통합 테스트 (summary.md SUM-6, §5).
 * 실제 Postgres(pgvector)를 쓰고 LLM과 임베딩은 부른 횟수를 세는 가짜다. 큐를 거치지 않고
 * 핸들러를 직접 부른다 — 보려는 것은 호출이 일어났는가와 무엇이 누구에게 갔는가다.
 */

const connectionString = process.env.DATABASE_URL

const {
  aiUsage,
  contents,
  contentBodies,
  contentChunks,
  llmCalls,
  sharedEmbeddings,
  sharedEmbeddingChunks,
  sharedSummaries,
  users,
} = schema

let db: Db
const createdUserIds: string[] = []
const usedUrls: string[] = []

const urlHashOf = (url: string) => createHash('sha256').update(url, 'utf8').digest('hex')

beforeAll(() => {
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL이 없습니다. `cp .env.example .env` 후 docker compose로 DB를 띄우세요.',
    )
  }
  db = createDb(connectionString)
})

afterAll(async () => {
  for (const id of createdUserIds) await db.drizzle.delete(users).where(eq(users.id, id))
  // 재사용 테이블은 계정을 지워도 남는다. 이 파일이 만든 것은 주소로 찾아 지운다.
  const hashes = usedUrls.map(urlHashOf)
  if (hashes.length > 0) {
    await db.drizzle.delete(sharedSummaries).where(inArray(sharedSummaries.urlHash, hashes))
    await db.drizzle.delete(sharedEmbeddings).where(inArray(sharedEmbeddings.urlHash, hashes))
  }
  await db.close()
})

const FIRST: Attempt = { retryCount: 0, isLast: false }
const DAY_MS = 24 * 60 * 60 * 1000
const log = () => {}

const RESULT: SummarizeResult = {
  summary: '이 글은 재사용을 설명한다.',
  points: ['첫째 포인트', '둘째 포인트', '셋째 포인트'],
  model: 'fake-model',
  inputTokens: 900,
  outputTokens: 120,
  costMicroUsd: 570,
}

type FakeSummarizer = Summarizer & { calls: SummarizeInput[]; videoCalls: SummarizeVideoInput[] }

/** 부른 입력을 적어 두는 가짜 LLM. 요약에는 언어와 몇 번째 호출인지가 들어 있다. */
function fakeSummarizer(before: () => Promise<void> = () => Promise.resolve()): FakeSummarizer {
  const calls: SummarizeInput[] = []
  const videoCalls: SummarizeVideoInput[] = []
  return {
    calls,
    videoCalls,
    summarize: async (input) => {
      calls.push(input)
      const call = calls.length
      await before()
      return { ...RESULT, summary: `${RESULT.summary} (${input.language}, ${call}번째 호출)` }
    },
    summarizeVideo: async (input) => {
      videoCalls.push(input)
      await before()
      return { ...RESULT, summary: `영상 요약 ${videoCalls.length}` }
    },
  }
}

/** `count` 번 불릴 때까지 모두를 붙잡아 두는 문. 두 잡이 정말로 겹쳐 돌게 한다. */
function gate(count: number): () => Promise<void> {
  let arrived = 0
  let open!: () => void
  const opened = new Promise<void>((resolve) => (open = resolve))
  return () => {
    arrived += 1
    if (arrived >= count) open()
    return opened
  }
}

const SENTENCE = '저장한 글을 다시 만나게 하는 방법을 설명하는 문장이다. '
/** 핵심 포인트를 만들 만큼 길고 청크가 여럿 나오는 본문. */
const BODY = SENTENCE.repeat(120)
const TITLE = '다시 만나는 글'

const freshUrl = () => {
  const url = `https://example.com/shared/${randomUUID()}`
  usedUrls.push(url)
  return url
}

type SaveOptions = {
  url: string
  text?: string | null
  /** 본문의 출처. 기본은 서버가 가져온 본문이다. */
  origin?: 'client' | 'server'
  title?: string | null
  locale?: 'ko' | 'en'
  user?: Partial<typeof users.$inferInsert>
  values?: Partial<typeof contents.$inferInsert>
}

/** 새 사용자가 그 주소를 저장하고 처리까지 끝난 상태를 만든다. */
async function saveContent(options: SaveOptions): Promise<{ id: string; userId: string }> {
  const [user] = await db.drizzle
    .insert(users)
    .values({ email: `c-${randomUUID()}@example.com`, locale: options.locale, ...options.user })
    .returning()
  createdUserIds.push(user!.id)

  const text = options.text === undefined ? BODY : options.text
  const [row] = await db.drizzle
    .insert(contents)
    .values({
      userId: user!.id,
      url: options.url,
      normalizedUrl: options.url,
      title: options.title === undefined ? TITLE : options.title,
      domain: 'example.com',
      source: 'web',
      resurfacingIncluded: true,
      metadataStatus: 'done',
      extractionLevel: text === null ? 'metadata_only' : 'full',
      ...options.values,
    })
    .returning()
  if (text !== null) {
    await db.drizzle
      .insert(contentBodies)
      .values({ contentId: row!.id, text, origin: options.origin ?? 'server' })
  }
  return { id: row!.id, userId: user!.id }
}

async function contentOf(id: string) {
  const [row] = await db.drizzle.select().from(contents).where(eq(contents.id, id))
  return row!
}

const callsOf = (contentId: string) =>
  db.drizzle.select().from(llmCalls).where(eq(llmCalls.contentId, contentId))

const chunksOf = (contentId: string) =>
  db.drizzle
    .select()
    .from(contentChunks)
    .where(eq(contentChunks.contentId, contentId))
    .orderBy(asc(contentChunks.chunkIndex))

const sharedSummariesOf = (url: string) =>
  db.drizzle
    .select()
    .from(sharedSummaries)
    .where(eq(sharedSummaries.urlHash, urlHashOf(url)))

const sharedEmbeddingsOf = (url: string) =>
  db.drizzle
    .select()
    .from(sharedEmbeddings)
    .where(eq(sharedEmbeddings.urlHash, urlHashOf(url)))

async function usageOf(userId: string): Promise<number> {
  const rows = await db.drizzle.select().from(aiUsage).where(eq(aiUsage.userId, userId))
  return rows.reduce((sum, row) => sum + row.count, 0)
}

const summarizeWith = (summarizer: Summarizer, limits?: { paid: number }) =>
  createContentSummarizeHandler({ db, summarizer, limits, log })

const embedWith = (embedder: Embedder) => createContentEmbedHandler({ db, embedder, log })

/** 체험이 끝나고 결제하지 않은 읽기 전용 계정. */
const FREE_USER = { trialStartedAt: new Date(Date.now() - 30 * DAY_MS) }

describe('요약의 사용자 간 재사용', () => {
  it('서버가 가져온 본문의 같은 주소·같은 언어는 두 번째 사용자부터 LLM을 부르지 않는다', async () => {
    const url = freshUrl()
    const summarizer = fakeSummarizer()
    const summarize = summarizeWith(summarizer)

    const first = await saveContent({ url })
    await summarize({ contentId: first.id }, FIRST)
    expect(summarizer.calls).toHaveLength(1)

    const second = await saveContent({ url })
    await summarize({ contentId: second.id }, FIRST)

    expect(summarizer.calls).toHaveLength(1)
    const [a, b] = [await contentOf(first.id), await contentOf(second.id)]
    expect(b.summaryStatus).toBe('done')
    // 두 단계가 모두 온다.
    expect(b.summary).toBe(a.summary)
    expect(b.summaryPoints).toEqual(RESULT.points)
    expect(b.summaryLanguage).toBe('ko')
    // 부르지 않았으니 비용 기록이 없다.
    expect(await callsOf(first.id)).toHaveLength(1)
    expect(await callsOf(second.id)).toHaveLength(0)
    expect(await sharedSummariesOf(url)).toHaveLength(1)
  })

  it('재사용한 요약도 AI 처리 수에 1건으로 센다 — 세는 방식은 그대로다', async () => {
    const url = freshUrl()
    const summarize = summarizeWith(fakeSummarizer())

    const first = await saveContent({ url })
    await summarize({ contentId: first.id }, FIRST)
    const second = await saveContent({ url })
    await summarize({ contentId: second.id }, FIRST)

    expect(await usageOf(first.userId)).toBe(1)
    expect(await usageOf(second.userId)).toBe(1)
  })

  it('저장한 쪽이 보낸 본문으로 만든 요약은 넣지 않는다 — 다른 사용자에게 가지 않는다', async () => {
    const url = freshUrl()
    const summarizer = fakeSummarizer()
    const summarize = summarizeWith(summarizer)

    // 확장이 로그인한 페이지에서 본문을 보냈다.
    const first = await saveContent({ url, origin: 'client' })
    await summarize({ contentId: first.id }, FIRST)
    expect((await contentOf(first.id)).summaryStatus).toBe('done')
    expect(await sharedSummariesOf(url)).toHaveLength(0)

    // 글자 하나 다르지 않은 본문을 서버가 가져왔어도 그 요약을 받지 않는다.
    const second = await saveContent({ url, origin: 'server' })
    await summarize({ contentId: second.id }, FIRST)

    expect(summarizer.calls).toHaveLength(2)
    expect((await contentOf(second.id)).summary).not.toBe((await contentOf(first.id)).summary)
  })

  it('저장한 쪽이 보낸 본문의 콘텐츠는 재사용 요약을 읽지 않는다', async () => {
    const url = freshUrl()
    const summarizer = fakeSummarizer()
    const summarize = summarizeWith(summarizer)

    const first = await saveContent({ url, origin: 'server' })
    await summarize({ contentId: first.id }, FIRST)
    expect(await sharedSummariesOf(url)).toHaveLength(1)

    const second = await saveContent({ url, origin: 'client' })
    await summarize({ contentId: second.id }, FIRST)

    expect(summarizer.calls).toHaveLength(2)
    expect(await callsOf(second.id)).toHaveLength(1)
    // 그 요약이 재사용 테이블의 것을 바꾸지도 않는다.
    const [shared] = await sharedSummariesOf(url)
    expect(shared!.summary).toBe((await contentOf(first.id)).summary)
  })

  it('언어가 다르면 따로 만들고 따로 재사용한다', async () => {
    const url = freshUrl()
    const summarizer = fakeSummarizer()
    const summarize = summarizeWith(summarizer)

    const korean = await saveContent({ url, locale: 'ko' })
    await summarize({ contentId: korean.id }, FIRST)
    const english = await saveContent({ url, locale: 'en' })
    await summarize({ contentId: english.id }, FIRST)

    expect(summarizer.calls.map((call) => call.language)).toEqual(['ko', 'en'])
    const shared = await sharedSummariesOf(url)
    expect(shared.map((row) => row.language).sort()).toEqual(['en', 'ko'])

    // 세 번째 사용자는 자기 언어의 것을 받는다.
    const third = await saveContent({ url, locale: 'en' })
    await summarize({ contentId: third.id }, FIRST)

    expect(summarizer.calls).toHaveLength(2)
    const row = await contentOf(third.id)
    expect(row.summary).toBe((await contentOf(english.id)).summary)
    expect(row.summaryLanguage).toBe('en')
  })

  it('페이지가 바뀌어 본문이 다르면 옛 요약을 쓰지 않는다', async () => {
    const url = freshUrl()
    const summarizer = fakeSummarizer()
    const summarize = summarizeWith(summarizer)

    const first = await saveContent({ url })
    await summarize({ contentId: first.id }, FIRST)
    const second = await saveContent({ url, text: `${BODY}고친 문장이 붙었다.` })
    await summarize({ contentId: second.id }, FIRST)

    expect(summarizer.calls).toHaveLength(2)
    expect(await sharedSummariesOf(url)).toHaveLength(2)
  })

  it('제목이 다르면 재사용하지 않는다 — 제목도 모델의 입력이다', async () => {
    const url = freshUrl()
    const summarizer = fakeSummarizer()
    const summarize = summarizeWith(summarizer)

    const first = await saveContent({ url })
    await summarize({ contentId: first.id }, FIRST)
    const second = await saveContent({ url, title: '저장한 쪽이 보낸 다른 제목' })
    await summarize({ contentId: second.id }, FIRST)

    expect(summarizer.calls).toHaveLength(2)
  })

  it('주소가 다르면 본문이 같아도 재사용하지 않는다', async () => {
    const summarizer = fakeSummarizer()
    const summarize = summarizeWith(summarizer)

    const first = await saveContent({ url: freshUrl() })
    await summarize({ contentId: first.id }, FIRST)
    const second = await saveContent({ url: freshUrl() })
    await summarize({ contentId: second.id }, FIRST)

    expect(summarizer.calls).toHaveLength(2)
  })

  it('읽기 전용 계정은 재사용할 요약이 있어도 받지 않는다', async () => {
    const url = freshUrl()
    const summarizer = fakeSummarizer()
    const summarize = summarizeWith(summarizer)

    const first = await saveContent({ url })
    await summarize({ contentId: first.id }, FIRST)
    const free = await saveContent({ url, user: FREE_USER })
    await summarize({ contentId: free.id }, FIRST)

    const row = await contentOf(free.id)
    expect(row.summaryStatus).toBe('plan_required')
    expect(row.summary).toBeNull()
    expect(summarizer.calls).toHaveLength(1)
  })

  it('한도를 다 쓴 사용자는 재사용할 요약이 있어도 기다린다', async () => {
    const url = freshUrl()
    const summarizer = fakeSummarizer()

    const first = await saveContent({ url })
    await summarizeWith(summarizer)({ contentId: first.id }, FIRST)
    // 한도는 유료에만 있다 — 체험은 한도가 없다.
    const second = await saveContent({ url, user: { paidSince: new Date() } })
    await summarizeWith(summarizer, { paid: 0 })({ contentId: second.id }, FIRST)

    const row = await contentOf(second.id)
    expect(row.summaryStatus).toBe('limit_waiting')
    expect(row.summary).toBeNull()
  })

  it('같은 주소의 잡 둘이 동시에 돌아도 재사용 행은 하나이고 둘 다 요약된다', async () => {
    const url = freshUrl()
    // 둘 다 재사용 행이 없는 것을 보고 모델까지 간 뒤에 풀린다.
    const summarizer = fakeSummarizer(gate(2))
    const summarize = summarizeWith(summarizer)

    const first = await saveContent({ url })
    const second = await saveContent({ url })
    await Promise.all([
      summarize({ contentId: first.id }, FIRST),
      summarize({ contentId: second.id }, FIRST),
    ])

    expect(summarizer.calls).toHaveLength(2)
    const [a, b] = [await contentOf(first.id), await contentOf(second.id)]
    expect(a.summaryStatus).toBe('done')
    expect(b.summaryStatus).toBe('done')
    const shared = await sharedSummariesOf(url)
    expect(shared).toHaveLength(1)
    // 남은 한 행은 둘 중 하나의 요약 그대로다 — 섞이지 않았다.
    expect([a.summary, b.summary]).toContain(shared[0]!.summary)

    // 그 뒤의 사용자는 부르지 않는다.
    const third = await saveContent({ url })
    await summarize({ contentId: third.id }, FIRST)
    expect(summarizer.calls).toHaveLength(2)
    expect((await contentOf(third.id)).summary).toBe(shared[0]!.summary)
  })

  it('YouTube 영상의 요약은 재사용하지 않는다 — 정해지지 않았다', async () => {
    const url = `https://www.youtube.com/watch?v=jNQXAC9IVRw&t=${Date.now()}`
    usedUrls.push(url)
    const summarizer = fakeSummarizer()
    const summarize = summarizeWith(summarizer)

    const first = await saveContent({ url, text: null })
    await summarize({ contentId: first.id }, FIRST)
    const second = await saveContent({ url, text: null })
    await summarize({ contentId: second.id }, FIRST)

    expect(summarizer.videoCalls).toHaveLength(2)
    expect(await sharedSummariesOf(url)).toHaveLength(0)
  })

  it('재사용 테이블에는 주소도 본문도 남지 않는다', async () => {
    const url = freshUrl()
    const first = await saveContent({ url })
    await summarizeWith(fakeSummarizer())({ contentId: first.id }, FIRST)

    const [shared] = await sharedSummariesOf(url)
    const stored = JSON.stringify(shared)
    expect(stored).not.toContain(url)
    expect(stored).not.toContain(SENTENCE.trim())
    expect(stored).not.toContain(first.id)
    expect(stored).not.toContain(first.userId)
  })
})

describe('임베딩의 사용자 간 재사용', () => {
  it('서버가 가져온 본문의 같은 주소는 두 번째 사용자부터 임베딩을 부르지 않는다', async () => {
    const url = freshUrl()
    const embedder = createFakeEmbedder()
    const embed = embedWith(embedder)

    const first = await saveContent({ url })
    await embed({ contentId: first.id }, FIRST)
    const callsAfterFirst = embedder.calls.length
    expect(callsAfterFirst).toBeGreaterThan(0)

    const second = await saveContent({ url })
    await embed({ contentId: second.id }, FIRST)

    expect(embedder.calls).toHaveLength(callsAfterFirst)
    expect((await contentOf(second.id)).embeddingStatus).toBe('done')

    const [mine, theirs] = [await chunksOf(first.id), await chunksOf(second.id)]
    expect(theirs).toHaveLength(chunkText(BODY).length)
    expect(theirs.length).toBeGreaterThan(1)
    // 청크는 받는 사용자의 것이고, 글·위치·벡터·모델은 같다.
    expect(theirs.every((chunk) => chunk.userId === second.userId)).toBe(true)
    const shape = (rows: typeof mine) =>
      rows.map((row) => ({
        chunkIndex: row.chunkIndex,
        source: row.source,
        text: row.text,
        startOffset: row.startOffset,
        endOffset: row.endOffset,
        model: row.model,
      }))
    expect(shape(theirs)).toEqual(shape(mine))
    theirs.forEach((chunk, index) => {
      expect(chunk.embedding).toHaveLength(mine[index]!.embedding.length)
      chunk.embedding.forEach((value, at) => {
        expect(value).toBeCloseTo(mine[index]!.embedding[at]!, 5)
      })
    })
    // 부르지 않았으니 비용 기록이 없다.
    expect(await callsOf(first.id)).toHaveLength(1)
    expect(await callsOf(second.id)).toHaveLength(0)
  })

  it('저장한 쪽이 보낸 본문의 임베딩은 넣지도 읽지도 않는다', async () => {
    const url = freshUrl()
    const embedder = createFakeEmbedder()
    const embed = embedWith(embedder)

    // 넣지 않는다.
    const client = await saveContent({ url, origin: 'client' })
    await embed({ contentId: client.id }, FIRST)
    expect((await contentOf(client.id)).embeddingStatus).toBe('done')
    expect(await sharedEmbeddingsOf(url)).toHaveLength(0)

    const server = await saveContent({ url, origin: 'server' })
    const before = embedder.calls.length
    await embed({ contentId: server.id }, FIRST)
    expect(embedder.calls.length).toBeGreaterThan(before)
    expect(await sharedEmbeddingsOf(url)).toHaveLength(1)

    // 읽지 않는다.
    const another = await saveContent({ url, origin: 'client' })
    const beforeAnother = embedder.calls.length
    await embed({ contentId: another.id }, FIRST)
    expect(embedder.calls.length).toBeGreaterThan(beforeAnother)
    expect(await callsOf(another.id)).toHaveLength(1)
  })

  it('모델이 다르면 재사용하지 않는다', async () => {
    const url = freshUrl()
    const first = await saveContent({ url })
    await embedWith(createFakeEmbedder({ model: 'fake-a' }))({ contentId: first.id }, FIRST)

    const other = createFakeEmbedder({ model: 'fake-b' })
    const second = await saveContent({ url })
    await embedWith(other)({ contentId: second.id }, FIRST)

    expect(other.calls.length).toBeGreaterThan(0)
    expect((await chunksOf(second.id)).every((chunk) => chunk.model === 'fake-b')).toBe(true)
    const shared = await sharedEmbeddingsOf(url)
    expect(shared.map((row) => row.model).sort()).toEqual(['fake-a', 'fake-b'])
  })

  it('페이지가 바뀌어 본문이 다르면 옛 벡터를 쓰지 않는다', async () => {
    const url = freshUrl()
    const embedder = createFakeEmbedder()
    const embed = embedWith(embedder)

    const first = await saveContent({ url })
    await embed({ contentId: first.id }, FIRST)
    const before = embedder.calls.length
    const second = await saveContent({ url, text: `${BODY}고친 문장이 붙었다.` })
    await embed({ contentId: second.id }, FIRST)

    expect(embedder.calls.length).toBeGreaterThan(before)
    expect(await sharedEmbeddingsOf(url)).toHaveLength(2)
  })

  it('제목·설명만 있는 콘텐츠의 임베딩은 재사용하지 않는다', async () => {
    const url = freshUrl()
    const embedder = createFakeEmbedder()
    const embed = embedWith(embedder)

    const first = await saveContent({ url, text: null })
    await embed({ contentId: first.id }, FIRST)
    const second = await saveContent({ url, text: null })
    await embed({ contentId: second.id }, FIRST)

    expect(embedder.calls).toHaveLength(2)
    expect(await sharedEmbeddingsOf(url)).toHaveLength(0)
  })

  it('읽기 전용 계정은 재사용할 벡터가 있어도 받지 않는다', async () => {
    const url = freshUrl()
    const embedder = createFakeEmbedder()
    const embed = embedWith(embedder)

    const first = await saveContent({ url })
    await embed({ contentId: first.id }, FIRST)
    const free = await saveContent({ url, user: FREE_USER })
    await embed({ contentId: free.id }, FIRST)

    expect((await contentOf(free.id)).embeddingStatus).toBe('waiting')
    expect(await chunksOf(free.id)).toHaveLength(0)
  })

  it('같은 주소의 잡 둘이 동시에 돌아도 재사용 벡터는 한 벌이다', async () => {
    const url = freshUrl()
    const wait = gate(2)
    let held = 0
    // 두 잡의 첫 호출만 붙잡는다 — 둘 다 재사용 행이 없는 것을 본 뒤에 풀린다.
    const embedder: FakeEmbedder = createFakeEmbedder({
      onCall: () => {
        held += 1
        return held <= 2 ? wait() : undefined
      },
    })
    const embed = embedWith(embedder)

    const first = await saveContent({ url, text: SENTENCE.repeat(10) })
    const second = await saveContent({ url, text: SENTENCE.repeat(10) })
    await Promise.all([
      embed({ contentId: first.id }, FIRST),
      embed({ contentId: second.id }, FIRST),
    ])

    expect((await contentOf(first.id)).embeddingStatus).toBe('done')
    expect((await contentOf(second.id)).embeddingStatus).toBe('done')
    const shared = await sharedEmbeddingsOf(url)
    expect(shared).toHaveLength(1)
    const vectors = await db.drizzle
      .select({ chunkIndex: sharedEmbeddingChunks.chunkIndex })
      .from(sharedEmbeddingChunks)
      .where(eq(sharedEmbeddingChunks.sharedEmbeddingId, shared[0]!.id))
      .orderBy(asc(sharedEmbeddingChunks.chunkIndex))
    const expected = chunkText(SENTENCE.repeat(10)).length
    expect(shared[0]!.chunkCount).toBe(expected)
    expect(vectors.map((row) => row.chunkIndex)).toEqual(
      Array.from({ length: expected }, (_, index) => index),
    )
  })
})

describe('저장부터 요약·임베딩까지', () => {
  it('두 번째 사용자가 같은 공개 주소를 저장하면 LLM도 임베딩도 부르지 않는다', async () => {
    const url = freshUrl()
    const summarizer = fakeSummarizer()
    const embedder = createFakeEmbedder()
    const summarize = summarizeWith(summarizer)
    const embed = embedWith(embedder)
    // 서버가 그 주소에서 가져온 페이지.
    const process = createContentProcessHandler({
      db,
      fetchPage: (fetched) => Promise.resolve({ url: fetched, html: ARTICLE_HTML }),
      log,
    })

    /** 웹에서 주소만 저장한 것처럼: 본문 없이 들어와 처리 → 요약 → 임베딩을 거친다. */
    const save = async () => {
      const saved = await saveContent({
        url,
        text: null,
        title: null,
        values: { metadataStatus: 'pending' },
      })
      await process({ contentId: saved.id }, FIRST)
      await summarize({ contentId: saved.id }, FIRST)
      await embed({ contentId: saved.id }, FIRST)
      return saved
    }

    const first = await save()
    const [body] = await db.drizzle
      .select()
      .from(contentBodies)
      .where(eq(contentBodies.contentId, first.id))
    // 처리 잡이 가져온 본문에는 서버가 가져왔다는 표시가 있다.
    expect(body!.origin).toBe('server')
    expect(body!.text).toBe(extractPage(ARTICLE_HTML, url).bodyText)
    expect(summarizer.calls).toHaveLength(1)
    const embedCalls = embedder.calls.length
    expect(embedCalls).toBeGreaterThan(0)

    const second = await save()

    expect(summarizer.calls).toHaveLength(1)
    expect(embedder.calls).toHaveLength(embedCalls)
    const row = await contentOf(second.id)
    expect(row.summaryStatus).toBe('done')
    expect(row.summary).toBe((await contentOf(first.id)).summary)
    expect(row.embeddingStatus).toBe('done')
    expect(await chunksOf(second.id)).toHaveLength((await chunksOf(first.id)).length)
    expect(await callsOf(second.id)).toHaveLength(0)
  })

  it('저장한 쪽이 본문을 보낸 콘텐츠는 처리 잡을 거쳐도 서버가 가져온 본문이 되지 않는다', async () => {
    const url = freshUrl()
    let fetched = 0
    const process = createContentProcessHandler({
      db,
      fetchPage: (target) => {
        fetched += 1
        return Promise.resolve({ url: target, html: ARTICLE_HTML })
      },
      log,
    })

    const saved = await saveContent({
      url,
      origin: 'client',
      values: { metadataStatus: 'pending' },
    })
    await process({ contentId: saved.id }, FIRST)

    const [body] = await db.drizzle
      .select()
      .from(contentBodies)
      .where(eq(contentBodies.contentId, saved.id))
    expect(fetched).toBe(0)
    expect(body!.origin).toBe('client')
    expect(body!.text).toBe(BODY)
  })
})

describe('계정 삭제와 재사용', () => {
  it('처음 만든 사용자가 계정을 지워도 재사용 행은 남고 다른 사용자의 콘텐츠는 그대로다', async () => {
    const url = freshUrl()
    const summarizer = fakeSummarizer()
    const embedder = createFakeEmbedder()
    const summarize = summarizeWith(summarizer)
    const embed = embedWith(embedder)

    const first = await saveContent({ url })
    await summarize({ contentId: first.id }, FIRST)
    await embed({ contentId: first.id }, FIRST)
    const second = await saveContent({ url })
    await summarize({ contentId: second.id }, FIRST)
    await embed({ contentId: second.id }, FIRST)
    const before = { content: await contentOf(second.id), chunks: await chunksOf(second.id) }
    const embedCalls = embedder.calls.length

    // 계정 삭제는 `users` 행 하나를 지우는 것이다 (architecture.md §8).
    await db.drizzle.delete(users).where(eq(users.id, first.userId))

    expect(await db.drizzle.select().from(contents).where(eq(contents.id, first.id))).toEqual([])
    expect(await chunksOf(first.id)).toEqual([])
    // 두 번째 사용자의 것은 그대로다.
    expect(await contentOf(second.id)).toEqual(before.content)
    expect(await chunksOf(second.id)).toEqual(before.chunks)
    // 재사용 행도 남아, 그 뒤의 사용자가 부르지 않고 받는다.
    expect(await sharedSummariesOf(url)).toHaveLength(1)
    expect(await sharedEmbeddingsOf(url)).toHaveLength(1)

    const third = await saveContent({ url })
    await summarize({ contentId: third.id }, FIRST)
    await embed({ contentId: third.id }, FIRST)

    expect(summarizer.calls).toHaveLength(1)
    expect(embedder.calls).toHaveLength(embedCalls)
    expect((await contentOf(third.id)).summary).toBe(before.content.summary)
    expect(await chunksOf(third.id)).toHaveLength(before.chunks.length)
  })

  it('재사용 테이블은 DB에서 계정도 콘텐츠도 가리키지 않는다', async () => {
    const result = await db.drizzle.execute<{ table_name: string; references: string }>(sql`
      select tc.table_name, ccu.table_name as "references"
      from information_schema.table_constraints tc
      join information_schema.constraint_column_usage ccu
        on ccu.constraint_name = tc.constraint_name and ccu.constraint_schema = tc.constraint_schema
      where tc.constraint_type = 'FOREIGN KEY'
        and tc.table_schema = 'public'
        and tc.table_name like 'shared\\_%'
    `)

    // 벡터가 자기 머리 행을 가리키는 것 하나뿐이다.
    expect(result.rows).toEqual([
      { table_name: 'shared_embedding_chunks', references: 'shared_embeddings' },
    ])

    const columns = await db.drizzle.execute<{ column_name: string }>(sql`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name like 'shared\\_%'
    `)
    const names = columns.rows.map((row) => row.column_name)
    expect(names).not.toContain('user_id')
    expect(names).not.toContain('content_id')
    expect(names).not.toContain('url')
    expect(names).not.toContain('normalized_url')
    expect(names).not.toContain('text')
  })
})
