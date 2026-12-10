import { ApiError, type ApiClient } from '@rebomi/api-client'
import { ERROR_CODES, type SearchResult } from '@rebomi/api-contract'
import { failReasonOf, type FailReason } from '../library/labels'

export type SearchClient = Pick<
  ApiClient,
  'searchContents' | 'trashContent' | 'restoreContent' | 'recordEvent' | 'requestLinkCheck'
>

/** 검색하지 못한 이유. `invalid` 는 서버가 검색어를 받지 않은 것이라 다시 보내도 같다. */
export type SearchFailure = 'invalid' | 'unreachable'

/** 화면이 그릴 상태. 결과가 없는 것과 받지 못한 것을 구분한다. */
export type SearchView =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'empty' }
  | { kind: 'failed'; reason: SearchFailure }
  | { kind: 'results'; items: SearchResult[] }

/** 삭제의 결과로 잠깐 보이는 알림. `trashed` 는 되돌릴 수 있다. */
export type SearchNotice = { kind: 'trashed' } | { kind: 'deleteFailed' } | { kind: 'undoFailed' }

export type SearchState = {
  /** 지금 찾고 있는 검색어. 입력 전이면 빈 문자열. */
  query: string
  view: SearchView
  hasMore: boolean
  loadingMore: boolean
  /** 다음 쪽을 받지 못한 이유. 받은 결과는 그대로 둔다. */
  moreError: FailReason | null
  notice: SearchNotice | null
}

export type SearchStore = {
  getState(): SearchState
  subscribe(listener: () => void): () => void
  /** 검색어를 정해 찾는다. 앞뒤 공백을 떼고, 비어 있으면 입력 전으로 돌아간다. */
  submit(query: string): void
  /** 같은 검색어로 다시 찾는다. */
  retry(): void
  loadMore(): Promise<void>
  /** 휴지통으로 보낸다. 확인은 부르는 쪽이 받는다. */
  trash(result: SearchResult): Promise<void>
  /** 방금 휴지통으로 보낸 것을 되돌린다. */
  undo(): Promise<void>
  dismissNotice(): void
  /**
   * 결과에서 원문을 열었다고 알린다. `position` 은 보이는 목록에서의 순위(1부터)다. 링크가 끊긴
   * 것으로 알고 있던 콘텐츠면 다시 확인해 달라고도 한다 — 사용자가 열어 본다는 것은 살아났을
   * 수 있다는 신호다.
   */
  opened(result: SearchResult, position: number): void
}

type Options = {
  client: SearchClient
  /** 휴지통으로 보냈다 — 다른 목록(홈의 최근 저장)에서도 빼야 한다. */
  onTrashed?(id: string): void
  /** 되돌렸다 — 어디에 있었는지는 서버가 안다. */
  onRestored?(): void
}

const failureOf = (error: unknown): SearchFailure =>
  error instanceof ApiError && error.code === ERROR_CODES.VALIDATION_FAILED
    ? 'invalid'
    : 'unreachable'

/**
 * 검색어, 그 결과, 결과에서의 삭제 (search.md SRCH-4~6, library.md LIB-4). 화면과 무관한
 * 상태 기계다 — React Native 없이 테스트한다. 웹의 `SearchProvider` 와 같은 규칙이다.
 */
