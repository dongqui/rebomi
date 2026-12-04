import { useEffect, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { isPending } from './content-list'
import type { LibraryState, LibraryStore } from './library-store'

/** 처리 중인 항목을 다시 묻는 간격. */
const POLL_MS = 3000

/**
 * 보관함의 상태를 화면에 잇는다.
 *
 * - 탭이 보일 때마다 받는 것은 화면을 올리는 쪽(`app/(app)/library.tsx`)이 `store.focus()` 로 한다.
 * - 앱이 다시 앞으로 오면 조용히 새로 받는다 — 공유 메뉴나 웹·확장에서 저장한 것이 이때 들어온다.
 * - 지금 보기에 처리 중인 항목이 있는 동안만, 앱이 앞에 있을 때만 그 항목들을 다시 묻는다.
 */
export function useLibrary(store: LibraryStore): LibraryState {
  const state = useSyncExternalStore(store.subscribe, store.getState)

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void store.refresh({ silent: true })
    })
    return () => subscription.remove()
  }, [store])

  const hasPending = state[state.view].items.some(isPending)
  useEffect(() => {
    if (!hasPending) return
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void store.pollPending()
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [store, hasPending])

  return state
}
