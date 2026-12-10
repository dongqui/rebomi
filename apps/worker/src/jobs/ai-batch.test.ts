import { createHash, randomUUID } from 'node:crypto'
import { embeddingChunksOf, embeddingInputOf, summaryInputOf } from '@rebomi/core'
import { and, asc, createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import {
  createFakeEmbedder,
  embeddingCostMicroUsdOf,
  fakeVectorOf,
  geminiEmbedRequestOf,
  type FakeEmbedder,
  type GeminiEmbedRequest,
} from '@rebomi/embedding'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFakeBatchClient, type FakeBatch, type FakeBatchClient } from '../batch/fake.js'
import { BatchClientError, type BatchResult } from '../batch/types.js'
import { geminiSummaryRequestOf, parseGeminiSummary } from '../summarizer/gemini.js'
import type { SummarizeInput, SummarizeVideoInput, Summarizer } from '../summarizer/types.js'
import { createAiBacklogHandler } from './ai-backlog.js'
import { createAiBatchHandler, type AiBatchConfig } from './ai-batch.js'
import { createContentEmbedHandler } from './content-embed.js'
import type { Attempt } from './content-process.js'
import { createContentSummarizeHandler } from './content-summarize.js'

/*
 * 가져온 콘텐츠의 요약·임베딩을 배치로 처리하는 규칙의 통합 테스트 (billing.md BILL-6).
 * 실제 Postgres(pgvector)를 쓰고, LLM·임베딩·Batch API는 가짜다. 큐를 거치지 않고 핸들러를
 * 직접 부른다 — 보려는 것은 호출이 어디로 나갔는가와 콘텐츠에 무엇이 남았는가다.
 */

const connectionString = process.env.DATABASE_URL

const {
  aiBatches,
  aiBatchItems,
  aiUsage,
  contents,
  contentBodies,
  contentChunks,
  llmCalls,
  sharedEmbeddings,
  sharedSummaries,
  users,
} = schema

let db: Db
const createdUserIds: string[] = []
/** 이 파일이 만든 배치. 항목이 대기열로 돌아가면 배치를 가리키지 않게 되므로 실행마다 적어 둔다. */
const createdBatchIds = new Set<string>()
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
  // 배치는 계정에 딸린 것이 아니라 계정을 지워도 남는다.
  if (createdBatchIds.size > 0) {
    await db.drizzle.delete(aiBatches).where(inArray(aiBatches.id, [...createdBatchIds]))
  }
  // 재사용 테이블은 계정을 지워도 남는다. 이 파일이 만든 것은 주소로 찾아 지운다.
  const hashes = usedUrls.map(urlHashOf)
  if (hashes.length > 0) {
    await db.drizzle.delete(sharedSummaries).where(inArray(sharedSummaries.urlHash, hashes))
    await db.drizzle.delete(sharedEmbeddings).where(inArray(sharedEmbeddings.urlHash, hashes))
  }
  await db.close()
})

const FIRST: Attempt = { retryCount: 0, isLast: false }
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const log = () => {}

const SUMMARY_MODEL = 'gemini-3.5-flash-lite'
const EMBED_MODEL = 'gemini-embedding-2'

const OUTPUT = {
  summary: '이 글은 배치를 설명한다.',
  points: ['첫째 포인트', '둘째 포인트', '셋째 포인트'],
}

/** 모델의 답 (`GenerateContentResponse`). 바로 받은 답과 배치의 항목마다 온 답이 같은 모양이다. */
const generateResponseOf = (output: unknown = OUTPUT, finishReason = 'STOP') => ({
  candidates: [{ content: { parts: [{ text: JSON.stringify(output) }] }, finishReason }],
  usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 120 },
})

type FakeSummarizer = Summarizer & { calls: SummarizeInput[]; videoCalls: SummarizeVideoInput[] }

/** 부른 입력을 적어 두는 가짜 LLM. 답은 실제 구현과 같은 함수로 읽는다. */
function fakeSummarizer(): FakeSummarizer {
  const calls: SummarizeInput[] = []
  const videoCalls: SummarizeVideoInput[] = []
  return {
    calls,
    videoCalls,
    summarize: (input) => {
      calls.push(input)
      return Promise.resolve(
        parseGeminiSummary(generateResponseOf(), {
          model: SUMMARY_MODEL,
          withPoints: input.withPoints,
        }),
      )
    },
    summarizeVideo: (input) => {
      videoCalls.push(input)
      return Promise.resolve(
        parseGeminiSummary(generateResponseOf(), {
          model: SUMMARY_MODEL,
          withPoints: true,
          video: true,
        }),
      )
    },
  }
}

/** 배치의 임베딩 요청에 가짜 임베딩 구현이 줬을 벡터로 답한다 — 두 길의 벡터가 같다. */
function embedResponseOf(request: unknown, withTokens = true): unknown {
  const text = (request as GeminiEmbedRequest).content.parts[0]!.text.replace(
    /^title: none \| text: /,
    '',
  )
  return {
    embedding: { values: fakeVectorOf(`document:${text}`) },
    // 가짜 임베딩 구현처럼 글자 수를 토큰 수로 친다.
    ...(withTokens ? { usageMetadata: { promptTokenCount: text.length } } : {}),
  }
}

const SENTENCE = '저장한 글을 묶어서 처리하는 방법을 설명하는 문장이다. '
/** 핵심 포인트를 만들 만큼 길고 청크가 여럿 나오는 본문. */
const BODY = SENTENCE.repeat(120)
const TITLE = '묶어서 처리하는 글'

const freshUrl = () => {
  const url = `https://example.com/batch/${randomUUID()}`
  usedUrls.push(url)
  return url
}

type SaveOptions = {
  url?: string
  /** 기본은 가져온 콘텐츠다. */
  source?: 'import' | 'web'
  text?: string | null
  /** 본문의 출처. 기본은 서버가 가져온 본문이다. */
  origin?: 'client' | 'server'
  /** 이미 있는 사용자에게 저장한다. 없으면 새 사용자다. */
  userId?: string
  user?: Partial<typeof users.$inferInsert>
  values?: Partial<typeof contents.$inferInsert>
}

type WorldOptions = {
  /** 배치를 켠다. 기본 true. */
  batch?: boolean
  limits?: { paid: number }
  now?: () => Date
  config?: Partial<AiBatchConfig>
}

