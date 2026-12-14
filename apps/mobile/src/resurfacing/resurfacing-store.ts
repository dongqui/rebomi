import { ApiError, type ApiClient } from '@rebomi/api-client'
import { ERROR_CODES, type ResurfacingCard, type ResurfacingFeed } from '@rebomi/api-contract'
import { failReasonOf, isReadOnlyRefusal, type FailReason } from '../library/labels'
import type { Strings } from '../strings'

export type ResurfacingClient = Pick<
  ApiClient,
  'getResurfacingFeed' | 'actOnResurfacingCard' | 'undoResurfacingCard' | 'restoreContent'
>

/** 피드를 받았는지. 받지 못한 것과 회차가 없는 것을 구분한다. */
export type FeedLoad =
  { kind: 'loading' } | { kind: 'ready' } | { kind: 'failed'; reason: FailReason }

/** 이번에 한 일. 마친 화면이 조용히 돌려준다. 넘긴 것은 세지 않는다. */
export type Tally = { opened: number; later: number; stopped: number; deleted: number }

/**
 * 카드에서 한 일의 결과로 잠깐 보이는 알림.
 *
 * `later`·`stopped`·`trashed` 는 되돌릴 수 있다 (Issue #208) — 어느 카드의 알림인지 함께 쥔다.
 * `refused` 는 읽기 전용 계정이라 서버가 "나중에 다시 보기"·"재노출 중단"을 거부한 것이다
 * (403 `PAID_PLAN_REQUIRED`, billing.md BILL-7) — 다시 시도해도 되지 않으므로 이유를 알린다.
 * 되돌리지 못한 것은 셋이다: `undoRoundPassed`(지나간 회차의 카드), `undoCardFailed`(휴지통에서
 * 되살렸지만 카드는 되돌리지 못함), `undoFailed`(그 밖). 실패 알림에는 "되돌리기"가 다시 붙지 않는다.
 */
export type ResurfacingNotice =
  | { kind: 'later' | 'stopped' | 'trashed'; contentId: string }
  | {
      kind:
        | 'actionFailed'
        | 'refused'
        | 'deleteFailed'
        | 'undoFailed'
        | 'undoRoundPassed'
        | 'undoCardFailed'
    }

/** "되돌리기"가 붙는 알림인가. */
export function isUndoable(
  notice: ResurfacingNotice,
): notice is Extract<ResurfacingNotice, { contentId: string }> {
  return notice.kind === 'later' || notice.kind === 'stopped' || notice.kind === 'trashed'
}

/** 알림에 보일 말. */
export function noticeText(notice: ResurfacingNotice, strings: Strings): string {
  const t = strings.resurfacing
  switch (notice.kind) {
    case 'later':
      return t.msgLater
    case 'stopped':
      return t.msgStop
    case 'trashed':
      return strings.search.trashed
    case 'actionFailed':
      return t.actionFailed
    case 'refused':
      return strings.readOnly.change
    case 'deleteFailed':
      return strings.search.deleteFailed
    case 'undoFailed':
      return strings.search.undoFailed
    case 'undoRoundPassed':
      return t.undoRoundPassed
    case 'undoCardFailed':
      return t.undoCardFailed
  }
}

export type ResurfacingState = {
  load: FeedLoad
  /** 가장 최근 회차. 만들어진 적이 없으면 null이다. */
  round: ResurfacingFeed['round']
  /** 아직 처리하지 않은 카드. 넘긴 카드도 여기 남아 있다. */
  cards: ResurfacingCard[]
  /** 지금 맨 위에 있는 카드의 자리. `cards.length` 면 끝까지 본 것이다. */
  index: number
  tally: Tally
  /** 이번에 원문을 연 콘텐츠 ("방금 열어 봄"). */
  opened: ReadonlySet<string>
  notice: ResurfacingNotice | null
}

