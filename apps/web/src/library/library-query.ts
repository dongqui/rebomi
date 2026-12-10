'use client'

import type { ContentListSort } from '@rebomi/api-contract'
import { usePathname } from 'next/navigation'
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'

export const LIBRARY_PATH = '/app/library'

/** 홈의 주소: 오늘의 재발견과 최근 저장. */
export const HOME_PATH = '/app'

/** 보관함 화면이 보이는 것: 보관함 전체, 정리(원문이 사라진 콘텐츠), 휴지통. */
export type LibraryView = 'all' | 'tidy' | 'trash'

/** 주소에 담기는 보관함 화면의 상태. */
export type LibraryQuery = {
  view: LibraryView
  sort: ContentListSort
  /** 가져온 폴더의 경로. 고르지 않았으면 null. */
  folder: string | null
}

/*
 * 보기·정렬·폴더는 주소의 `?` 뒤에 둔다 (`/app/library?view=trash&sort=oldest&folder=…`).
 * 정리 보기는 `?view=tidy` 다.
 * 새로고침과 뒤로 가기에서 그대로 유지된다. 기본값(전체·최근순·모든 폴더)은 적지 않는다.
 *
 * Next의 `useSearchParams` 대신 주소를 직접 읽는다 — 검색 화면(`search/query.ts`)과 같은
 * 방식이고, 화면은 로그인을 확인한 뒤 브라우저에서만 그려진다.
 */

/**
 * 이 상태의 보관함 주소. 정리 화면으로 이끄는 곳은 `libraryHref({ view: 'tidy' })` 를 쓴다 —
 * 가져오기가 끝난 뒤의 안내가 그렇다 (import.md §4).
 */
export function libraryHref(query: Partial<LibraryQuery> = {}): string {
  const params = new URLSearchParams()
  if (query.view === 'trash' || query.view === 'tidy') params.set('view', query.view)
  if (query.sort === 'oldest') params.set('sort', 'oldest')
  if (query.folder) params.set('folder', query.folder)
  const search = params.toString()
  return search ? `${LIBRARY_PATH}?${search}` : LIBRARY_PATH
}

function readSearch(): string {
  return window.location.pathname === LIBRARY_PATH ? window.location.search : ''
}

function parse(search: string): LibraryQuery {
  const params = new URLSearchParams(search)
  const view = params.get('view')
  return {
    view: view === 'trash' || view === 'tidy' ? view : 'all',
    sort: params.get('sort') === 'oldest' ? 'oldest' : 'recent',
    folder: params.get('folder') || null,
  }
}

/** 주소가 이벤트 없이 바뀌었을 때 알릴 곳. `pushState` 는 이벤트를 내지 않는다. */
const listeners = new Set<() => void>()

function notify() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  window.addEventListener('popstate', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('popstate', listener)
  }
}

/**
 * 지금 주소의 보관함 상태와, 그 일부를 바꾸는 함수. 주소가 유일한 출처다.
 *
 * 바꿀 때마다 기록이 쌓여 뒤로 가기로 돌아간다.
 */
export function useLibraryQuery(): [LibraryQuery, (change: Partial<LibraryQuery>) => void] {
  const pathname = usePathname()
  const search = useSyncExternalStore(subscribe, readSearch, () => '')
  const query = useMemo(() => parse(search), [search])

  // Next는 화면을 바꾸는 커밋 안에서 주소를 바꾼다. 커밋이 끝난 뒤에 한 번 더 읽는다.
  useEffect(notify, [pathname])

  const change = useCallback((next: Partial<LibraryQuery>) => {
    const href = libraryHref({ ...parse(readSearch()), ...next })
    if (href === window.location.pathname + window.location.search) return
    window.history.pushState(null, '', href)
    notify()
  }, [])

  return [query, change]
}