/** 한 테스트의 세계: 가짜 제공자들과 핸들러, 그리고 이 테스트가 만든 사용자들. */
function world(options: WorldOptions = {}) {
  const batch = options.batch ?? true
  const summarizer: FakeSummarizer = fakeSummarizer()
  const embedder: FakeEmbedder = createFakeEmbedder({ model: EMBED_MODEL })
  const client: FakeBatchClient = createFakeBatchClient()
  const userIds: string[] = []
  /** `ai-batch` 가 바로 처리로 넘긴 콘텐츠. */
  const immediate = { summary: [] as string[], embedding: [] as string[] }
  let clock = options.now ?? (() => new Date())

  const summarize = createContentSummarizeHandler({
    db,
    summarizer,
    batchImports: batch,
    limits: options.limits,
    now: () => clock(),
    log,
  })
  const embed = createContentEmbedHandler({
    db,
    embedder,
    batchImports: batch,
    limits: options.limits,
    now: () => clock(),
    log,
  })

  return {
    summarizer,
    embedder,
    client,
    immediate,
    userIds,
    summarize: (contentId: string, immediately = false) =>
      summarize({ contentId, ...(immediately ? { immediate: true } : {}) }, FIRST),
    embed: (contentId: string, immediately = false) =>
      embed({ contentId, ...(immediately ? { immediate: true } : {}) }, FIRST),
    /** 시계를 옮긴다. */
    setNow: (at: Date) => {
      clock = () => at
    },
    /** `ai-batch` 를 한 번 돌린다. 이 세계의 사용자만 본다. */
    async tick(overrides: { enabled?: boolean; config?: Partial<AiBatchConfig> } = {}) {
      const result = await createAiBatchHandler({
        db,
        client,
        enabled: overrides.enabled ?? batch,
        summaryModel: SUMMARY_MODEL,
        embedding: { model: EMBED_MODEL, dimensions: embedder.dimensions },
        enqueueSummary: (contentId) => {
          immediate.summary.push(contentId)
          return Promise.resolve()
        },
        enqueueEmbedding: (contentId) => {
          immediate.embedding.push(contentId)
          return Promise.resolve()
        },
        now: () => clock(),
        userIds,
        // 테스트는 하나만 있어도 바로 보낸다. 모이기를 기다리는 규칙은 따로 본다.
        config: { minItems: 1, ...options.config, ...overrides.config },
        log,
      })()
      if (userIds.length > 0) {
        const batches = await db.drizzle
          .selectDistinct({ id: aiBatchItems.batchId })
          .from(aiBatchItems)
          .where(inArray(aiBatchItems.userId, userIds))
        for (const { id } of batches) if (id) createdBatchIds.add(id)
      }
      return result
    },
    /** 새 사용자(또는 `userId` 의 사용자)가 콘텐츠를 저장하고 처리까지 끝난 상태를 만든다. */
    async save(saving: SaveOptions = {}): Promise<{ id: string; userId: string; url: string }> {
      let userId = saving.userId
      if (!userId) {
        const [user] = await db.drizzle
          .insert(users)
          .values({ email: `b-${randomUUID()}@example.com`, ...saving.user })
          .returning()
        userId = user!.id
        createdUserIds.push(userId)
        userIds.push(userId)
      }

      const url = saving.url ?? freshUrl()
      const text = saving.text === undefined ? BODY : saving.text
      const [row] = await db.drizzle
        .insert(contents)
        .values({
          userId,
          url,
          normalizedUrl: url,
          title: TITLE,
          domain: 'example.com',
          source: saving.source ?? 'import',
          resurfacingIncluded: true,
          metadataStatus: 'done',
          extractionLevel: text === null ? 'metadata_only' : 'full',
          ...saving.values,
        })
        .returning()
      if (text !== null) {
        await db.drizzle
          .insert(contentBodies)
          .values({ contentId: row!.id, text, origin: saving.origin ?? 'server' })
      }
      return { id: row!.id, userId, url }
    },
  }
}

type World = ReturnType<typeof world>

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

async function itemOf(contentId: string, kind: 'summary' | 'embedding') {
  const rows = await db.drizzle
    .select()
    .from(aiBatchItems)
    .where(and(eq(aiBatchItems.contentId, contentId), eq(aiBatchItems.kind, kind)))
    .orderBy(asc(aiBatchItems.createdAt))
  expect(rows.length).toBeLessThanOrEqual(1)
  return rows[0] ?? null
}

const itemsOf = (contentId: string) =>
  db.drizzle.select().from(aiBatchItems).where(eq(aiBatchItems.contentId, contentId))

async function batchRowOf(batch: FakeBatch) {
  const [row] = await db.drizzle
    .select()
    .from(aiBatches)
    .where(eq(aiBatches.id, batch.input.displayName))
  return row!
}

async function usageOf(userId: string): Promise<number> {
  const rows = await db.drizzle.select().from(aiUsage).where(eq(aiUsage.userId, userId))
  return rows.reduce((sum, row) => sum + row.count, 0)
}

/** 요약 배치의 요청마다 같은 답을 준다. */
const summaryResults = (batch: FakeBatch): BatchResult[] =>
  batch.input.requests.map(() => ({ response: generateResponseOf() }))

/** 임베딩 배치의 요청마다 그 글의 벡터를 준다. */
const embedResults = (batch: FakeBatch, withTokens = true): BatchResult[] =>
  batch.input.requests.map(({ request }) => ({ response: embedResponseOf(request, withTokens) }))

const only = <T>(values: readonly T[]): T => {
  expect(values).toHaveLength(1)
  return values[0]!
}

/** 가져온 콘텐츠의 요약만 배치로 보낸다. 보낸 배치를 준다. */
async function submitSummaries(w: World, ids: readonly string[]): Promise<FakeBatch> {
  for (const id of ids) await w.summarize(id)
  await w.tick()
  return w.client.batches.at(-1)!
}

/** 유료 계정. */
const PAID = { paidSince: new Date('2026-06-01T00:00:00Z') }
/** 체험이 끝나고 결제하지 않은 읽기 전용 계정. */
const READ_ONLY = { trialStartedAt: new Date(Date.now() - 30 * DAY_MS) }

