import { EMBEDDING_DIMENSIONS } from '@rebomi/core'
import { describe, expect, it, vi } from 'vitest'
import { createBgeM3Embedder } from './bge-m3.js'
import { createFakeEmbedder } from './fake.js'
import { embedderFromEnv } from './from-env.js'
import {
  createGeminiEmbedder,
  embeddingCostMicroUsdOf,
  geminiEmbedRequestOf,
  geminiEmbeddingTextOf,
  parseGeminiBatchEmbedding,
} from './gemini.js'
import { EmbedderError, normalizeVector, requestSignalOf } from './types.js'

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

/** 길이가 1이 아닌 벡터. 첫 값만 다르게 해 서로 구별한다. */
const rawVector = (first: number, dimensions = EMBEDDING_DIMENSIONS) => [
  first,
  ...new Array<number>(dimensions - 1).fill(2),
]

const lengthOf = (vector: number[]) => Math.sqrt(vector.reduce((sum, value) => sum + value ** 2, 0))

const failure = async (run: Promise<unknown>): Promise<EmbedderError> => {
  const error = await run.then(
    () => null,
    (thrown: unknown) => thrown,
  )
  expect(error).toBeInstanceOf(EmbedderError)
  return error as EmbedderError
}

type GeminiBody = {
  requests: Array<{
    model: string
    content: { parts: { text: string }[] }
    outputDimensionality: number
  }>
}

