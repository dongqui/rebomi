import { ApiError, type ApiClient } from '@rebomi/api-client'
import { ERROR_CODES, type Content } from '@rebomi/api-contract'
import { createContentList, type ContentList, type ContentListState } from './content-list'

export type LibraryClient = Pick<
  ApiClient,
  'listContents' | 'getContent' | 'trashContent' | 'restoreContent' | 'deleteContent' | 'emptyTrash'
>

/** 보관함 화면의 보기: 휴지통에 있지 않은 모든 콘텐츠, 또는 휴지통. */
export type LibraryView = 'all' | 'trash'

/** 방금 한 일의 결과로 잠깐 보이는 알림. `trashed` 는 되돌릴 수 있다. */
export type LibraryNotice = {
  kind:
    | 'trashed'
    | 'deleteFailed'
    | 'undoFailed'
    | 'restored'
    | 'restoreFailed'
    | 'purgeFailed'
    | 'emptyFailed'
}

/** 확인을 기다리는, 되돌릴 수 없는 동작. */
export type LibraryConfirming =
  | { kind: 'purge'; content: Content }
  /** 휴지통을 다 받지 못했으면 개수를 모른다(null) — 서버가 전체 개수를 주지 않는다. */
  | { kind: 'empty'; count: number | null }

export type LibraryState = {
  view: LibraryView
  all: ContentListState
  trash: ContentListState
  notice: LibraryNotice | null
  confirming: LibraryConfirming | null
}

export type LibraryStore = {
  getState(): LibraryState
  subscribe(listener: () => void): () => void
  /**
   * 탭이 보일 때마다 부른다. 처음이면 지금 보기의 첫 쪽을 받고, 아니면 조용히 새로 받는다 —
   * 그 사이 앱의 공유나 다른 클라이언트에서 저장한 것이 이때 들어온다.
   */
  focus(): void
  /** 보기를 바꾼다. 바꿀 때마다 그 보기를 (조용히) 새로 받는다. */
  show(view: LibraryView): void
  /** 아래는 지금 보기의 목록에 한다. */
  retry(): void
  refresh(options?: { silent?: boolean }): Promise<void>
  loadMore(): Promise<void>
  pollPending(): Promise<void>
  /** 휴지통으로 보낸다. 확인은 부르는 쪽이 받는다 — 되돌릴 수 있는 일이다. */
  trash(content: Content): Promise<void>
  /** 방금 휴지통으로 보낸 것을 되돌린다. */
  undo(): Promise<void>
  /** 휴지통의 것을 보관함으로 되돌린다. */
  restore(content: Content): Promise<void>
  /**
   * 완전히 지우기와 휴지통 비우기는 되돌릴 수 없어 두 단계다: 먼저 묻고(`confirming` 이
   * 생긴다), 사용자가 확인하면 `confirm()` 이 서버에 보낸다. 묻지 않고는 지울 길이 없다.
   */
  askPurge(content: Content): void
  askEmptyTrash(): void
  confirm(): Promise<void>
  cancel(): void
  dismissNotice(): void
  /** 다른 화면(검색, 재노출)에서 휴지통으로 보낸 것을 보관함에서 뺀다. 서버에는 묻지 않는다. */
  forget(id: string): void
}

type Options = {
  client: LibraryClient
  /** 휴지통으로 보냈다 — 다른 목록(홈의 최근 저장, 재노출 카드)에서도 빼야 한다. */
  onTrashed?(id: string): void
  /** 보관함으로 되돌렸다 — 어디에 있었는지는 서버가 안다. */
  onRestored?(): void
}

/**
 * 보관함 화면의 상태 (library.md LIB-3·LIB-4·LIB-9): 보관함과 휴지통 두 목록, 삭제와
 * 되돌리기, 복구, 완전히 지우기. 화면과 무관한 상태 기계다 — React Native 없이 테스트한다.
 * 웹의 보관함 화면(`apps/web/src/library/library-screen.tsx`)과 같은 규칙이다.
 */
