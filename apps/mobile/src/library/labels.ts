import { ApiError } from '@rebomi/api-client'
import { ERROR_CODES, type Content } from '@rebomi/api-contract'
import type { Strings } from '../strings'

const DAY_MS = 24 * 60 * 60 * 1000

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate())

/**
 * 저장일을 지금으로부터의 거리로 적는다: "방금 · 5분 전 · 3시간 전 · 어제 · 2일 전".
 * 달력으로 7일이 넘으면 날짜로 적는다. 날짜 경계는 기기의 시간대 기준이다.
 *
 * 웹의 `formatSaved` 와 같은 규칙이다. 웹은 `Intl.RelativeTimeFormat` 을 쓰지만 앱의
 * 자바스크립트 엔진(Hermes)에는 그것이 없어 문구를 직접 만든다.
 */
export function formatSaved(savedAt: string, now: Date, strings: Strings): string {
  const saved = new Date(savedAt)
  const days = Math.round((startOfDay(now).getTime() - startOfDay(saved).getTime()) / DAY_MS)
  if (days >= 7) return strings.saved.date(saved)
  if (days === 1) return strings.saved.yesterday
  if (days > 1) return strings.saved.days(days)

  // 같은 날이다. 시계가 어긋나 미래로 보이는 것도 "방금"이다.
  const minutes = Math.floor((now.getTime() - saved.getTime()) / 60_000)
  if (minutes < 1) return strings.saved.justNow
  if (minutes < 60) return strings.saved.minutes(minutes)
  return strings.saved.hours(Math.floor(minutes / 60))
}

/**
 * 재노출 카드의 저장일: 얼마나 전에 저장했는지를 큰 단위로 적는다 (디자인 RbCard) —
 * "오늘 저장 · 8일 전 저장 · 3주 전 저장 · 2달 전 저장 · 1년 전 저장".
 *
 * 달력으로 2주가 안 되면 날, 8주가 안 되면 주, 1년이 안 되면 달(30일), 그 뒤로는 해(365일)다.
 * 목록의 저장일(`formatSaved`)과 달리 날짜로 바뀌지 않는다 — 카드는 "잊고 있던 것"을 보여
 * 주므로 얼마나 지났는지가 먼저다.
 */
export function formatSavedAgo(savedAt: string, now: Date, strings: Strings): string {
  const t = strings.resurfacing
  const saved = new Date(savedAt)
  const days = Math.round((startOfDay(now).getTime() - startOfDay(saved).getTime()) / DAY_MS)
  // 시계가 어긋나 미래로 보이는 것도 "오늘"이다.
  if (days < 1) return t.savedToday
  if (days < 14) return t.savedAgo(days, 'day')
  if (days < 56) return t.savedAgo(Math.floor(days / 7), 'week')
  if (days < 365) return t.savedAgo(Math.floor(days / 30), 'month')
  return t.savedAgo(Math.floor(days / 365), 'year')
}

/** 주소에서 `https://` 같은 앞머리를 뗀다. 자세히 보기의 출처에 쓴다. */
export function withoutScheme(url: string): string {
  return url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
}

/**
 * 요약 자리에 무엇을 보일지 (summary.md SUM-3~5, §5). 웹의 `summaryViewOf` 와 같은 규칙이다.
 *
 * 요약이 있으면 상태와 상관없이 요약이다. 없으면 요약 상태가 정하고, 본문이 없는 콘텐츠는
 * 페이지가 밝힌 설명이 그 자리에 온다.
 */
export type SummaryView =
  | { kind: 'summary'; text: string }
  | { kind: 'description'; text: string }
  | { kind: 'pending' | 'failed' | 'no_content' | 'plan_required' | 'limit_waiting' }

export function summaryViewOf(content: Content): SummaryView {
  if (content.summary !== null && content.summary !== '') {
    return { kind: 'summary', text: content.summary }
  }
  switch (content.summaryStatus) {
    case 'pending':
    case 'failed':
    case 'plan_required':
    case 'limit_waiting':
      return { kind: content.summaryStatus }
    default:
      return content.description !== null && content.description !== ''
        ? { kind: 'description', text: content.description }
        : { kind: 'no_content' }
  }
}

/**
 * 콘텐츠의 한 줄 정보: 출처 · 저장일 · 추출 수준, 그리고 끝나지 않은 처리 상태.
 *
 * 추출 수준과 처리 상태는 서로 다른 축이다 — 처리 상태는 끝나지 않았을 때만 따로 붙는다.
 */
export function factsOf(content: Content, now: Date, strings: Strings): string[] {
  const facts = [
    content.domain,
    formatSaved(content.savedAt, now, strings),
    strings.extraction[content.extractionLevel],
  ]
  if (content.metadataStatus === 'pending') facts.push(strings.home.metadataPending)
  if (content.metadataStatus === 'failed') facts.push(strings.home.metadataFailed)
  return facts
}

/** 목록을 받지 못한 이유. 문구는 화면이 고른다. */
export type FailReason = 'unreachable' | 'failed'

export function failReasonOf(error: unknown): FailReason {
  return error instanceof ApiError && error.code === ERROR_CODES.NETWORK ? 'unreachable' : 'failed'
}

/**
 * 서버가 읽기 전용 계정이라 거부했는가 (403 `PAID_PLAN_REQUIRED`, billing.md BILL-7). 화면은
 * 요금제를 보고 미리 막지 않는다 — 서버의 답을 따른다. 웹의 `isReadOnlyRefusal` 과 같다.
 */
export function isReadOnlyRefusal(error: unknown): boolean {
  return error instanceof ApiError && error.code === ERROR_CODES.PAID_PLAN_REQUIRED
}

/**
 * 바꾸려던 것(재노출 설정, 메일 수신)을 저장하지 못한 이유. `readOnly` 는 읽기 전용 계정이라
 * 서버가 거부한 것이다 — 다시 시도해도 되지 않으므로 이유를 알린다.
 */
export type ChangeFailReason = FailReason | 'readOnly'

export function changeFailReasonOf(error: unknown): ChangeFailReason {
  return isReadOnlyRefusal(error) ? 'readOnly' : failReasonOf(error)
}

/** 바꾸지 못했을 때 알릴 말. `fallback` 은 그 자리의 일반 실패 문구다. */
export function changeFailureText(
  reason: ChangeFailReason,
  fallback: string,
  strings: Strings,
): string {
  if (reason === 'unreachable') return strings.unreachable
  return reason === 'readOnly' ? strings.readOnly.change : fallback
}
