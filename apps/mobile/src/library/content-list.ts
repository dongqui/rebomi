import { ApiError, type ApiClient } from '@rebomi/api-client'
import { ERROR_CODES, type Content, type ListContentsQuery } from '@rebomi/api-contract'
import { failReasonOf, type FailReason } from './labels'

export type ContentListClient = Pick<ApiClient, 'listContents' | 'getContent'>

/** 첫 쪽의 상태. 받지 못한 것과 비어 있는 것을 구분한다. */
export type LoadState =
  { kind: 'loading' } | { kind: 'ready' } | { kind: 'failed'; reason: FailReason }

export type ContentListState = {
  load: LoadState
  /** 저장일 최근순. */
  items: Content[]
  /** 다음 쪽이 남았는가. */
  hasMore: boolean
  loadingMore: boolean
  /** 다음 쪽을 받지 못한 이유. 받은 항목은 그대로 둔다. */
  moreError: FailReason | null
  /** 사용자가 당겨서 새로 받는 중. */
  refreshing: boolean
  /** 당겨서 새로 받지 못한 이유. 보던 목록은 그대로 둔다. */
  refreshError: FailReason | null
}

export type ContentList = {
  getState(): ContentListState
  subscribe(listener: () => void): () => void
  /** 첫 쪽을 받기 시작한다. 여러 번 불러도 한 번만 한다. */
  start(): void
  /** 첫 쪽을 받지 못했을 때 다시 받는다. */
  retry(): void
  /**
   * 첫 쪽을 다시 받아 목록을 바꾼다 — 다른 클라이언트에서 저장한 것이 이때 들어온다.
   * `silent` 는 앱이 앞으로 돌아왔을 때처럼 사용자가 시키지 않은 갱신이다: 진행 표시도,
   * 실패 알림도 없다.
   */
  refresh(options?: { silent?: boolean }): Promise<void>
  /** 다음 쪽을 이어 받는다. */
  loadMore(): Promise<void>
  /** 처리 중인 항목만 하나씩 다시 조회한다. 처리가 끝났는지는 서버가 알려 주지 않는다. */
  pollPending(): Promise<void>
  /**
   * 다른 곳에서 치운 항목을 목록에서 뺀다. 서버에는 묻지 않는다. 있던 자리를 돌려준다
   * (없었으면 -1).
   */
  remove(id: string): number
  /** 뺀 것을 그 자리에 다시 넣는다. 이미 있으면 그대로 둔다. */
  insert(content: Content, index: number): void
  /** 목록을 비운다 (휴지통 비우기). 다음 쪽도 없다. */
  clear(): void
}

export const isPending = (content: Content) => content.metadataStatus === 'pending'

type Options = {
  client: ContentListClient
  /** 어떤 콘텐츠의 목록인가 (휴지통 등). 커서는 목록이 붙인다. 없으면 보관함의 최근순이다. */
  query?: Omit<ListContentsQuery, 'cursor'>
}

/**
 * 커서로 이어 받는 콘텐츠 목록 (library.md LIB-1·LIB-3·LIB-4, capture.md CAP-7). 홈의 최근
 * 저장과 보관함·휴지통이 같은 것을 쓴다. 화면과 무관한 상태 기계다 — React Native 없이
 * 테스트한다.
 */
export function createContentList({ client, query = {} }: Options): ContentList {
  let state: ContentListState = {
    load: { kind: 'loading' },
    items: [],
    hasMore: false,
    loadingMore: false,
    moreError: null,
    refreshing: false,
    refreshError: null,
  }
  let nextCursor: string | null = null
  let started = false
  /** 첫 쪽을 새로 받을 때마다 오른다. 그 전에 보낸 요청의 응답은 버린다. */
  let generation = 0
  /** 응답을 기다리는 중인 항목. 느린 응답 위에 같은 요청을 쌓지 않는다. */
  const polling = new Set<string>()
  const listeners = new Set<() => void>()

  const set = (patch: Partial<ContentListState>) => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }

  async function loadFirst(): Promise<void> {
    const mine = ++generation
    try {
      const page = await client.listContents(query)
      if (mine !== generation) return
      nextCursor = page.nextCursor
      set({
        load: { kind: 'ready' },
        items: page.items,
        hasMore: page.nextCursor !== null,
        loadingMore: false,
        moreError: null,
      })
    } catch (error) {
      if (mine !== generation) return
      set({ load: { kind: 'failed', reason: failReasonOf(error) } })
    }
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
    async refresh({ silent = false } = {}) {
      // 첫 쪽을 아직 못 받았으면 그것부터다.
      if (state.load.kind === 'loading') return
      if (state.load.kind === 'failed') {
        set({ load: { kind: 'loading' } })
        return loadFirst()
      }
      if (state.refreshing) return

      const mine = ++generation
      set({ refreshing: !silent, refreshError: null })
      try {
        const page = await client.listContents(query)
        if (mine !== generation) return
        nextCursor = page.nextCursor
        set({
          items: page.items,
          hasMore: page.nextCursor !== null,
          loadingMore: false,
          moreError: null,
          refreshing: false,
        })
      } catch (error) {
        if (mine !== generation) return
        // 보던 목록을 비우지 않는다.
        set({ refreshing: false, refreshError: silent ? null : failReasonOf(error) })
      }
    },
    async loadMore() {
      if (state.load.kind !== 'ready' || nextCursor === null || state.loadingMore) return
      const mine = generation
      set({ loadingMore: true, moreError: null })
      try {
        const page = await client.listContents({ ...query, cursor: nextCursor })
        if (mine !== generation) return
        nextCursor = page.nextCursor
        // 같은 항목이 두 번 그려지지 않게 이미 있는 것은 건너뛴다.
        const known = new Set(state.items.map((item) => item.id))
        set({
          items: [...state.items, ...page.items.filter((item) => !known.has(item.id))],
          hasMore: page.nextCursor !== null,
          loadingMore: false,
        })
      } catch (error) {
        if (mine !== generation) return
        set({ loadingMore: false, moreError: failReasonOf(error) })
      }
    },
    async pollPending() {
      const targets = state.items.filter((item) => isPending(item) && !polling.has(item.id))
      await Promise.all(
        targets.map(async ({ id }) => {
          polling.add(id)
          try {
            const fresh = await client.getContent(id)
            set({ items: state.items.map((item) => (item.id === id ? fresh : item)) })
          } catch (error) {
            // 그 사이 지워졌다. 그 밖의 실패는 그대로 두고 다음 차례에 다시 묻는다.
            if (error instanceof ApiError && error.code === ERROR_CODES.NOT_FOUND) {
              set({ items: state.items.filter((item) => item.id !== id) })
            }
          } finally {
            polling.delete(id)
          }
        }),
      )
    },
    remove(id) {
      const index = state.items.findIndex((item) => item.id === id)
      if (index >= 0) set({ items: state.items.filter((item) => item.id !== id) })
      return index
    },
    insert(content, index) {
      if (state.load.kind !== 'ready' || state.items.some((item) => item.id === content.id)) return
      const at = Math.min(Math.max(index, 0), state.items.length)
      set({ items: [...state.items.slice(0, at), content, ...state.items.slice(at)] })
    },
    clear() {
      if (state.load.kind !== 'ready') return
      // 받고 있던 응답이 지운 것을 되살리지 않게 한다.
      generation += 1
      nextCursor = null
      set({ items: [], hasMore: false, loadingMore: false, moreError: null, refreshing: false })
    },
  }
}