describe('어디로 나가는가', () => {
  it('가져온 콘텐츠는 모델을 부르지 않고 배치 대기열에 들어가 "생성 중"으로 남는다', async () => {
    const w = world()
    const saved = await w.save()

    await w.summarize(saved.id)
    await w.embed(saved.id)

    expect(w.summarizer.calls).toHaveLength(0)
    expect(w.embedder.calls).toHaveLength(0)
    const row = await contentOf(saved.id)
    expect(row.summaryStatus).toBe('pending')
    expect(row.embeddingStatus).toBe('pending')

    const summary = (await itemOf(saved.id, 'summary'))!
    expect(summary).toMatchObject({
      status: 'queued',
      userId: saved.userId,
      requestCount: 1,
      attempts: 0,
      language: 'ko',
      withPoints: true,
      batchId: null,
    })
    const embedding = (await itemOf(saved.id, 'embedding'))!
    const chunks = embeddingChunksOf({ title: TITLE, description: null, body: BODY })
    expect(chunks.length).toBeGreaterThan(1)
    expect(embedding).toMatchObject({ status: 'queued', requestCount: chunks.length })
  })

  it('같은 잡이 두 번 와도 항목은 하나다', async () => {
    const w = world()
    const saved = await w.save()

    await w.summarize(saved.id)
    await w.summarize(saved.id)
    await w.embed(saved.id)
    await w.embed(saved.id)

    expect(await itemsOf(saved.id)).toHaveLength(2)
  })

  it('배치로 나가는 요청은 바로 부를 때의 요청과 같다', async () => {
    const w = world()
    const saved = await w.save()
    await w.summarize(saved.id)
    await w.embed(saved.id)

    const result = await w.tick()

    expect(result.submitted).toBe(2)
    const generate = only(w.client.batches.filter((batch) => batch.kind === 'generate'))
    const summaryItem = (await itemOf(saved.id, 'summary'))!
    expect(generate.input.model).toBe(SUMMARY_MODEL)
    expect(generate.input.requests).toEqual([
      {
        key: summaryItem.id,
        request: geminiSummaryRequestOf({
          title: TITLE,
          text: summaryInputOf(BODY),
          language: 'ko',
          withPoints: true,
        }),
      },
    ])

    const embed = only(w.client.batches.filter((batch) => batch.kind === 'embed'))
    const embedItem = (await itemOf(saved.id, 'embedding'))!
    const chunks = embeddingChunksOf({ title: TITLE, description: null, body: BODY })
    expect(embed.input.model).toBe(EMBED_MODEL)
    expect(embed.input.requests).toEqual(
      chunks.map((chunk, index) => ({
        key: `${embedItem.id}:${index}`,
        request: geminiEmbedRequestOf(EMBED_MODEL, embeddingInputOf(TITLE, chunk), 'document'),
      })),
    )

    // 배치 행의 ID가 제공자에 보낸 표시 이름이다.
    const row = await batchRowOf(generate)
    expect(row).toMatchObject({
      kind: 'summary',
      model: SUMMARY_MODEL,
      state: 'submitted',
      providerName: generate.name,
      requestCount: 1,
    })
    expect(row.deadlineAt).not.toBeNull()
    expect(summaryItem).toMatchObject({ status: 'submitted', batchId: row.id, position: 0 })
  })

  it('직접 저장한 콘텐츠는 바로 나가고 대기열에 들어가지 않는다', async () => {
    const w = world()
    const saved = await w.save({ source: 'web' })

    await w.summarize(saved.id)
    await w.embed(saved.id)

    expect(w.summarizer.calls).toHaveLength(1)
    expect(w.embedder.calls).toHaveLength(1)
    const row = await contentOf(saved.id)
    expect(row.summaryStatus).toBe('done')
    expect(row.embeddingStatus).toBe('done')
    expect(await itemsOf(saved.id)).toHaveLength(0)
    expect(
      only(await callsOf(saved.id).then((rows) => rows.filter((r) => r.purpose === 'summary'))),
    ).toMatchObject({ batch: false })
    expect((await w.tick()).submitted).toBe(0)
    expect(w.client.batches).toHaveLength(0)
  })

  it('설정이 꺼져 있으면 가져온 콘텐츠도 바로 처리한다 — 한도에는 세지 않는다', async () => {
    const w = world({ batch: false })
    const saved = await w.save()

    await w.summarize(saved.id)
    await w.embed(saved.id)

    expect(w.summarizer.calls).toHaveLength(1)
    expect(w.embedder.calls).toHaveLength(1)
    expect((await contentOf(saved.id)).summaryStatus).toBe('done')
    expect(await itemsOf(saved.id)).toHaveLength(0)
    expect(await usageOf(saved.userId)).toBe(0)
  })

  it('가져온 YouTube 영상의 요약은 배치로 보내지 않고 바로 부른다', async () => {
    const w = world()
    const url = `https://www.youtube.com/watch?v=jNQXAC9IVRw&t=${Date.now()}`
    const saved = await w.save({ url, text: null })

    await w.summarize(saved.id)

    expect(w.summarizer.videoCalls).toHaveLength(1)
    expect((await contentOf(saved.id)).summaryStatus).toBe('done')
    expect(await itemOf(saved.id, 'summary')).toBeNull()
    // 영상도 가져온 것이면 세지 않는다.
    expect(await usageOf(saved.userId)).toBe(0)
  })

  it('`immediate` 가 붙은 잡은 가져온 콘텐츠도 바로 부른다', async () => {
    const w = world()
    const saved = await w.save()

    await w.summarize(saved.id, true)
    await w.embed(saved.id, true)

    expect(w.summarizer.calls).toHaveLength(1)
    expect(w.embedder.calls).toHaveLength(1)
    expect(await itemsOf(saved.id)).toHaveLength(0)
    expect(await usageOf(saved.userId)).toBe(0)
  })

  it('읽기 전용 계정의 가져온 콘텐츠는 대기열에 넣지 않는다 — 유료 기능으로 남는다', async () => {
    const w = world()
    const saved = await w.save({ user: READ_ONLY })

    await w.summarize(saved.id)
    await w.embed(saved.id)

    const row = await contentOf(saved.id)
    expect(row.summaryStatus).toBe('plan_required')
    expect(row.embeddingStatus).toBe('waiting')
    expect(await itemsOf(saved.id)).toHaveLength(0)
  })

  for (const batch of [true, false]) {
    it(`읽기 전용 계정의 콘텐츠에는 요약·임베딩 호출이 나가지 않는다 — 직접 저장도 가져온 것도 (배치 ${batch ? '켜짐' : '꺼짐'})`, async () => {
      const w = world({ batch })
      const imported = await w.save({ user: READ_ONLY })
      const userId = imported.userId
      const direct = await w.save({ userId, source: 'web', origin: 'client' })
      // 배치에서 넘어온 것처럼 바로 처리하라는 표시가 붙어도 같다.
      const pushed = await w.save({ userId })

      for (const saved of [imported, direct]) {
        await w.summarize(saved.id)
        await w.embed(saved.id)
      }
      await w.summarize(pushed.id, true)
      await w.embed(pushed.id, true)
      // 대기열에 든 것이 없으니 배치로도 나가지 않는다.
      await w.setNow(new Date(Date.now() + HOUR_MS))
      await w.tick()

      expect(w.summarizer.calls).toHaveLength(0)
      expect(w.summarizer.videoCalls).toHaveLength(0)
      expect(w.embedder.calls).toHaveLength(0)
      expect(w.client.batches).toHaveLength(0)
      for (const saved of [imported, direct, pushed]) {
        expect(await contentOf(saved.id)).toMatchObject({
          summaryStatus: 'plan_required',
          summary: null,
          embeddingStatus: 'waiting',
        })
        expect(await itemsOf(saved.id)).toHaveLength(0)
        expect(await callsOf(saved.id)).toEqual([])
        expect(await chunksOf(saved.id)).toEqual([])
      }
      expect(await usageOf(userId)).toBe(0)
    })
  }

  it('덜 모였고 오래 기다리지도 않았으면 보내지 않는다. 30분이 지나면 보낸다', async () => {
    const start = new Date('2026-12-10T00:00:00Z')
    const w = world({ now: () => start, config: { minItems: 50 } })
    const saved = await w.save()
    await w.summarize(saved.id)

    expect((await w.tick()).submitted).toBe(0)
    w.setNow(new Date(start.getTime() + 29 * 60_000))
    expect((await w.tick()).submitted).toBe(0)

    w.setNow(new Date(start.getTime() + 31 * 60_000))
    expect((await w.tick()).submitted).toBe(1)
  })

  it('모인 수가 기준에 닿으면 기다리지 않고 보낸다. 한 배치의 요청 수에는 상한이 있다', async () => {
    const w = world({ config: { minItems: 3, summaryMaxRequests: 2 } })
    const saved = [await w.save(), await w.save(), await w.save()]
    for (const { id } of saved.slice(0, 2)) await w.summarize(id)

    expect((await w.tick()).submitted).toBe(0)

    await w.summarize(saved[2]!.id)
    expect((await w.tick()).submitted).toBe(1)
    // 오래된 것부터 둘만 실렸다.
    expect(only(w.client.batches).input.requests).toHaveLength(2)
    expect((await itemOf(saved[2]!.id, 'summary'))!.status).toBe('queued')
  })

  it('끝나지 않은 배치의 토큰이 예산을 채우면 더 보내지 않는다', async () => {
    const w = world({ config: { summaryTokenBudget: 1 } })
    const [a, b] = [await w.save(), await w.save()]
    await w.summarize(a.id)
    // 예산보다 큰 항목도 다른 배치가 없으면 혼자 나간다.
    expect((await w.tick()).submitted).toBe(1)

    await w.summarize(b.id)
    expect((await w.tick()).submitted).toBe(0)
    expect((await itemOf(b.id, 'summary'))!.status).toBe('queued')

    // 앞의 배치가 끝나면 나간다.
    w.client.finish(w.client.batches[0]!.name, summaryResults(w.client.batches[0]!))
    expect((await w.tick()).submitted).toBe(1)
  })
})

