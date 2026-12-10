import { ApiError } from '@rebomi/api-client'
import { ERROR_CODES } from '@rebomi/api-contract'
import type { Locale } from '@/lib/locale'
import type { AppCopy } from '@/shell/copy'

const DAY_MS = 24 * 60 * 60 * 1000

const INTL_LOCALES: Record<Locale, string> = { ko: 'ko-KR', en: 'en-US' }

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate())

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/**
 * 날짜를 적는다: "2026년 10월 21일" / "Oct 21, 2026" (디자인의 `savedOn`).
 * 보는 사람의 시간대 기준이다.
 */
export function formatDate(date: Date, locale: Locale): string {
  return new Intl.DateTimeFormat(INTL_LOCALES[locale], {
    dateStyle: locale === 'ko' ? 'long' : 'medium',
  }).format(date)
}

/**
 * 재노출 카드의 저장일 (디자인 RbCard): 얼마나 전에 저장했는지를 큰 단위로 적는다 —
 * "오늘 저장 · 8일 전 저장 · 3주 전 저장 · 2달 전 저장 · 1년 전 저장".
 *
 * 달력으로 2주가 안 되면 날, 8주가 안 되면 주, 1년이 안 되면 달(30일), 그 뒤로는 해(365일)다.
 * 모바일의 `formatSavedAgo` 와 같은 규칙이다 — 두 곳의 카드가 같은 말을 한다. 날짜 경계는
 * 보는 사람의 시간대 기준이고, 시계가 어긋나 미래로 보이는 것도 "오늘"이다.
 */
export function formatSavedAgo(savedAt: string, now: Date, copy: AppCopy): string {
  const days = Math.round(
    (startOfDay(now).getTime() - startOfDay(new Date(savedAt)).getTime()) / DAY_MS,
  )
  const t = copy.resurfacing
  if (days < 1) return t.savedToday
  if (days < 14) return t.savedAgo(days, 'day')
  if (days < 56) return t.savedAgo(Math.floor(days / 7), 'week')
  if (days < 365) return t.savedAgo(Math.floor(days / 30), 'month')
  return t.savedAgo(Math.floor(days / 365), 'year')
}

/**
 * 저장일을 지금으로부터의 거리로 적는다: "방금 · 5분 전 · 3시간 전 · 어제 · 2일 전".
 * 달력으로 7일이 넘으면 날짜로 적는다. 날짜 경계는 보는 사람의 시간대 기준이다.
 */
export function formatSaved(savedAt: string, now: Date, locale: Locale, copy: AppCopy): string {
  const saved = new Date(savedAt)
  const intlLocale = INTL_LOCALES[locale]
  const relative = new Intl.RelativeTimeFormat(intlLocale, { numeric: 'always' })

  const days = Math.round((startOfDay(now).getTime() - startOfDay(saved).getTime()) / DAY_MS)
  if (days >= 7) return formatDate(saved, locale)
  // 하루 전만 낱말로 적는다("어제"). 이틀 전부터는 숫자다 — "그저께"가 아니라 "2일 전".
  if (days === 1) {
    const worded = new Intl.RelativeTimeFormat(intlLocale, { numeric: 'auto' })
    return capitalize(worded.format(-1, 'day'))
  }
  if (days > 1) return relative.format(-days, 'day')

  // 같은 날이다. 시계가 어긋나 미래로 보이는 것도 "방금"이다.
  const minutes = Math.floor((now.getTime() - saved.getTime()) / 60_000)
  if (minutes < 1) return copy.saved.justNow
  if (minutes < 60) return relative.format(-minutes, 'minute')
  return relative.format(-Math.floor(minutes / 60), 'hour')
}

/** 서버에 닿지 못한 오류인가. */
function isUnreachable(error: unknown): boolean {
  return error instanceof ApiError && error.code === ERROR_CODES.NETWORK
}

/**
 * 서버가 읽기 전용 계정이라 거부했는가 (403 `PAID_PLAN_REQUIRED`, billing.md BILL-7). 화면은
 * 요금제를 보고 미리 막지 않는다 — 서버의 답을 따른다.
 */
export function isReadOnlyRefusal(error: unknown): boolean {
  return error instanceof ApiError && error.code === ERROR_CODES.PAID_PLAN_REQUIRED
}

/** 저장 실패를 사용자에게 보일 문구로 바꾼다. 분기는 에러 코드로만 한다. */
export function saveErrorMessage(error: unknown, copy: AppCopy): string {
  if (isUnreachable(error)) return copy.errors.unreachable
  if (isReadOnlyRefusal(error)) return copy.readOnly.save
  if (error instanceof ApiError && error.code === ERROR_CODES.VALIDATION_FAILED) {
    return copy.saveDialog.invalid
  }
  return copy.saveDialog.failed
}

/** 메모를 저장하지 못한 이유를 사용자에게 보일 문구로 바꾼다. */
export function noteErrorMessage(error: unknown, copy: AppCopy): string {
  if (isUnreachable(error)) return copy.errors.unreachable
  return isReadOnlyRefusal(error) ? copy.readOnly.change : copy.library.memoFailed
}

/** 목록을 받지 못한 이유를 사용자에게 보일 문구로 바꾼다. */
export function listErrorMessage(error: unknown, copy: AppCopy): string {
  return isUnreachable(error) ? copy.errors.unreachable : copy.errors.list
}
