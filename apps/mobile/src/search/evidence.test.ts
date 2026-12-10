import type { Content, SearchMatch, SearchResult } from '@rebomi/api-contract'
import { describe, expect, it } from 'vitest'
import { stringsFor } from '../strings'
import { evidenceLabelOf, hasPendingSummary, matchedWords, pickMatch, segmentsOf } from './evidence'

const content = (patch: Partial<Content> = {}): Content => ({
  id: '5d2f3f0e-4a3e-4c58-9a0b-0a8f8f1f2d11',
  url: 'https://example.com/post',
  title: '글 제목',
  description: null,
  domain: 'example.com',
  imageUrl: null,
  savedAt: '2026-12-01T09:00:00.000Z',
  source: 'web',
  archiveState: 'saved',
  linkState: 'ok',
  extractionLevel: 'full',
  summaryStatus: 'done',
  summary: '한눈에 보기',
  summaryPoints: [],
  metadataStatus: 'done',
  resurfacingIncluded: true,
  note: null,
  ...patch,
})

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

describe('evidenceLabelOf', () => {
  const match = (field: SearchMatch['field'], kind?: SearchMatch['kind']): SearchMatch => ({
    field,
    text: '글',
    ranges: [],
    ...(kind ? { kind } : {}),
  })

  it('글자가 일치한 근거는 일치한 곳이 이름표를 정한다', () => {
    expect(evidenceLabelOf(match('title'))).toBe('title')
    expect(evidenceLabelOf(match('url'))).toBe('url')
    expect(evidenceLabelOf(match('note'))).toBe('note')
    expect(evidenceLabelOf(match('summary', 'keyword'))).toBe('summary')
    expect(evidenceLabelOf(match('body'))).toBe('related')
    expect(evidenceLabelOf(match('description'))).toBe('related')
  })

  it('뜻이 가까워 찾은 구절은 어디서 나왔든 "뜻이 비슷한 문장"이다', () => {
    expect(evidenceLabelOf(match('body', 'semantic'))).toBe('similar')
    expect(evidenceLabelOf(match('summary', 'semantic'))).toBe('similar')
    expect(stringsFor('ko').search.similar).toBe('뜻이 비슷한 문장')
    expect(stringsFor('en').search.similar).toBe('Sentence with a similar meaning')
  })
})

describe('hasPendingSummary', () => {
  const result = (patch: Partial<Content>): SearchResult => ({
    content: content(patch),
    matches: [],
  })

  it('요약을 기다리는 콘텐츠가 하나라도 있으면 참이다', () => {
    expect(
      hasPendingSummary([result({}), result({ summary: null, summaryStatus: 'pending' })]),
    ).toBe(true)
  })

  it('요약이 있거나 다른 이유로 없는 콘텐츠뿐이면 거짓이다', () => {
    expect(hasPendingSummary([])).toBe(false)
    expect(
      hasPendingSummary([
        result({}),
        result({ summary: null, summaryStatus: 'failed' }),
        result({ summary: null, summaryStatus: 'plan_required' }),
        // 요약이 이미 있으면 상태가 무엇이든 요약을 보인다.
        result({ summary: '요약', summaryStatus: 'pending' }),
      ]),
    ).toBe(false)
  })
})
