import { randomUUID } from 'node:crypto'
import { searchResponseSchema, type SearchResponse } from '@rebomi/api-contract'
import { EMBEDDING_DIMENSIONS, EVENT_TYPES, TRIAL_DAYS } from '@rebomi/core'
import { and, createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import { EmbedderError, type EmbedOptions, type Embedder } from '@rebomi/embedding'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildApp, type SearchDeps } from './app.js'
import { signAccessToken } from './auth/tokens.js'
import type { JobQueue } from './jobs.js'

/*
 * 의미 검색과 키워드 결과의 결합 (search.md SRCH-2~4, Issue #76). 실제 Postgres(pgvector,
 * PGroonga)와, 벡터를 정해 둔 가짜 임베딩으로 돈다 — 검색 품질이 아니라 흐름을 본다.
 */

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'test-secret-test-secret-test-secret-0123'
const MODEL = 'test-embedding'

const noJobs: JobQueue = {
  enqueueContentProcess: () => Promise.reject(new Error('검색은 잡을 넣지 않는다')),
  enqueueImportProcess: () => Promise.reject(new Error('검색은 잡을 넣지 않는다')),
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
    await db.drizzle.delete(schema.llmCalls).where(inArray(schema.llmCalls.userId, createdUserIds))
    await db.drizzle.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
  }
  await db.close()
})

/**
 * 방향을 정해 둔 벡터. `toward(1)` 은 기준 방향 그대로이고, `toward(s)` 는 기준과의 코사인
 * 유사도가 `s` 다. `axis` 가 다르면 서로 직교한다(유사도 0).
 */
function toward(similarity: number, axis = 0): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  vector[axis] = similarity
  // 나머지 성분은 콘텐츠마다 다른 자리에 두지 않는다 — 기준과의 유사도만 맞으면 된다.
  vector[EMBEDDING_DIMENSIONS - 1 - axis] = Math.sqrt(1 - similarity ** 2)
  return vector
}

type TestEmbedder = Embedder & { calls: { texts: string[]; options: EmbedOptions }[] }

/** 어떤 검색어든 기준 방향(`toward(1)`)으로 임베딩한다. `run` 으로 실패·지연을 끼운다. */
function testEmbedder(
  run?: (options: EmbedOptions) => Promise<void> | void,
  model: string = MODEL,
): TestEmbedder {
  const calls: TestEmbedder['calls'] = []
  return {
    model,
    dimensions: EMBEDDING_DIMENSIONS,
    calls,
    async embed(texts, options) {
      calls.push({ texts: [...texts], options })
      await run?.(options)
      return { vectors: texts.map(() => toward(1)), inputTokens: 7, costMicroUsd: 3 }
    },
  }
}

function newApp(search?: SearchDeps, now?: () => Date): FastifyInstance {
  const app = buildApp({
    db,
    corsOrigins: ['http://localhost:3000'],
    auth: { jwtSecret: JWT_SECRET, verifiers: {}, secureCookies: false },
    jobs: noJobs,
    search,
    now,
  })
  apps.push(app)
  return app
}

async function newUser(): Promise<{ id: string; token: string }> {
  const [user] = await db.drizzle
    .insert(schema.users)
    .values({ email: `semantic-${randomUUID()}@example.com` })
    .returning()
  createdUserIds.push(user!.id)
  return { id: user!.id, token: await signAccessToken(JWT_SECRET, user!.id, new Date()) }
}

type Chunk = { vector: number[]; text?: string; source?: 'body' | 'metadata'; model?: string }
type Fixture = Partial<typeof schema.contents.$inferInsert> & { body?: string; chunks?: Chunk[] }

