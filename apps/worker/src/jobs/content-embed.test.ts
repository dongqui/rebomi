import { randomUUID } from 'node:crypto'
import { EMBEDDING_DIMENSIONS, EMBEDDING_MAX_CHUNKS, chunkText } from '@rebomi/core'
import { asc, createDb, eq, schema, sql, type Db } from '@rebomi/db'
import {
  EmbedderError,
  createFakeEmbedder,
  fakeVectorOf,
  type Embedder,
  type FakeEmbedder,
} from '@rebomi/embedding'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { fetchPage, type FetchedPage } from '../fetch-page.js'
import { startWorker, type Worker } from '../index.js'
import {
  FIXTURE_ADDRESS,
  html,
  startFixtureServer,
  type FixtureServer,
} from '../testing/fixture-server.js'
import { ARTICLE_FIRST_SENTENCE, ARTICLE_HTML, NO_BODY_HTML } from '../testing/pages.js'
import { createAiBacklogHandler } from './ai-backlog.js'
import { createContentEmbedHandler } from './content-embed.js'
import { createContentProcessHandler } from './content-process.js'

/*
 * 임베딩 잡의 통합 테스트. 실제 Postgres(pgvector)와 pg-boss를 쓰고 임베딩은 가짜다 — 외부를
 * 부르지 않는다.
 */

const connectionString = process.env.DATABASE_URL

const { aiUsage, contents, contentBodies, contentChunks, llmCalls, users } = schema

let db: Db
let server: FixtureServer
let worker: Worker | undefined
const createdUserIds: string[] = []
let logs: Array<{ message: string; context?: unknown }> = []

beforeAll(async () => {
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL이 없습니다. `cp .env.example .env` 후 docker compose로 DB를 띄우세요.',
    )
  }
  db = createDb(connectionString)
  server = await startFixtureServer()
  server.on('/article', (_request, response) => html(response, ARTICLE_HTML))
  server.on('/no-body', (_request, response) => html(response, NO_BODY_HTML))
})

afterEach(async () => {
  await worker?.destroy()
  worker = undefined
  logs = []
})

afterAll(async () => {
  for (const id of createdUserIds) await db.drizzle.delete(users).where(eq(users.id, id))
  await db.close()
  await server.close()
})

const FAST_RETRY = { retryLimit: 3, retryDelay: 0, retryBackoff: false }

const DAY_MS = 24 * 60 * 60 * 1000

type StartOptions = {
  now?: () => Date
  limits?: { paid: number }
  /** false면 임베딩 큐만 만들고 소비하지 않는다 (제공자를 정하지 않은 환경). */
  consume?: boolean
  fetchPage?: (url: string) => Promise<FetchedPage>
}

async function start(embedder: Embedder, options: StartOptions = {}): Promise<Worker> {
  const log = (message: string, context?: unknown) => void logs.push({ message, context })
  const enqueueEmbedding = async (contentId: string) => {
    await worker!.sendContentEmbed({ contentId }, FAST_RETRY)
  }
  worker = await startWorker({
    connectionString: connectionString!,
    queue: `noop-test-${randomUUID()}`,
    schedule: false,
    pollingIntervalSeconds: 0.5,
    log,
    contentProcess: {
      queue: `content-process-test-${randomUUID()}`,
      handler: createContentProcessHandler({
        db,
        fetchPage:
          options.fetchPage ?? ((url) => fetchPage(url, { allowedAddresses: [FIXTURE_ADDRESS] })),
        enqueueEmbedding,
        log,
      }),
    },
    contentEmbed: {
      queue: `content-embed-test-${randomUUID()}`,
      handler:
        options.consume === false
          ? undefined
          : createContentEmbedHandler({
              db,
              embedder,
              log,
              now: options.now,
              limits: options.limits,
            }),
    },
    aiBacklog: {
      queue: `ai-backlog-test-${randomUUID()}`,
      schedule: false,
      handler: createAiBacklogHandler({
        db,
        enqueueSummary: () => Promise.resolve(),
        enqueueEmbedding,
        log,
        now: options.now,
        limits: options.limits,
        // 다른 테스트 파일의 사용자를 건드리지 않게 이 파일이 만든 사용자만 본다.
        userIds: createdUserIds,
      }),
    },
  })
  return worker
}

