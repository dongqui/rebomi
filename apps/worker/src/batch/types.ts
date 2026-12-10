/*
 * Gemini Batch API를 부르는 쪽의 인터페이스 (billing.md BILL-6, architecture.md §7).
 *
 * 제공자를 이 뒤에 둔다 — `ai-batch` 잡은 REST의 모양을 모르고, 자동 테스트는 가짜 구현
 * (`fake.ts`)으로 돈다. 실제 구현은 `gemini-batch.ts` 다.
 */

/** 제공자의 상태를 여섯으로 줄인 것. 모르는 상태는 `pending` 으로 본다. */
export type BatchState = 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'expired'

/** 배치에 싣는 요청 하나. `key` 는 결과를 맞추는 열쇠다. */
export type BatchRequest = {
  key: string
  /** `GenerateContentRequest` 또는 `EmbedContentRequest` 의 본문. */
  request: unknown
}

export type BatchCreateInput = {
  model: string
  /** 표시 이름. 우리 쪽 배치의 ID를 넣는다 — 보낸 뒤 죽은 배치를 이것으로 찾는다. */
  displayName: string
  requests: readonly BatchRequest[]
}

/** 항목 하나의 오류 (`google.rpc.Status`). */
export type BatchItemError = {
  code?: number
  /** `INVALID_ARGUMENT` 같은 이름. 제공자가 주지 않으면 없다. */
  status?: string
  message?: string
}

/** 요청 하나의 결과. 보낸 순서대로 온다. `response` 와 `error` 가운데 하나가 있다. */
export type BatchResult = {
  /** 제공자가 요청의 열쇠를 돌려줬으면 그 값. */
  key?: string
  response?: unknown
  error?: BatchItemError
}

export type BatchSnapshot = {
  /** 제공자가 준 이름 (`batches/…`). */
  name: string
  state: BatchState
  /** 제공자가 준 상태 글자 그대로. 기록용이다. */
  providerState: string
  /** 끝난 배치의 결과. 끝나지 않았으면 빈 배열이다. */
  results: BatchResult[]
}

export type GeminiBatchClient = {
  /** 요약(`generateContent`) 배치를 만든다. 멱등이 아니다 — 두 번 부르면 두 개가 생긴다. */
  createGenerate(input: BatchCreateInput): Promise<{ name: string }>
  /** 임베딩(`embedContent`) 배치를 만든다. */
  createEmbed(input: BatchCreateInput): Promise<{ name: string }>
  get(name: string): Promise<BatchSnapshot>
  /** 취소를 청한다. 제공자는 비동기로 취소한다 — 바로 끝난 상태가 되지 않을 수 있다. */
  cancel(name: string): Promise<void>
  /** 표시 이름으로 배치를 찾는다. 없으면 null. */
  findByDisplayName(displayName: string): Promise<{ name: string } | null>
}

/**
 * - `transient`: 다시 하면 될 수 있다 (요청 제한, 서버 오류). 요청은 받아들여지지 않았다.
 * - `permanent`: 다시 해도 같다 (잘못된 요청·키, 없는 배치).
 * - `unknown`: 닿았는지 알 수 없다 (네트워크 오류, 시간 초과, 읽지 못한 답). 배치를 만들던
 *   중이었다면 만들어졌을 수도 있다.
 */
export type BatchClientErrorKind = 'transient' | 'permanent' | 'unknown'

export class BatchClientError extends Error {
  readonly kind: BatchClientErrorKind
  /** 로그에 남길 짧은 이유. 요청의 내용을 담지 않는다. */
  readonly reason: string

  constructor(kind: BatchClientErrorKind, reason: string) {
    super(`배치 호출 실패: ${reason}`)
    this.name = 'BatchClientError'
    this.kind = kind
    this.reason = reason
  }
}

/**
 * 자리(`position`)의 결과를 고른다. 결과는 보낸 순서대로 온다고 문서에 있지만, 제공자가
 * 열쇠를 돌려줬으면 그것으로 확인한다: 그 자리의 열쇠가 다르면 같은 열쇠의 결과를 찾고,
 * 없으면 결과가 없는 것으로 본다 — 남의 결과를 반영하지 않는다.
 */
export function pickBatchResult(
  results: readonly BatchResult[],
  position: number,
  key: string,
): BatchResult | null {
  const at = results[position]
  if (at && (at.key === undefined || at.key === key)) return at
  return results.find((result) => result.key === key) ?? null
}
