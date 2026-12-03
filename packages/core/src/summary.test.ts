import { describe, expect, it } from 'vitest'
import {
  SUMMARY_INPUT_MAX_CHARS,
  SUMMARY_POINTS_MIN_CHARS,
  normalizeSummaryPoints,
  summaryInputOf,
  wantsSummaryPoints,
} from './summary.js'

describe('summaryInputOf()', () => {
  it('상한 안의 글은 앞뒤 공백만 뗀다', () => {
    expect(summaryInputOf('  본문  ')).toBe('본문')
  })

  it('상한을 넘는 글은 앞에서부터 상한만큼만 쓴다', () => {
    const long = '가'.repeat(SUMMARY_INPUT_MAX_CHARS) + '나'.repeat(100)

    const input = summaryInputOf(long)

    expect(input).toHaveLength(SUMMARY_INPUT_MAX_CHARS)
    expect(input.includes('나')).toBe(false)
  })
})

describe('wantsSummaryPoints()', () => {
  it('짧은 글에는 핵심 포인트를 만들지 않는다', () => {
    expect(wantsSummaryPoints('가'.repeat(SUMMARY_POINTS_MIN_CHARS - 1))).toBe(false)
    expect(wantsSummaryPoints(' '.repeat(5000) + '짧다')).toBe(false)
  })

  it('충분히 긴 글에는 만든다', () => {
    expect(wantsSummaryPoints('가'.repeat(SUMMARY_POINTS_MIN_CHARS))).toBe(true)
  })
})

describe('normalizeSummaryPoints()', () => {
  it('빈 것을 버리고 공백을 뗀다', () => {
    expect(normalizeSummaryPoints([' 하나 ', '', '둘', '  ', '셋'])).toEqual(['하나', '둘', '셋'])
  })

  it('5개까지만 쓴다', () => {
    expect(normalizeSummaryPoints(['1', '2', '3', '4', '5', '6', '7'])).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
    ])
  })

  it('3개에 못 미치면 없는 것으로 한다', () => {
    expect(normalizeSummaryPoints(['하나', '둘'])).toEqual([])
    expect(normalizeSummaryPoints([])).toEqual([])
  })
})
