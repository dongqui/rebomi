import { ApiError } from '@rebomi/api-client'
import type { Content } from '@rebomi/api-contract'
import { describe, expect, it } from 'vitest'
import { stringsFor } from '../strings'
import {
  changeFailReasonOf,
  changeFailureText,
  factsOf,
  failReasonOf,
  formatSaved,
  formatSavedAgo,
  isReadOnlyRefusal,
  summaryViewOf,
  withoutScheme,
} from './labels'

const ko = stringsFor('ko')
const en = stringsFor('en')

/** 기기 시간대와 무관하게 같은 날·다른 날을 만들려고 현지 시각으로 만든다. */
const local = (day: number, hour = 12, minute = 0, second = 0) =>
  new Date(2026, 11, day, hour, minute, second)
const NOW = local(10, 15, 0)

export function content(patch: Partial<Content> = {}): Content {
  return {
    id: '5d2f3f0e-4a3e-4c58-9a0b-0a8f8f1f2d11',
    url: 'https://example.com/post',
    title: '글 제목',
    description: null,
    domain: 'example.com',
    imageUrl: null,
    savedAt: local(10, 14, 55).toISOString(),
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
  }
}

describe('formatSaved', () => {
  it.each([
    [local(10, 14, 59, 30), '방금', 'Just now'],
    [local(10, 14, 55), '5분 전', '5 minutes ago'],
    [local(10, 13, 59), '1시간 전', '1 hour ago'],
    [local(10, 9, 0), '6시간 전', '6 hours ago'],
    [local(9, 23, 50), '어제', 'Yesterday'],
    [local(8, 9, 0), '2일 전', '2 days ago'],
    [local(4, 9, 0), '6일 전', '6 days ago'],
    [local(3, 9, 0), '2026년 12월 3일', 'Dec 3, 2026'],
  ])('%s', (saved, korean, english) => {
    expect(formatSaved(saved.toISOString(), NOW, ko)).toBe(korean)
    expect(formatSaved(saved.toISOString(), NOW, en)).toBe(english)
  })

  it('1분 전은 영어에서 단수다', () => {
    expect(formatSaved(local(10, 14, 59).toISOString(), local(10, 15, 0), en)).toBe('1 minute ago')
  })

  it('시계가 어긋나 미래로 보이는 저장일도 "방금"이다', () => {
    expect(formatSaved(local(10, 15, 3).toISOString(), NOW, ko)).toBe('방금')
  })
})

describe('formatSavedAgo', () => {
  /** `days` 일 전의 같은 시각. */
  const ago = (days: number) => new Date(2026, 11, 10 - days, 9, 0)

  it.each([
    [0, '오늘 저장', 'Saved today'],
    [1, '1일 전 저장', 'Saved 1 day ago'],
    [8, '8일 전 저장', 'Saved 8 days ago'],
    [13, '13일 전 저장', 'Saved 13 days ago'],
    [14, '2주 전 저장', 'Saved 2 weeks ago'],
    [21, '3주 전 저장', 'Saved 3 weeks ago'],
    [55, '7주 전 저장', 'Saved 7 weeks ago'],
    [56, '1달 전 저장', 'Saved 1 month ago'],
    [65, '2달 전 저장', 'Saved 2 months ago'],
    [364, '12달 전 저장', 'Saved 12 months ago'],
    [365, '1년 전 저장', 'Saved 1 year ago'],
    [800, '2년 전 저장', 'Saved 2 years ago'],
  ])('%s일 전', (days, korean, english) => {
    expect(formatSavedAgo(ago(days).toISOString(), NOW, ko)).toBe(korean)
    expect(formatSavedAgo(ago(days).toISOString(), NOW, en)).toBe(english)
  })

  it('같은 날이면 몇 분 전이든 "오늘 저장"이고, 미래로 보이는 저장일도 그렇다', () => {
    expect(formatSavedAgo(local(10, 0, 5).toISOString(), NOW, ko)).toBe('오늘 저장')
    expect(formatSavedAgo(local(11, 9, 0).toISOString(), NOW, ko)).toBe('오늘 저장')
  })

  it('날짜 경계를 넘었으면 24시간이 안 됐어도 하루 전이다', () => {
    expect(formatSavedAgo(local(9, 23, 50).toISOString(), NOW, ko)).toBe('1일 전 저장')
  })
})