const SENTENCE = '저장한 글을 다시 만나게 하는 방법을 설명하는 문장이다. '
const LONG_TEXT = SENTENCE.repeat(120)

async function saveContent(
  options: {
    text?: string | null
    user?: Partial<typeof users.$inferInsert>
    values?: Partial<typeof contents.$inferInsert>
  } = {},
): Promise<{ id: string; userId: string }> {
  const [user] = await db.drizzle
    .insert(users)
    .values({ email: `e-${randomUUID()}@example.com`, ...options.user })
    .returning()
  createdUserIds.push(user!.id)

  const url = options.values?.url ?? `https://example.com/${randomUUID()}`
  const text = options.text === undefined ? LONG_TEXT : options.text
  const [row] = await db.drizzle
    .insert(contents)
    .values({
      userId: user!.id,
      url,
      normalizedUrl: url,
      title: '다시 만나는 글',
      domain: 'example.com',
      source: 'extension',
      resurfacingIncluded: true,
      metadataStatus: 'done',
      extractionLevel: text === null ? 'metadata_only' : 'full',
      ...options.values,
    })
    .returning()
  if (text !== null) await db.drizzle.insert(contentBodies).values({ contentId: row!.id, text })
  return { id: row!.id, userId: user!.id }
}

async function contentOf(id: string) {
  const [row] = await db.drizzle.select().from(contents).where(eq(contents.id, id))
  return row!
}

const chunksOf = (contentId: string) =>
  db.drizzle
    .select()
    .from(contentChunks)
    .where(eq(contentChunks.contentId, contentId))
    .orderBy(asc(contentChunks.chunkIndex))

