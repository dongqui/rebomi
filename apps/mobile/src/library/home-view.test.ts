import type { Content, ResurfacingCard } from '@rebomi/api-contract'
import { describe, expect, it } from 'vitest'
import type { ResurfacingState } from '../resurfacing/resurfacing-store'
import { homeViewOf } from './home-view'
import type { RecentState } from './recent-store'

type Feed = Pick<ResurfacingState, 'load' | 'round' | 'cards' | 'index'>
type Recent = Pick<RecentState, 'load' | 'items'>

const ROUND = {
  id: '11111111-1111-4111-8111-111111111111',
  date: '2026-12-10',
  createdAt: '2026-12-09T23:00:00.000Z',
  total: 2,
}
// 이 규칙은 카드와 콘텐츠의 내용을 보지 않는다 — 몇 개인지만 본다.
const cards = (count: number) => Array.from({ length: count }, () => ({}) as ResurfacingCard)
const saved = (count: number): Recent => ({
  load: { kind: 'ready' },
  items: Array.from({ length: count }, () => ({}) as Content),
})
const feed = (patch: Partial<Feed> = {}): Feed => ({
  load: { kind: 'ready' },
  round: ROUND,
  cards: cards(2),
  index: 0,
  ...patch,
})

describe('homeViewOf', () => {
  it('오늘의 카드를 넘겨 보는 동안에는 최근 저장을 보이지 않는다', () => {
    expect(homeViewOf(feed(), saved(3))).toEqual({ first: false, showRecent: false })
    expect(homeViewOf(feed({ index: 1 }), saved(3))).toEqual({ first: false, showRecent: false })
  })

  it('끝까지 넘겼거나 모두 처리했으면 최근 저장이 보인다', () => {
    expect(homeViewOf(feed({ index: 2 }), saved(3)).showRecent).toBe(true)
    expect(homeViewOf(feed({ cards: [] }), saved(3)).showRecent).toBe(true)
  })

  it('다시 만나볼 것이 없거나 피드를 받지 못했으면 최근 저장이 보인다', () => {
    expect(homeViewOf(feed({ round: null, cards: [] }), saved(3)).showRecent).toBe(true)
    expect(
      homeViewOf(feed({ load: { kind: 'failed', reason: 'unreachable' } }), saved(3)).showRecent,
    ).toBe(true)
  })

  it('피드를 받는 동안에는 보이지 않는다 — 보였다가 사라지지 않게', () => {
    expect(
      homeViewOf(feed({ load: { kind: 'loading' }, round: null, cards: [] }), saved(3)),
    ).toEqual({ first: false, showRecent: false })
  })

  it('최근 저장을 받는 중이거나 받지 못한 것은 그 자리에서 알린다', () => {
    const done = feed({ cards: [] })
    expect(homeViewOf(done, { load: { kind: 'loading' }, items: [] })).toEqual({
      first: false,
      showRecent: true,
    })
    expect(homeViewOf(done, { load: { kind: 'failed', reason: 'failed' }, items: [] })).toEqual({
      first: false,
      showRecent: true,
    })
  })

  it('저장한 것이 하나도 없으면 안내 카드 하나뿐이고 최근 저장은 없다', () => {
    const none = feed({ round: null, cards: [] })
    expect(homeViewOf(none, saved(0))).toEqual({ first: true, showRecent: false })
    // 받기 전에는 저장한 것이 없는지 아직 모른다.
    expect(homeViewOf(none, { load: { kind: 'loading' }, items: [] }).first).toBe(false)
  })
})
