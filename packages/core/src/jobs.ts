/**
 * 큐 이름은 여기 한 곳에만 둔다 — 보내는 쪽(api)과 받는 쪽(worker)이 문자열을
 * 따로 쓰면 조용히 어긋난다. 페이로드 타입도 같은 이유로 여기 둔다.
 */
export const QUEUES = {
  /** 스캐폴드용. 큐와 스케줄러 경로가 살아 있는지 확인한다. */
  NOOP: 'noop',
  /** 저장된 콘텐츠의 서버 측 처리(메타데이터 수집·보조 추출). */
  CONTENT_PROCESS: 'content-process',
  /** 글이 있는 콘텐츠의 요약 (summary.md SUM-1, SUM-7). 콘텐츠 처리가 끝나면 워커가 넣는다. */
  CONTENT_SUMMARIZE: 'content-summarize',
  /**
   * 저장한 콘텐츠의 청크 임베딩 (search.md SRCH-2). 콘텐츠 처리가 끝나면 워커가 넣는다 —
   * 요약을 기다리지 않는다.
   */
  CONTENT_EMBED: 'content-embed',
  /**
   * AI 처리를 기다리는 콘텐츠("유료 기능", "한도 초과로 대기", 임베딩 대기)를 다시 보는 주기
   * 실행 (billing.md §5). 유료가 됐거나 한도가 돌아온 사용자의 것을 요약·임베딩 큐로 보낸다.
   */
  AI_BACKLOG: 'ai-backlog',
  /**
   * 가져온 콘텐츠의 요약·임베딩을 Gemini Batch API로 묶어 보내고 결과를 반영하는 주기 실행
   * (billing.md BILL-6). 한 번에 하나만 돈다: 복구 → 결과 확인·반영 → 새 배치 제출.
   */
  AI_BATCH: 'ai-batch',
  /**
   * 끝날 시각이 지났는데 아직 유료로 남은 구독을 RevenueCat에서 다시 읽는 주기 실행
   * (billing.md BILL-4). 만료 웹훅을 놓쳐도 구독이 끝나면 읽기 전용이 되게 한다.
   */
  BILLING_RECONCILE: 'billing-reconcile',
  /** 받은 지 1년이 지난 문의를 지우는 주기 실행 (mypage.md §5, D-21). */
  INQUIRY_RETENTION: 'inquiry-retention',
  /** 확인할 때가 된 링크의 생존을 확인하는 주기 실행 (import.md IMP-5). */
  LINK_CHECK: 'link-check',
  /** 재노출 회차를 만드는 주기 실행 (resurfacing.md RES-1). */
  RESURFACING_ROUNDS: 'resurfacing-rounds',
} as const

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES]

/**
 * `QUEUES.CONTENT_PROCESS` 의 페이로드. ID만 싣는다 — 잡이 실행될 때 DB에서
 * 최신 행을 읽어야 재시도 사이에 바뀐 상태를 놓치지 않는다.
 */
export type ContentProcessPayload = {
  contentId: string
}

/**
 * `QUEUES.CONTENT_PROCESS` 잡의 재시도 정책. 잡을 넣을 때 함께 보낸다 — 큐 설정에 두면
 * api와 worker 중 누가 먼저 큐를 만들었느냐에 따라 값이 달라진다.
 *
 * 첫 시도가 일시 오류로 실패하면 최대 3번 더 한다. 간격은 30초에서 시작해 두 배씩 는다.
 * 다시 시도할지(일시 오류인지)는 worker가 판단한다.
 */
export const CONTENT_PROCESS_RETRY = {
  retryLimit: 3,
  retryDelay: 30,
  retryBackoff: true,
} as const

/** `QUEUES.CONTENT_SUMMARIZE` 의 페이로드. 콘텐츠 처리와 같은 이유로 ID만 싣는다. */
export type ContentSummarizePayload = {
  contentId: string
  /**
   * 배치로 보내지 않고 바로 처리한다 (billing.md BILL-6). 가져온 콘텐츠가 배치에서 두 번
   * 실패했거나 배치가 꺼졌을 때 `ai-batch` 잡이 붙인다. 직접 저장한 콘텐츠에는 뜻이 없다.
   */
  immediate?: boolean
}

/**
 * `QUEUES.CONTENT_SUMMARIZE` 잡의 재시도 정책. 일시적 LLM 오류(요청 제한, 과부하)에 최대
 * 3번 더 한다. 간격은 1분에서 시작해 두 배씩 는다.
 */
export const CONTENT_SUMMARIZE_RETRY = {
  retryLimit: 3,
  retryDelay: 60,
  retryBackoff: true,
} as const

/** `QUEUES.CONTENT_EMBED` 의 페이로드. 콘텐츠 처리와 같은 이유로 ID만 싣는다. */
export type ContentEmbedPayload = {
  contentId: string
  /** 배치로 보내지 않고 바로 처리한다. 요약의 `immediate` 와 같다. */
  immediate?: boolean
}

/**
 * `QUEUES.CONTENT_EMBED` 잡의 재시도 정책. 요약과 같다 — 일시적 오류(요청 제한, 과부하,
 * 연결 실패)에 최대 3번 더 하고, 간격은 1분에서 시작해 두 배씩 는다.
 */
export const CONTENT_EMBED_RETRY = {
  retryLimit: 3,
  retryDelay: 60,
  retryBackoff: true,
} as const

/**
 * `QUEUES.CONTENT_PROCESS` 잡의 우선순위. pg-boss는 큰 값부터 꺼낸다.
 *
 * 직접 저장한 콘텐츠는 0이고 가져온 북마크는 늘 음수다 — 수천 개를 가져오는 중에도 방금
 * 저장한 콘텐츠가 그 뒤에 서지 않는다 (import.md IMP-6).
 */
export const DIRECT_SAVE_JOB_PRIORITY = 0

/**
 * 가져온 북마크의 잡 우선순위. `rank` 는 그 가져오기 안에서 최근 북마크부터 센 순번(0부터)이다.
 * 최근 것일수록 0에 가까워 먼저 처리된다.
 */
export function importJobPriority(rank: number): number {
  return -(rank + 1)
}

/**
 * 워커가 같은 도메인에 페이지를 요청하는 최소 간격(밀리초). 한 사이트의 북마크가 몰려 있는
 * 가져오기가 그 사이트에 요청을 쏟아붓지 않게 한다.
 */
export const DOMAIN_FETCH_INTERVAL_MS = 1_000
