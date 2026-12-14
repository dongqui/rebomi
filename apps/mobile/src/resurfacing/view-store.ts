/**
 * "오늘의 재발견"을 어떻게 볼지: 카드를 하나씩 넘기는 보기(`deck`)와 한 번에 보는 목록(`list`)
 * (resurfacing.md RES-10, 디자인 RebomiMobile의 "목록으로 보기"). 웹의 `view-store.ts` 와 같은 값이다.
 */
export type ResurfacingView = 'deck' | 'list'

/** 고른 보기를 두는 곳. 기기에서는 `./view-storage.ts` 이고 테스트에서는 가짜다. */
export type ViewStorage = {
  /** 고른 적이 없으면 null. */
  read(): Promise<ResurfacingView | null>
  write(view: ResurfacingView): Promise<void>
}

export type ViewState = {
  view: ResurfacingView
  /** 기기에 남겨 둔 값을 읽었다. 그 전에는 어느 보기인지 아직 모른다 — 화면은 뼈대를 둔다. */
  loaded: boolean
}

export type ViewStore = {
  getState(): ViewState
  subscribe(listener: () => void): () => void
  /** 기기에 남겨 둔 값을 읽는다. 여러 번 불러도 한 번만 한다. */
  start(): void
  set(view: ResurfacingView): void
  /** 다른 보기로 바꾼다. */
  toggle(): void
}

/**
 * 고른 보기를 쥐고 기기에 남긴다 — 앱을 다시 열어도 그대로다. 계정에 싣지 않는다(Issue #210의
 * 결정, 웹의 #209와 같다): 다른 기기에서는 하나씩 보기부터다. 화면과 무관한 상태 기계다.
 *
 * 저장소를 읽지 못하거나 고른 적이 없으면 하나씩 보기다. 남기지 못해도 앱을 켠 동안에는 고른
 * 대로 보인다.
 */
export function createViewStore({ storage }: { storage: ViewStorage }): ViewStore {
  let state: ViewState = { view: 'deck', loaded: false }
  let started = false
  /** 읽는 동안 사용자가 골랐다 — 읽은 값으로 덮지 않는다. */
  let chosen = false
  const listeners = new Set<() => void>()

  const set = (next: ViewState) => {
    state = next
    for (const listener of listeners) listener()
  }

  const choose = (view: ResurfacingView) => {
    chosen = true
    if (view === state.view && state.loaded) return
    set({ view, loaded: true })
    storage.write(view).catch(() => {})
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
      storage
        .read()
        .catch(() => null)
        .then((saved) => {
          if (!chosen) set({ view: saved ?? 'deck', loaded: true })
        })
    },
    set: choose,
    toggle: () => choose(state.view === 'list' ? 'deck' : 'list'),
  }
}