const callsOf = (contentId: string) =>
  db.drizzle.select().from(llmCalls).where(eq(llmCalls.contentId, contentId))

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 15_000
  for (;;) {
    const value = await read()
    if (done(value)) return value
    if (Date.now() > deadline) throw new Error('기다리던 상태가 오지 않았다')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

const settled = (id: string) =>
  waitFor(
    () => contentOf(id),
    (row) => row.embeddingStatus !== 'pending',
  )

const logged = (message: string, count = 1) =>
  waitFor(
    () => Promise.resolve(logs.filter((entry) => entry.message === message)),
    (found) => found.length >= count,
  )

/** 키워드 검색(PGroonga)으로 그 콘텐츠가 잡히는가. `apps/api` 의 검색과 같은 식이다. */
async function foundByKeyword(contentId: string, keyword: string): Promise<boolean> {
  const result = await db.drizzle.execute(
    sql`select id from contents
        where id = ${contentId}
          and array[title, description, url, domain, note, summary, (summary_points)::text] &@ ${keyword}`,
  )
  return result.rows.length === 1
}

/** 호출마다 정한 오류를 던지는 가짜 임베딩. `failures` 를 다 쓰면 성공한다. */
function failingEmbedder(failures: EmbedderError[]): FakeEmbedder {
  const queue = [...failures]
  return createFakeEmbedder({
    onCall: () => {
      const next = queue.shift()
      if (next) throw next
    },
  })
}

describe('임베딩 잡', () => {
  it('DB와 core의 벡터 차원이 같다', () => {
    expect(schema.EMBEDDING_DIMENSIONS).toBe(EMBEDDING_DIMENSIONS)
  })

  it('본문이 있는 콘텐츠는 청크마다 벡터가 저장되고 상태가 완료다', async () => {
    const embedder = createFakeEmbedder()
    const running = await start(embedder)
    const content = await saveContent()

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('done')

    const expected = chunkText(LONG_TEXT)
    expect(expected.length).toBeGreaterThan(1)
    const rows = await chunksOf(content.id)
    expect(rows.map((row) => row.chunkIndex)).toEqual(expected.map((chunk) => chunk.index))
    for (const [index, row] of rows.entries()) {
      const chunk = expected[index]!
      expect(row).toMatchObject({
        userId: content.userId,
        source: 'body',
        text: chunk.text,
        startOffset: chunk.start,
        endOffset: chunk.end,
        model: 'fake-embedding',
      })
      // 저장된 글은 본문의 그 구간이다 — 검색이 일치한 구절로 보여 준다.
      expect(LONG_TEXT.slice(row.startOffset, row.endOffset)).toBe(row.text)
      expect(row.embedding).toHaveLength(EMBEDDING_DIMENSIONS)
      // 모델에는 제목을 붙인 글을 넣었고, 저장된 벡터는 그 글의 벡터다.
      const stored = fakeVectorOf(`document:다시 만나는 글\n\n${chunk.text}`)
      expect(row.embedding[0]).toBeCloseTo(stored[0]!, 5)
      expect(row.embedding[1023]).toBeCloseTo(stored[1023]!, 5)
    }

    // 문서로 한 번 불렀다.
    expect(embedder.calls).toHaveLength(1)
    expect(embedder.calls[0]!.kind).toBe('document')
    expect(embedder.calls[0]!.texts).toHaveLength(expected.length)

    // 입력량이 남는다 — 건당 비용을 계산할 수 있다.
    expect(await callsOf(content.id)).toMatchObject([
      {
        userId: content.userId,
        purpose: 'embedding',
        model: 'fake-embedding',
        inputTokens: embedder.calls[0]!.texts.reduce((sum, text) => sum + text.length, 0),
        outputTokens: 0,
        costMicroUsd: 0,
      },
    ])
  })

  it('저장된 벡터를 코사인 거리로 찾을 수 있다', async () => {
    const running = await start(createFakeEmbedder())
    // 청크마다 글이 다르게 문장에 번호를 붙인다.
    const text = Array.from({ length: 120 }, (_unused, index) => `${index}번째 ${SENTENCE}`).join(
      '',
    )
    const content = await saveContent({ text })
    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)
    await settled(content.id)
    const [, second] = await chunksOf(content.id)

    // 둘째 청크의 벡터로 물으면 둘째 청크가 가장 가깝다.
    const query = JSON.stringify(second!.embedding)
    const nearest = await db.drizzle.execute<{ chunk_index: number; distance: number }>(
      sql`select chunk_index, embedding <=> ${query}::vector as distance
          from content_chunks
          where user_id = ${content.userId}
          order by embedding <=> ${query}::vector
          limit 1`,
    )

    expect(nearest.rows[0]!.chunk_index).toBe(1)
    expect(Number(nearest.rows[0]!.distance)).toBeCloseTo(0, 5)
  })

  it('긴 본문(상한 20만 자)은 청크 수의 상한까지만 임베딩한다', async () => {
    const embedder = createFakeEmbedder()
    const running = await start(embedder)
    const content = await saveContent({ text: SENTENCE.repeat(7_000).slice(0, 200_000) })

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('done')
    expect(await chunksOf(content.id)).toHaveLength(EMBEDDING_MAX_CHUNKS)
  })

  it('본문이 없으면 제목과 설명으로 한 청크를 임베딩한다', async () => {
    const embedder = createFakeEmbedder()
    const running = await start(embedder)
    const content = await saveContent({
      text: null,
      values: { description: '저장한 글을 다시 보게 만드는 방법' },
    })

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('done')
    expect(await chunksOf(content.id)).toMatchObject([
      {
        chunkIndex: 0,
        source: 'metadata',
        text: '다시 만나는 글\n\n저장한 글을 다시 보게 만드는 방법',
      },
    ])
    expect(embedder.calls[0]!.texts).toEqual([
      '다시 만나는 글\n\n저장한 글을 다시 보게 만드는 방법',
    ])
  })

  it('본문도 제목도 설명도 없으면 부르지 않고 "임베딩할 글 없음"이다', async () => {
    const embedder = createFakeEmbedder()
    const running = await start(embedder)
    const content = await saveContent({ text: null, values: { title: null } })

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('no_content')
    expect(embedder.calls).toHaveLength(0)
    expect(await chunksOf(content.id)).toEqual([])
  })

  it('YouTube 영상은 저장한 쪽이 보낸 글이 있어도 제목과 설명만 임베딩한다', async () => {
    const embedder = createFakeEmbedder()
    const running = await start(embedder)
    const content = await saveContent({
      text: '댓글과 추천 목록이다. '.repeat(200),
      values: { url: `https://www.youtube.com/watch?v=jNQXAC9IVRw&t=${Date.now()}` },
    })

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    await settled(content.id)
    expect(await chunksOf(content.id)).toMatchObject([
      { source: 'metadata', text: '다시 만나는 글' },
    ])
  })

  it('일시 오류는 다시 시도해서 성공한다', async () => {
    const embedder = failingEmbedder([
      new EmbedderError('transient', 'http_429'),
      new EmbedderError('transient', 'network'),
    ])
    const running = await start(embedder)
    const content = await saveContent()

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('done')
    expect(embedder.calls).toHaveLength(3)
    expect((await chunksOf(content.id)).length).toBeGreaterThan(0)
    expect(await logged('worker: content-embed will retry', 2)).toHaveLength(2)
  })

  it('재시도를 다 쓰면 실패로 남고, 콘텐츠는 그대로이며 키워드 검색에 나온다', async () => {
    const error = () => new EmbedderError('transient', 'http_503')
    const embedder = failingEmbedder([error(), error(), error(), error(), error()])
    const running = await start(embedder)
    const content = await saveContent()

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    const row = await settled(content.id)
    expect(row).toMatchObject({
      embeddingStatus: 'failed',
      // 다른 축은 건드리지 않는다.
      archiveState: 'saved',
      metadataStatus: 'done',
      summaryStatus: 'pending',
      extractionLevel: 'full',
    })
    // 첫 시도 + 재시도 3번.
    expect(embedder.calls).toHaveLength(4)
    expect(await chunksOf(content.id)).toEqual([])
    expect(await callsOf(content.id)).toEqual([])
    expect(await foundByKeyword(content.id, '만나는')).toBe(true)
  })

  it('다시 해도 같은 오류는 재시도 없이 실패로 남는다', async () => {
    const embedder = failingEmbedder([new EmbedderError('permanent', 'http_400')])
    const running = await start(embedder)
    const content = await saveContent()

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('failed')
    expect(embedder.calls).toHaveLength(1)
    // 오류의 이유만 로그에 남는다.
    const [entry] = await logged('worker: content-embed failed')
    expect(entry!.context).toMatchObject({ contentId: content.id, reason: 'http_400' })
  })

  it('이미 끝난 콘텐츠와 지워진 콘텐츠의 잡은 아무것도 하지 않는다', async () => {
    const embedder = createFakeEmbedder()
    const running = await start(embedder)
    const content = await saveContent({ values: { embeddingStatus: 'done' } })

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)
    await running.sendContentEmbed({ contentId: randomUUID() }, FAST_RETRY)

    await logged('worker: content-embed skipped', 2)
    expect(embedder.calls).toHaveLength(0)
    expect((await contentOf(content.id)).embeddingStatus).toBe('done')
  })

  it('다시 임베딩하면 옛 청크가 남지 않고 새 청크로 바뀐다', async () => {
    const embedder = createFakeEmbedder()
    const running = await start(embedder)
    const content = await saveContent()
    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)
    await settled(content.id)
    const before = await chunksOf(content.id)
    expect(before.length).toBeGreaterThan(1)

    // 본문이 바뀌었다 (나중에 채워진 본문).
    const newText = '새로 채워진 짧은 본문이다.'
    await db.drizzle
      .update(contentBodies)
      .set({ text: newText })
      .where(eq(contentBodies.contentId, content.id))
    await db.drizzle
      .update(contents)
      .set({ embeddingStatus: 'pending' })
      .where(eq(contents.id, content.id))
    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    await logged('worker: content-embed done', 2)
    const after = await chunksOf(content.id)
    expect(after).toMatchObject([{ chunkIndex: 0, source: 'body', text: newText }])
    expect(before.map((row) => row.id)).not.toContain(after[0]!.id)
    expect((await contentOf(content.id)).embeddingStatus).toBe('done')
  })

  it('다시 임베딩이 실패하면 옛 청크를 그대로 둔다', async () => {
    const embedder = failingEmbedder([])
    const running = await start(embedder)
    const content = await saveContent()
    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)
    await settled(content.id)
    const before = await chunksOf(content.id)

    await db.drizzle
      .update(contents)
      .set({ embeddingStatus: 'pending' })
      .where(eq(contents.id, content.id))
    const failing = createContentEmbedHandler({
      db,
      embedder: failingEmbedder([new EmbedderError('permanent', 'http_400')]),
      log: () => {},
    })
    await failing({ contentId: content.id }, { retryCount: 0, isLast: false })

    expect((await contentOf(content.id)).embeddingStatus).toBe('failed')
    expect((await chunksOf(content.id)).map((row) => row.id)).toEqual(before.map((row) => row.id))
  })
})

