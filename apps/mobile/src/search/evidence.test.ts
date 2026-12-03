import { describe, expect, it } from 'vitest'
import { matchedWords, pickMatch, segmentsOf } from './evidence'

describe('segmentsOf', () => {
  it('일치한 구간과 그 사이로 나눈다', () => {
    expect(segmentsOf('한국어 검색 엔진', [{ start: 4, end: 6 }])).toEqual([
      { text: '한국어 ', hit: false },
      { text: '검색', hit: true },
      { text: ' 엔진', hit: false },
    ])
  })

  it('어긋난 구간은 건너뛰고 글은 온전히 남긴다', () => {
    const segments = segmentsOf('abcdef', [
      { start: 2, end: 4 },
      { start: 3, end: 5 },
      { start: 5, end: 99 },
    ])
    expect(segments.map((segment) => segment.text).join('')).toBe('abcdef')
    expect(segments.filter((segment) => segment.hit)).toEqual([{ text: 'cd', hit: true }])
  })
})

describe('pickMatch', () => {
  it('메모, 본문, 요약, 설명, 제목, 주소 순으로 하나를 고른다', () => {
    const title = { field: 'title' as const, text: '제목', ranges: [] }
    const body = { field: 'body' as const, text: '본문', ranges: [] }
    const note = { field: 'note' as const, text: '메모', ranges: [] }

    expect(pickMatch([title, body])).toBe(body)
    expect(pickMatch([title, body, note])).toBe(note)
    expect(pickMatch([])).toBeNull()
  })
})

describe('matchedWords', () => {
  it('일치한 글자를 한 번씩만 돌려준다', () => {
    expect(
      matchedWords({
        field: 'title',
        text: '검색과 검색 엔진',
        ranges: [
          { start: 0, end: 2 },
          { start: 4, end: 6 },
          { start: 7, end: 9 },
        ],
      }),
    ).toEqual(['검색', '엔진'])
  })
})