/** 콘텐츠를 넣는다. `chunks` 를 주면 그 벡터의 청크도 넣는다(임베딩이 끝난 콘텐츠). */
async function insertContent(userId: string, fixture: Fixture = {}): Promise<string> {
  const { body, chunks, ...values } = fixture
  const url = values.url ?? `https://example.com/${randomUUID()}`
  const [row] = await db.drizzle
    .insert(schema.contents)
    .values({
      userId,
      url,
      normalizedUrl: url,
      domain: 'example.com',
      source: 'web',
      resurfacingIncluded: true,
      extractionLevel: body === undefined ? 'metadata_only' : 'full',
      embeddingStatus: chunks ? 'done' : 'pending',
      ...(values.archiveState === 'trashed' ? { trashedAt: new Date() } : {}),
      ...values,
    })
    .returning()
  if (body !== undefined) {
    await db.drizzle.insert(schema.contentBodies).values({ contentId: row!.id, text: body })
  }
  if (chunks && chunks.length > 0) {
    await db.drizzle.insert(schema.contentChunks).values(
      chunks.map((chunk, index) => {
        const text = chunk.text ?? body ?? values.title ?? '글'
        return {
          contentId: row!.id,
          userId,
          chunkIndex: index,
          source: chunk.source ?? ('body' as const),
          text,
          startOffset: 0,
          endOffset: text.length,
          embedding: chunk.vector,
          model: chunk.model ?? MODEL,
        }
      }),
    )
  }
  return row!.id
}

async function searchOk(
  app: FastifyInstance,
  token: string,
  payload: { query: string; limit?: number; cursor?: string },
): Promise<SearchResponse> {
  const response = await app.inject({
    method: 'POST',
    url: '/search',
    payload,
    headers: { authorization: `Bearer ${token}` },
  })
  expect(response.statusCode).toBe(200)
  return searchResponseSchema.parse(response.json())
}

const idsOf = (response: SearchResponse): string[] => response.items.map((item) => item.content.id)
const matchesOf = (response: SearchResponse, id: string) =>
  response.items.find((item) => item.content.id === id)!.matches

/** 검색어. 아래 픽스처의 제목·본문 어디에도 이 단어들이 없다. */
const QUERY = '스마트폰 중독을 줄이려고 앱을 잠그는 방법'