describe('배치 결과의 반영 — 바로 처리한 것과 같다', () => {
  it('같은 글을 바로 처리한 것과 배치로 처리한 것의 요약·임베딩·상태가 같다', async () => {
    const w = world()
    // 저장한 쪽이 보낸 본문이라 재사용이 끼지 않는다 — 두 길이 각자 만든다.
    const direct = await w.save({ source: 'web', origin: 'client' })
    const imported = await w.save({ origin: 'client' })

    await w.summarize(direct.id)
    await w.embed(direct.id)
    await w.summarize(imported.id)
    await w.embed(imported.id)
    await w.tick()
    for (const batch of w.client.batches) {
      w.client.finish(
        batch.name,
        batch.kind === 'generate' ? summaryResults(batch) : embedResults(batch),
      )
    }
    const result = await w.tick()
    expect(result.finished).toBe(2)
    expect(result.applied).toBe(2)

    const [a, b] = [await contentOf(direct.id), await contentOf(imported.id)]
    expect(b.summaryStatus).toBe('done')
    expect(b.embeddingStatus).toBe('done')
    expect({
      summaryStatus: b.summaryStatus,
      summary: b.summary,
      summaryPoints: b.summaryPoints,
      summaryLanguage: b.summaryLanguage,
      embeddingStatus: b.embeddingStatus,
    }).toEqual({
      summaryStatus: a.summaryStatus,
      summary: a.summary,
      summaryPoints: a.summaryPoints,
      summaryLanguage: a.summaryLanguage,
      embeddingStatus: a.embeddingStatus,
    })
    expect(b.summary).toBe(OUTPUT.summary)
    expect(b.summaryPoints).toEqual(OUTPUT.points)

    const [directChunks, batchChunks] = [await chunksOf(direct.id), await chunksOf(imported.id)]
    expect(batchChunks.length).toBeGreaterThan(1)
    const shapeOf = (rows: typeof directChunks) =>
      rows.map(({ chunkIndex, source, text, startOffset, endOffset, model }) => ({
        chunkIndex,
        source,
        text,
        startOffset,
        endOffset,
        model,
      }))
    expect(shapeOf(batchChunks)).toEqual(shapeOf(directChunks))
    batchChunks.forEach((chunk, index) => {
      chunk.embedding.forEach((value, at) => {
        expect(value).toBeCloseTo(directChunks[index]!.embedding[at]!, 5)
      })
    })

    expect((await itemOf(imported.id, 'summary'))!.status).toBe('done')
    expect((await itemOf(imported.id, 'embedding'))!.status).toBe('done')
    for (const batch of w.client.batches) {
      expect(await batchRowOf(batch)).toMatchObject({ state: 'applied' })
    }
  })

  it('비용 기록에 배치 표시가 붙고 값은 표준의 절반이다', async () => {
    const w = world()
    const direct = await w.save({ source: 'web', origin: 'client' })
    const imported = await w.save({ origin: 'client' })
    await w.summarize(direct.id)
    await w.embed(direct.id)
    await w.summarize(imported.id)
    await w.embed(imported.id)
    await w.tick()
    for (const batch of w.client.batches) {
      w.client.finish(
        batch.name,
        batch.kind === 'generate' ? summaryResults(batch) : embedResults(batch),
      )
    }
    await w.tick()

    const purposeOf = async (contentId: string, purpose: string) =>
      only((await callsOf(contentId)).filter((call) => call.purpose === purpose))

    const [directSummary, batchSummary] = [
      await purposeOf(direct.id, 'summary'),
      await purposeOf(imported.id, 'summary'),
    ]
    // 900 × $0.30 + 120 × $2.50 (100만 토큰당) = 570, 배치는 그 절반이다.
    expect(directSummary).toMatchObject({ batch: false, costMicroUsd: 570 })
    expect(batchSummary).toMatchObject({
      batch: true,
      model: SUMMARY_MODEL,
      userId: imported.userId,
      inputTokens: directSummary.inputTokens,
      outputTokens: directSummary.outputTokens,
      costMicroUsd: 285,
    })

    const [directEmbedding, batchEmbedding] = [
      await purposeOf(direct.id, 'embedding'),
      await purposeOf(imported.id, 'embedding'),
    ]
    expect(directEmbedding.batch).toBe(false)
    expect(batchEmbedding).toMatchObject({
      batch: true,
      model: EMBED_MODEL,
      inputTokens: directEmbedding.inputTokens,
      outputTokens: 0,
    })
    const standard = embeddingCostMicroUsdOf(EMBED_MODEL, batchEmbedding.inputTokens)
    expect(standard).toBeGreaterThan(0)
    expect(batchEmbedding.costMicroUsd).toBe(
      embeddingCostMicroUsdOf(EMBED_MODEL, batchEmbedding.inputTokens, { batch: true }),
    )
    expect(Math.abs(batchEmbedding.costMicroUsd * 2 - standard)).toBeLessThanOrEqual(1)
  })

  it('임베딩 답에 토큰 수가 없으면 보낼 때 어림한 값으로 비용을 적는다', async () => {
    const w = world()
    const saved = await w.save({ origin: 'client' })
    await w.embed(saved.id)
    await w.tick()
    const batch = only(w.client.batches)
    w.client.finish(batch.name, embedResults(batch, false))

    await w.tick()

    expect((await contentOf(saved.id)).embeddingStatus).toBe('done')
    const item = (await itemOf(saved.id, 'embedding'))!
    expect(only(await callsOf(saved.id))).toMatchObject({
      batch: true,
      inputTokens: item.estimatedTokens,
    })
  })

  it('배치로 만든 요약·임베딩을 다른 사용자의 직접 저장이 재사용한다', async () => {
    const w = world()
    const url = freshUrl()
    const imported = await w.save({ url })
    await w.summarize(imported.id)
    await w.embed(imported.id)
    await w.tick()
    for (const batch of w.client.batches) {
      w.client.finish(
        batch.name,
        batch.kind === 'generate' ? summaryResults(batch) : embedResults(batch),
      )
    }
    await w.tick()
    expect(
      await db.drizzle
        .select()
        .from(sharedSummaries)
        .where(eq(sharedSummaries.urlHash, urlHashOf(url))),
    ).toHaveLength(1)
    expect(
      await db.drizzle
        .select()
        .from(sharedEmbeddings)
        .where(eq(sharedEmbeddings.urlHash, urlHashOf(url))),
    ).toHaveLength(1)

    const direct = await w.save({ url, source: 'web' })
    await w.summarize(direct.id)
    await w.embed(direct.id)

    // 모델을 부르지 않았다.
    expect(w.summarizer.calls).toHaveLength(0)
    expect(w.embedder.calls).toHaveLength(0)
    const [a, b] = [await contentOf(imported.id), await contentOf(direct.id)]
    expect(b.summaryStatus).toBe('done')
    expect(b.summary).toBe(a.summary)
    expect(b.embeddingStatus).toBe('done')
    expect(await chunksOf(direct.id)).toHaveLength((await chunksOf(imported.id)).length)
    expect(await callsOf(direct.id)).toHaveLength(0)
  })

  it('직접 저장이 만든 요약·임베딩이 있으면 가져온 콘텐츠는 대기열에 가지 않고 그것을 쓴다', async () => {
    const w = world()
    const url = freshUrl()
    const direct = await w.save({ url, source: 'web' })
    await w.summarize(direct.id)
    await w.embed(direct.id)

    const imported = await w.save({ url })
    await w.summarize(imported.id)
    await w.embed(imported.id)

    expect(w.summarizer.calls).toHaveLength(1)
    expect(w.embedder.calls).toHaveLength(1)
    const row = await contentOf(imported.id)
    expect(row.summaryStatus).toBe('done')
    expect(row.summary).toBe((await contentOf(direct.id)).summary)
    expect(row.embeddingStatus).toBe('done')
    expect(await itemsOf(imported.id)).toHaveLength(0)
    expect(await callsOf(imported.id)).toHaveLength(0)
    // 재사용도 가져온 것이면 세지 않는다.
    expect(await usageOf(imported.userId)).toBe(0)
  })

  it('대기열에서 기다리는 동안 재사용할 것이 생기면 배치에 싣지 않고 그것을 쓴다', async () => {
    const w = world({ config: { minItems: 50 } })
    const url = freshUrl()
    const imported = await w.save({ url })
    await w.summarize(imported.id)
    await w.embed(imported.id)
    expect((await w.tick()).submitted).toBe(0)

    const direct = await w.save({ url, source: 'web' })
    await w.summarize(direct.id)
    await w.embed(direct.id)

    await w.tick({ config: { minItems: 1 } })

    expect(w.client.batches).toHaveLength(0)
    const row = await contentOf(imported.id)
    expect(row.summaryStatus).toBe('done')
    expect(row.embeddingStatus).toBe('done')
    expect((await itemOf(imported.id, 'summary'))!.status).toBe('done')
    expect((await itemOf(imported.id, 'embedding'))!.status).toBe('done')
    expect(await callsOf(imported.id)).toHaveLength(0)
  })
})

