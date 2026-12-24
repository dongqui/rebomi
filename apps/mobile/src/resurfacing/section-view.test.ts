import type { Content, ResurfacingCard } from '@rebomi/api-contract'
import { describe, expect, it } from 'vitest'
import { stringsFor } from '../strings'
import type { ResurfacingState } from './resurfacing-store'
import { listRowOf, sectionViewOf, toggleLabelOf } from './section-view'

const ko = stringsFor('ko')
const en = stringsFor('en')
const NOW = new Date('2026-11-22T09:00:00.000Z')

let serial = 0
function card(patch: Partial<Content> = {}, openedAt: string | null = null): ResurfacingCard {
  serial += 1
  return {
    content: {
      id: `9d2f3f0e-4a3e-4c58-9a0b-${String(serial).padStart(12, '0')}`,
      url: `https://example.com/${serial}`,
      title: `다시 볼 글 ${serial}`,
      description: null,
      domain: 'example.com',
      imageUrl: null,
      savedAt: '2026-11-01T09:00:00.000Z',
      source: 'web',
      archiveState: 'saved',
      linkState: 'ok',
      extractionLevel: 'full',
      summaryStatus: 'done',
      summary: '요약',
      summaryPoints: [],
      metadataStatus: 'done',
      resurfacingIncluded: true,
      note: null,
      ...patch,
    },
    openedAt,
  }
}

const ROUND = {
  id: '11111111-1111-4111-8111-111111111111',
  date: '2026-12-10',
  createdAt: '2026-12-09T23:00:00.000Z',
  total: 3,
}
type Feed = Pick<ResurfacingState, 'load' | 'round' | 'cards' | 'index'>
const feed = (patch: Partial<Feed> = {}): Feed => ({
  load: { kind: 'ready' },
  round: ROUND,
  cards: [card(), card(), card()],
  index: 0,
  ...patch,
})
const NOTHING = { toggleTo: null, position: false, sub: false }

describe('sectionViewOf — 보기를 바꾸는 버튼과 목록 (RES-10)', () => {
  it('하나씩 보기: 카드와 "몇 번째"가 있고, 버튼은 목록으로 바꾼다', () => {
    expect(sectionViewOf(feed({ index: 1 }), 'deck')).toEqual({
      body: 'deck',
      toggleTo: 'list',
      position: true,
      sub: false,
    })
  })

  it('목록 보기: "몇 번째"가 없고 제목 아래의 말이 붙으며, 버튼은 하나씩 보기로 바꾼다', () => {
    expect(sectionViewOf(feed(), 'list')).toEqual({
      body: 'list',
      toggleTo: 'deck',
      position: false,
      sub: true,
    })
  })

  it('끝까지 넘겼어도 목록은 넘긴 카드를 모두 보인다. 하나씩 보기는 마친 화면이고 버튼은 남는다', () => {
    const skippedAll = feed({ index: 3 })

    expect(sectionViewOf(skippedAll, 'list').body).toBe('list')
    expect(sectionViewOf(skippedAll, 'deck')).toEqual({
      body: 'done',
      toggleTo: 'list',
      position: false,
      sub: false,
    })
  })

  it('모두 처리하면 어느 보기든 같은 마친 화면이고 버튼이 없다', () => {
    const handled = feed({ cards: [], index: 0 })

    expect(sectionViewOf(handled, 'deck')).toEqual({ body: 'done', ...NOTHING })
    expect(sectionViewOf(handled, 'list')).toEqual({ body: 'done', ...NOTHING, sub: true })
  })

  it('받는 중, 받지 못함, 회차 없음에는 버튼이 없다', () => {
    const loading = feed({ load: { kind: 'loading' }, round: null, cards: [] })
    const failed = feed({ load: { kind: 'failed', reason: 'failed' }, round: null, cards: [] })
    const none = feed({ round: null, cards: [] })

    for (const view of ['deck', 'list'] as const) {
      expect(sectionViewOf(loading, view)).toEqual({ body: 'loading', ...NOTHING })
      expect(sectionViewOf(failed, view)).toEqual({ body: 'failed', ...NOTHING })
      expect(sectionViewOf(none, view)).toEqual({ body: 'none', ...NOTHING })
    }
  })

  it('고른 보기를 아직 모르면 카드가 와 있어도 뼈대다. 받지 못한 것은 그대로 알린다', () => {
    expect(sectionViewOf(feed(), null)).toEqual({ body: 'loading', ...NOTHING })
    expect(
      sectionViewOf(feed({ load: { kind: 'failed', reason: 'unreachable' } }), null).body,
    ).toBe('failed')
  })

  it('버튼의 이름은 누르면 바뀔 보기다 — 디자인의 문구 그대로', () => {
    expect([toggleLabelOf('list', ko), toggleLabelOf('list', en)]).toEqual([
      '목록으로 보기',
      'List view',
    ])
    expect([toggleLabelOf('deck', ko), toggleLabelOf('deck', en)]).toEqual([
      '하나씩 보기',
      'One at a time',
    ])
  })
})