export type ResurfacingStore = {
  getState(): ResurfacingState
  subscribe(listener: () => void): () => void
  /** 피드를 받기 시작한다. 여러 번 불러도 한 번만 한다. */
  start(): void
  /** 피드를 받지 못했을 때 다시 받는다. */
  retry(): void
  /**
   * 피드를 다시 받는다 — 새 회차가 생겼으면 이때 들어온다. 보던 것을 비우지 않고, 받지
   * 못해도 알리지 않는다. 같은 회차면 어디까지 넘겼는지를 지킨다.
   */
  refresh(): Promise<void>
  /** 넘기기 — 아무것도 바꾸지 않고 다음 카드로 간다. */
  skip(): void
  /** 이전 카드로 돌아간다. 넘긴 카드만 돌아갈 수 있다 — 처리한 카드는 없다. */
  back(): void
  /** 넘긴 카드를 처음부터 다시 본다. */
  restart(): void
  /** 원문을 열었다고 알린다. 여는 것은 화면이 한다. */
  open(card: ResurfacingCard): void
  /** 자세히 보기를 열었다고 알린다. */
  view(card: ResurfacingCard): void
  later(card: ResurfacingCard): Promise<void>
  stop(card: ResurfacingCard): Promise<void>
  /** 휴지통으로 보낸다. 확인은 부르는 쪽이 받는다. */
  trash(card: ResurfacingCard): Promise<void>
  /**
   * 떠 있는 알림의 처리를 되돌린다 ("나중에"·"재노출 중단"·삭제). 카드가 회차의 제자리로
   * 돌아오고 화면도 그 카드로 간다. 삭제는 콘텐츠를 휴지통에서 되살린 다음 카드를 되돌린다.
   * 되돌리지 못하면 카드는 처리된 채로 두고 이유를 알린다.
   */
  undo(): Promise<void>
  dismissNotice(): void
  /** 다른 화면(검색)에서 휴지통으로 보낸 콘텐츠의 카드를 뺀다. 서버에는 묻지 않는다. */
  forget(contentId: string): void
}

type Options = {
  client: ResurfacingClient
  /** 휴지통으로 보냈다 — 다른 목록(홈의 최근 저장)에서도 빼야 한다. */
  onTrashed?(id: string): void
  /** 되살렸다 — 어디에 있었는지는 서버가 안다. */
  onRestored?(): void
}

const NO_TALLY: Tally = { opened: 0, later: 0, stopped: 0, deleted: 0 }

/**
 * 되돌린 카드가 들어갈 자리 — 회차의 순서(`order`)에서 그 카드 뒤에 오는 첫 카드의 앞이다.
 * 그 사이에 다른 카드가 빠졌어도 회차 안의 순서가 지켜진다. 순서를 모르는 카드는 맨 뒤에 둔다.
 */
function placeInRound(cards: ResurfacingCard[], contentId: string, order: string[]): number {
  const rank = order.indexOf(contentId)
  if (rank === -1) return cards.length
  const at = cards.findIndex((item) => order.indexOf(item.content.id) > rank)
  return at === -1 ? cards.length : at
}

/**
 * 홈의 "오늘의 재발견" (resurfacing.md RES-4~5). 화면과 무관한 상태 기계다 — React Native
 * 없이 테스트한다. 웹의 `useResurfacing` 과 같은 규칙이다.
 *
 * 카드를 처리하면(나중에 다시 보기·재노출 중단·삭제하기) 먼저 화면에서 빼고 서버에 알린다.
 * 서버가 받지 못하면 카드를 제자리에 되돌린다 — 처리하지 못한 것을 처리한 것처럼 두지 않는다.
 *
 * 처리한 뒤의 알림에는 "되돌리기"가 있다 (Issue #208). 서버에서 처리를 되돌리고
 * (`undoResurfacingCard`) 카드를 회차의 제자리에 다시 보인다. 삭제는 콘텐츠를 휴지통에서
 * 되살린 다음에 카드를 되돌린다. 되돌리지 못하면 카드는 처리된 채로 두고 이유를 알린다.
 */
