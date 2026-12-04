import type { Locale } from '@rebomi/core'

export type SummarizeInput = {
  /** 콘텐츠의 제목. 없으면 null. */
  title: string | null
  /** 요약할 글. 이미 상한에 맞춰 잘려 있다. */
  text: string
  /** 요약을 쓸 언어 — 사용자의 화면 언어다. 글의 언어와 다를 수 있다. */
  language: Locale
  /** 핵심 포인트("좀 더 보기")까지 만들 것인가. */
  withPoints: boolean
}

export type SummarizeResult = {
  /** 한눈에 보기: 1~3문장. */
  summary: string
  /** 좀 더 보기: 핵심 포인트. 만들지 않았으면 빈 배열. */
  points: string[]
  /** 실제로 부른 모델. */
  model: string
  inputTokens: number
  outputTokens: number
  /** 이 호출의 비용. 100만분의 1달러 단위. */
  costMicroUsd: number
}

export type SummarizeVideoInput = {
  /** 영상만 가리키는 공개 주소 (`youtubeWatchUrlOf`). */
  url: string
  /** 콘텐츠의 제목과 설명. 모델이 영상을 이해하는 데 참고한다. 없으면 null. */
  title: string | null
  description: string | null
  language: Locale
  /** 영상의 앞에서 이만큼(초)만 읽는다. 비용 상한이다. */
  maxSeconds: number
  /** 초당 읽는 프레임 수. */
  fps: number
}

/**
 * 요약 LLM. 제공자를 이 뒤에 둔다 — 잡은 어느 모델인지 모르고, 자동 테스트는 가짜 구현으로 돈다.
 *
 * 실패는 `SummarizerError` 로 던진다.
 */
export type Summarizer = {
  summarize(input: SummarizeInput): Promise<SummarizeResult>
  /**
   * 영상 주소를 모델에 넘겨 요약한다 (summary.md SUM-8). 핵심 포인트는 영상에 내용이
   * 충분할 때만 온다 — 길이를 미리 알 수 없어 모델이 정한다.
   */
  summarizeVideo(input: SummarizeVideoInput): Promise<SummarizeResult>
}

export type SummarizerErrorKind = 'transient' | 'permanent' | 'unreadable'

/**
 * - `transient`: 다시 하면 될 수 있다 (요청 제한, 과부하, 네트워크, 깨진 응답).
 * - `permanent`: 다시 해도 같다 (잘못된 키, 거부된 요청, 안전 정책으로 막힌 글).
 * - `unreadable`: 모델이 영상을 읽지 못했다 (비공개·삭제된 영상, 읽기를 거부한 영상).
 *   다시 해도 같고, 콘텐츠는 제목·설명으로 남는다.
 */
export class SummarizerError extends Error {
  readonly kind: SummarizerErrorKind
  /** 로그에 남길 짧은 이유. 글의 내용을 담지 않는다. */
  readonly reason: string

  constructor(kind: SummarizerErrorKind, reason: string) {
    super(`요약 실패: ${reason}`)
    this.name = 'SummarizerError'
    this.kind = kind
    this.reason = reason
  }
}
