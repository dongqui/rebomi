/**
 * 사용자 행동 이벤트의 종류 (product.md §8, architecture.md §6).
 *
 * 자체 DB의 `events` 테이블에 남긴다. api와 워커가 같은 이름을 쓰도록 한 곳에 둔다.
 * 새 기능의 계측은 여기에 종류를 더하고 그 기능의 코드에서 기록한다.
 */
export const EVENT_TYPES = {
  /** 저장 요청이 서버에 닿았다. 완료되지 않은 시도도 남는다. */
  SAVE_ATTEMPTED: 'save_attempted',
  /** 저장이 끝났다. 새 저장·이미 저장함·휴지통에서 되살림과 추출 수준이 함께 남는다. */
  SAVE_COMPLETED: 'save_completed',
  /** 검색을 실행했다. 검색어 원문은 남기지 않는다. */
  SEARCH_EXECUTED: 'search_executed',
  /** 검색 결과에서 원문을 열었다. 결과에서의 순위가 함께 남는다. */
  SEARCH_RESULT_OPENED: 'search_result_opened',
  /** 콘텐츠를 휴지통으로 보냈다(삭제). */
  CONTENT_TRASHED: 'content_trashed',
  /** 휴지통의 콘텐츠를 완전히 지웠다. */
  CONTENT_DELETED: 'content_deleted',
  /** 정리 화면에 들어왔다. 클라이언트가 알린다. */
  TIDY_VIEWED: 'tidy_viewed',
  /** 북마크 가져오기를 실행했다. 파일의 북마크 수와 등록한 수가 함께 남는다. */
  IMPORT_EXECUTED: 'import_executed',
  /**
   * 읽기 전용 계정이 저장을 시도해 거부됐다 (billing.md §6). 그때의 요금제(`plan`)가 함께 남는다.
   * `import_blocked` 와 같은 모양이다.
   */
  SAVE_BLOCKED: 'save_blocked',
  /**
   * 읽기 전용 계정이 북마크 가져오기를 시도해 거부됐다. 그때의 요금제(`plan`)가 함께 남는다.
   * 2026-12-10 전에는 가져오기가 유료 전용이라 `free`·`trial` 이 남았다. 지금은 `read_only` 뿐이다.
   */
  IMPORT_BLOCKED: 'import_blocked',
  /** 재노출 카드에서 원문을 열었다. 기록은 재노출 피드 작업이 한다. */
  RESURFACING_ORIGINAL_OPENED: 'resurfacing_original_opened',
  /** 재노출 카드에서 "나중에 다시 보기"를 눌렀다. 기록은 재노출 피드 작업이 한다. */
  RESURFACING_SNOOZED: 'resurfacing_snoozed',
  /** 재노출 카드를 펼쳐 요약을 읽고 5초 이상 머물렀다. 기록은 재노출 피드 작업이 한다. */
  RESURFACING_SUMMARY_READ: 'resurfacing_summary_read',
  /** 콘텐츠의 재노출을 중단했다. 재활용이 아니라 정리 성공으로 센다. */
  RESURFACING_STOPPED: 'resurfacing_stopped',
  /** 재노출 빈도를 바꿨다. 이전 값과 새 값이 함께 남는다. */
  RESURFACING_FREQUENCY_CHANGED: 'resurfacing_frequency_changed',
  /**
   * 재노출 메일 수신을 껐다 (resurfacing.md §6 "알림 해제"). 어디서 껐는지(`via`: 메일의 링크
   * `mail_link` / 메일 프로그램의 수신 거부 버튼 `mail_client` / 재노출 설정 `settings`)가 함께
   * 남는다.
   */
  RESURFACING_EMAIL_DISABLED: 'resurfacing_email_disabled',
  /**
   * 유료가 됐다 (billing.md §6 "체험 → 유료 전환, 읽기 전용 → 유료 전환"). 직전의 요금제(`from`:
   * `trial` / `read_only` — 2026-12-10 전의 기록에는 `free`), 결제한 곳(`store`), 이 계정의 첫
   * 구독인지(`first`)가 함께 남는다.
   * 같은 구독의 갱신에는 남기지 않는다 — 유료가 아니던 계정이 유료가 될 때만이다.
   */
  SUBSCRIPTION_STARTED: 'subscription_started',
} as const

export type EventType = (typeof EVENT_TYPES)[keyof typeof EVENT_TYPES]

/**
 * "재활용"으로 세는 행동 (product.md §8 North Star). 삭제와 재노출 중단은 재활용이
 * 아니라 정리 성공이다.
 */
export const REUSE_EVENT_TYPES: readonly EventType[] = [
  EVENT_TYPES.SEARCH_RESULT_OPENED,
  EVENT_TYPES.RESURFACING_ORIGINAL_OPENED,
  EVENT_TYPES.RESURFACING_SNOOZED,
  EVENT_TYPES.RESURFACING_SUMMARY_READ,
]

/** 이벤트를 보관하는 기간 (2026-11-30 결정: 1년). */
export const EVENT_RETENTION_DAYS = 365
