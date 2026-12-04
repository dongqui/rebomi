/**
 * 무엇을 임베딩하는가. 검색 모델은 저장하는 글과 검색어를 다르게 다룬다 — 제공자마다
 * 방식(지시 문구, 파라미터)이 달라 구현이 옮긴다.
 */
export type EmbedKind = 'document' | 'query'

export type EmbedResult = {
  /** 입력과 같은 순서, 같은 개수. 각 벡터는 `dimensions` 차원이고 길이가 1이다. */
  vectors: number[][]
  /** 입력 토큰 수. 제공자가 알려 주지 않으면 0. */
  inputTokens: number
  /** 이 호출의 비용. 100만분의 1달러. 직접 띄운 모델은 0이다. */
  costMicroUsd: number
}

export type EmbedOptions = {
  kind: EmbedKind
  /**
   * 부른 쪽이 호출을 끊는 신호. 검색은 검색어 임베딩을 오래 기다리지 않는다 — 끊기면
   * `transient` 오류다. 없으면 구현의 제한 시간만 적용된다.
   */
  signal?: AbortSignal
}

/**
 * 임베딩 모델. 제공자를 이 뒤에 둔다 — 잡은 어느 모델인지 모르고, 자동 테스트는 가짜 구현으로
 * 돈다. 모델은 한·영 혼합 쿼리 평가(#77)로 고른다.
 *
 * 실패는 `EmbedderError` 로 던진다.
 */
export type Embedder = {
  /** 벡터와 함께 저장하는 모델 이름. 모델이 다른 벡터는 서로 비교하지 않는다. */
  readonly model: string
  /** 벡터의 차원. DB 컬럼의 차원(`EMBEDDING_DIMENSIONS`)과 같아야 한다. */
  readonly dimensions: number
  embed(texts: readonly string[], options: EmbedOptions): Promise<EmbedResult>
}

export type EmbedderErrorKind = 'transient' | 'permanent'

/**
 * - `transient`: 다시 하면 될 수 있다 (요청 제한, 과부하, 네트워크, 깨진 응답).
 * - `permanent`: 다시 해도 같다 (잘못된 키, 거부된 요청, 차원이 다른 모델).
 */
export class EmbedderError extends Error {
  readonly kind: EmbedderErrorKind
  /** 로그에 남길 짧은 이유. 글의 내용을 담지 않는다. */
  readonly reason: string

  constructor(kind: EmbedderErrorKind, reason: string) {
    super(`임베딩 실패: ${reason}`)
    this.name = 'EmbedderError'
    this.kind = kind
    this.reason = reason
  }
}

/** 벡터의 길이를 1로 맞춘다. 코사인 거리로 비교하므로 방향만 남긴다. 영벡터는 그대로 둔다. */
export function normalizeVector(vector: readonly number[]): number[] {
  let sum = 0
  for (const value of vector) sum += value * value
  const length = Math.sqrt(sum)
  return length === 0 ? [...vector] : vector.map((value) => value / length)
}

/**
 * 제공자가 준 벡터를 검사하고 길이를 맞춘다. 개수나 차원이 다르면 다시 해도 같다 — 잘못된
 * 모델이나 설정이다.
 */
export function checkedVectors(vectors: unknown, count: number, dimensions: number): number[][] {
  if (!Array.isArray(vectors) || vectors.length !== count) {
    throw new EmbedderError('transient', 'invalid_output')
  }
  return vectors.map((vector: unknown) => {
    if (!Array.isArray(vector) || !vector.every((value) => typeof value === 'number')) {
      throw new EmbedderError('transient', 'invalid_output')
    }
    if (vector.length !== dimensions) {
      throw new EmbedderError('permanent', `dimensions_${vector.length}`)
    }
    return normalizeVector(vector as number[])
  })
}

/** 한 번의 요청에 싣는 글의 수. TEI의 기본 상한(`--max-client-batch-size` 32)에 맞춘다. */
export const EMBED_BATCH_SIZE = 32

export function batchesOf<T>(items: readonly T[], size: number): T[][] {
  const batches: T[][] = []
  for (let at = 0; at < items.length; at += size) batches.push(items.slice(at, at + size))
  return batches
}

/** 요청에 거는 신호: 구현의 제한 시간과, 부른 쪽이 준 신호 가운데 먼저 끊기는 것. */
export function requestSignalOf(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([timeout, signal]) : timeout
}