describe('POST /search — 의미로 찾기', () => {
  it('검색어의 단어가 하나도 없지만 뜻이 가까운 콘텐츠가 나오고, 관련 구절이 근거로 온다', async () => {
    const user = await newUser()
    const body = '스크린타임으로 하루 사용 시간을 정해 두면 휴대폰을 덜 보게 된다.'
    const near = await insertContent(user.id, {
      title: '디지털 디톡스 실천기',
      body,
      chunks: [{ vector: toward(0.9) }],
    })
    const embedder = testEmbedder()

    const found = await searchOk(newApp({ embedder }), user.token, { query: `  ${QUERY} ` })

    expect(found.mode).toBe('hybrid')
    expect(idsOf(found)).toEqual([near])
    expect(matchesOf(found, near)).toEqual([
      { field: 'body', text: body, ranges: [], kind: 'semantic' },
    ])
    expect(found.items[0]!.content.extractionLevel).toBe('full')
    expect(found.nextCursor).toBeNull()
    // 검색어는 앞뒤 공백을 뗀 그대로, 검색어용(`query`)으로 한 번 임베딩한다.
    expect(embedder.calls.map((call) => [call.texts, call.options.kind])).toEqual([
      [[QUERY], 'query'],
    ])
  })

  it('제목·설명으로 임베딩된 콘텐츠는 그 글이 설명 자리의 근거로 온다', async () => {
    const user = await newUser()
    const id = await insertContent(user.id, {
      title: '화면 시간 관리',
      description: '앱 사용을 제한하는 설정 모음',
      chunks: [
        {
          vector: toward(0.8),
          source: 'metadata',
          text: '화면 시간 관리\n\n앱 사용을 제한하는 설정 모음',
        },
      ],
    })

    const found = await searchOk(newApp({ embedder: testEmbedder() }), user.token, { query: QUERY })

    expect(matchesOf(found, id)).toEqual([
      {
        field: 'description',
        text: '화면 시간 관리 앱 사용을 제한하는 설정 모음',
        ranges: [],
        kind: 'semantic',
      },
    ])
  })

  it('한 콘텐츠의 여러 청크가 걸려도 한 번만 나오고, 가장 가까운 청크가 근거다', async () => {
    const user = await newUser()
    const id = await insertContent(user.id, {
      title: '긴 글',
      body: '본문',
      chunks: [
        { vector: toward(0.6), text: '덜 가까운 토막.' },
        { vector: toward(0.95), text: '가장 가까운 토막.' },
        { vector: toward(0.7), text: '중간 토막.' },
      ],
    })

    const found = await searchOk(newApp({ embedder: testEmbedder() }), user.token, { query: QUERY })

    expect(idsOf(found)).toEqual([id])
    expect(matchesOf(found, id)[0]!.text).toBe('가장 가까운 토막.')
  })

  it('긴 청크는 앞의 문장 몇 개만 근거로 싣는다', async () => {
    const user = await newUser()
    const sentence = `${'가'.repeat(120)}.`
    const id = await insertContent(user.id, {
      title: '긴 청크',
      body: '본문',
      chunks: [{ vector: toward(0.9), text: [sentence, sentence, sentence, sentence].join(' ') }],
    })

    const found = await searchOk(newApp({ embedder: testEmbedder() }), user.token, { query: QUERY })

    expect(matchesOf(found, id)[0]!.text).toBe(`${sentence} ${sentence}`)
  })

  it('뜻이 가까운 순서로 온다', async () => {
    const user = await newUser()
    const second = await insertContent(user.id, {
      title: '둘째',
      chunks: [{ vector: toward(0.8) }],
    })
    const first = await insertContent(user.id, { title: '첫째', chunks: [{ vector: toward(0.9) }] })
    const third = await insertContent(user.id, { title: '셋째', chunks: [{ vector: toward(0.7) }] })

    const found = await searchOk(newApp({ embedder: testEmbedder() }), user.token, { query: QUERY })

    expect(idsOf(found)).toEqual([first, second, third])
  })

  it('뜻이 먼 콘텐츠는 나오지 않는다 — 저장한 것이 전부 딸려 나오지 않는다', async () => {
    const user = await newUser()
    await insertContent(user.id, { title: '조금 닿는 글', chunks: [{ vector: toward(0.6) }] })
    await insertContent(user.id, { title: '직교하는 글', chunks: [{ vector: toward(1, 3) }] })
    const near = await insertContent(user.id, {
      title: '가까운 글',
      chunks: [{ vector: toward(0.8) }],
    })

    const found = await searchOk(newApp({ embedder: testEmbedder() }), user.token, { query: QUERY })
    expect(idsOf(found)).toEqual([near])

    // 기준을 올리면 그것도 빠지고, 오류가 아니라 빈 결과다.
    const strict = await searchOk(
      newApp({ embedder: testEmbedder(), minSimilarity: 0.85 }),
      user.token,
      { query: QUERY },
    )
    expect(strict.items).toEqual([])
    expect(strict.mode).toBe('hybrid')
  })

  it('다른 모델로 만든 벡터는 보지 않는다', async () => {
    const user = await newUser()
    await insertContent(user.id, {
      title: '옛 모델의 글',
      chunks: [{ vector: toward(1), model: 'other-model' }],
    })
    const mine = await insertContent(user.id, {
      title: '지금 모델의 글',
      chunks: [{ vector: toward(0.7) }],
    })

    const found = await searchOk(newApp({ embedder: testEmbedder() }), user.token, { query: QUERY })

    expect(idsOf(found)).toEqual([mine])
  })

  it('다른 사용자의 콘텐츠는 뜻이 같아도 나오지 않는다', async () => {
    const user = await newUser()
    const other = await newUser()
    await insertContent(other.id, {
      title: '남의 글',
      body: '남의 본문',
      chunks: [{ vector: toward(1) }],
    })
    const mine = await insertContent(user.id, { title: '내 글', chunks: [{ vector: toward(0.7) }] })
    const app = newApp({ embedder: testEmbedder() })

    expect(idsOf(await searchOk(app, user.token, { query: QUERY }))).toEqual([mine])
    // 콘텐츠가 하나도 없는 사용자는 빈 결과다.
    const empty = await newUser()
    expect((await searchOk(app, empty.token, { query: QUERY })).items).toEqual([])
  })

  it('남의 청크가 훨씬 많고 더 가까워도 내 콘텐츠를 놓치지 않는다', async () => {
    const user = await newUser()
    const other = await newUser()
    // 벡터 인덱스(HNSW)로 가까운 것부터 읽고 사용자로 거르면 남의 것만 읽고 끝난다.
    const crowd = await insertContent(other.id, { title: '남의 긴 글' })
    await db.drizzle.insert(schema.contentChunks).values(
      Array.from({ length: 400 }, (_unused, index) => ({
        contentId: crowd,
        userId: other.id,
        chunkIndex: index,
        source: 'body' as const,
        text: '남의 토막',
        startOffset: 0,
        endOffset: 5,
        embedding: toward(0.99 - index * 0.0001),
        model: MODEL,
      })),
    )
    const mine = await insertContent(user.id, { title: '내 글', chunks: [{ vector: toward(0.7) }] })

    const found = await searchOk(newApp({ embedder: testEmbedder() }), user.token, { query: QUERY })

    expect(idsOf(found)).toEqual([mine])
  })

  it('휴지통의 콘텐츠는 의미로도 나오지 않고, 복구하면 다시 나온다', async () => {
    const user = await newUser()
    const trashed = await insertContent(user.id, {
      title: '버린 글',
      archiveState: 'trashed',
      chunks: [{ vector: toward(0.95) }],
    })
    const kept = await insertContent(user.id, {
      title: '남긴 글',
      chunks: [{ vector: toward(0.7) }],
    })
    const app = newApp({ embedder: testEmbedder() })

    expect(idsOf(await searchOk(app, user.token, { query: QUERY }))).toEqual([kept])

    await db.drizzle
      .update(schema.contents)
      .set({ archiveState: 'saved', trashedAt: null })
      .where(eq(schema.contents.id, trashed))
    expect(idsOf(await searchOk(app, user.token, { query: QUERY }))).toEqual([trashed, kept])
  })
})

