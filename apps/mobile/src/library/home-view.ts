import type { ResurfacingState } from '../resurfacing/resurfacing-store'
import type { RecentState } from './recent-store'

/** 홈이 "오늘의 재발견" 아래에 무엇을 보일지. */
export type HomeView = {
  /**
   * 저장한 콘텐츠가 하나도 없다 (디자인의 `first`). "오늘의 재발견" 자리에 저장하는 법을
   * 알리는 카드 하나만 보이고, 최근 저장은 없다.
   */
  first: boolean
  /** 최근 저장(제목과 목록)을 보인다. */
  showRecent: boolean
}

/**
 * 홈의 구성 (디자인 RebomiMobile의 홈).
 *
 * 오늘의 카드를 넘겨 보는 동안에는 최근 저장을 보이지 않는다 — 카드 한 장에 집중한다.
 * 끝까지 봤거나, 다시 만나볼 것이 없거나, 피드를 받지 못했으면 그 아래에 최근 저장이 온다.
 * 피드를 받는 동안에도 보이지 않는다 — 보였다가 카드가 오면 사라지는 일이 없게 한다.
 */
export function homeViewOf(
  feed: Pick<ResurfacingState, 'load' | 'round' | 'cards' | 'index'>,
  recent: Pick<RecentState, 'load' | 'items'>,
): HomeView {
  const first = recent.load.kind === 'ready' && recent.items.length === 0
  const inDeck = feed.load.kind === 'ready' && feed.round !== null && feed.index < feed.cards.length
  return { first, showRecent: !first && !inDeck && feed.load.kind !== 'loading' }
}