describe('listRowOf — 목록의 한 줄', () => {
  it('출처 · 저장일 · 본문 상태, 제목, 요약', () => {
    expect(listRowOf(card({ title: '글', extractionLevel: 'partial' }), false, NOW, ko)).toEqual({
      title: '글',
      facts: ['example.com', '3주 전 저장', ko.extraction.partial],
      labels: ['AI 요약'],
      summary: { text: '요약', muted: false },
      dead: false,
    })
    expect(listRowOf(card(), false, NOW, en).facts).toEqual([
      'example.com',
      'Saved 3 weeks ago',
      en.extraction.full,
    ])
  })

  it('제목이 없으면 주소다', () => {
    const item = card({ title: null })
    expect(listRowOf(item, false, NOW, ko).title).toBe(item.content.url)
  })

  it('원문을 연 줄은 정보 줄 끝에 표시가 붙는다 — 방금 연 것과 전에 연 것', () => {
    expect(listRowOf(card(), true, NOW, ko).facts.at(-1)).toBe('방금 열어 봄')
    expect(listRowOf(card({}, '2026-11-20T09:00:00.000Z'), false, NOW, ko).facts.at(-1)).toBe(
      '열어 봄',
    )
    expect(listRowOf(card({}, '2026-11-20T09:00:00.000Z'), true, NOW, en).facts.at(-1)).toBe(
      'Opened just now',
    )
    expect(listRowOf(card(), false, NOW, ko).facts).toHaveLength(3)
  })

  it('원문이 사라진 줄은 열 수 없고 요약 위에 이름표가 붙는다', () => {
    const withSummary = listRowOf(card({ linkState: 'dead' }), false, NOW, ko)
    expect(withSummary).toMatchObject({
      dead: true,
      labels: ['저장해 둔 AI 요약 · 원문은 사라졌어요'],
    })

    const noSummary = listRowOf(
      card({ linkState: 'dead', summary: null, summaryStatus: 'failed' }),
      false,
      NOW,
      en,
    )
    expect(noSummary).toMatchObject({
      dead: true,
      labels: ['The original page is gone'],
      summary: { text: en.summary.failed, muted: true },
    })
  })

  it('요약 위에는 AI 요약 이름표가 붙는다', () => {
    expect(listRowOf(card(), false, NOW, ko).labels).toEqual(['AI 요약'])
    expect(listRowOf(card(), false, NOW, en).labels).toEqual(['AI summary'])
  })

  it('요약이 없으면 그 이유를, 본문이 없으면 페이지 설명을 이름표와 함께 보인다', () => {
    const none = { summary: null, summaryStatus: 'no_content' } as const
    expect(listRowOf(card({ ...none, description: '설명' }), false, NOW, ko)).toMatchObject({
      labels: ['페이지 설명'],
      summary: { text: '설명', muted: false },
    })
    expect(listRowOf(card(none), false, NOW, ko).summary).toEqual({
      text: ko.summary.no_content,
      muted: true,
    })
    expect(
      listRowOf(card({ summary: null, summaryStatus: 'pending' }), false, NOW, ko).summary,
    ).toEqual({ text: ko.summary.pending, muted: true })
  })
})