describe('POST /search — 키워드 결과와의 결합', () => {
  it('두 결과를 겹치지 않게 합치고, 양쪽에서 찾은 것이 가장 위다', async () => {
    const user = await newUser()
    // 키워드로만: 제목에 검색어가 있고 임베딩이 아직 없다.
    const keywordOnly = await insertContent(user.id, { title: '수면 습관 정리' })
    // 양쪽: 본문에 검색어가 있고 뜻도 가깝다.
    const both = await insertContent(user.id, {
      title: '잠을 잘 자는 법',
      body: '좋은 수면 은 습관 에서 온다.',
      chunks: [{ vector: toward(0.9) }],
    })
    // 의미로만.
    const semanticOnly = await insertContent(user.id, {
      title: '불면증 극복기',
      body: '밤에 카페인을 끊었더니 깊이 잠들었다.',
      chunks: [{ vector: toward(0.7) }],
    })

    const found = await searchOk(newApp({ embedder: testEmbedder() }), user.token, {
      query: '수면 습관',
    })

    expect(found.mode).toBe('hybrid')
    // RRF: 양쪽(1/62 + 1/61) > 키워드 1위(1/61) > 의미 2위(1/62)
    expect(idsOf(found)).toEqual([both, keywordOnly, semanticOnly])

    // 키워드로 찾은 결과의 근거는 키워드만 쓸 때와 같다 — 종류 표시가 없고 일치 구간이 온다.
    const bodyMatch = matchesOf(found, both).find((match) => match.field === 'body')!
    expect(bodyMatch.kind).toBeUndefined()
    expect(bodyMatch.ranges.map((range) => bodyMatch.text.slice(range.start, range.end))).toEqual([
      '수면',
      '습관',
    ])
    expect(matchesOf(found, keywordOnly)[0]).toMatchObject({ field: 'title' })
    // 의미로만 찾은 결과의 근거는 관련 구절이다.
    expect(matchesOf(found, semanticOnly)).toEqual([
      {
        field: 'body',
        text: '밤에 카페인을 끊었더니 깊이 잠들었다.',
        ranges: [],
        kind: 'semantic',
      },
    ])
  })

  it('정확한 키워드가 제목에 있는 콘텐츠가 뜻만 가까운 콘텐츠에 밀려 사라지지 않는다', async () => {
    const user = await newUser()
    const exact = await insertContent(user.id, { title: '포모도로 타이머' })
    for (let index = 0; index < 8; index += 1) {
      await insertContent(user.id, {
        title: `집중하는 법 ${index}`,
        chunks: [{ vector: toward(0.95 - index * 0.02) }],
      })
    }

    const found = await searchOk(newApp({ embedder: testEmbedder() }), user.token, {
      query: '포모도로 타이머',
      limit: 3,
    })

    // 키워드 1위와 의미 1위는 점수가 같다 — 키워드가 먼저다.
    expect(idsOf(found)[0]).toBe(exact)
    expect(found.items).toHaveLength(3)
  })

  it('임베딩이 없는 콘텐츠도 키워드로는 나온다', async () => {
    const user = await newUser()
    const pending = await insertContent(user.id, {
      title: '방금 저장한 글',
      url: 'https://example.com/just-saved',
    })

    const found = await searchOk(newApp({ embedder: testEmbedder() }), user.token, {
      query: 'just-saved',
    })

    expect(found.mode).toBe('hybrid')
    expect(idsOf(found)).toEqual([pending])
    expect(matchesOf(found, pending)[0]).toMatchObject({ field: 'url' })
  })
})