export function createResurfacingStore({
  client,
  onTrashed,
  onRestored,
}: Options): ResurfacingStore {
  let state: ResurfacingState = {
    load: { kind: 'loading' },
    round: null,
    cards: [],
    index: 0,
    tally: NO_TALLY,
    opened: new Set(),
    notice: null,
  }
  let started = false
  /** 받은 회차의 카드 순서. 처리한 카드를 되돌릴 때 제자리를 찾는다. */
  let order: string[] = []
  /** 피드를 새로 받을 때마다 오른다. 그 전에 보낸 요청의 응답은 버린다. */
  let generation = 0
  const listeners = new Set<() => void>()

  const set = (patch: Partial<ResurfacingState>) => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }

  const clampIndex = (index: number, cards: ResurfacingCard[]) =>
    Math.max(0, Math.min(index, cards.length))

  async function loadFirst(): Promise<void> {
    const mine = ++generation
    try {
      const feed = await client.getResurfacingFeed()
      if (mine !== generation) return
      order = feed.cards.map((item) => item.content.id)
      set({ load: { kind: 'ready' }, round: feed.round, cards: feed.cards, index: 0 })
    } catch (error) {
      if (mine !== generation) return
      set({ load: { kind: 'failed', reason: failReasonOf(error) } })
    }
  }

  /**
   * 카드를 화면에서 빼고 서버에 알린다. 실패하면 제자리에 되돌린다.
   *
   * 목록 보기에서는 지금 보던 카드보다 앞의 카드도 처리한다 (Issue #210, 웹의 #209와 같다).
   * 그때는 자리를 하나 당겨, 하나씩 보기로 돌아가도 보던 카드가 그대로 맨 위에 있게 한다.
   */
  async function handle(
    card: ResurfacingCard,
    action: 'snooze' | 'stop' | 'trash',
    onDone: () => void,
  ): Promise<void> {
    const { id } = card.content
    const position = state.cards.findIndex((item) => item.content.id === id)
    if (position === -1) return
    const ahead = position < state.index
    const remaining = state.cards.filter((item) => item.content.id !== id)
    set({ cards: remaining, index: clampIndex(state.index - (ahead ? 1 : 0), remaining) })

    try {
      await client.actOnResurfacingCard(id, action)
    } catch (error) {
      if (!state.cards.some((item) => item.content.id === id)) {
        const at = Math.min(position, state.cards.length)
        // 삭제는 읽기 전용 계정도 할 수 있다 — 거부의 이유는 나머지 둘에만 알린다.
        const kind =
          action === 'trash'
            ? 'deleteFailed'
            : isReadOnlyRefusal(error)
              ? 'refused'
              : 'actionFailed'
        const cards = [...state.cards.slice(0, at), card, ...state.cards.slice(at)]
        set({
          cards,
          // 당겼던 자리를 다시 민다.
          index: clampIndex(state.index + (ahead ? 1 : 0), cards),
          notice: { kind },
        })
      }
      return
    }
    onDone()
  }

  /**
   * 서버에서 카드 처리를 되돌리고, 돌려받은 카드를 회차의 제자리에 넣어 그 카드를 맨 위에
   * 보인다 — 마친 화면이 떠 있었으면 카드로 돌아온다. 되돌리지 못하면 던진다.
   */
  async function putBack(contentId: string): Promise<void> {
    const roundId = state.round?.id
    const card = await client.undoResurfacingCard(contentId)
    // 그 사이 새 회차를 받았으면 이 카드는 지금 보는 회차의 것이 아니다.
    if (state.round?.id !== roundId) return
    // 그 사이 피드를 다시 받아 이미 와 있을 수도 있다. 어느 쪽이든 그 카드의 자리로 간다.
    const shown = state.cards.findIndex((item) => item.content.id === contentId)
    if (shown !== -1) {
      set({ index: shown })
      return
    }
    const at = placeInRound(state.cards, contentId, order)
    set({ cards: [...state.cards.slice(0, at), card, ...state.cards.slice(at)], index: at })
  }

  /** 되돌린 만큼 마친 화면의 개수도 줄인다. */
  const uncount = (counted: 'later' | 'stopped' | 'deleted') =>
    set({ tally: { ...state.tally, [counted]: Math.max(state.tally[counted] - 1, 0) } })

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    start() {
      if (started) return
      started = true
      void loadFirst()
    },
    retry() {
      set({ load: { kind: 'loading' } })
      void loadFirst()
    },
    async refresh() {
      if (state.load.kind === 'loading') return
      if (state.load.kind === 'failed') {
        set({ load: { kind: 'loading' } })
        return loadFirst()
      }
      const mine = ++generation
      try {
        const feed = await client.getResurfacingFeed()
        if (mine !== generation) return
        const sameRound = feed.round?.id === state.round?.id
        // 같은 회차를 다시 받으면 처리한 카드가 빠져 있다 — 아는 순서를 잃지 않게 새 카드만 더한다.
        order = sameRound
          ? [
              ...order,
              ...feed.cards.map((item) => item.content.id).filter((id) => !order.includes(id)),
            ]
          : feed.cards.map((item) => item.content.id)
        set({
          round: feed.round,
          cards: feed.cards,
          index: sameRound ? clampIndex(state.index, feed.cards) : 0,
          // 새 회차면 이번에 한 일도 새로 센다.
          ...(sameRound ? {} : { tally: NO_TALLY, opened: new Set<string>() }),
        })
      } catch {
        // 보던 것을 그대로 둔다.
      }
    },
    skip() {
      set({ index: clampIndex(state.index + 1, state.cards) })
    },
    back() {
      set({ index: clampIndex(state.index - 1, state.cards) })
    },
    restart() {
      set({ index: 0 })
    },
    open({ content }) {
      if (!state.opened.has(content.id)) {
        set({
          opened: new Set(state.opened).add(content.id),
          tally: { ...state.tally, opened: state.tally.opened + 1 },
        })
      }
      // 확인을 남기는 기록이다. 실패해도 원문은 열리고, 사용자에게 알리지 않는다.
      client.actOnResurfacingCard(content.id, 'open').catch(() => {})
    },
    view({ content }) {
      client.actOnResurfacingCard(content.id, 'view').catch(() => {})
    },
    later(card) {
      return handle(card, 'snooze', () =>
        set({
          tally: { ...state.tally, later: state.tally.later + 1 },
          notice: { kind: 'later', contentId: card.content.id },
        }),
      )
    },
    stop(card) {
      return handle(card, 'stop', () =>
        set({
          tally: { ...state.tally, stopped: state.tally.stopped + 1 },
          notice: { kind: 'stopped', contentId: card.content.id },
        }),
      )
    },
    trash(card) {
      return handle(card, 'trash', () => {
        onTrashed?.(card.content.id)
        set({
          tally: { ...state.tally, deleted: state.tally.deleted + 1 },
          notice: { kind: 'trashed', contentId: card.content.id },
        })
      })
    },
    async undo() {
      const target = state.notice
      if (target === null || !isUndoable(target)) return
      // 누르면 알림이 닫힌다 — 두 번 눌러도 한 번만 되돌린다.
      set({ notice: null })
      const { contentId } = target

      if (target.kind === 'trashed') {
        // 콘텐츠를 휴지통에서 되살린 다음에 카드를 되돌린다 — 휴지통에 있는 콘텐츠의 카드는
        // 서버가 되돌려 주지 않는다 (409 `RESURFACING_CARD_IN_TRASH`).
        try {
          await client.restoreContent(contentId)
        } catch {
          set({ notice: { kind: 'undoFailed' } })
          return
        }
        onRestored?.()
        uncount('deleted')
        try {
          await putBack(contentId)
        } catch {
          // 콘텐츠는 되살린 채로 둔다. 이때는 지나간 회차인지 가리지 않는다.
          set({ notice: { kind: 'undoCardFailed' } })
        }
        return
      }

      try {
        await putBack(contentId)
      } catch (error) {
        // 카드는 처리된 채로 둔다. 지나간 회차라 되돌릴 수 없는 것은 그 이유를 알린다.
        const roundPassed =
          error instanceof ApiError && error.code === ERROR_CODES.RESURFACING_ROUND_PASSED
        set({ notice: { kind: roundPassed ? 'undoRoundPassed' : 'undoFailed' } })
        return
      }
      uncount(target.kind === 'later' ? 'later' : 'stopped')
    },
    dismissNotice() {
      if (state.notice !== null) set({ notice: null })
    },
    forget(contentId) {
      const position = state.cards.findIndex((item) => item.content.id === contentId)
      if (position === -1) return
      const remaining = state.cards.filter((item) => item.content.id !== contentId)
      // 보던 카드보다 앞의 카드가 빠지면 자리를 하나 당긴다 — 보던 카드가 그대로다.
      const index = state.index - (position < state.index ? 1 : 0)
      set({ cards: remaining, index: clampIndex(index, remaining) })
    },
  }
}
