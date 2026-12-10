import { EMBEDDING_DIMENSIONS } from '@rebomi/core'
import {
  EMBED_BATCH_SIZE,
  EmbedderError,
  batchesOf,
  checkedVectors,
  requestSignalOf,
  type EmbedKind,
  type Embedder,
  type EmbedResult,
} from './types.js'

/**
 * Gemini 임베딩의 기본 모델 (2026-12-04 공식 문서 기준 최신 안정 모델). 입력 상한 8,192토큰,
 * 출력 차원은 128~3072에서 고르고 줄인 차원도 길이가 1로 맞춰져 온다.
 */
export const DEFAULT_GEMINI_EMBEDDING_MODEL = 'gemini-embedding-2'

/**
 * 모델별 가격: 입력 100만 토큰당 달러 (2026-12-04 공식 가격표, 유료 Standard, 글 입력).
 * 표에 없는 모델은 비용을 0으로 적고 토큰 수만 남긴다.
 */
const PRICES_USD_PER_MILLION: Record<string, number> = {
  'gemini-embedding-2': 0.2,
  'gemini-embedding-001': 0.15,
}

/**
 * Batch API의 가격: 표준의 절반 (2026-12-10 공식 가격표). 가져온 콘텐츠의 임베딩이 이 가격으로
 * 나간다 (billing.md BILL-6).
 */
const BATCH_PRICES_USD_PER_MILLION: Record<string, number> = {
  'gemini-embedding-2': 0.1,
  'gemini-embedding-001': 0.075,
}

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models'

const REQUEST_TIMEOUT_MS = 30_000

export function embeddingCostMicroUsdOf(
  model: string,
  inputTokens: number,
  options: { batch?: boolean } = {},
): number {
  const price = (options.batch ? BATCH_PRICES_USD_PER_MILLION : PRICES_USD_PER_MILLION)[model]
  return price === undefined ? 0 : Math.round(inputTokens * price)
}

/**
 * `gemini-embedding-2` 는 작업의 종류를 파라미터(`taskType`)가 아니라 글 앞의 문구로 받는다
 * (공식 문서 "task prefixes"). 제목은 임베딩 입력을 만드는 쪽이 이미 글에 넣었다.
 */
export function geminiEmbeddingTextOf(text: string, kind: EmbedKind): string {
  return kind === 'query' ? `task: search result | query: ${text}` : `title: none | text: ${text}`
}

/** `embedContent` 요청 하나의 본문. 바로 부를 때와 배치로 보낼 때 같은 것을 쓴다. */
export type GeminiEmbedRequest = {
  model: string
  content: { parts: Array<{ text: string }> }
  outputDimensionality: number
}

/**
 * 글 하나를 임베딩하는 요청을 만든다. `batchEmbedContents`(바로)와 Batch API(가져온 콘텐츠)가
 * 같은 요청을 보낸다 — 두 길의 벡터가 같은 입력에서 나온다.
 */
export function geminiEmbedRequestOf(
  model: string,
  text: string,
  kind: EmbedKind,
  dimensions: number = EMBEDDING_DIMENSIONS,
): GeminiEmbedRequest {
  return {
    model: `models/${model}`,
    content: { parts: [{ text: geminiEmbeddingTextOf(text, kind) }] },
    outputDimensionality: dimensions,
  }
}

const numberOf = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  // 64비트 정수는 JSON에서 글자로 온다.
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value)
  return null
}

/**
 * Batch API가 요청 하나에 준 임베딩 답을 읽는다. 벡터는 검사하지 않고 그대로 준다
 * (`checkedVectors` 가 한다). 토큰 수는 답에 있으면 주고 없으면 null이다.
 */
export function parseGeminiBatchEmbedding(response: unknown): {
  values: unknown
  inputTokens: number | null
} {
  const answer = (response ?? {}) as {
    embedding?: { values?: unknown }
    tokenCount?: unknown
    usageMetadata?: { promptTokenCount?: unknown }
  }
  return {
    values: answer.embedding?.values,
    inputTokens: numberOf(answer.usageMetadata?.promptTokenCount) ?? numberOf(answer.tokenCount),
  }
}

type GeminiBatchResponse = {
  embeddings?: Array<{ values?: unknown }>
  usageMetadata?: { promptTokenCount?: number }
}

export type GeminiEmbedderOptions = {
  apiKey: string
  model?: string
  /** 테스트가 갈아끼운다. */
  fetch?: typeof fetch
}

/**
 * Gemini의 `batchEmbedContents` 로 임베딩한다. SDK 없이 REST로 부른다(요약과 같다).
 *
 * 2026-12-04에 실제 호출로 확인했다: 요청마다 `outputDimensionality: 1024` 를 주면 1024차원이
 * 길이 1로 오고, 응답의 `usageMetadata.promptTokenCount` 가 그 요청 전체의 입력 토큰 수다.
 * 상한을 넘는 입력은 오류 없이 잘린다(문서) — 청크는 그보다 훨씬 짧다.
 */
export function createGeminiEmbedder(options: GeminiEmbedderOptions): Embedder {
  const model = options.model ?? DEFAULT_GEMINI_EMBEDDING_MODEL
  const doFetch = options.fetch ?? fetch
  const dimensions = EMBEDDING_DIMENSIONS

  async function embedBatch(
    texts: readonly string[],
    kind: EmbedKind,
    signal?: AbortSignal,
  ): Promise<EmbedResult> {
    let response: Response
    try {
      response = await doFetch(`${ENDPOINT}/${model}:batchEmbedContents`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': options.apiKey },
        body: JSON.stringify({
          requests: texts.map((text) => geminiEmbedRequestOf(model, text, kind, dimensions)),
        }),
        signal: requestSignalOf(REQUEST_TIMEOUT_MS, signal),
      })
    } catch {
      // 오류 객체를 싣지 않는다 — 요청(키, 글)이 딸려 나올 수 있다.
      throw new EmbedderError('transient', 'network')
    }

    if (!response.ok) {
      // 요청 제한과 서버 쪽 오류는 다시 한다. 그 밖의 4xx(잘못된 키·요청)는 다시 해도 같다.
      const transient = response.status === 429 || response.status >= 500
      throw new EmbedderError(transient ? 'transient' : 'permanent', `http_${response.status}`)
    }

    let data: GeminiBatchResponse
    try {
      data = (await response.json()) as GeminiBatchResponse
    } catch {
      throw new EmbedderError('transient', 'invalid_json')
    }

    const vectors = checkedVectors(
      data.embeddings?.map((embedding) => embedding.values),
      texts.length,
      dimensions,
    )
    const inputTokens = data.usageMetadata?.promptTokenCount ?? 0
    return { vectors, inputTokens, costMicroUsd: embeddingCostMicroUsdOf(model, inputTokens) }
  }

  return {
    model,
    dimensions,
    async embed(texts, { kind, signal }) {
      const result: EmbedResult = { vectors: [], inputTokens: 0, costMicroUsd: 0 }
      for (const batch of batchesOf(texts, EMBED_BATCH_SIZE)) {
        const part = await embedBatch(batch, kind, signal)
        result.vectors.push(...part.vectors)
        result.inputTokens += part.inputTokens
      }
      // 묶음마다 반올림한 값을 더하지 않고 전체 토큰 수로 한 번 셈한다.
      result.costMicroUsd = embeddingCostMicroUsdOf(model, result.inputTokens)
      return result
    },
  }
}