describe('POST /search — 키워드로만 답하는 경우', () => {
  /** 키워드로 찾는 것 하나와 의미로만 찾는 것 하나. */
  async function seed(userId: string): Promise<{ keyword: string; semantic: string }> {
    const keyword = await insertContent(userId, { title: '수면 습관 정리' })
    const semantic = await insertContent(userId, {
      title: '불면증 극복기',
      chunks: [{ vector: toward(0.9) }],
    })
    return { keyword, semantic }
  }

  it('읽기 전용 계정는 키워드 결과만 받고 오류가 나지 않는다 — 검색어를 임베딩하지 않는다', async () => {
    const user = await newUser()
    const { keyword, semantic } = await seed(user.id)
    const embedder = testEmbedder()
    // 체험이 끝난 뒤의 시각이다.
    const later = () => new Date(Date.now() + (TRIAL_DAYS + 1) * 24 * 60 * 60 * 1000)
    const freeApp = newApp({ embedder }, later)

    const found = await searchOk(freeApp, user.token, { query: '수면 습관' })
    expect(found.mode).toBe('keyword')
    expect(idsOf(found)).toEqual([keyword])
    // 키워드에 걸리지 않는 문장 검색어는 빈 결과다.
    const nothing = await searchOk(freeApp, user.token, { query: QUERY })
    expect(nothing.items).toEqual([])
    expect(nothing.mode).toBe('keyword')
    expect(embedder.calls).toEqual([])

    // 같은 사용자가 체험 중이면 의미 결과가 함께 온다.
    const trial = await searchOk(newApp({ embedder }), user.token, { query: '수면 습관' })
    expect(trial.mode).toBe('hybrid')
    expect(idsOf(trial)).toEqual([keyword, semantic])
  })

  it('유료 사용자는 체험이 끝난 뒤에도 의미 결과를 받는다', async () => {
    const user = await newUser()
    const { semantic } = await seed(user.id)
    await db.drizzle
      .update(schema.users)
      .set({ paidSince: new Date() })
      .where(eq(schema.users.id, user.id))
    const later = () => new Date(Date.now() + (TRIAL_DAYS + 30) * 24 * 60 * 60 * 1000)

    const found = await searchOk(newApp({ embedder: testEmbedder() }, later), user.token, {
      query: QUERY,
    })

    expect(found.mode).toBe('hybrid')
    expect(idsOf(found)).toEqual([semantic])
  })

  it('임베딩 설정이 없는 서버는 키워드 결과만 준다', async () => {
    const user = await newUser()
    const { keyword } = await seed(user.id)

    for (const app of [newApp(), newApp({ embedder: null })]) {
      const found = await searchOk(app, user.token, { query: '수면 습관' })
      expect(found.mode).toBe('keyword')
      expect(idsOf(found)).toEqual([keyword])
    }
  })

  it.each([
    ['일시 오류', new EmbedderError('transient', 'http_503')],
    ['다시 해도 같은 오류', new EmbedderError('permanent', 'http_403')],
    ['예상하지 못한 오류', new Error('boom')],
  ])('검색어 임베딩이 실패해도(%s) 검색은 키워드 결과로 답한다', async (_name, error) => {
    const user = await newUser()
    const { keyword } = await seed(user.id)
    const embedder = testEmbedder(() => {
      throw error
    })

    const found = await searchOk(newApp({ embedder }), user.token, { query: '수면 습관' })

    expect(found.mode).toBe('keyword')
    expect(idsOf(found)).toEqual([keyword])
    expect(embedder.calls).toHaveLength(1)
  })

  it('검색어 임베딩이 늦으면 기다리지 않고 키워드 결과로 답하며, 호출을 끊는다', async () => {
    const user = await newUser()
    const { keyword } = await seed(user.id)
    // 답하지 않는 제공자.
    const embedder = testEmbedder(() => new Promise<void>(() => {}))

    const started = Date.now()
    const found = await searchOk(newApp({ embedder, embedTimeoutMs: 50 }), user.token, {
      query: '수면 습관',
    })

    expect(Date.now() - started).toBeLessThan(5_000)
    expect(found.mode).toBe('keyword')
    expect(idsOf(found)).toEqual([keyword])
    expect(embedder.calls[0]!.options.signal?.aborted).toBe(true)
  })

  it('차원이 다른 벡터를 받으면 키워드 결과로 답한다', async () => {
    const user = await newUser()
    const { keyword } = await seed(user.id)
    const embedder: Embedder = {
      model: MODEL,
      dimensions: 3,
      embed: () => Promise.resolve({ vectors: [[1, 0, 0]], inputTokens: 1, costMicroUsd: 0 }),
    }

    const found = await searchOk(newApp({ embedder }), user.token, { query: '수면 습관' })

    expect(found.mode).toBe('keyword')
    expect(idsOf(found)).toEqual([keyword])
  })

  it('한 글자 검색어는 의미 검색을 하지 않는다', async () => {
    const user = await newUser()
    const id = await insertContent(user.id, { title: '잠', chunks: [{ vector: toward(0.9) }] })
    await insertContent(user.id, { title: '불면증 극복기', chunks: [{ vector: toward(0.9) }] })
    const embedder = testEmbedder()

    const found = await searchOk(newApp({ embedder }), user.token, { query: '잠' })

    expect(found.mode).toBe('keyword')
    expect(idsOf(found)).toEqual([id])
    expect(embedder.calls).toEqual([])
  })
})