describe('실패와 다시 시도', () => {
  it('세 항목 가운데 하나가 실패해도 둘은 반영되고, 실패한 것은 다음 배치로 돌아간다', async () => {
    const w = world()
    const saved = [await w.save(), await w.save(), await w.save()]
    const batch = await submitSummaries(
      w,
      saved.map((row) => row.id),
    )
    expect(batch.input.requests).toHaveLength(3)

    w.client.finish(batch.name, [
      { response: generateResponseOf() },
      { error: { code: 14, status: 'UNAVAILABLE', message: 'overloaded' } },
      { response: generateResponseOf() },
    ])
    const result = await w.tick({ config: { minItems: 50 } })

    expect(result.applied).toBe(2)
    expect((await contentOf(saved[0]!.id)).summaryStatus).toBe('done')
    expect((await contentOf(saved[2]!.id)).summaryStatus).toBe('done')
    // 실패한 항목: 콘텐츠는 "생성 중" 그대로, 항목은 대기열로.
    expect((await contentOf(saved[1]!.id)).summaryStatus).toBe('pending')
    expect(await itemOf(saved[1]!.id, 'summary')).toMatchObject({
      status: 'queued',
      attempts: 1,
      batchId: null,
    })
    expect(await batchRowOf(batch)).toMatchObject({ state: 'applied' })
    expect(w.immediate.summary).toEqual([])
  })

  it('두 번째에도 실패하면 바로 처리하는 큐로 넘긴다', async () => {
    const w = world()
    const saved = await w.save()
    const first = await submitSummaries(w, [saved.id])
    w.client.finish(first.name, [{ error: { code: 13, status: 'INTERNAL' } }])
    // 결과를 반영하고, 되돌아온 항목을 같은 실행에서 다시 보낸다.
    await w.tick()
    expect(w.client.batches).toHaveLength(2)
    expect((await itemOf(saved.id, 'summary'))!).toMatchObject({ status: 'submitted', attempts: 1 })

    w.client.finish(w.client.batches[1]!.name, [
      { response: generateResponseOf(OUTPUT, 'MAX_TOKENS') },
    ])
    await w.tick()

    expect(w.immediate.summary).toEqual([saved.id])
    expect(await itemOf(saved.id, 'summary')).toMatchObject({ status: 'failed', attempts: 2 })
    expect((await contentOf(saved.id)).summaryStatus).toBe('pending')
    expect(w.client.batches).toHaveLength(2)

    // 넘어간 잡은 가져온 콘텐츠도 바로 부르고, 세지 않는다.
    await w.summarize(saved.id, true)
    expect(w.summarizer.calls).toHaveLength(1)
    expect((await contentOf(saved.id)).summaryStatus).toBe('done')
    expect(await usageOf(saved.userId)).toBe(0)
    expect(await itemsOf(saved.id)).toHaveLength(1)
  })

  it('깨진 답과 빈 요약은 다시 시도한다', async () => {
    const w = world()
    const saved = [await w.save(), await w.save()]
    const batch = await submitSummaries(
      w,
      saved.map((row) => row.id),
    )
    w.client.finish(batch.name, [
      { response: { candidates: [{ content: { parts: [{ text: 'not json' }] } }] } },
      { response: generateResponseOf({ summary: '  ', points: [] }) },
    ])

    await w.tick({ config: { minItems: 50 } })

    for (const { id } of saved) {
      expect((await contentOf(id)).summaryStatus).toBe('pending')
      expect(await itemOf(id, 'summary')).toMatchObject({ status: 'queued', attempts: 1 })
    }
  })

  it('다시 해도 같은 오류는 콘텐츠를 실패로 적는다: 잘못된 요청, 막힌 글, 안전 정책', async () => {
    const w = world()
    const saved = [await w.save(), await w.save(), await w.save()]
    const batch = await submitSummaries(
      w,
      saved.map((row) => row.id),
    )
    w.client.finish(batch.name, [
      { error: { code: 3, status: 'INVALID_ARGUMENT', message: 'bad' } },
      { response: { promptFeedback: { blockReason: 'SAFETY' } } },
      { response: generateResponseOf(OUTPUT, 'SAFETY') },
    ])

    await w.tick()

    for (const { id } of saved) {
      expect((await contentOf(id)).summaryStatus).toBe('failed')
      expect(await itemOf(id, 'summary')).toMatchObject({ status: 'failed', attempts: 0 })
    }
    expect(w.immediate.summary).toEqual([])
    expect(w.client.batches).toHaveLength(1)
  })

  it('임베딩은 청크 하나라도 실패하면 항목 전체를 다시 시도한다 — 청크를 일부만 쓰지 않는다', async () => {
    const w = world()
    const saved = await w.save({ origin: 'client' })
    await w.embed(saved.id)
    await w.tick()
    const batch = only(w.client.batches)
    const results = embedResults(batch)
    results[1] = { error: { code: 8, status: 'RESOURCE_EXHAUSTED' } }
    w.client.finish(batch.name, results)

    await w.tick({ config: { minItems: 50 } })

    expect((await contentOf(saved.id)).embeddingStatus).toBe('pending')
    expect(await chunksOf(saved.id)).toHaveLength(0)
    expect(await itemOf(saved.id, 'embedding')).toMatchObject({ status: 'queued', attempts: 1 })
  })

  it('임베딩 청크의 요청이 잘못됐다는 답은 콘텐츠를 실패로 적는다', async () => {
    const w = world()
    const saved = await w.save({ origin: 'client' })
    await w.embed(saved.id)
    await w.tick()
    const batch = only(w.client.batches)
    const results = embedResults(batch)
    results[0] = { error: { code: 3, status: 'INVALID_ARGUMENT' } }
    w.client.finish(batch.name, results)

    await w.tick()

    expect((await contentOf(saved.id)).embeddingStatus).toBe('failed')
    expect(await itemOf(saved.id, 'embedding')).toMatchObject({ status: 'failed' })
  })

  for (const state of ['failed', 'expired'] as const) {
    it(`배치가 통째로 ${state} 이면 모든 항목이 대기열로 돌아간다`, async () => {
      const w = world()
      const saved = [await w.save(), await w.save()]
      const batch = await submitSummaries(
        w,
        saved.map((row) => row.id),
      )
      w.client.setState(batch.name, state)

      const result = await w.tick({ config: { minItems: 50 } })

      expect(result).toMatchObject({ finished: 1, applied: 0 })
      for (const { id } of saved) {
        expect((await contentOf(id)).summaryStatus).toBe('pending')
        expect(await itemOf(id, 'summary')).toMatchObject({
          status: 'queued',
          attempts: 1,
          batchId: null,
        })
      }
      expect(await batchRowOf(batch)).toMatchObject({ state: 'failed' })
      expect((await batchRowOf(batch)).finishedAt).not.toBeNull()
    })
  }

  it('기한이 지나도 끝나지 않으면 취소하고, 다시 시도한다', async () => {
    const start = new Date('2026-12-10T00:00:00Z')
    const w = world({ now: () => start })
    const saved = await w.save()
    const batch = await submitSummaries(w, [saved.id])
    w.client.setState(batch.name, 'running')

    // 기한(30시간) 전에는 기다린다.
    w.setNow(new Date(start.getTime() + 29 * HOUR_MS))
    expect((await w.tick()).finished).toBe(0)
    expect(w.client.cancelCalls).toEqual([])
    expect((await itemOf(saved.id, 'summary'))!.status).toBe('submitted')

    w.setNow(new Date(start.getTime() + 31 * HOUR_MS))
    // 되돌아온 항목이 같은 실행에서 다시 나가지 않게 한다 — 되돌아온 것만 본다.
    const result = await w.tick({ config: { minItems: 50, maxWaitMs: 365 * DAY_MS } })

    expect(w.client.cancelCalls).toEqual([batch.name])
    expect(result.finished).toBe(1)
    expect(await batchRowOf(batch)).toMatchObject({ state: 'failed' })
    expect(await itemOf(saved.id, 'summary')).toMatchObject({ status: 'queued', attempts: 1 })
    expect((await contentOf(saved.id)).summaryStatus).toBe('pending')
  })

  it('기한이 지난 배치가 두 번째 실패면 바로 처리로 넘긴다', async () => {
    const start = new Date('2026-12-10T00:00:00Z')
    const w = world({ now: () => start })
    const saved = await w.save()
    const first = await submitSummaries(w, [saved.id])
    w.client.setState(first.name, 'failed')
    await w.tick()
    const second = w.client.batches[1]!
    w.client.setState(second.name, 'running')

    w.setNow(new Date(start.getTime() + 31 * HOUR_MS))
    await w.tick()

    expect(w.client.cancelCalls).toEqual([second.name])
    expect(w.immediate.summary).toEqual([saved.id])
    expect(await itemOf(saved.id, 'summary')).toMatchObject({ status: 'failed', attempts: 2 })
  })

  it('보내다 죽은 배치는 표시 이름으로 제공자에서 찾아 이어서 받는다 — 다시 보내지 않는다', async () => {
    const start = new Date('2026-12-10T00:00:00Z')
    const w = world({ now: () => start })
    const saved = await w.save()
    await w.summarize(saved.id)
    // 제공자는 받았는데 답이 돌아오지 않았다.
    w.client.loseNextCreate()
    expect((await w.tick()).submitted).toBe(0)
    const batch = only(w.client.batches)
    expect(await batchRowOf(batch)).toMatchObject({ state: 'submitting', providerName: null })
    expect((await itemOf(saved.id, 'summary'))!.status).toBe('submitted')

    // 10분이 지나기 전에는 건드리지 않는다.
    w.setNow(new Date(start.getTime() + 5 * 60_000))
    expect((await w.tick()).recovered).toBe(0)

    w.setNow(new Date(start.getTime() + 11 * 60_000))
    expect((await w.tick()).recovered).toBe(1)
    expect(await batchRowOf(batch)).toMatchObject({ state: 'submitted', providerName: batch.name })
    expect(w.client.batches).toHaveLength(1)

    w.client.finish(batch.name, summaryResults(batch))
    await w.tick()
    expect((await contentOf(saved.id)).summaryStatus).toBe('done')
  })

  it('보내다 죽었고 제공자에도 없으면 항목을 대기열로 되돌려 다시 보낸다', async () => {
    const start = new Date('2026-12-10T00:00:00Z')
    const w = world({ now: () => start })
    const saved = await w.save()
    await w.summarize(saved.id)
    // 닿기 전에 끊겼다: 제공자에는 배치가 없다.
    w.client.createFailures.push(new BatchClientError('unknown', 'network'))
    await w.tick()
    expect(w.client.batches).toHaveLength(0)
    const [stuck] = await db.drizzle
      .select()
      .from(aiBatches)
      .where(eq(aiBatches.id, (await itemOf(saved.id, 'summary'))!.batchId!))
    expect(stuck).toMatchObject({ state: 'submitting' })

    w.setNow(new Date(start.getTime() + 11 * 60_000))
    const result = await w.tick()

    // 시도 횟수는 그대로다 — 제공자가 받은 적이 없다.
    expect(result).toMatchObject({ recovered: 0, submitted: 1 })
    expect(await itemOf(saved.id, 'summary')).toMatchObject({ status: 'submitted', attempts: 0 })
    const [after] = await db.drizzle.select().from(aiBatches).where(eq(aiBatches.id, stuck!.id))
    expect(after).toMatchObject({ state: 'failed' })
    expect(w.client.batches).toHaveLength(1)
  })

  it('제공자가 요청 제한·서버 오류로 받지 않으면 항목을 그대로 두고 다음 실행에서 다시 보낸다', async () => {
    const w = world()
    const saved = await w.save()
    await w.summarize(saved.id)
    w.client.createFailures.push(new BatchClientError('transient', 'http_429'))

    expect((await w.tick()).submitted).toBe(0)

    expect(await itemOf(saved.id, 'summary')).toMatchObject({
      status: 'queued',
      attempts: 0,
      batchId: null,
    })
    expect((await w.tick()).submitted).toBe(1)
  })

  it('제공자가 배치를 거절하면 항목마다 실패 한 번으로 세고, 두 번이면 바로 처리로 넘긴다', async () => {
    const w = world()
    const saved = await w.save()
    await w.summarize(saved.id)
    w.client.createFailures.push(new BatchClientError('permanent', 'http_400'))

    await w.tick()
    expect(await itemOf(saved.id, 'summary')).toMatchObject({ status: 'queued', attempts: 1 })

    w.client.createFailures.push(new BatchClientError('permanent', 'http_400'))
    await w.tick()

    expect(w.immediate.summary).toEqual([saved.id])
    expect(await itemOf(saved.id, 'summary')).toMatchObject({ status: 'failed', attempts: 2 })
    expect(w.client.batches).toHaveLength(0)
  })
})

