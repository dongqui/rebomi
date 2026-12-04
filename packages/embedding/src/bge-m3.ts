import { EMBEDDING_DIMENSIONS } from '@rebomi/core'
import {
  EmbedderError,
  batchesOf,
  checkedVectors,
  requestSignalOf,
  type Embedder,
  type EmbedResult,
} from './types.js'

/** 벡터와 함께 저장하는 모델 이름. Hugging Face의 모델 ID다. 밀집 벡터는 1024차원. */
export const DEFAULT_BGE_M3_MODEL = 'BAAI/bge-m3'

/**
 * 한 번의 요청에 싣는 글의 수. CPU에서 도는 서버라 작게 잡는다 — 한 요청이 제한 시간 안에
 * 끝나야 한다.
 */
const BATCH_SIZE = 8

/** CPU 추론은 느리다. 잡의 만료(pg-boss 기본 15분)보다는 짧아야 한다. */
const REQUEST_TIMEOUT_MS = 120_000

type OpenAiEmbeddingsResponse = {
  data?: Array<{ embedding?: unknown; index?: number }>
  usage?: { prompt_tokens?: number }
}

export type BgeM3EmbedderOptions = {
  /** 임베딩 서버의 주소. 예: `http://localhost:8081`. 뒤에 `/v1/embeddings` 를 붙여 부른다. */
  baseUrl: string
  /**
   * 요청과 저장에 쓰는 모델 이름. TEI는 요청의 모델 이름을 보지 않고(띄울 때 정한 모델을 쓴다)
   * Ollama는 본다(`bge-m3`).
   */
  model?: string
  /** 테스트가 갈아끼운다. */
  fetch?: typeof fetch
}

/**
 * 직접 띄운 bge-m3 서버로 임베딩한다. OpenAI 호환 경로(`POST /v1/embeddings`)를 쓴다 —
 * Hugging Face text-embeddings-inference(TEI)가 이 경로를 주고(`docker/compose.yml` 의
 * `embeddings` 프로필), Ollama·vLLM 같은 다른 서버도 같은 모양이다.
 *
 * bge-m3는 저장하는 글과 검색어에 다른 지시 문구를 붙이지 않는다 — `kind` 를 보지 않는다.
 * 평가(#77) 때 로컬 Docker로만 돌린다. 운영 호스팅은 정해지지 않았다.
 */
export function createBgeM3Embedder(options: BgeM3EmbedderOptions): Embedder {
  const model = options.model ?? DEFAULT_BGE_M3_MODEL
  const doFetch = options.fetch ?? fetch
  const dimensions = EMBEDDING_DIMENSIONS
  const url = `${options.baseUrl.replace(/\/+$/, '')}/v1/embeddings`

  async function embedBatch(texts: readonly string[], signal?: AbortSignal): Promise<EmbedResult> {
    let response: Response
    try {
      response = await doFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, input: texts, encoding_format: 'float' }),
        signal: requestSignalOf(REQUEST_TIMEOUT_MS, signal),
      })
    } catch {
      // 서버가 아직 뜨지 않았거나(모델을 받는 중) 시간이 넘었다. 오류 객체는 싣지 않는다.
      throw new EmbedderError('transient', 'network')
    }

    if (!response.ok) {
      // TEI: 429 과부하, 424 추론 실패. 그 밖의 4xx(413 묶음 크기, 422 토큰화)는 다시 해도 같다.
      const transient = response.status === 429 || response.status === 424 || response.status >= 500
      throw new EmbedderError(transient ? 'transient' : 'permanent', `http_${response.status}`)
    }

    let data: OpenAiEmbeddingsResponse
    try {
      data = (await response.json()) as OpenAiEmbeddingsResponse
    } catch {
      throw new EmbedderError('transient', 'invalid_json')
    }

    // 순서를 응답의 `index` 로 맞춘다.
    const ordered = [...(data.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    return {
      vectors: checkedVectors(
        ordered.map((item) => item.embedding),
        texts.length,
        dimensions,
      ),
      inputTokens: data.usage?.prompt_tokens ?? 0,
      costMicroUsd: 0,
    }
  }

  return {
    model,
    dimensions,
    async embed(texts, { signal }) {
      const result: EmbedResult = { vectors: [], inputTokens: 0, costMicroUsd: 0 }
      for (const batch of batchesOf(texts, BATCH_SIZE)) {
        const part = await embedBatch(batch, signal)
        result.vectors.push(...part.vectors)
        result.inputTokens += part.inputTokens
      }
      return result
    },
  }
}
