/** 문의를 보관하는 기간 (mypage.md §5, 2026-12-04 결정 D-21: 받은 날부터 1년). */
export const INQUIRY_RETENTION_YEARS = 1

/**
 * 이 시각보다 먼저 받은 문의는 보관 기간이 지났다.
 *
 * 365일이 아니라 달력의 1년이다(UTC) — 윤년을 지나도 같은 날짜, 같은 시각이다. 2월 29일에는
 * 1년 전에 그 날짜가 없어 3월 1일이 된다. 그만큼 늦게 지워질 뿐 1년보다 짧게 보관하지는 않는다.
 */
export function inquiryRetentionCutoff(now: Date): Date {
  const cutoff = new Date(now.getTime())
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - INQUIRY_RETENTION_YEARS)
  return cutoff
}