describe('withoutScheme', () => {
  it('주소의 앞머리만 뗀다', () => {
    expect(withoutScheme('https://bun.sh/blog/sample')).toBe('bun.sh/blog/sample')
    expect(withoutScheme('http://example.com/a?b=https://c.d')).toBe('example.com/a?b=https://c.d')
    expect(withoutScheme('HTTPS://Example.com')).toBe('Example.com')
    expect(withoutScheme('example.com/post')).toBe('example.com/post')
  })
})

describe('summaryViewOf', () => {
  it('요약이 있으면 상태와 상관없이 요약이다', () => {
    expect(summaryViewOf(content({ summaryStatus: 'plan_required' }))).toEqual({
      kind: 'summary',
      text: '한눈에 보기',
    })
  })

  it.each(['pending', 'failed', 'plan_required', 'limit_waiting'] as const)(
    '요약이 없고 상태가 %s 면 그 상태다',
    (summaryStatus) => {
      expect(summaryViewOf(content({ summary: null, summaryStatus }))).toEqual({
        kind: summaryStatus,
      })
    },
  )

  it('본문이 없어 요약하지 않은 콘텐츠는 페이지 설명이 그 자리에 온다. 설명도 없으면 그렇다고 알린다', () => {
    const none = { summary: null, summaryStatus: 'no_content' } as const
    expect(summaryViewOf(content({ ...none, description: '페이지가 밝힌 설명' }))).toEqual({
      kind: 'description',
      text: '페이지가 밝힌 설명',
    })
    expect(summaryViewOf(content(none))).toEqual({ kind: 'no_content' })
  })
})

describe('factsOf', () => {
  it('출처 · 저장일 · 추출 수준을 적는다', () => {
    expect(factsOf(content(), NOW, ko)).toEqual(['example.com', '5분 전', '본문 확보'])
    expect(factsOf(content({ extractionLevel: 'metadata_only' }), NOW, en)).toEqual([
      'example.com',
      '5 minutes ago',
      'Metadata only',
    ])
  })

  it('처리 상태는 끝나지 않았을 때만 따로 붙는다 — 추출 수준과 섞지 않는다', () => {
    expect(factsOf(content({ metadataStatus: 'pending' }), NOW, ko)).toEqual([
      'example.com',
      '5분 전',
      '본문 확보',
      '처리 중',
    ])
    expect(factsOf(content({ metadataStatus: 'failed' }), NOW, ko).at(-1)).toBe(
      '페이지 정보를 가져오지 못했어요',
    )
  })
})

describe('failReasonOf', () => {
  it('서버에 닿지 못한 것과 그 밖의 실패를 가른다', () => {
    expect(failReasonOf(new ApiError({ code: 'NETWORK', message: 'offline', status: null }))).toBe(
      'unreachable',
    )
    expect(failReasonOf(new ApiError({ code: 'INTERNAL', message: 'boom', status: 500 }))).toBe(
      'failed',
    )
    expect(failReasonOf(new Error('?'))).toBe('failed')
  })
})

describe('읽기 전용 계정이라 거부된 요청 (BILL-7)', () => {
  const refused = new ApiError({ code: 'PAID_PLAN_REQUIRED', message: 'read only', status: 403 })
  const offline = new ApiError({ code: 'NETWORK', message: 'offline', status: null })
  const broken = new ApiError({ code: 'INTERNAL', message: 'boom', status: 500 })

  it('403 PAID_PLAN_REQUIRED만 그렇게 본다', () => {
    expect(isReadOnlyRefusal(refused)).toBe(true)
    expect(isReadOnlyRefusal(broken)).toBe(false)
    expect(isReadOnlyRefusal(offline)).toBe(false)
    expect(isReadOnlyRefusal(new Error('?'))).toBe(false)
  })

  it('바꾸지 못한 이유를 셋으로 가른다', () => {
    expect(changeFailReasonOf(refused)).toBe('readOnly')
    expect(changeFailReasonOf(offline)).toBe('unreachable')
    expect(changeFailReasonOf(broken)).toBe('failed')
  })

  it('거부된 것은 그 자리의 일반 실패 문구 대신 이유를 알린다', () => {
    const fallback = ko.settings.saveFailed
    expect(changeFailureText('readOnly', fallback, ko)).toBe(
      '체험이나 구독이 끝나서 바꿀 수 없어요.',
    )
    expect(changeFailureText('failed', fallback, ko)).toBe(fallback)
    expect(changeFailureText('unreachable', fallback, ko)).toBe(ko.unreachable)
  })
})
