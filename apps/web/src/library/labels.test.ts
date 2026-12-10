import { describe, expect, it } from 'vitest'
import { APP_COPY } from '@/shell/copy'
import { formatDate, formatSavedAgo } from './labels'
import { formatSaved } from './labels'

// 보는 사람의 시간대로 만든 시각이다 — 어느 시간대에서 돌려도 날짜 경계가 같다.
const NOW = new Date(2026, 10, 19, 15, 0, 0)
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString()
const at = (...args: [number, number, number, number, number]) => new Date(...args).toISOString()

const MINUTE = 60_000
const HOUR = 60 * MINUTE

describe('formatSaved', () => {
  it.each([
    ['30초 전', ago(30_000), '방금', 'Just now'],
    ['5분 전', ago(5 * MINUTE), '5분 전', '5 minutes ago'],
    ['3시간 전', ago(3 * HOUR), '3시간 전', '3 hours ago'],
    ['어제 밤 (16시간 전)', at(2026, 10, 18, 23, 0), '어제', 'Yesterday'],
    ['2일 전', at(2026, 10, 17, 9, 0), '2일 전', '2 days ago'],
    ['6일 전', at(2026, 10, 13, 23, 59), '6일 전', '6 days ago'],
    ['7일 전부터는 날짜', at(2026, 10, 12, 9, 0), '2026년 11월 12일', 'Nov 12, 2026'],
    ['시계가 어긋나 미래로 보이는 것', ago(-5 * MINUTE), '방금', 'Just now'],
  ])('%s', (_name, savedAt, ko, en) => {
    expect(formatSaved(savedAt, NOW, 'ko', APP_COPY.ko)).toBe(ko)
    expect(formatSaved(savedAt, NOW, 'en', APP_COPY.en)).toBe(en)
  })
})

describe('formatDate', () => {
  it('한국어는 "2026년 10월 21일", 영어는 "Oct 21, 2026"으로 적는다', () => {
    const date = new Date(2026, 9, 21, 9, 0)
    expect(formatDate(date, 'ko')).toBe('2026년 10월 21일')
    expect(formatDate(date, 'en')).toBe('Oct 21, 2026')
  })
})

describe('formatSavedAgo (재노출 카드의 저장일)', () => {
  const daysAgo = (days: number) => at(2026, 10, 19 - days, 9, 0)

  it.each([
    ['같은 날', ago(3 * HOUR), '오늘 저장', 'Saved today'],
    ['시계가 어긋나 미래로 보이는 것', ago(-5 * MINUTE), '오늘 저장', 'Saved today'],
    ['어제', daysAgo(1), '1일 전 저장', 'Saved 1 day ago'],
    ['8일 전', daysAgo(8), '8일 전 저장', 'Saved 8 days ago'],
    ['13일 전까지는 날', daysAgo(13), '13일 전 저장', 'Saved 13 days ago'],
    ['14일 전부터는 주', daysAgo(14), '2주 전 저장', 'Saved 2 weeks ago'],
    ['3주 전', daysAgo(23), '3주 전 저장', 'Saved 3 weeks ago'],
    ['55일 전까지는 주', daysAgo(55), '7주 전 저장', 'Saved 7 weeks ago'],
    ['56일 전부터는 달', daysAgo(56), '1달 전 저장', 'Saved 1 month ago'],
    ['2달 전', daysAgo(65), '2달 전 저장', 'Saved 2 months ago'],
    ['364일 전까지는 달', daysAgo(364), '12달 전 저장', 'Saved 12 months ago'],
    ['365일 전부터는 해', daysAgo(365), '1년 전 저장', 'Saved 1 year ago'],
    ['2년 전', daysAgo(800), '2년 전 저장', 'Saved 2 years ago'],
  ])('%s', (_name, savedAt, ko, en) => {
    expect(formatSavedAgo(savedAt, NOW, APP_COPY.ko)).toBe(ko)
    expect(formatSavedAgo(savedAt, NOW, APP_COPY.en)).toBe(en)
  })
})