export function createSearchStore({ client, onTrashed, onRestored }: Options): SearchStore {
  let state: SearchState = {
    query: '',
    view: { kind: 'idle' },
    hasMore: false,
    loadingMore: false,
    moreError: null,
    notice: null,
  }
  /** 서버가 준 결과 전부. 휴지통으로 보낸 것도 되돌릴 때 제자리에 오도록 빼지 않는다. */
  let found: SearchResult[] = []
  let trashed = new Set<string>()
  let nextCursor: string | null = null
  /** 마지막으로 휴지통에 보낸 것. 되돌리기의 대상이다. */
  let lastTrashed: string | null = null
  /** 검색을 새로 시작할 때마다 오른다. 그 전에 보낸 요청의 응답은 버린다. */
  let generation = 0
  const listeners = new Set<() => void>()

  const set = (patch: Partial<SearchState>) => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }

  const results = (): SearchView => ({
    kind: 'results',
    items: found.filter((item) => !trashed.has(item.content.id)),
  })

  async function run(query: string): Promise<void> {
    const mine = ++generation
    found = []
    trashed = new Set()
    nextCursor = null
    lastTrashed = null
    set({
      query,
      view: { kind: 'loading' },
      hasMore: false,
      loadingMore: false,
      moreError: null,
      notice: null,
    })
    try {
      const page = await client.searchContents({ query })
      if (mine !== generation) return
      found = page.items
      nextCursor = page.nextCursor
      set({
        view: page.items.length === 0 ? { kind: 'empty' } : results(),
        hasMore: page.nextCursor !== null,
      })
    } catch (error) {
      if (mine !== generation) return
      set({ view: { kind: 'failed', reason: failureOf(error) } })
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    submit(raw) {
      const query = raw.trim()
      if (query !== '') {
        void run(query)
        return
      }
      generation += 1
      found = []
      trashed = new Set()
      nextCursor = null
      lastTrashed = null
      set({
        query: '',
        view: { kind: 'idle' },
        hasMore: false,
        loadingMore: false,
        moreError: null,
        notice: null,
      })
    },
    retry() {
      if (state.query !== '') void run(state.query)
    },
    async loadMore() {
      if (state.view.kind !== 'results' || nextCursor === null || state.loadingMore) return
      const mine = generation
      set({ loadingMore: true, moreError: null })
      try {
        const page = await client.searchContents({ query: state.query, cursor: nextCursor })
        if (mine !== generation) return
        nextCursor = page.nextCursor
        // 같은 항목이 두 번 그려지지 않게 이미 있는 것은 건너뛴다.
        const known = new Set(found.map((item) => item.content.id))
        found = [...found, ...page.items.filter((item) => !known.has(item.content.id))]
        set({ view: results(), hasMore: page.nextCursor !== null, loadingMore: false })
      } catch (error) {
        if (mine !== generation) return
        set({ loadingMore: false, moreError: failReasonOf(error) })
      }
    },
    async trash({ content }) {
      const mine = generation
      try {
        await client.trashContent(content.id)
      } catch {
        if (mine === generation) set({ notice: { kind: 'deleteFailed' } })
        return
      }
      // 검색이 바뀌었어도 지운 것은 지운 것이다.
      onTrashed?.(content.id)
      if (mine !== generation) return
      trashed.add(content.id)
      lastTrashed = content.id
      set({ view: results(), notice: { kind: 'trashed' } })
    },
    async undo() {
      const id = lastTrashed
      if (id === null) return
      const mine = generation
      // 두 번 눌러도 한 번만 되돌린다.
      lastTrashed = null
      try {
        const restored = await client.restoreContent(id)
        onRestored?.()
        if (mine !== generation) return
        trashed.delete(id)
        found = found.map((item) =>
          item.content.id === id ? { ...item, content: restored } : item,
        )
        set({ view: results(), notice: null })
      } catch {
        if (mine !== generation) return
        lastTrashed = id
        set({ notice: { kind: 'undoFailed' } })
      }
    },
    dismissNotice() {
      if (state.notice !== null) set({ notice: null })
    },
    opened({ content }, position) {
      // 지표를 위한 기록이다. 실패해도 원문은 열리고, 사용자에게 알리지 않는다.
      client
        .recordEvent({ type: 'search_result_opened', contentId: content.id, position })
        .catch(() => {})
      // 끊긴 링크만 다시 확인한다. 결과는 다음에 받을 때 보이고, 실패해도 알리지 않는다.
      if (content.linkState === 'dead') client.requestLinkCheck(content.id).catch(() => {})
    },
  }
}