describe('늦은 결과', () => {
  it('배치가 도는 동안 콘텐츠가 지워졌으면 그 결과는 버리고 나머지는 반영한다', async () => {
    const w = world()
    const saved = [await w.save(), await w.save()]
    const batch = await submitSummaries(
      w,
      saved.map((row) => row.id),
    )
    await db.drizzle.delete(contents).where(eq(contents.id, saved[0]!.id))
    // 항목도 함께 지워졌다.
    expect(await itemsOf(saved[0]!.id)).toHaveLength(0)

    w.client.finish(batch.name, summaryResults(batch))
    const result = await w.tick()

    expect(result.applied).toBe(1)
    expect((await contentOf(saved[1]!.id)).summaryStatus).toBe('done')
    expect(await batchRowOf(batch)).toMatchObject({ state: 'applied' })
  })

  it('배치가 도는 동안 요약이 다른 길로 끝났으면 덮어쓰지 않는다. 비용은 남긴다', async () => {
    const w = world()
    const saved = await w.save()
    const batch = await submitSummaries(w, [saved.id])
    await db.drizzle
      .update(contents)
      .set({ summaryStatus: 'done', summary: '먼저 끝난 요약', summaryPoints: [] })
      .where(eq(contents.id, saved.id))

    w.client.finish(batch.name, summaryResults(batch))
    await w.tick()

    const row = await contentOf(saved.id)
    expect(row.summary).toBe('먼저 끝난 요약')
    expect(await itemOf(saved.id, 'summary')).toMatchObject({ status: 'dropped' })
    // 호출은 일어났다 — 콘텐츠를 가리키지 않는 비용 기록이 남는다.
    expect(await callsOf(saved.id)).toHaveLength(0)
    const orphan = await db.drizzle
      .select()
      .from(llmCalls)
      .where(and(eq(llmCalls.userId, saved.userId), eq(llmCalls.batch, true)))
    expect(only(orphan)).toMatchObject({ contentId: null, costMicroUsd: 285 })
  })

  it('배치가 도는 동안 글이 바뀌어 다시 요약하게 됐으면 옛 글의 결과를 쓰지 않고 다시 보낸다', async () => {
    const w = world()
    const saved = await w.save()
    const batch = await submitSummaries(w, [saved.id])

    // 링크 확인이 새 본문을 가져와 요약을 다시 청했다. 상태는 여전히 "생성 중"이다.
    const changed = `${BODY}고친 문장이 붙었다.`
    await db.drizzle
      .update(contentBodies)
      .set({ text: changed })
      .where(eq(contentBodies.contentId, saved.id))
    await w.summarize(saved.id)
    expect(await itemsOf(saved.id)).toHaveLength(1)

    w.client.finish(batch.name, summaryResults(batch))
    const result = await w.tick()

    expect(result.applied).toBe(0)
    // 같은 실행에서 지금의 글로 다시 나갔다.
    expect(w.client.batches).toHaveLength(2)
    expect((await contentOf(saved.id)).summaryStatus).toBe('pending')
    expect(await itemOf(saved.id, 'summary')).toMatchObject({ status: 'submitted', attempts: 0 })
    const resent = w.client.batches[1]!.input.requests[0]!.request
    expect(resent).toEqual(
      geminiSummaryRequestOf({
        title: TITLE,
        text: summaryInputOf(changed),
        language: 'ko',
        withPoints: true,
      }),
    )

    w.client.finish(w.client.batches[1]!.name, summaryResults(w.client.batches[1]!))
    await w.tick()
    expect((await contentOf(saved.id)).summaryStatus).toBe('done')
  })

  it('배치가 도는 동안 본문이 바뀌면 옛 벡터를 쓰지 않는다', async () => {
    const w = world()
    const saved = await w.save({ origin: 'client' })
    await w.embed(saved.id)
    await w.tick()
    const batch = only(w.client.batches)
    await db.drizzle
      .update(contentBodies)
      .set({ text: `${BODY}고친 문장이 붙었다.` })
      .where(eq(contentBodies.contentId, saved.id))

    w.client.finish(batch.name, embedResults(batch))
    await w.tick({ config: { minItems: 50 } })

    expect(await chunksOf(saved.id)).toHaveLength(0)
    expect((await contentOf(saved.id)).embeddingStatus).toBe('pending')
    expect(await itemOf(saved.id, 'embedding')).toMatchObject({ status: 'queued', attempts: 0 })
  })

  it('배치가 도는 동안 휴지통으로 갔으면 임베딩하지 않고 대기로 둔다', async () => {
    const w = world()
    const saved = await w.save({ origin: 'client' })
    await w.embed(saved.id)
    await w.tick()
    const batch = only(w.client.batches)
    await db.drizzle
      .update(contents)
      .set({ archiveState: 'trashed', trashedAt: new Date() })
      .where(eq(contents.id, saved.id))

    w.client.finish(batch.name, embedResults(batch))
    await w.tick()

    expect((await contentOf(saved.id)).embeddingStatus).toBe('waiting')
    expect(await chunksOf(saved.id)).toHaveLength(0)
    expect(await itemOf(saved.id, 'embedding')).toMatchObject({ status: 'dropped' })
  })

  it('대기열에서 기다리는 동안 링크가 죽었으면 배치에 싣지 않는다', async () => {
    const w = world({ config: { minItems: 50 } })
    const saved = await w.save()
    await w.summarize(saved.id)
    await db.drizzle.update(contents).set({ linkState: 'dead' }).where(eq(contents.id, saved.id))

    await w.tick({ config: { minItems: 1 } })

    expect(w.client.batches).toHaveLength(0)
    expect((await contentOf(saved.id)).summaryStatus).toBe('no_content')
    expect(await itemOf(saved.id, 'summary')).toMatchObject({ status: 'dropped' })
  })

  it('제공자가 열쇠를 돌려줬는데 자리의 것이 다르면 열쇠로 찾는다 — 남의 요약을 쓰지 않는다', async () => {
    const w = world()
    const saved = [await w.save(), await w.save()]
    const batch = await submitSummaries(
      w,
      saved.map((row) => row.id),
    )
    const [first, second] = batch.input.requests
    // 순서가 뒤바뀌어 왔다.
    w.client.finish(batch.name, [
      { key: second!.key, response: generateResponseOf({ summary: '둘째의 요약', points: [] }) },
      { key: first!.key, response: generateResponseOf({ summary: '첫째의 요약', points: [] }) },
    ])

    await w.tick()

    expect((await contentOf(saved[0]!.id)).summary).toBe('첫째의 요약')
    expect((await contentOf(saved[1]!.id)).summary).toBe('둘째의 요약')
  })
})