describe('POST /search — 결합한 결과의 페이지', () => {
  /**
   * 키워드로 5개(제목에 '독서'), 의미로 3개. 의미 결과 가운데 하나는 키워드 5위이기도 하다.
   * 키워드 창을 3으로 줄여, 창 안은 섞이고 창 밖의 키워드 결과는 뒤에 이어지는지 본다.
   */
  async function seed(userId: string) {
    const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000)
    const k1 = await insertContent(userId, { title: '독서 1', savedAt: at(1) })
    const k2 = await insertContent(userId, { title: '독서 2', savedAt: at(2) })
    const k3 = await insertContent(userId, { title: '독서 3', savedAt: at(3) })
    const k4 = await insertContent(userId, { title: '독서 4', savedAt: at(4) })
    // 키워드 5위이면서 의미 1위. 창(3) 밖이라 의미 결과로만 센다.
    const k5s1 = await insertContent(userId, {
      title: '독서 5',
      savedAt: at(5),
      chunks: [{ vector: toward(0.95) }],
    })
    const s2 = await insertContent(userId, {
      title: '책 읽는 습관',
      chunks: [{ vector: toward(0.8) }],
    })
    const s3 = await insertContent(userId, {
      title: '서재 꾸미기',
      chunks: [{ vector: toward(0.7) }],
    })
    // 앞부분: RRF(키워드 [k1,k2,k3], 의미 [k5s1,s2,s3]) — 같은 점수는 키워드가 먼저.
    // 뒷부분: 창 밖의 키워드 결과 가운데 앞에 이미 나온 것(k5s1)을 뺀 것.
    return { expected: [k1, k5s1, k2, s2, k3, s3, k4], k5s1 }
  }

  it('페이지를 넘겨도 빠지거나 겹치지 않고, 끝에서 nextCursor가 null이다', async () => {
    const user = await newUser()
    const { expected, k5s1 } = await seed(user.id)
    const embedder = testEmbedder()
    const app = newApp({ embedder, keywordWindow: 3 })

    const seen: string[] = []
    let cursor: string | undefined
    let pages = 0
    do {
      const page = await searchOk(app, user.token, { query: '독서', limit: 2, cursor })
      expect(page.mode).toBe('hybrid')
      seen.push(...idsOf(page))
      cursor = page.nextCursor ?? undefined
      pages += 1
    } while (cursor !== undefined && pages < 10)

    expect(seen).toEqual(expected)
    expect(pages).toBe(4)
    // 창 밖에서 키워드로도 걸리는 의미 결과는 한 번만 나온다.
    expect(seen.filter((id) => id === k5s1)).toHaveLength(1)
    // 같은 검색어의 다음 쪽은 검색어를 다시 임베딩하지 않는다.
    expect(embedder.calls).toHaveLength(1)
  })

  it('한 번에 받아도 같은 순서다', async () => {
    const user = await newUser()
    const { expected } = await seed(user.id)
    const app = newApp({ embedder: testEmbedder(), keywordWindow: 3 })

    const all = await searchOk(app, user.token, { query: '독서', limit: 50 })
    expect(idsOf(all)).toEqual(expected)
    expect(all.nextCursor).toBeNull()

    // 결과가 한 페이지에 딱 맞아도 nextCursor가 null이다.
    const exact = await searchOk(app, user.token, { query: '독서', limit: expected.length })
    expect(idsOf(exact)).toEqual(expected)
    expect(exact.nextCursor).toBeNull()
  })

  it('키워드 결과만으로 시작한 검색의 다음 쪽은 키워드 순서를 잇는다', async () => {
    const user = await newUser()
    await seed(user.id)
    const failing = testEmbedder(() => {
      throw new EmbedderError('transient', 'http_503')
    })

    const first = await searchOk(newApp({ embedder: failing }), user.token, {
      query: '독서',
      limit: 2,
    })
    expect(first.mode).toBe('keyword')

    // 임베딩이 되살아나도 이 커서는 키워드 순서의 둘째 쪽이다 — 임베딩하지 않는다.
    const healthy = testEmbedder()
    const second = await searchOk(newApp({ embedder: healthy }), user.token, {
      query: '독서',
      limit: 2,
      cursor: first.nextCursor!,
    })
    expect(second.mode).toBe('keyword')
    expect(second.items.map((item) => item.content.title)).toEqual(['독서 3', '독서 4'])
    expect(healthy.calls).toEqual([])
  })

  it('결합한 검색의 다음 쪽에서 임베딩이 실패하면 오류 없이 키워드 결과로 잇는다', async () => {
    const user = await newUser()
    await seed(user.id)

    const first = await searchOk(
      newApp({ embedder: testEmbedder(), keywordWindow: 3 }),
      user.token,
      {
        query: '독서',
        limit: 2,
      },
    )
    expect(first.mode).toBe('hybrid')

    const failing = testEmbedder(() => {
      throw new EmbedderError('transient', 'http_503')
    })
    const second = await searchOk(newApp({ embedder: failing }), user.token, {
      query: '독서',
      limit: 2,
      cursor: first.nextCursor!,
    })
    expect(second.mode).toBe('keyword')
    expect(second.items.map((item) => item.content.title)).toEqual(['독서 3', '독서 4'])
  })

  it('우리가 만든 커서가 아니면 400이다', async () => {
    const user = await newUser()
    const forged = Buffer.from(JSON.stringify(['hybrid', -1])).toString('base64url')

    const response = await newApp({ embedder: testEmbedder() }).inject({
      method: 'POST',
      url: '/search',
      payload: { query: '독서', cursor: forged },
      headers: { authorization: `Bearer ${user.token}` },
    })

    expect(response.statusCode).toBe(400)
  })
})

