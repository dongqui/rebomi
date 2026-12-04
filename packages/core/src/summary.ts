/** 화면 언어. 요약은 사용자의 화면 언어로 만든다 (summary.md SUM-2). */
export const LOCALES = ['ko', 'en'] as const
export type Locale = (typeof LOCALES)[number]

/** 화면 언어를 아직 받지 못한 사용자의 요약 언어. */
export const DEFAULT_LOCALE: Locale = 'ko'

/**
 * 요약에 넣는 본문의 상한(글자 수). 토큰 상한(summary.md SUM-6, "예: 4,000")을 토크나이저
 * 없이 지키려는 근사다 — 영어는 4글자가 1토큰쯤이고 한국어는 1글자가 1토큰을 넘기도 한다.
 * 실제 입력 토큰은 호출마다 기록하므로 그 값으로 다시 맞춘다.
 */
export const SUMMARY_INPUT_MAX_CHARS = 8_000

/**
 * 본문이 이보다 짧으면 "좀 더 보기"(핵심 포인트)를 만들지 않는다 (summary.md SUM-7).
 * 한눈에 보기로 충분한 길이다.
 */
export const SUMMARY_POINTS_MIN_CHARS = 1_500

/** 핵심 포인트의 개수 (summary.md SUM-7). */
export const SUMMARY_POINTS_MIN = 3
export const SUMMARY_POINTS_MAX = 5

/**
 * 영상 요약 한 건의 비용 안전선 (summary.md SUM-8). 3시간까지는 영상을 통째로 읽고, 그보다
 * 긴 영상만 앞 3시간에서 자른다 (2026-12-04 사용자 결정 — 15분 상한을 바꿨다).
 *
 * 실제 호출로 잰 값(2026-12-04, `gemini-3.5-flash-lite`, 낮은 해상도): 초당 1프레임이면
 * 초당 약 90토큰, 5초에 1프레임이면 초당 약 38토큰이다. 3시간이면 입력이 약 41만 토큰,
 * 한 건에 12센트 남짓이다. 요약에는 말소리가 대부분이라 프레임을 줄여도 잃는 것이 적다.
 */
export const VIDEO_SUMMARY_MAX_SECONDS = 10_800
export const VIDEO_SUMMARY_FPS = 0.2

/**
 * 사용자 간에 재사용하는 요약(SUM-6)의 판. 같은 입력에서 다른 요약이 나오게 규칙을 바꾸면
 * (입력 상한, 핵심 포인트의 기준, 지시문) 올린다 — 옛 판의 요약은 더 재사용되지 않는다.
 */
export const SUMMARY_CACHE_VERSION = 1

/** 요약에 넣을 글. 상한을 넘으면 앞에서부터 자른다. */
export function summaryInputOf(text: string): string {
  const trimmed = text.trim()
  return trimmed.length > SUMMARY_INPUT_MAX_CHARS
    ? trimmed.slice(0, SUMMARY_INPUT_MAX_CHARS)
    : trimmed
}

/** 이 글에 핵심 포인트까지 만들 것인가. 잘리기 전의 길이로 본다. */
export function wantsSummaryPoints(text: string): boolean {
  return text.trim().length >= SUMMARY_POINTS_MIN_CHARS
}

/**
 * 모델이 준 핵심 포인트를 다듬는다. 빈 것을 버리고 5개까지만 쓴다. 3개에 못 미치면
 * 좀 더 보기를 만들지 않는다 — 한두 줄짜리 목록은 한눈에 보기와 다를 것이 없다.
 */
export function normalizeSummaryPoints(points: readonly string[]): string[] {
  const cleaned = points.map((point) => point.trim()).filter((point) => point !== '')
  return cleaned.length < SUMMARY_POINTS_MIN ? [] : cleaned.slice(0, SUMMARY_POINTS_MAX)
}
