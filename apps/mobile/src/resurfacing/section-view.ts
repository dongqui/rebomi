import type { ResurfacingCard } from '@rebomi/api-contract'
import { formatSavedAgo, summaryViewOf } from '../library/labels'
import type { Strings } from '../strings'
import type { ResurfacingState } from './resurfacing-store'
import type { ResurfacingView } from './view-store'

/** "오늘의 재발견" 구역이 무엇을 보일지. */
export type SectionView = {
  /**
   * - `loading`: 피드를 받는 중이거나 고른 보기를 아직 모른다 — 뼈대.
   * - `failed`: 피드를 받지 못했다.
   * - `none`: 회차가 없다.
   * - `deck`: 카드를 하나씩 넘긴다.
   * - `list`: 남은 카드를 모두 줄로 보인다.
   * - `done`: 마친 화면.
   */
  body: 'loading' | 'failed' | 'none' | 'deck' | 'list' | 'done'
  /** 보기를 바꾸는 버튼이 바꿀 보기. 버튼이 없으면 null이다. */
  toggleTo: ResurfacingView | null
  /** 머리의 "몇 번째" 표시. 하나씩 넘기는 동안에만 있다. */
  position: boolean
  /** 제목 아래의 "저장해 두고 잊고 있던 콘텐츠예요." (디자인의 `showSub`). */
  sub: boolean
}

/**
 * 구역의 구성 (RES-10, 디자인 공용 kit의 `showToggle`·`showPos`·`showSub`). 웹의
 * `ResurfacingSection` 과 같은 규칙이다.
 *
 * - 보기를 바꾸는 버튼은 회차에 처리하지 않은 카드가 하나라도 있을 때만 있다. 끝까지 넘겨 마친
 *   화면이 떠 있어도 넘긴 카드가 남아 있으면 있다.
 * - 목록은 넘긴 카드도 보인다 — 카드가 하나라도 남아 있으면 마친 화면이 아니다. 모두 처리하면
 *   하나씩 보기와 같은 마친 화면이다.
 *
 * `view` 가 null이면 기기에 남겨 둔 보기를 아직 읽지 못한 것이다.
 */
export function sectionViewOf(
  state: Pick<ResurfacingState, 'load' | 'round' | 'cards' | 'index'>,
  view: ResurfacingView | null,
): SectionView {
  const { load, round, cards, index } = state
  const plain = { toggleTo: null, position: false, sub: false }
  if (load.kind === 'failed') return { body: 'failed', ...plain }
  if (load.kind === 'loading' || view === null) return { body: 'loading', ...plain }
  if (round === null) return { body: 'none', ...plain }

  const list = view === 'list'
  const showsCards = list ? cards.length > 0 : index < cards.length
  return {
    body: !showsCards ? 'done' : list ? 'list' : 'deck',
    toggleTo: cards.length === 0 ? null : list ? 'deck' : 'list',
    position: showsCards && !list,
    sub: list,
  }
}

/** 보기를 바꾸는 버튼의 이름 — 누르면 바뀔 보기다 (디자인의 `viewLabel`). */
export function toggleLabelOf(to: ResurfacingView, strings: Strings): string {
  return to === 'list' ? strings.resurfacing.listView : strings.resurfacing.oneView
}

/** 목록의 한 줄에 보일 것. */
export type ListRowView = {
  title: string
  /** 출처 · 저장일 · 본문 상태, 그리고 원문을 열었으면 그 표시. */
  facts: string[]
  /** 요약 위의 이름표: 원문이 사라졌다는 표시, 페이지 설명. */
  labels: string[]
  /** 요약 자리의 글. `muted` 면 요약이 없다는 안내다. */
  summary: { text: string; muted: boolean }
  /** 원문이 사라졌다 — "원문 보기"와 "나중에"가 없다. */
  dead: boolean
}

/**
 * 목록의 한 줄 (디자인 RebomiMobile의 목록 시안, 공용 kit의 text 레이아웃). 웹의 `ListRow` 와
 * 같은 규칙이다.
 *
 * 요약 위에는 "AI 요약" 이름표를 단다. 원문이 사라진 줄은 요약 위에 카드와 같은 이름표를 달고(요약이 없으면 "원문 페이지가
 * 사라졌어요"), 원문을 연 줄은 정보 줄 끝에 "방금 열어 봄"(전에 열었으면 "열어 봄")을 단다.
 */
export function listRowOf(
  card: ResurfacingCard,
  justOpened: boolean,
  now: Date,
  strings: Strings,
): ListRowView {
  const t = strings.resurfacing
  const { content } = card
  const dead = content.linkState === 'dead'
  const view = summaryViewOf(content)

  const facts = [
    content.domain,
    formatSavedAgo(content.savedAt, now, strings),
    strings.extraction[content.extractionLevel],
  ]
  const openedLabel = justOpened ? t.justOpened : card.openedAt !== null ? t.opened : null
  if (openedLabel !== null) facts.push(openedLabel)

  const labels: string[] = []
  if (dead) labels.push(view.kind === 'summary' ? t.labelDead : t.dGone)
  if (view.kind === 'description') labels.push(strings.summary.pageDescription)
  // 사라진 원문의 요약은 위의 이름표가 이미 AI 요약임을 밝힌다.
  if (view.kind === 'summary' && !dead) labels.push(strings.summary.aiSummary)

  return {
    title: content.title ?? content.url,
    facts,
    labels,
    summary:
      view.kind === 'summary' || view.kind === 'description'
        ? { text: view.text, muted: false }
        : { text: strings.summary[view.kind], muted: true },
    dead,
  }
}
