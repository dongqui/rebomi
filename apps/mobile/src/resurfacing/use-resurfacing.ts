import { useEffect, useSyncExternalStore } from 'react'
import type { ResurfacingState, ResurfacingStore } from './resurfacing-store'

/** 재노출 피드를 화면에 잇는다. 화면이 뜰 때 한 번 받는다. */
export function useResurfacing(store: ResurfacingStore): ResurfacingState {
  const state = useSyncExternalStore(store.subscribe, store.getState)
  useEffect(() => {
    store.start()
  }, [store])
  return state
}