describe('POST /search — 검색어 임베딩의 기록', () => {
  it('검색어 임베딩의 비용이 남고, 검색어와 벡터는 남지 않는다', async () => {
    const user = await newUser()
    await insertContent(user.id, { title: '불면증 극복기', chunks: [{ vector: toward(0.9) }] })
    const app = newApp({ embedder: testEmbedder() })

    await searchOk(app, user.token, { query: QUERY })
    // 같은 검색어를 다시 찾으면 임베딩하지 않아 기록도 늘지 않는다.
    await searchOk(app, user.token, { query: QUERY })

    const calls = await db.drizzle
      .select()
      .from(schema.llmCalls)
      .where(eq(schema.llmCalls.userId, user.id))
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      purpose: 'query_embedding',
      model: MODEL,
      contentId: null,
      inputTokens: 7,
      outputTokens: 0,
      costMicroUsd: 3,
    })
    expect(JSON.stringify(calls)).not.toContain('스마트폰')
  })

  it('검색 실행 기록에 검색 방식이 남는다', async () => {
    const user = await newUser()
    await insertContent(user.id, { title: '불면증 극복기', chunks: [{ vector: toward(0.9) }] })

    await searchOk(newApp({ embedder: testEmbedder() }), user.token, { query: QUERY })
    await searchOk(newApp(), user.token, { query: QUERY })

    const events = await db.drizzle
      .select({ properties: schema.events.properties })
      .from(schema.events)
      .where(
        and(eq(schema.events.userId, user.id), eq(schema.events.type, EVENT_TYPES.SEARCH_EXECUTED)),
      )
    const modes = events.map((event) => (event.properties as { mode: string }).mode).sort()
    expect(modes).toEqual(['hybrid', 'keyword'])
    expect(JSON.stringify(events)).not.toContain('스마트폰')
  })

  it('응답에 벡터·모델·점수가 실리지 않는다', async () => {
    const user = await newUser()
    await insertContent(user.id, { title: '불면증 극복기', chunks: [{ vector: toward(0.9) }] })

    const response = await newApp({ embedder: testEmbedder() }).inject({
      method: 'POST',
      url: '/search',
      payload: { query: QUERY },
      headers: { authorization: `Bearer ${user.token}` },
    })

    const body = response.json() as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual(['items', 'mode', 'nextCursor'])
    const item = (body.items as Record<string, unknown>[])[0]!
    expect(Object.keys(item).sort()).toEqual(['content', 'matches'])
    expect(response.body).not.toContain(MODEL)
    expect(response.body).not.toContain('embedding')
  })
})