describe('꺼져 있을 때', () => {
  it('기다리던 항목을 바로 처리로 넘기고, 이미 보낸 배치의 결과는 계속 받는다', async () => {
    const w = world()
    const [sent, waiting] = [await w.save(), await w.save()]
    const batch = await submitSummaries(w, [sent.id])
    await w.summarize(waiting.id)
    await w.embed(waiting.id)

    // 설정을 껐다.
    w.client.finish(batch.name, summaryResults(batch))
    const result = await w.tick({ enabled: false })

    expect(result).toMatchObject({ applied: 1, submitted: 0, drained: 2 })
    expect((await contentOf(sent.id)).summaryStatus).toBe('done')
    expect(w.immediate).toEqual({ summary: [waiting.id], embedding: [waiting.id] })
    expect(await itemOf(waiting.id, 'summary')).toMatchObject({ status: 'dropped' })
    expect(await itemOf(waiting.id, 'embedding')).toMatchObject({ status: 'dropped' })
    expect(w.client.batches).toHaveLength(1)
  })
})

describe('한도 — 가져온 콘텐츠는 세지 않는다', () => {
  const DECEMBER = new Date('2026-12-15T00:00:00Z')

  /** 유료 한도를 다 쓴 사용자. */
  async function paidAtLimit(w: World, limit: number) {
    const anchor = await w.save({ source: 'web', user: PAID, origin: 'client' })
    await db.drizzle
      .insert(aiUsage)
      .values({ userId: anchor.userId, period: '2026-12', count: limit })
    return anchor.userId
  }

  it('유료 한도를 다 쓴 사용자의 가져온 콘텐츠는 처리되고 AI 처리 수는 그대로다', async () => {
    const w = world({ now: () => DECEMBER, limits: { paid: 2 } })
    const userId = await paidAtLimit(w, 2)
    const imported = await w.save({ userId, origin: 'client' })

    await w.summarize(imported.id)
    await w.embed(imported.id)
    expect(await itemsOf(imported.id)).toHaveLength(2)
    await w.tick()
    for (const batch of w.client.batches) {
      w.client.finish(
        batch.name,
        batch.kind === 'generate' ? summaryResults(batch) : embedResults(batch),
      )
    }
    await w.tick()

    const row = await contentOf(imported.id)
    expect(row.summaryStatus).toBe('done')
    expect(row.embeddingStatus).toBe('done')
    expect(await usageOf(userId)).toBe(2)
  })

  it('같은 사용자의 직접 저장은 한도 초과로 기다린다', async () => {
    const w = world({ now: () => DECEMBER, limits: { paid: 2 } })
    const userId = await paidAtLimit(w, 2)
    const direct = await w.save({ userId, source: 'web', origin: 'client' })

    await w.summarize(direct.id)
    await w.embed(direct.id)

    const row = await contentOf(direct.id)
    expect(row.summaryStatus).toBe('limit_waiting')
    expect(row.embeddingStatus).toBe('waiting')
    expect(w.summarizer.calls).toHaveLength(0)
    expect(await usageOf(userId)).toBe(2)
  })

  it('배치가 꺼져 바로 처리할 때도 가져온 콘텐츠는 한도를 보지 않고 세지 않는다', async () => {
    const w = world({ batch: false, now: () => DECEMBER, limits: { paid: 2 } })
    const userId = await paidAtLimit(w, 2)
    const imported = await w.save({ userId, origin: 'client' })

    await w.summarize(imported.id)
    await w.embed(imported.id)

    const row = await contentOf(imported.id)
    expect(row.summaryStatus).toBe('done')
    expect(row.embeddingStatus).toBe('done')
    expect(await usageOf(userId)).toBe(2)
  })

  it('바로 처리가 실패해도 가져온 콘텐츠는 AI 처리 수를 건드리지 않는다', async () => {
    const w = world({ batch: false, now: () => DECEMBER, limits: { paid: 5 } })
    const userId = await paidAtLimit(w, 2)
    const imported = await w.save({
      userId,
      text: null,
      url: `https://www.youtube.com/watch?v=jNQXAC9IVRw&t=${Date.now()}`,
    })
    w.summarizer.summarizeVideo = () => Promise.reject(new Error('unexpected'))

    await expect(w.summarize(imported.id)).rejects.toThrow('unexpected')

    // 올린 적이 없으니 되돌리지도 않는다.
    expect(await usageOf(userId)).toBe(2)
  })

  it('체험 계정의 가져온 콘텐츠도 AI 처리 수에 세지 않는다. 직접 저장은 센다', async () => {
    const w = world()
    const imported = await w.save({ origin: 'client' })
    const batch = await submitSummaries(w, [imported.id])
    w.client.finish(batch.name, summaryResults(batch))
    await w.tick()
    expect((await contentOf(imported.id)).summaryStatus).toBe('done')
    expect(await usageOf(imported.userId)).toBe(0)

    const direct = await w.save({ userId: imported.userId, source: 'web', origin: 'client' })
    await w.summarize(direct.id)
    expect(await usageOf(imported.userId)).toBe(1)
  })

  it('체험 중에 대기열에 넣은 것은 체험이 끝난 뒤에도 마저 처리한다', async () => {
    const start = new Date()
    const w = world({ now: () => start })
    const saved = await w.save()
    const batch = await submitSummaries(w, [saved.id])

    // 체험(14일)이 끝났다. 배치 기한은 테스트를 위해 늘려 둔다.
    w.setNow(new Date(start.getTime() + 15 * DAY_MS))
    w.client.finish(batch.name, summaryResults(batch))
    await w.tick({ config: { deadlineHours: 24 * 30 } })

    expect((await contentOf(saved.id)).summaryStatus).toBe('done')
  })

  it('체험 중에 대기열에 넣고 아직 보내지 않은 것도 체험이 끝난 뒤에 보내고 반영한다 — 요약도 임베딩도', async () => {
    const start = new Date()
    const w = world({ now: () => start })
    const saved = await w.save({ origin: 'client' })
    await w.summarize(saved.id)
    await w.embed(saved.id)
    expect(await itemsOf(saved.id)).toHaveLength(2)
    expect(w.client.batches).toHaveLength(0)

    // 체험(14일)이 끝났다. 이제 읽기 전용이지만 대기열의 것은 요금제를 다시 보지 않는다.
    w.setNow(new Date(start.getTime() + 15 * DAY_MS))
    const submitted = await w.tick()
    expect(submitted.submitted).toBe(2)
    expect(w.client.batches).toHaveLength(2)

    for (const batch of w.client.batches) {
      w.client.finish(
        batch.name,
        batch.kind === 'generate' ? summaryResults(batch) : embedResults(batch),
      )
    }
    const applied = await w.tick()

    expect(applied.applied).toBe(2)
    expect(await contentOf(saved.id)).toMatchObject({
      summaryStatus: 'done',
      summary: OUTPUT.summary,
      embeddingStatus: 'done',
    })
    expect((await chunksOf(saved.id)).length).toBeGreaterThan(0)
    // 바로 처리로 넘어간 것도, 바로 부른 것도 없다.
    expect(w.immediate).toEqual({ summary: [], embedding: [] })
    expect(w.summarizer.calls).toHaveLength(0)
    expect(w.embedder.calls).toHaveLength(0)
  })
})

