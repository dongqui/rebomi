import { useEffect, useSyncExternalStore } from 'react'
import type { ResurfacingState, ResurfacingStore } from './resurfacing-store'
import type { ResurfacingView, ViewStore } from './view-store'

/** 재노출 피드를 화면에 잇는다. 화면이 뜰 때 한 번 받는다. */
export function useResurfacing(store: ResurfacingStore): ResurfacingState {
  const state = useSyncExternalStore(store.subscribe, store.getState)
  useEffect(() => {
    store.start()
  }, [store])
  return state
}

/** 고른 보기(RES-10). 기기에 남겨 둔 값을 읽기 전에는 null이다. */
export function useResurfacingView(store: ViewStore): ResurfacingView | null {
  const state = useSyncExternalStore(store.subscribe, store.getState)
  useEffect(() => {
    store.start()
  }, [store])
  return state.loaded ? state.view : null
}