describe('createGeminiEmbedder()', () => {
  const geminiWith = (respond: (body: GeminiBody) => Response | Promise<Response>) => {
    const fetchSpy = vi.fn<typeof fetch>((_url, init) =>
      Promise.resolve(respond(JSON.parse(init!.body as string) as GeminiBody)),
    )
    return { fetchSpy, embedder: createGeminiEmbedder({ apiKey: 'test-key', fetch: fetchSpy }) }
  }

  const answer = (body: GeminiBody, tokens: number) =>
    ok({
      embeddings: body.requests.map((_request, index) => ({ values: rawVector(index + 1) })),
      usageMetadata: { promptTokenCount: tokens },
    })

  it('모델과 차원을 알린다', () => {
    const { embedder } = geminiWith(() => ok({}))

    expect(embedder.model).toBe('gemini-embedding-2')
    expect(embedder.dimensions).toBe(EMBEDDING_DIMENSIONS)
  })

  it('키는 헤더로 보내고, 글마다 문서용 문구와 출력 차원을 붙여 한 번에 보낸다', async () => {
    const { embedder, fetchSpy } = geminiWith((body) => answer(body, 1000))

    const result = await embedder.embed(['첫 글', '둘째 글'], { kind: 'document' })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0]!
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents',
    )
    expect((init!.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key')
    expect(JSON.parse(init!.body as string)).toEqual({
      requests: [
        {
          model: 'models/gemini-embedding-2',
          content: { parts: [{ text: 'title: none | text: 첫 글' }] },
          outputDimensionality: EMBEDDING_DIMENSIONS,
        },
        {
          model: 'models/gemini-embedding-2',
          content: { parts: [{ text: 'title: none | text: 둘째 글' }] },
          outputDimensionality: EMBEDDING_DIMENSIONS,
        },
      ],
    })

    expect(result.vectors).toHaveLength(2)
    // 입력 순서대로이고 길이가 1로 맞춰진다.
    expect(result.vectors[0]![0]).toBeLessThan(result.vectors[1]![0]!)
    for (const vector of result.vectors) expect(lengthOf(vector)).toBeCloseTo(1, 6)
    // 1000 × $0.20 (100만 토큰당) = 200 (100만분의 1달러)
    expect(result.inputTokens).toBe(1000)
    expect(result.costMicroUsd).toBe(200)
  })

  it('검색어에는 검색용 문구를 붙인다', async () => {
    const { embedder, fetchSpy } = geminiWith((body) => answer(body, 5))

    await embedder.embed(['앱을 잠그는 방법'], { kind: 'query' })

    const body = JSON.parse(fetchSpy.mock.calls[0]![1]!.body as string) as GeminiBody
    expect(body.requests[0]!.content.parts[0]!.text).toBe(
      'task: search result | query: 앱을 잠그는 방법',
    )
    expect(geminiEmbeddingTextOf('글', 'document')).toBe('title: none | text: 글')
  })

  it('글이 많으면 32개씩 나눠 보내고 토큰 수를 더한다', async () => {
    const { embedder, fetchSpy } = geminiWith((body) => answer(body, body.requests.length * 10))
    const texts = Array.from({ length: 40 }, (_unused, index) => `글 ${index}`)

    const result = await embedder.embed(texts, { kind: 'document' })

    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(result.vectors).toHaveLength(40)
    expect(result.inputTokens).toBe(400)
    expect(result.costMicroUsd).toBe(80)
  })

  it('글이 없으면 부르지 않는다', async () => {
    const { embedder, fetchSpy } = geminiWith(() => ok({}))

    expect(await embedder.embed([], { kind: 'document' })).toEqual({
      vectors: [],
      inputTokens: 0,
      costMicroUsd: 0,
    })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it.each([
    [429, 'transient'],
    [500, 'transient'],
    [503, 'transient'],
    [400, 'permanent'],
    [403, 'permanent'],
  ])('HTTP %i 는 %s 오류다', async (status, kind) => {
    const { embedder } = geminiWith(() => new Response('{}', { status }))

    const error = await failure(embedder.embed(['글'], { kind: 'document' }))

    expect(error.kind).toBe(kind)
    expect(error.reason).toBe(`http_${status}`)
  })

  it('연결 실패는 일시 오류이고 오류에 키가 실리지 않는다', async () => {
    const embedder = createGeminiEmbedder({
      apiKey: 'test-key',
      fetch: () => Promise.reject(new Error('connect ECONNREFUSED test-key')),
    })

    const error = await failure(embedder.embed(['글'], { kind: 'document' }))

    expect(error.kind).toBe('transient')
    expect(error.reason).toBe('network')
    expect(error.message).not.toContain('test-key')
  })

  it('벡터의 수가 다르거나 JSON이 아니면 일시 오류다', async () => {
    const short = geminiWith(() => ok({ embeddings: [] }))
    const broken = geminiWith(() => new Response('<html>', { status: 200 }))

    expect((await failure(short.embedder.embed(['글'], { kind: 'document' }))).reason).toBe(
      'invalid_output',
    )
    expect((await failure(broken.embedder.embed(['글'], { kind: 'document' }))).reason).toBe(
      'invalid_json',
    )
  })

  it('차원이 다른 벡터는 다시 해도 같은 오류다', async () => {
    const { embedder } = geminiWith(() => ok({ embeddings: [{ values: rawVector(1, 3072) }] }))

    const error = await failure(embedder.embed(['글'], { kind: 'document' }))

    expect(error.kind).toBe('permanent')
    expect(error.reason).toBe('dimensions_3072')
  })

  it('가격표에 없는 모델은 비용이 0이다', () => {
    expect(embeddingCostMicroUsdOf('gemini-embedding-2', 1_000_000)).toBe(200_000)
    expect(embeddingCostMicroUsdOf('unknown-model', 1_000_000)).toBe(0)
    // 배치는 표준 가격의 절반이다 (billing.md BILL-6).
    expect(embeddingCostMicroUsdOf('gemini-embedding-2', 1_000_000, { batch: true })).toBe(100_000)
    expect(embeddingCostMicroUsdOf('unknown-model', 1_000_000, { batch: true })).toBe(0)
  })
})

describe('배치(Batch API)와 함께 쓰는 것', () => {
  it('배치에 싣는 요청은 바로 부르는 호출이 보내는 요청과 같다', async () => {
    const fetchSpy = vi.fn<typeof fetch>(() => Promise.resolve(ok({})))
    const embedder = createGeminiEmbedder({ apiKey: 'test-key', fetch: fetchSpy })

    await embedder.embed(['첫 글', '둘째 글'], { kind: 'document' }).catch(() => {})

    expect(JSON.parse(fetchSpy.mock.calls[0]![1]!.body as string)).toEqual({
      requests: ['첫 글', '둘째 글'].map((text) =>
        geminiEmbedRequestOf('gemini-embedding-2', text, 'document'),
      ),
    })
  })

  it('배치의 답에서 벡터와 토큰 수를 읽는다. 토큰 수가 없으면 null이다', () => {
    expect(
      parseGeminiBatchEmbedding({
        embedding: { values: [0.1, 0.2] },
        usageMetadata: { promptTokenCount: 12 },
      }),
    ).toEqual({ values: [0.1, 0.2], inputTokens: 12 })
    // 64비트 정수는 글자로 온다.
    expect(parseGeminiBatchEmbedding({ embedding: { values: [1] }, tokenCount: '7' })).toEqual({
      values: [1],
      inputTokens: 7,
    })
    expect(parseGeminiBatchEmbedding({ embedding: { values: [1] } }).inputTokens).toBeNull()
    expect(parseGeminiBatchEmbedding(undefined)).toEqual({ values: undefined, inputTokens: null })
  })
})

describe('createBgeM3Embedder()', () => {
  type Body = { model: string; input: string[]; encoding_format: string }

  const bgeWith = (respond: (body: Body) => Response) => {
    const fetchSpy = vi.fn<typeof fetch>((_url, init) =>
      Promise.resolve(respond(JSON.parse(init!.body as string) as Body)),
    )
    return {
      fetchSpy,
      embedder: createBgeM3Embedder({ baseUrl: 'http://localhost:8081/', fetch: fetchSpy }),
    }
  }

  it('OpenAI 호환 경로로 글을 보내고, 응답의 index 순서로 길이 1인 벡터를 돌려준다', async () => {
    const { embedder, fetchSpy } = bgeWith((body) =>
      ok({
        // 순서를 뒤집어 준다.
        data: body.input
          .map((_text, index) => ({ index, embedding: rawVector(index + 1) }))
          .reverse(),
        usage: { prompt_tokens: 12, total_tokens: 12 },
      }),
    )

    const result = await embedder.embed(['첫 글', '둘째 글'], { kind: 'document' })

    const [url, init] = fetchSpy.mock.calls[0]!
    expect(url).toBe('http://localhost:8081/v1/embeddings')
    expect(JSON.parse(init!.body as string)).toEqual({
      model: 'BAAI/bge-m3',
      input: ['첫 글', '둘째 글'],
      encoding_format: 'float',
    })
    expect(embedder.model).toBe('BAAI/bge-m3')
    expect(embedder.dimensions).toBe(EMBEDDING_DIMENSIONS)
    expect(result.vectors[0]![0]).toBeLessThan(result.vectors[1]![0]!)
    for (const vector of result.vectors) expect(lengthOf(vector)).toBeCloseTo(1, 6)
    expect(result.inputTokens).toBe(12)
    expect(result.costMicroUsd).toBe(0)
  })

  it('검색어도 같은 모양으로 보낸다 — 지시 문구가 없다', async () => {
    const { embedder, fetchSpy } = bgeWith(() =>
      ok({ data: [{ index: 0, embedding: rawVector(1) }] }),
    )

    await embedder.embed(['검색어'], { kind: 'query' })

    expect((JSON.parse(fetchSpy.mock.calls[0]![1]!.body as string) as Body).input).toEqual([
      '검색어',
    ])
  })

  it('글이 많으면 8개씩 나눠 보낸다', async () => {
    const { embedder, fetchSpy } = bgeWith((body) =>
      ok({ data: body.input.map((_text, index) => ({ index, embedding: rawVector(1) })) }),
    )

    const result = await embedder.embed(new Array<string>(20).fill('글'), { kind: 'document' })

    expect(fetchSpy).toHaveBeenCalledTimes(3)
    expect(result.vectors).toHaveLength(20)
  })

  it.each([
    [429, 'transient'],
    [424, 'transient'],
    [503, 'transient'],
    [413, 'permanent'],
    [422, 'permanent'],
  ])('HTTP %i 는 %s 오류다', async (status, kind) => {
    const { embedder } = bgeWith(() => new Response('{}', { status }))

    expect((await failure(embedder.embed(['글'], { kind: 'document' }))).kind).toBe(kind)
  })

  it('서버가 떠 있지 않으면 일시 오류다', async () => {
    const embedder = createBgeM3Embedder({
      baseUrl: 'http://localhost:8081',
      fetch: () => Promise.reject(new Error('ECONNREFUSED')),
    })

    expect((await failure(embedder.embed(['글'], { kind: 'document' }))).kind).toBe('transient')
  })

  it('1024차원이 아닌 모델은 다시 해도 같은 오류다', async () => {
    const { embedder } = bgeWith(() => ok({ data: [{ index: 0, embedding: rawVector(1, 768) }] }))

    const error = await failure(embedder.embed(['글'], { kind: 'document' }))

    expect(error.kind).toBe('permanent')
    expect(error.reason).toBe('dimensions_768')
  })
})

describe('embedderFromEnv()', () => {
  it('제공자를 고르지 않으면 만들지 않는다', () => {
    expect(embedderFromEnv({ GEMINI_API_KEY: 'key' }).embedder).toBeNull()
    expect(embedderFromEnv({ EMBEDDING_PROVIDER: ' ' }).embedder).toBeNull()
  })

  it('gemini는 키가 있어야 한다', () => {
    expect(embedderFromEnv({ EMBEDDING_PROVIDER: 'gemini' }).embedder).toBeNull()

    const made = embedderFromEnv({ EMBEDDING_PROVIDER: 'gemini', GEMINI_API_KEY: 'key' })
    expect(made.embedder?.model).toBe('gemini-embedding-2')
  })

  it('bge-m3는 서버 주소가 있어야 한다', () => {
    expect(embedderFromEnv({ EMBEDDING_PROVIDER: 'bge-m3' }).embedder).toBeNull()

    const made = embedderFromEnv({
      EMBEDDING_PROVIDER: 'bge-m3',
      BGE_M3_URL: 'http://localhost:8081',
    })
    expect(made.embedder?.model).toBe('BAAI/bge-m3')
  })

  it('모델 이름을 바꿀 수 있다', () => {
    const made = embedderFromEnv({
      EMBEDDING_PROVIDER: 'bge-m3',
      BGE_M3_URL: 'http://localhost:11434',
      EMBEDDING_MODEL: 'bge-m3',
    })
    expect(made.embedder?.model).toBe('bge-m3')
  })

  it('모르는 제공자면 만들지 않고, 이유에 값을 담지 않는다', () => {
    const made = embedderFromEnv({ EMBEDDING_PROVIDER: 'openai', GEMINI_API_KEY: 'secret-key' })

    expect(made.embedder).toBeNull()
    expect(JSON.stringify(made)).not.toContain('secret-key')
  })
})

describe('createFakeEmbedder()', () => {
  it('같은 글은 같은 벡터, 다른 글은 다른 벡터이고 길이가 1이다', async () => {
    const embedder = createFakeEmbedder()

    const { vectors } = await embedder.embed(['가', '나', '가'], { kind: 'document' })

    expect(vectors[0]).toEqual(vectors[2])
    expect(vectors[0]).not.toEqual(vectors[1])
    expect(vectors[0]).toHaveLength(EMBEDDING_DIMENSIONS)
    expect(lengthOf(vectors[0]!)).toBeCloseTo(1, 6)
    expect(embedder.calls).toEqual([{ texts: ['가', '나', '가'], kind: 'document' }])
  })

  it('normalizeVector는 영벡터를 그대로 둔다', () => {
    expect(normalizeVector([0, 0])).toEqual([0, 0])
    expect(normalizeVector([3, 4])).toEqual([0.6, 0.8])
  })
})

describe('호출을 끊는 신호', () => {
  /** 신호가 끊길 때까지 답하지 않는 서버. */
  const hanging: typeof fetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      init!.signal!.addEventListener('abort', () => reject(new Error('aborted')))
    })

  it('requestSignalOf는 넘겨받은 신호가 끊기면 함께 끊긴다', () => {
    const controller = new AbortController()
    const signal = requestSignalOf(60_000, controller.signal)
    expect(signal.aborted).toBe(false)
    controller.abort()
    expect(signal.aborted).toBe(true)
    expect(requestSignalOf(60_000).aborted).toBe(false)
  })

  it('Gemini 호출은 부른 쪽의 신호로 끊기고 일시 오류가 된다', async () => {
    const embedder = createGeminiEmbedder({ apiKey: 'test-key', fetch: hanging })
    const controller = new AbortController()
    const run = embedder.embed(['검색어'], { kind: 'query', signal: controller.signal })
    controller.abort()
    expect((await failure(run)).kind).toBe('transient')
  })

  it('bge-m3 호출도 부른 쪽의 신호로 끊긴다', async () => {
    const embedder = createBgeM3Embedder({ baseUrl: 'http://localhost:8081', fetch: hanging })
    const controller = new AbortController()
    const run = embedder.embed(['검색어'], { kind: 'query', signal: controller.signal })
    controller.abort()
    expect((await failure(run)).kind).toBe('transient')
  })
})
