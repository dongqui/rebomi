/**
 * 재노출 회차를 언제 만드는가 (resurfacing.md §5 "빈도", RES-6).
 *
 * 순수 함수다 — 지금 시각과 사용자의 시간대를 받아 "오늘 회차를 만들 때인가"만 답한다.
 * 주기 실행과 저장은 워커가 한다 (architecture.md §6).
 */

/** 재노출 빈도의 선택지. */
export const RESURFACING_FREQUENCIES = ['off', 'weekly', 'thrice_weekly', 'daily'] as const
export type ResurfacingFrequency = (typeof RESURFACING_FREQUENCIES)[number]

/** 정한 적 없는 사용자의 빈도: 주 3회. */
export const DEFAULT_RESURFACING_FREQUENCY: ResurfacingFrequency = 'thrice_weekly'

/** 회차를 만드는 시각(사용자의 시간대로). 이 시각부터 그날의 회차를 만든다. */
export const RESURFACING_HOUR = 8

/**
 * 시간대를 아직 받지 못한 사용자에게 쓰는 시간대. 기기가 알려 주면 그것으로 바뀐다.
 */
export const DEFAULT_TIMEZONE = 'Asia/Seoul'

/** 요일. 0이 일요일이다 (`Date#getDay` 와 같다). */
const MONDAY = 1
const WEDNESDAY = 3
const FRIDAY = 5

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

/** 그 빈도로 회차를 만드는 요일들. 끄면 없다. */
export function resurfacingWeekdaysOf(frequency: ResurfacingFrequency): readonly number[] {
  switch (frequency) {
    case 'off':
      return []
    case 'weekly':
      return [MONDAY]
    case 'thrice_weekly':
      return [MONDAY, WEDNESDAY, FRIDAY]
    case 'daily':
      return [0, 1, 2, 3, 4, 5, 6]
  }
}

/** IANA 시간대 이름인가 (`Asia/Seoul`). 실행 환경이 아는 이름만 맞다고 한다. */
export function isValidTimezone(timezone: string): boolean {
  if (timezone.length === 0 || timezone.length > 64) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone })
    return true
  } catch {
    return false
  }
}

export type LocalTime = {
  /** 그 시간대의 날짜 `YYYY-MM-DD`. */
  date: string
  /** 0~23. */
  hour: number
  /** 0이 일요일. */
  weekday: number
}

/** `now` 가 그 시간대에서 몇 월 며칠 몇 시 무슨 요일인가. 모르는 시간대면 기본 시간대로 본다. */
export function localTimeIn(timezone: string | null, now: Date): LocalTime {
  const timeZone = timezone !== null && isValidTimezone(timezone) ? timezone : DEFAULT_TIMEZONE
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(now)
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? ''

  return {
    date: `${part('year')}-${part('month')}-${part('day')}`,
    hour: Number(part('hour')),
    weekday: WEEKDAYS[part('weekday')] ?? 0,
  }
}

/**
 * 지금 이 사용자의 회차를 만들 때면 그 회차의 날짜(`YYYY-MM-DD`, 사용자의 시간대)를, 아니면
 * null을 준다.
 *
 * - 빈도의 요일이 아니면 만들지 않는다. 끄면 언제도 만들지 않는다.
 * - 그날 오전 8시부터 자정 전까지가 만들 때다. 워커가 8시에 돌지 못했어도 같은 날 안에는
 *   만든다 — 날이 바뀌면 그 회차는 건너뛴다.
 *
 * 같은 날짜를 두 번 주는 것은 정상이다. 하루에 한 번만 만드는 것은 저장하는 쪽이 지킨다.
 */
export function resurfacingRoundDateFor(
  frequency: ResurfacingFrequency,
  timezone: string | null,
  now: Date,
): string | null {
  const local = localTimeIn(timezone, now)
  if (!resurfacingWeekdaysOf(frequency).includes(local.weekday)) return null
  if (local.hour < RESURFACING_HOUR) return null
  return local.date
}
