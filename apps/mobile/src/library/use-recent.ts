import { useEffect, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { isPending, type RecentState, type RecentStore } from './recent-store'

/** 처리 중인 항목을 다시 묻는 간격. */
const POLL_MS = 3000

/**
 * 최근 저장 목록을 화면에 잇는다.
 *
 * - 화면이 뜰 때 첫 쪽을 받는다.
 * - 앱이 다시 앞으로 오면 조용히 새로 받는다 — 웹이나 확장에서 저장한 것이 이때 들어온다.
 *   사용자가 바로 보고 싶으면 당겨서 새로 고친다(화면이 `store.refresh()` 를 부른다).
 * - 처리 중인 항목이 있는 동안만, 앱이 앞에 있을 때만 그 항목들을 다시 묻는다.
 */
export function useRecent(store: RecentStore): RecentState {
  const state = useSyncExternalStore(store.subscribe, store.getState)

  useEffect(() => {
    store.start()
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void store.refresh({ silent: true })
    })
    return () => subscription.remove()
  }, [store])

  const hasPending = state.items.some(isPending)
  useEffect(() => {
    if (!hasPending) return
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void store.pollPending()
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [store, hasPending])

  return state
}
