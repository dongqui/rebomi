import type { KnownPlan } from '../billing/known-plan'
import type { ResurfacingState } from '../resurfacing/resurfacing-store'
import { sectionViewOf } from '../resurfacing/section-view'
import type { ResurfacingView } from '../resurfacing/view-store'
import type { RecentState } from './recent-store'

/** 홈이 무엇을 보일지. */
export type HomeView = {
  /**
   * 읽기 전용 계정이다 (체험이나 구독이 끝남, billing.md BILL-7). "오늘의 재발견" 자리에 이유와
   * "구독하기"가 달린 안내를 보인다.
   */
  readOnly: boolean
  /**
   * "오늘의 재발견" 구역.
   * - `shown`: 피드가 정하는 대로 보인다.
   * - `pending`: 요금제를 아직 모른다 — 카드를 보이지 않고 뼈대만 둔다.
   * - `hidden`: 읽기 전용 계정에는 이 구역이 없다.
   */
  resurfacing: 'shown' | 'pending' | 'hidden'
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
 * 목록으로 보는 동안(RES-10)에는 디자인대로 목록 아래에 최근 저장이 온다. 고른 보기를 아직
 * 모르면(`view` 가 null) 피드를 받는 중과 같다.
 *
 * 읽기 전용 계정에게는 "오늘의 재발견"을 통째로 감추고 안내와 최근 저장을 보인다 (디자인의
 * `isReadOnly`·`showRes`). 저장한 것이 없어도 저장하는 법 대신 이 안내다 — 새로 저장할 수 없다.
 * 요금제를 아직 모르는 동안(`settled` 가 false)에는 재발견의 뼈대만 둔다 — 카드가 보였다가
 * 읽기 전용 안내로 바뀌지 않게 한다. 요금제를 받지 못했으면 전처럼 재발견을 보인다.
 */
export function homeViewOf(
  feed: Pick<ResurfacingState, 'load' | 'round' | 'cards' | 'index'>,
  recent: Pick<RecentState, 'load' | 'items'>,
  plan: KnownPlan,
  view: ResurfacingView | null = 'deck',
): HomeView {
  if (plan.value === 'read_only') {
    return { readOnly: true, resurfacing: 'hidden', first: false, showRecent: true }
  }
  if (!plan.settled) {
    return { readOnly: false, resurfacing: 'pending', first: false, showRecent: false }
  }
  const first = recent.load.kind === 'ready' && recent.items.length === 0
  const section = sectionViewOf(feed, view).body
  return {
    readOnly: false,
    resurfacing: 'shown',
    first,
    showRecent: !first && section !== 'deck' && section !== 'loading',
  }
}