describe('ai-backlog — 가져온 콘텐츠는 남은 한도와 무관하게 다시 연다', () => {
  const DECEMBER = new Date('2026-12-15T00:00:00Z')

  function backlogFor(userId: string, limit: number) {
    const sent = { summary: [] as string[], embedding: [] as string[] }
    const run = createAiBacklogHandler({
      db,
      enqueueSummary: (contentId) => {
        sent.summary.push(contentId)
        return Promise.resolve()
      },
      enqueueEmbedding: (contentId) => {
        sent.embedding.push(contentId)
        return Promise.resolve()
      },
      now: () => DECEMBER,
      limits: { paid: limit },
      userIds: [userId],
      log,
    })
    return { sent, run }
  }

  it('한도가 0이어도 가져온 콘텐츠의 요약·임베딩 대기는 다시 열리고, 직접 저장은 기다린다', async () => {
    const w = world({ now: () => DECEMBER, limits: { paid: 2 } })
    const waitingValues = { summaryStatus: 'plan_required', embeddingStatus: 'waiting' } as const
    const imported = await w.save({ user: PAID, values: waitingValues })
    const userId = imported.userId
    const direct = await w.save({ userId, source: 'web', values: waitingValues })
    await db.drizzle.insert(aiUsage).values({ userId, period: '2026-12', count: 2 })

    const { sent, run } = backlogFor(userId, 2)
    const result = await run()

    expect(result).toEqual({ requeued: 1, embeddingsRequeued: 1 })
    expect(sent).toEqual({ summary: [imported.id], embedding: [imported.id] })
    expect(await contentOf(imported.id)).toMatchObject({
      summaryStatus: 'pending',
      embeddingStatus: 'pending',
    })
    // 직접 저장한 것은 한도를 기다린다고 표시가 바뀐다.
    expect(await contentOf(direct.id)).toMatchObject({
      summaryStatus: 'limit_waiting',
      embeddingStatus: 'waiting',
    })
    expect(await usageOf(userId)).toBe(2)

    // 다시 열린 것은 배치로 간다.
    await w.summarize(imported.id)
    await w.embed(imported.id)
    expect(await itemsOf(imported.id)).toHaveLength(2)
  })

  it('가져온 콘텐츠는 남은 한도를 쓰지 않는다 — 직접 저장한 것이 남은 한도만큼 열린다', async () => {
    const w = world({ now: () => DECEMBER })
    const waitingValues = { summaryStatus: 'limit_waiting', embeddingStatus: 'waiting' } as const
    const imported = [await w.save({ user: PAID, values: waitingValues })]
    const userId = imported[0]!.userId
    imported.push(await w.save({ userId, values: waitingValues }))
    const direct = [
      await w.save({ userId, source: 'web', values: waitingValues }),
      await w.save({ userId, source: 'web', values: waitingValues }),
    ]
    await db.drizzle.insert(aiUsage).values({ userId, period: '2026-12', count: 1 })

    // 한도 2에서 1을 썼다: 직접 저장한 것은 하나만 열린다.
    const { sent, run } = backlogFor(userId, 2)
    const result = await run()

    expect(result.requeued).toBe(3)
    expect(sent.summary).toEqual(expect.arrayContaining(imported.map((row) => row.id)))
    const directStates = await Promise.all(
      direct.map(async (row) => (await contentOf(row.id)).summaryStatus),
    )
    expect(directStates.sort()).toEqual(['limit_waiting', 'pending'])
  })

  it('읽기 전용 계정의 가져온 콘텐츠는 다시 열지 않는다', async () => {
    const w = world()
    const imported = await w.save({
      user: READ_ONLY,
      values: { summaryStatus: 'limit_waiting', embeddingStatus: 'waiting' },
    })

    const { sent, run } = backlogFor(imported.userId, 2)
    const result = await run()

    expect(result).toEqual({ requeued: 0, embeddingsRequeued: 0 })
    expect(sent).toEqual({ summary: [], embedding: [] })
    expect(await contentOf(imported.id)).toMatchObject({
      summaryStatus: 'plan_required',
      embeddingStatus: 'waiting',
    })
  })

  it('읽기 전용에서 유료가 되면 가져온 것은 한도와 무관하게 모두, 직접 저장한 것은 최근 것부터 한도만큼 다시 연다', async () => {
    const w = world({ now: () => DECEMBER })
    const waiting = { summaryStatus: 'plan_required', embeddingStatus: 'waiting' } as const
    const savedDaysAgo = (days: number) => ({
      ...waiting,
      savedAt: new Date(DECEMBER.getTime() - days * DAY_MS),
    })
    const importedOld = await w.save({ user: READ_ONLY, values: savedDaysAgo(9) })
    const userId = importedOld.userId
    const importedNew = await w.save({ userId, values: savedDaysAgo(8) })
    const importedNewest = await w.save({ userId, values: savedDaysAgo(7) })
    const directOld = await w.save({ userId, source: 'web', values: savedDaysAgo(6) })
    const directMid = await w.save({ userId, source: 'web', values: savedDaysAgo(5) })
    const directNew = await w.save({ userId, source: 'web', values: savedDaysAgo(4) })

    // 읽기 전용인 동안에는 아무것도 열지 않는다.
    const { sent, run } = backlogFor(userId, 2)
    expect(await run()).toEqual({ requeued: 0, embeddingsRequeued: 0 })
    expect(sent).toEqual({ summary: [], embedding: [] })

    await db.drizzle
      .update(users)
      .set({ paidSince: new Date(DECEMBER.getTime() - DAY_MS) })
      .where(eq(users.id, userId))
    const result = await run()

    // 한도는 2다. 가져온 셋은 한도 밖에서 모두 열리고, 직접 저장한 것은 최근의 둘만 열린다.
    expect(result).toEqual({ requeued: 5, embeddingsRequeued: 5 })
    expect(sent.summary).toEqual([
      importedNewest.id,
      importedNew.id,
      importedOld.id,
      directNew.id,
      directMid.id,
    ])
    expect(sent.embedding).toEqual([
      directNew.id,
      directMid.id,
      importedNewest.id,
      importedNew.id,
      importedOld.id,
    ])
    // 가장 오래된 직접 저장은 한도 밖이라 "한도 초과로 대기"로 바뀐다.
    expect(await contentOf(directOld.id)).toMatchObject({
      summaryStatus: 'limit_waiting',
      embeddingStatus: 'waiting',
    })
    expect(await usageOf(userId)).toBe(0)
  })
})
