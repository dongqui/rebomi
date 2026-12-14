import type { Content, ResurfacingCard } from '@rebomi/api-contract'
import { describe, expect, it } from 'vitest'
import type { KnownPlan } from '../billing/known-plan'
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

const TRIAL: KnownPlan = { value: 'trial', settled: true }
const READ_ONLY: KnownPlan = { value: 'read_only', settled: true }
/** 아직 묻지 않았다. */
const UNKNOWN: KnownPlan = { value: null, settled: false }
/** 물었지만 받지 못했다. */
const UNANSWERED: KnownPlan = { value: null, settled: true }

/** 재발견을 보이는 계정의 홈. */
const shown = (first: boolean, showRecent: boolean) => ({
  readOnly: false,
  resurfacing: 'shown',
  first,
  showRecent,
})

describe('homeViewOf', () => {
  it('오늘의 카드를 넘겨 보는 동안에는 최근 저장을 보이지 않는다', () => {
    expect(homeViewOf(feed(), saved(3), TRIAL)).toEqual(shown(false, false))
    expect(homeViewOf(feed({ index: 1 }), saved(3), TRIAL)).toEqual(shown(false, false))
  })

  it('끝까지 넘겼거나 모두 처리했으면 최근 저장이 보인다', () => {
    expect(homeViewOf(feed({ index: 2 }), saved(3), TRIAL).showRecent).toBe(true)
    expect(homeViewOf(feed({ cards: [] }), saved(3), TRIAL).showRecent).toBe(true)
  })

  it('다시 만나볼 것이 없거나 피드를 받지 못했으면 최근 저장이 보인다', () => {
    expect(homeViewOf(feed({ round: null, cards: [] }), saved(3), TRIAL).showRecent).toBe(true)
    expect(
      homeViewOf(feed({ load: { kind: 'failed', reason: 'unreachable' } }), saved(3), TRIAL)
        .showRecent,
    ).toBe(true)
  })

  it('피드를 받는 동안에는 보이지 않는다 — 보였다가 사라지지 않게', () => {
    expect(
      homeViewOf(feed({ load: { kind: 'loading' }, round: null, cards: [] }), saved(3), TRIAL),
    ).toEqual(shown(false, false))
  })

  it('목록으로 보는 동안에는 목록 아래에 최근 저장이 온다 (RES-10)', () => {
    expect(homeViewOf(feed(), saved(3), TRIAL, 'list')).toEqual(shown(false, true))
    expect(homeViewOf(feed(), saved(3), TRIAL, 'deck')).toEqual(shown(false, false))
    // 끝까지 넘겼어도 목록에는 카드가 있다 — 그 아래에 그대로 보인다.
    expect(homeViewOf(feed({ index: 2 }), saved(3), TRIAL, 'list').showRecent).toBe(true)
  })

  it('고른 보기를 아직 모르면 피드를 받는 중과 같다 — 보였다가 사라지지 않게', () => {
    expect(homeViewOf(feed(), saved(3), TRIAL, null)).toEqual(shown(false, false))
    expect(homeViewOf(feed({ cards: [] }), saved(3), TRIAL, null).showRecent).toBe(false)
  })

  it('최근 저장을 받는 중이거나 받지 못한 것은 그 자리에서 알린다', () => {
    const done = feed({ cards: [] })
    expect(homeViewOf(done, { load: { kind: 'loading' }, items: [] }, TRIAL)).toEqual(
      shown(false, true),
    )
    expect(
      homeViewOf(done, { load: { kind: 'failed', reason: 'failed' }, items: [] }, TRIAL),
    ).toEqual(shown(false, true))
  })

  it('저장한 것이 하나도 없으면 안내 카드 하나뿐이고 최근 저장은 없다', () => {
    const none = feed({ round: null, cards: [] })
    expect(homeViewOf(none, saved(0), TRIAL)).toEqual(shown(true, false))
    // 받기 전에는 저장한 것이 없는지 아직 모른다.
    expect(homeViewOf(none, { load: { kind: 'loading' }, items: [] }, TRIAL).first).toBe(false)
  })
})

describe('homeViewOf — 읽기 전용 계정 (BILL-7)', () => {
  const readOnlyHome = { readOnly: true, resurfacing: 'hidden', first: false, showRecent: true }

  it('안내를 보이고 "오늘의 재발견"을 감춘다 — 오늘의 카드가 있어도', () => {
    expect(homeViewOf(feed(), saved(3), READ_ONLY)).toEqual(readOnlyHome)
  })

  it('최근 저장은 그대로 보인다 — 피드를 받는 중이든 받지 못했든', () => {
    expect(homeViewOf(feed({ load: { kind: 'loading' } }), saved(3), READ_ONLY)).toEqual(
      readOnlyHome,
    )
    expect(
      homeViewOf(feed({ load: { kind: 'failed', reason: 'failed' } }), saved(3), READ_ONLY),
    ).toEqual(readOnlyHome)
  })

  it('저장한 것이 없어도 저장하는 법 대신 이 안내다 — 새로 저장할 수 없다', () => {
    expect(homeViewOf(feed({ round: null, cards: [] }), saved(0), READ_ONLY)).toEqual(readOnlyHome)
  })

  it('체험과 유료에는 안내가 없고 재발견이 보인다', () => {
    for (const value of ['trial', 'paid'] as const) {
      expect(homeViewOf(feed(), saved(3), { value, settled: true })).toMatchObject({
        readOnly: false,
        resurfacing: 'shown',
      })
    }
  })

  it('요금제를 아직 모르면 재발견의 뼈대만 둔다 — 카드가 보였다가 안내로 바뀌지 않게', () => {
    expect(homeViewOf(feed(), saved(3), UNKNOWN)).toEqual({
      readOnly: false,
      resurfacing: 'pending',
      first: false,
      showRecent: false,
    })
    // 저장한 것이 없어도 요금제를 알기 전에는 저장하는 법을 권하지 않는다.
    expect(homeViewOf(feed({ round: null, cards: [] }), saved(0), UNKNOWN).first).toBe(false)
  })

  it('요금제를 받지 못했으면 전처럼 재발견을 보인다', () => {
    expect(homeViewOf(feed(), saved(3), UNANSWERED)).toEqual(shown(false, false))
    expect(homeViewOf(feed({ cards: [] }), saved(3), UNANSWERED)).toEqual(shown(false, true))
  })
})