describe('임베딩 잡 — 휴지통과 링크 소멸', () => {
  it('휴지통의 콘텐츠는 임베딩하지 않고 기다리다가, 복구하면 다시 처리된다', async () => {
    const embedder = createFakeEmbedder()
    const running = await start(embedder)
    const content = await saveContent({
      values: { archiveState: 'trashed', trashedAt: new Date() },
    })

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('waiting')
    expect(embedder.calls).toHaveLength(0)

    // 휴지통에 있는 동안에는 다시 보내지 않는다.
    await running.sendAiBacklog()
    await logged('worker: ai-backlog done')
    expect((await contentOf(content.id)).embeddingStatus).toBe('waiting')

    // 복구하면 다음 실행에서 임베딩 큐로 간다.
    await db.drizzle
      .update(contents)
      .set({ archiveState: 'saved', trashedAt: null })
      .where(eq(contents.id, content.id))
    await running.sendAiBacklog()

    expect(
      (
        await waitFor(
          () => contentOf(content.id),
          (row) => row.embeddingStatus === 'done',
        )
      ).embeddingStatus,
    ).toBe('done')
    expect((await chunksOf(content.id)).length).toBeGreaterThan(0)
  })

  it('임베딩된 콘텐츠를 휴지통에 보내도 청크는 남고, 완전히 지우면 함께 지워진다', async () => {
    const running = await start(createFakeEmbedder())
    const content = await saveContent()
    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)
    await settled(content.id)
    const count = (await chunksOf(content.id)).length

    await db.drizzle
      .update(contents)
      .set({ archiveState: 'trashed', trashedAt: new Date() })
      .where(eq(contents.id, content.id))
    expect(await chunksOf(content.id)).toHaveLength(count)

    await db.drizzle.delete(contents).where(eq(contents.id, content.id))
    expect(await chunksOf(content.id)).toEqual([])
  })

  it('링크 소멸 콘텐츠는 임베딩하지 않고, 되살아나면 다시 처리된다', async () => {
    const embedder = createFakeEmbedder()
    const running = await start(embedder)
    const content = await saveContent({ values: { linkState: 'dead' } })

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('waiting')
    const [entry] = await logged('worker: content-embed skipped')
    expect(entry!.context).toMatchObject({ reason: 'dead_link' })

    // 소멸인 동안에는 다시 보내지 않는다 — 한 시간마다 헛도는 잡이 생기지 않는다.
    await running.sendAiBacklog()
    await logged('worker: ai-backlog done')
    expect((await contentOf(content.id)).embeddingStatus).toBe('waiting')
    expect(embedder.calls).toHaveLength(0)

    await db.drizzle.update(contents).set({ linkState: 'ok' }).where(eq(contents.id, content.id))
    await running.sendAiBacklog()

    await waitFor(
      () => contentOf(content.id),
      (row) => row.embeddingStatus === 'done',
    )
    expect(embedder.calls).toHaveLength(1)
  })
})

