'use client'

import { useCallback, useSyncExternalStore } from 'react'

/*
 * "오늘의 재발견"을 어떻게 볼지: 카드를 하나씩 넘기는 보기(`deck`)와 한 번에 보는 목록(`list`)
 * (resurfacing.md RES-10, 디자인 RebomiWeb의 "목록으로 보기").
 *
 * 고른 값은 이 브라우저에만 남긴다 — 계정에 싣지 않는다(Issue #209의 결정). 홈의 단 배치
 * (`home-screen.tsx`)와 재발견 구역이 같은 값을 본다.
 */

export const RESURFACING_VIEW_STORAGE_KEY = 'rebomi.resurfacing.view'
export type ResurfacingView = 'deck' | 'list'

/** 저장하지 못한 브라우저(사생활 보호 모드)에서 이번 방문 동안 고른 값. */
let unsaved: ResurfacingView | null = null

/** 지금 보기. 저장소를 읽지 못하거나 고른 적이 없으면 하나씩 보기다. */
function currentView(): ResurfacingView {
  if (unsaved !== null) return unsaved
  try {
    return window.localStorage.getItem(RESURFACING_VIEW_STORAGE_KEY) === 'list' ? 'list' : 'deck'
  } catch {
    return 'deck'
  }
}

const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  // 다른 탭에서 바꾼 것도 따라간다.
  const onStorage = (event: StorageEvent) => {
    if (event.key === RESURFACING_VIEW_STORAGE_KEY || event.key === null) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function setResurfacingView(view: ResurfacingView) {
  try {
    if (view === 'deck') window.localStorage.removeItem(RESURFACING_VIEW_STORAGE_KEY)
    else window.localStorage.setItem(RESURFACING_VIEW_STORAGE_KEY, view)
    unsaved = null
  } catch {
    // 저장하지 못해도 이번 방문에는 고른 대로 보인다.
    unsaved = view
  }
  for (const listener of listeners) listener()
}

/**
 * 지금 보기와 바꾸는 함수. 서버에서 그릴 때는 하나씩 보기다 — 브라우저가 이어받을 때 저장된
 * 값으로 바뀐다(그때는 아직 피드를 받는 중이라 뼈대만 바뀐다).
 */
export function useResurfacingView(): [ResurfacingView, (view: ResurfacingView) => void] {
  const view = useSyncExternalStore(subscribe, currentView, () => 'deck' as const)
  return [view, useCallback((next: ResurfacingView) => setResurfacingView(next), [])]
}
