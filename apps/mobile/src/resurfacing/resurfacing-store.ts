import type { ApiClient } from '@rebomi/api-client'
import type { ResurfacingCard, ResurfacingFeed } from '@rebomi/api-contract'
import { failReasonOf, isReadOnlyRefusal, type FailReason } from '../library/labels'
import type { Strings } from '../strings'

export type ResurfacingClient = Pick<
  ApiClient,
  'getResurfacingFeed' | 'actOnResurfacingCard' | 'restoreContent'
>

/** 피드를 받았는지. 받지 못한 것과 회차가 없는 것을 구분한다. */
export type FeedLoad =
  { kind: 'loading' } | { kind: 'ready' } | { kind: 'failed'; reason: FailReason }

/** 이번에 한 일. 마친 화면이 조용히 돌려준다. 넘긴 것은 세지 않는다. */
export type Tally = { opened: number; later: number; stopped: number; deleted: number }

/**
 * 카드에서 한 일의 결과로 잠깐 보이는 알림. `trashed` 는 되돌릴 수 있다. `refused` 는 읽기 전용
 * 계정이라 서버가 "나중에 다시 보기"·"재노출 중단"을 거부한 것이다 (403 `PAID_PLAN_REQUIRED`,
 * billing.md BILL-7) — 다시 시도해도 되지 않으므로 이유를 알린다.
 */
export type ResurfacingNotice = {
  kind:
    | 'later'
    | 'stopped'
    | 'trashed'
    | 'restored'
    | 'actionFailed'
    | 'refused'
    | 'deleteFailed'
    | 'undoFailed'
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
    case 'restored':
      return t.restored
    case 'actionFailed':
      return t.actionFailed
    case 'refused':
      return strings.readOnly.change
    case 'deleteFailed':
      return strings.search.deleteFailed
    case 'undoFailed':
      return strings.search.undoFailed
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
  /** 방금 휴지통으로 보낸 것을 되살린다. 카드는 돌아오지 않는다. */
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
 * 홈의 "오늘의 재발견" (resurfacing.md RES-4~5). 화면과 무관한 상태 기계다 — React Native
 * 없이 테스트한다. 웹의 `useResurfacing` 과 같은 규칙이다.
 *
 * 카드를 처리하면(나중에 다시 보기·재노출 중단·삭제하기) 먼저 화면에서 빼고 서버에 알린다.
 * 서버가 받지 못하면 카드를 제자리에 되돌린다 — 처리하지 못한 것을 처리한 것처럼 두지 않는다.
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
  /** 마지막으로 휴지통에 보낸 것. 되돌리기의 대상이다. */
  let lastTrashed: string | null = null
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
      set({ load: { kind: 'ready' }, round: feed.round, cards: feed.cards, index: 0 })
    } catch (error) {
      if (mine !== generation) return
      set({ load: { kind: 'failed', reason: failReasonOf(error) } })
    }
  }

  /** 카드를 화면에서 빼고 서버에 알린다. 실패하면 제자리에 되돌린다. */
  async function handle(
    card: ResurfacingCard,
    action: 'snooze' | 'stop' | 'trash',
    onDone: () => void,
  ): Promise<void> {
    const { id } = card.content
    const position = state.cards.findIndex((item) => item.content.id === id)
    if (position === -1) return
    const remaining = state.cards.filter((item) => item.content.id !== id)
    set({ cards: remaining, index: clampIndex(state.index, remaining) })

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
        set({
          cards: [...state.cards.slice(0, at), card, ...state.cards.slice(at)],
          notice: { kind },
        })
      }
      return
    }
    onDone()
  }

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
        set({ tally: { ...state.tally, later: state.tally.later + 1 }, notice: { kind: 'later' } }),
      )
    },
    stop(card) {
      return handle(card, 'stop', () =>
        set({
          tally: { ...state.tally, stopped: state.tally.stopped + 1 },
          notice: { kind: 'stopped' },
        }),
      )
    },
    trash(card) {
      return handle(card, 'trash', () => {
        lastTrashed = card.content.id
        onTrashed?.(card.content.id)
        set({
          tally: { ...state.tally, deleted: state.tally.deleted + 1 },
          notice: { kind: 'trashed' },
        })
      })
    },
    async undo() {
      const id = lastTrashed
      if (id === null) return
      // 두 번 눌러도 한 번만 되살린다.
      lastTrashed = null
      try {
        await client.restoreContent(id)
      } catch {
        lastTrashed = id
        set({ notice: { kind: 'undoFailed' } })
        return
      }
      // 콘텐츠는 휴지통에서 나오지만 카드는 돌아오지 않는다 — 서버가 이미 처리한 카드로
      // 적었다. 최근 저장에서 다시 볼 수 있다고 알린다.
      onRestored?.()
      set({ notice: { kind: 'restored' } })
    },
    dismissNotice() {
      if (state.notice !== null) set({ notice: null })
    },
    forget(contentId) {
      if (!state.cards.some((item) => item.content.id === contentId)) return
      const remaining = state.cards.filter((item) => item.content.id !== contentId)
      set({ cards: remaining, index: clampIndex(state.index, remaining) })
    },
  }
}