describe('임베딩 잡 — 요금제', () => {
  const NOW = new Date('2026-12-04T03:00:00Z')
  const now = () => NOW
  /** 체험이 끝난 지 오래된 가입 시각. */
  const LONG_AGO = new Date(NOW.getTime() - 60 * DAY_MS)

  it('읽기 전용 계정의 콘텐츠는 임베딩하지 않고 기다린다. 유료가 되면 처리된다', async () => {
    const embedder = createFakeEmbedder()
    const running = await start(embedder, { now })
    const content = await saveContent({ user: { trialStartedAt: LONG_AGO } })

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('waiting')
    expect(embedder.calls).toHaveLength(0)
    expect(await chunksOf(content.id)).toEqual([])

    // 읽기 전용인 동안에는 다시 보내지 않는다.
    await running.sendAiBacklog()
    await logged('worker: ai-backlog done')
    expect((await contentOf(content.id)).embeddingStatus).toBe('waiting')

    await db.drizzle.update(users).set({ paidSince: NOW }).where(eq(users.id, content.userId))
    await running.sendAiBacklog()

    await waitFor(
      () => contentOf(content.id),
      (row) => row.embeddingStatus === 'done',
    )
    expect((await chunksOf(content.id)).length).toBeGreaterThan(0)
  })

  it('체험·유료의 임베딩은 AI 처리 수를 올리지 않는다 — 요약이 콘텐츠마다 한 번 센다', async () => {
    const running = await start(createFakeEmbedder(), { now })
    const content = await saveContent({ user: { paidSince: LONG_AGO } })
    await db.drizzle.insert(aiUsage).values({ userId: content.userId, period: '2026-12', count: 7 })

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('done')
    const [usage] = await db.drizzle
      .select()
      .from(aiUsage)
      .where(eq(aiUsage.userId, content.userId))
    expect(usage!.count).toBe(7)
  })

  it('한도를 다 쓴 사용자의 콘텐츠는 기다리고, 달이 바뀌면 처리된다', async () => {
    let at = NOW
    const embedder = createFakeEmbedder()
    const running = await start(embedder, { now: () => at, limits: { paid: 2 } })
    const content = await saveContent({ user: { paidSince: LONG_AGO } })
    await db.drizzle.insert(aiUsage).values({ userId: content.userId, period: '2026-12', count: 2 })

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('waiting')
    expect(embedder.calls).toHaveLength(0)

    // 같은 달에는 다시 보내지 않는다.
    await running.sendAiBacklog()
    await logged('worker: ai-backlog done')
    expect((await contentOf(content.id)).embeddingStatus).toBe('waiting')

    at = new Date('2027-01-01T00:10:00Z')
    await running.sendAiBacklog()

    await waitFor(
      () => contentOf(content.id),
      (row) => row.embeddingStatus === 'done',
    )
  })

  it('체험 사용자는 예전 한도(300)를 넘겨도 임베딩한다 — 체험은 한도가 없다', async () => {
    const embedder = createFakeEmbedder()
    // 한도를 갈아끼우지 않는다 — 실제 `AI_LIMITS` 로 돈다.
    const running = await start(embedder, { now })
    const content = await saveContent({ user: { trialStartedAt: NOW } })
    await db.drizzle.insert(aiUsage).values({ userId: content.userId, period: 'trial', count: 300 })

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('done')
    expect((await chunksOf(content.id)).length).toBeGreaterThan(0)
  })

  it('체험 때 기다리던 임베딩은 다시 볼 때 처리된다 — 처리 수가 예전 한도를 넘었어도', async () => {
    const running = await start(createFakeEmbedder(), { now })
    const content = await saveContent({
      user: { trialStartedAt: NOW },
      values: { embeddingStatus: 'waiting' },
    })
    await db.drizzle.insert(aiUsage).values({ userId: content.userId, period: 'trial', count: 300 })

    await running.sendAiBacklog()

    await waitFor(
      () => contentOf(content.id),
      (row) => row.embeddingStatus === 'done',
    )
  })

  it('유료의 월 1,000개 한도는 그대로다 — 다 쓰면 임베딩도 기다린다', async () => {
    const embedder = createFakeEmbedder()
    // 한도를 갈아끼우지 않는다 — 실제 `AI_LIMITS` 로 돈다.
    const running = await start(embedder, { now })
    const content = await saveContent({ user: { paidSince: LONG_AGO } })
    await db.drizzle
      .insert(aiUsage)
      .values({ userId: content.userId, period: '2026-12', count: 1000 })

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('waiting')
    expect(embedder.calls).toHaveLength(0)
  })

  it('한도를 다 썼어도 요약이 이미 만들어진 콘텐츠는 임베딩한다 — 이미 센 콘텐츠다', async () => {
    const embedder = createFakeEmbedder()
    const running = await start(embedder, { now, limits: { paid: 1 } })
    const content = await saveContent({
      user: { paidSince: LONG_AGO },
      values: { summaryStatus: 'done', summary: '요약' },
    })
    await db.drizzle.insert(aiUsage).values({ userId: content.userId, period: '2026-12', count: 1 })

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('done')
  })

  it('요약이 한도로 기다리는 콘텐츠는 임베딩도 함께 기다린다', async () => {
    const embedder = createFakeEmbedder()
    const running = await start(embedder, { now, limits: { paid: 1 } })
    const content = await saveContent({
      user: { paidSince: LONG_AGO },
      values: { summaryStatus: 'limit_waiting' },
    })
    await db.drizzle.insert(aiUsage).values({ userId: content.userId, period: '2026-12', count: 1 })

    await running.sendContentEmbed({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('waiting')
    expect(embedder.calls).toHaveLength(0)

    // 요약이 기다리는 동안에는 임베딩만 따로 보내지 않는다.
    await running.sendAiBacklog()
    await logged('worker: ai-backlog done')
    expect((await contentOf(content.id)).embeddingStatus).toBe('waiting')
  })

  it('한도가 찬 사용자의 대기 콘텐츠 중 요약이 만들어진 것만 다시 보낸다', async () => {
    const embedder = createFakeEmbedder()
    const running = await start(embedder, { now, limits: { paid: 1 } })
    const summarized = await saveContent({
      user: { paidSince: LONG_AGO },
      values: { summaryStatus: 'done', summary: '요약', embeddingStatus: 'waiting' },
    })
    await db.drizzle
      .insert(aiUsage)
      .values({ userId: summarized.userId, period: '2026-12', count: 1 })
    const url = `https://example.com/${randomUUID()}`
    const [other] = await db.drizzle
      .insert(contents)
      .values({
        userId: summarized.userId,
        url,
        normalizedUrl: url,
        title: '요약이 없는 글',
        domain: 'example.com',
        source: 'web',
        resurfacingIncluded: true,
        metadataStatus: 'done',
        summaryStatus: 'no_content',
        embeddingStatus: 'waiting',
      })
      .returning()

    await running.sendAiBacklog()

    await waitFor(
      () => contentOf(summarized.id),
      (row) => row.embeddingStatus === 'done',
    )
    expect((await contentOf(other!.id)).embeddingStatus).toBe('waiting')
  })
})

describe('임베딩 잡 — 저장에서 임베딩까지', () => {
  const insertSaved = async (path: string, values: Partial<typeof contents.$inferInsert> = {}) => {
    const [user] = await db.drizzle
      .insert(users)
      .values({ email: `e-${randomUUID()}@example.com` })
      .returning()
    createdUserIds.push(user!.id)
    const url = `${server.origin}${path}?${randomUUID()}`
    const [row] = await db.drizzle
      .insert(contents)
      .values({
        userId: user!.id,
        url,
        normalizedUrl: url,
        domain: 'localhost',
        source: 'web',
        resurfacingIncluded: true,
        ...values,
      })
      .returning()
    return row!
  }

  it('URL만 저장해도 처리 잡이 본문을 채운 뒤 청크 임베딩이 생긴다', async () => {
    const running = await start(createFakeEmbedder())
    const content = await insertSaved('/article')
    expect(content.embeddingStatus).toBe('pending')

    await running.sendContentProcess({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('done')
    const rows = await chunksOf(content.id)
    expect(rows.length).toBeGreaterThan(0)
    expect(rows[0]).toMatchObject({ source: 'body' })
    expect(rows.map((row) => row.text).join(' ')).toContain(ARTICLE_FIRST_SENTENCE)
  })

  it('본문을 뽑지 못한 페이지는 가져온 제목으로 임베딩한다', async () => {
    const running = await start(createFakeEmbedder())
    const content = await insertSaved('/no-body')

    await running.sendContentProcess({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('done')
    expect(await chunksOf(content.id)).toMatchObject([
      { source: 'metadata', text: '로그인이 필요한 앱' + String.fromCharCode(10, 10) + '앱 설명' },
    ])
  })

  it('페이지를 가져오지 못해도 저장한 쪽이 보낸 제목으로 임베딩한다', async () => {
    const running = await start(createFakeEmbedder())
    const content = await insertSaved('/missing', { title: '보낸 제목' })

    await running.sendContentProcess({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).embeddingStatus).toBe('done')
    expect((await contentOf(content.id)).metadataStatus).toBe('failed')
    expect(await chunksOf(content.id)).toMatchObject([{ source: 'metadata', text: '보낸 제목' }])
  })

  it('다시 처리해 본문이 채워지면 제목으로 만든 옛 임베딩이 본문 청크로 바뀐다', async () => {
    const running = await start(createFakeEmbedder())
    // 처음에는 가져오지 못해 제목으로만 임베딩됐고, 링크가 되살아나 처리를 다시 한다.
    const content = await insertSaved('/article', { title: '보낸 제목', embeddingStatus: 'done' })
    await db.drizzle.insert(contentChunks).values({
      contentId: content.id,
      userId: content.userId,
      chunkIndex: 0,
      source: 'metadata',
      text: '보낸 제목',
      startOffset: 0,
      endOffset: 5,
      embedding: fakeVectorOf('옛 벡터'),
      model: 'fake-embedding',
    })

    await running.sendContentProcess({ contentId: content.id }, FAST_RETRY)

    await logged('worker: content-embed done')
    const rows = await chunksOf(content.id)
    expect(rows.every((row) => row.source === 'body')).toBe(true)
    expect(rows.map((row) => row.text).join(' ')).toContain(ARTICLE_FIRST_SENTENCE)
    expect((await contentOf(content.id)).embeddingStatus).toBe('done')
  })

  it('임베딩 제공자를 정하지 않은 워커는 뜨고, 잡은 기다리며, 저장과 처리는 끝난다', async () => {
    const embedder = createFakeEmbedder()
    const running = await start(embedder, { consume: false })
    const content = await insertSaved('/article')

    await running.sendContentProcess({ contentId: content.id }, FAST_RETRY)

    const row = await waitFor(
      () => contentOf(content.id),
      (found) => found.metadataStatus !== 'pending',
    )
    expect(row).toMatchObject({ metadataStatus: 'done', embeddingStatus: 'pending' })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(embedder.calls).toHaveLength(0)
    expect(await foundByKeyword(content.id, '만나는')).toBe(true)
  })
})
