import { ApiError, type ApiClient } from '@rebomi/api-client'
import { ERROR_CODES, type Content } from '@rebomi/api-contract'
import { failReasonOf, type FailReason } from './labels'

export type RecentClient = Pick<ApiClient, 'listContents' | 'getContent'>

/** 첫 쪽의 상태. 받지 못한 것과 비어 있는 것을 구분한다. */
export type LoadState =
  { kind: 'loading' } | { kind: 'ready' } | { kind: 'failed'; reason: FailReason }

export type RecentState = {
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

export type RecentStore = {
  getState(): RecentState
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
  /** 다른 화면(검색)에서 휴지통으로 보낸 항목을 목록에서 뺀다. 서버에는 묻지 않는다. */
  remove(id: string): void
}

export const isPending = (content: Content) => content.metadataStatus === 'pending'

/**
 * 홈의 최근 저장 목록 (library.md LIB-1, capture.md CAP-7). 화면과 무관한 상태 기계다 —
 * React Native 없이 테스트한다.
 */
export function createRecentStore({ client }: { client: RecentClient }): RecentStore {
  let state: RecentState = {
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

  const set = (patch: Partial<RecentState>) => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }

  async function loadFirst(): Promise<void> {
    const mine = ++generation
    try {
      const page = await client.listContents()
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
        const page = await client.listContents()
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
        const page = await client.listContents({ cursor: nextCursor })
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
      if (state.items.some((item) => item.id === id)) {
        set({ items: state.items.filter((item) => item.id !== id) })
      }
    },
  }
}
