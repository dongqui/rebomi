import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RESURFACING_FREQUENCY,
  DEFAULT_TIMEZONE,
  RESURFACING_FREQUENCIES,
  isValidTimezone,
  localTimeIn,
  resurfacingRoundDateFor,
  resurfacingWeekdaysOf,
} from './index.js'

// 2026-12-07은 월요일이다.
const seoul = (iso: string) => new Date(`${iso}+09:00`)

describe('resurfacingWeekdaysOf — 빈도별 회차 요일 (RES-6)', () => {
  it('끄기는 없음, 주 1회는 월, 주 3회는 월·수·금, 매일은 일주일 전부다', () => {
    expect(resurfacingWeekdaysOf('off')).toEqual([])
    expect(resurfacingWeekdaysOf('weekly')).toEqual([1])
    expect(resurfacingWeekdaysOf('thrice_weekly')).toEqual([1, 3, 5])
    expect(resurfacingWeekdaysOf('daily')).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it('기본 빈도는 주 3회다', () => {
    expect(DEFAULT_RESURFACING_FREQUENCY).toBe('thrice_weekly')
    expect(RESURFACING_FREQUENCIES).toContain(DEFAULT_RESURFACING_FREQUENCY)
  })
})

describe('isValidTimezone', () => {
  it('IANA 이름만 받는다', () => {
    expect(isValidTimezone('Asia/Seoul')).toBe(true)
    expect(isValidTimezone('America/New_York')).toBe(true)
    expect(isValidTimezone('UTC')).toBe(true)
    expect(isValidTimezone('Seoul')).toBe(false)
    expect(isValidTimezone('')).toBe(false)
    expect(isValidTimezone('x'.repeat(65))).toBe(false)
  })
})

describe('localTimeIn', () => {
  it('같은 순간이 시간대마다 다른 날짜·시각·요일이다', () => {
    // 서울 월요일 08:30 = 뉴욕 일요일 18:30 = UTC 일요일 23:30
    const now = seoul('2026-12-07T08:30:00')

    expect(localTimeIn('Asia/Seoul', now)).toEqual({ date: '2026-12-07', hour: 8, weekday: 1 })
    expect(localTimeIn('America/New_York', now)).toEqual({
      date: '2026-12-06',
      hour: 18,
      weekday: 0,
    })
    expect(localTimeIn('UTC', now)).toEqual({ date: '2026-12-06', hour: 23, weekday: 0 })
  })

  it('자정은 0시다', () => {
    expect(localTimeIn('Asia/Seoul', seoul('2026-12-07T00:05:00')).hour).toBe(0)
  })

  it('시간대가 없거나 모르는 이름이면 기본 시간대로 본다', () => {
    const now = seoul('2026-12-07T08:30:00')
    const expected = localTimeIn(DEFAULT_TIMEZONE, now)

    expect(localTimeIn(null, now)).toEqual(expected)
    expect(localTimeIn('Not/AZone', now)).toEqual(expected)
  })
})

describe('resurfacingRoundDateFor — 오늘 회차를 만들 때인가', () => {
  it('주 3회는 월·수·금에만 만든다', () => {
    const at = (day: string) => resurfacingRoundDateFor('thrice_weekly', 'Asia/Seoul', seoul(day))

    expect(at('2026-12-06T09:00:00')).toBeNull() // 일
    expect(at('2026-12-07T09:00:00')).toBe('2026-12-07') // 월
    expect(at('2026-12-08T09:00:00')).toBeNull() // 화
    expect(at('2026-12-09T09:00:00')).toBe('2026-12-09') // 수
    expect(at('2026-12-10T09:00:00')).toBeNull() // 목
    expect(at('2026-12-11T09:00:00')).toBe('2026-12-11') // 금
    expect(at('2026-12-12T09:00:00')).toBeNull() // 토
  })

  it('주 1회는 월요일에만 만든다', () => {
    const at = (day: string) => resurfacingRoundDateFor('weekly', 'Asia/Seoul', seoul(day))

    expect(at('2026-12-07T09:00:00')).toBe('2026-12-07')
    expect(at('2026-12-09T09:00:00')).toBeNull()
    expect(at('2026-12-11T09:00:00')).toBeNull()
  })

  it('매일은 날마다 만든다', () => {
    for (const day of ['06', '07', '08', '09', '10', '11', '12']) {
      expect(resurfacingRoundDateFor('daily', 'Asia/Seoul', seoul(`2026-12-${day}T09:00:00`))).toBe(
        `2026-12-${day}`,
      )
    }
  })

  it('끄면 어느 날도 만들지 않는다', () => {
    for (const day of ['06', '07', '08', '09', '10', '11', '12']) {
      expect(
        resurfacingRoundDateFor('off', 'Asia/Seoul', seoul(`2026-12-${day}T09:00:00`)),
      ).toBeNull()
    }
  })

  it('오전 8시 전에는 만들지 않고, 8시 정각부터 그날 안에는 만든다', () => {
    const at = (time: string) =>
      resurfacingRoundDateFor('daily', 'Asia/Seoul', seoul(`2026-12-07T${time}`))

    expect(at('07:59:59')).toBeNull()
    expect(at('08:00:00')).toBe('2026-12-07')
    expect(at('23:59:59')).toBe('2026-12-07')
  })

  it('시각과 요일은 사용자의 시간대로 본다', () => {
    // 서울 월요일 08:30 — 뉴욕은 아직 일요일 저녁이다.
    const now = seoul('2026-12-07T08:30:00')

    expect(resurfacingRoundDateFor('weekly', 'Asia/Seoul', now)).toBe('2026-12-07')
    expect(resurfacingRoundDateFor('weekly', 'America/New_York', now)).toBeNull()

    // 뉴욕 월요일 08:00 (EST, UTC-5) — 서울은 월요일 22시라 둘 다 만들 때다.
    const newYorkMorning = new Date('2026-12-07T08:00:00-05:00')
    expect(resurfacingRoundDateFor('weekly', 'America/New_York', newYorkMorning)).toBe('2026-12-07')
    expect(resurfacingRoundDateFor('weekly', 'Asia/Seoul', newYorkMorning)).toBe('2026-12-07')
  })

  it('시간대를 모르면 기본 시간대의 8시다', () => {
    expect(resurfacingRoundDateFor('daily', null, seoul('2026-12-07T07:30:00'))).toBeNull()
    expect(resurfacingRoundDateFor('daily', null, seoul('2026-12-07T08:30:00'))).toBe('2026-12-07')
  })
})