export function createLibraryStore({ client, onTrashed, onRestored }: Options): LibraryStore {
  const lists: Record<LibraryView, ContentList> = {
    all: createContentList({ client }),
    trash: createContentList({ client, query: { archiveState: 'trashed' } }),
  }
  let state: LibraryState = {
    view: 'all',
    all: lists.all.getState(),
    trash: lists.trash.getState(),
    notice: null,
    confirming: null,
  }
  /** 첫 쪽을 받기 시작한 보기. */
  const started = new Set<LibraryView>()
  /** 마지막으로 휴지통에 보낸 것과 보관함에서 있던 자리. 되돌리기의 대상이다. */
  let lastTrashed: { id: string; index: number } | null = null
  const listeners = new Set<() => void>()

  const set = (patch: Partial<LibraryState>) => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }
  lists.all.subscribe(() => set({ all: lists.all.getState() }))
  lists.trash.subscribe(() => set({ trash: lists.trash.getState() }))

  /** 그 보기를 처음이면 받기 시작하고, 아니면 조용히 새로 받는다. */
  function load(view: LibraryView): void {
    if (started.has(view)) {
      void lists[view].refresh({ silent: true })
      return
    }
    started.add(view)
    lists[view].start()
  }

  async function purge(content: Content): Promise<void> {
    try {
      await client.deleteContent(content.id)
    } catch (error) {
      // 그 사이 다른 곳에서 지워졌다. 바라던 대로다.
      if (!(error instanceof ApiError && error.code === ERROR_CODES.NOT_FOUND)) {
        set({ notice: { kind: 'purgeFailed' } })
        return
      }
    }
    lists.trash.remove(content.id)
  }

  async function emptyTrash(): Promise<void> {
    try {
      await client.emptyTrash()
    } catch {
      set({ notice: { kind: 'emptyFailed' } })
      return
    }
    lists.trash.clear()
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    focus: () => load(state.view),
    show(view) {
      if (view !== state.view) set({ view, confirming: null })
      load(view)
    },
    retry: () => lists[state.view].retry(),
    refresh: (options) => lists[state.view].refresh(options),
    loadMore: () => lists[state.view].loadMore(),
    pollPending: () => lists[state.view].pollPending(),
    async trash(content) {
      try {
        await client.trashContent(content.id)
      } catch {
        set({ notice: { kind: 'deleteFailed' } })
        return
      }
      lastTrashed = { id: content.id, index: lists.all.remove(content.id) }
      onTrashed?.(content.id)
      set({ notice: { kind: 'trashed' } })
    },
    async undo() {
      const target = lastTrashed
      if (target === null) return
      // 두 번 눌러도 한 번만 되돌린다.
      lastTrashed = null
      try {
        const restored = await client.restoreContent(target.id)
        lists.trash.remove(target.id)
        if (target.index >= 0) lists.all.insert(restored, target.index)
        onRestored?.()
        set({ notice: null })
      } catch {
        lastTrashed = target
        set({ notice: { kind: 'undoFailed' } })
      }
    },
    async restore(content) {
      try {
        await client.restoreContent(content.id)
      } catch {
        set({ notice: { kind: 'restoreFailed' } })
        return
      }
      // 보관함의 어디로 돌아갔는지는 서버가 안다 — 보관함 보기로 갈 때 다시 받는다.
      lists.trash.remove(content.id)
      onRestored?.()
      set({ notice: { kind: 'restored' } })
    },
    askPurge(content) {
      set({ confirming: { kind: 'purge', content } })
    },
    askEmptyTrash() {
      const { load: loaded, items, hasMore } = lists.trash.getState()
      if (loaded.kind !== 'ready' || items.length === 0) return
      set({ confirming: { kind: 'empty', count: hasMore ? null : items.length } })
    },
    async confirm() {
      const asked = state.confirming
      if (asked === null) return
      // 두 번 확인해도 한 번만 보낸다.
      set({ confirming: null })
      await (asked.kind === 'purge' ? purge(asked.content) : emptyTrash())
    },
    cancel() {
      if (state.confirming !== null) set({ confirming: null })
    },
    dismissNotice() {
      if (state.notice !== null) set({ notice: null })
    },
    forget(id) {
      lists.all.remove(id)
    },
  }
}
