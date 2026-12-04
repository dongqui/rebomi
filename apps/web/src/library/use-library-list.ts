'use client'

import type { ApiClient } from '@rebomi/api-client'
import type { Content, ListContentsQuery } from '@rebomi/api-contract'
import { useCallback, useEffect, useState } from 'react'
import { useCopy } from '@/shell/locale-context'
import { listErrorMessage } from './labels'
import type { LibraryQuery } from './library-query'
import type { LoadState } from './use-library'

export type LibraryListClient = Pick<ApiClient, 'listContents'>

type Outcome =
  | { key: string; kind: 'ready'; items: Content[]; nextCursor: string | null }
  | { key: string; kind: 'failed'; message: string }

type More = { key: string; loading: boolean; error: string | null }

export type LibraryList = {
  /** 지금 조건(보기·정렬·폴더)의 이름. 조건이 바뀌면 달라진다. */
  key: string
  load: LoadState
  items: Content[]
  hasMore: boolean
  loadingMore: boolean
  moreError: string | null
  /** 받지 못한 첫 페이지를 다시 받는다. */
  retry(): void
  /** 보이던 것을 그대로 둔 채 첫 페이지를 다시 받아 바꾼다. */
  refresh(): void
  loadMore(): void
  /** 목록에서 뺀다. 있던 자리를 돌려준다(없었으면 -1). */
  remove(id: string): number
  /** 뺀 것을 그 자리에 다시 넣는다. */
  insert(content: Content, index: number): void
  /** 목록을 비운다 (휴지통 비우기). */
  clear(): void
  /** 바뀐 콘텐츠로 그 줄을 바꾼다 (메모). 목록에 없으면 아무 일도 없다. */
  update(content: Content): void
}

/** 화면의 상태를 목록 요청의 조건으로 바꾼다. 휴지통에는 정렬과 폴더가 없다. */
function conditionOf({ view, sort, folder }: LibraryQuery): ListContentsQuery {
  if (view === 'trash') return { archiveState: 'trashed' }
  return {
    ...(sort === 'oldest' ? { sort } : {}),
    ...(folder === null ? {} : { folder }),
  }
}

/**
 * 보관함 화면의 목록: 주소의 상태(보기·정렬·폴더)에 맞는 콘텐츠를 페이지로 받는다.
 *
 * 조건이 바뀌면 처음부터 다시 받는다. `revision` 이 바뀌면(다른 곳에서 저장했다) 보이던
 * 것을 그대로 둔 채 첫 페이지를 다시 받아 바꾼다.
 */
export function useLibraryList(
  client: LibraryListClient,
  query: LibraryQuery,
  revision: number,
): LibraryList {
  const copy = useCopy()
  const [attempt, setAttempt] = useState(0)
  const [refreshes, setRefreshes] = useState(0)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [more, setMore] = useState<More | null>(null)

  const condition = conditionOf(query)
  const conditionKey = JSON.stringify(condition)
  const key = `${attempt}\n${conditionKey}`

  useEffect(() => {
    let cancelled = false

    client.listContents(JSON.parse(conditionKey) as ListContentsQuery).then(
      (page) => {
        if (cancelled) return
        setOutcome({ key, kind: 'ready', items: page.items, nextCursor: page.nextCursor })
      },
      (error: unknown) => {
        if (cancelled) return
        // 조용히 다시 받다가 실패한 것이면 보이던 목록을 그대로 둔다.
        setOutcome((latest) =>
          latest?.key === key && latest.kind === 'ready'
            ? latest
            : { key, kind: 'failed', message: listErrorMessage(error, copy) },
        )
      },
    )

    return () => {
      cancelled = true
    }
  }, [client, key, conditionKey, revision, refreshes, copy])

  const current = outcome?.key === key ? outcome : null
  const ready = current?.kind === 'ready' ? current : null
  const nextCursor = ready?.nextCursor ?? null
  const currentMore = more?.key === key ? more : null
  const loadingMore = currentMore?.loading ?? false

  const retry = useCallback(() => setAttempt((count) => count + 1), [])
  const refresh = useCallback(() => setRefreshes((count) => count + 1), [])

  /** 지금 조건의 목록만 고친다. 그 사이 조건이 바뀌었으면 그대로 둔다. */
  const edit = useCallback(
    (change: (items: Content[]) => Content[], cursor?: null) =>
      setOutcome((latest) =>
        latest?.key === key && latest.kind === 'ready'
          ? {
              ...latest,
              items: change(latest.items),
              ...(cursor === null ? { nextCursor: null } : {}),
            }
          : latest,
      ),
    [key],
  )

  const loadMore = useCallback(() => {
    if (nextCursor === null || loadingMore) return
    setMore({ key, loading: true, error: null })

    client
      .listContents({ ...(JSON.parse(conditionKey) as ListContentsQuery), cursor: nextCursor })
      .then(
        (page) => {
          setOutcome((latest) => {
            if (latest?.key !== key || latest.kind !== 'ready') return latest
            const known = new Set(latest.items.map((item) => item.id))
            return {
              ...latest,
              items: [...latest.items, ...page.items.filter((item) => !known.has(item.id))],
              nextCursor: page.nextCursor,
            }
          })
          setMore({ key, loading: false, error: null })
        },
        (error: unknown) => setMore({ key, loading: false, error: listErrorMessage(error, copy) }),
      )
  }, [client, key, conditionKey, nextCursor, loadingMore, copy])

  const items = ready?.items
  const remove = useCallback(
    (id: string) => {
      edit((list) => list.filter((item) => item.id !== id))
      return items?.findIndex((item) => item.id === id) ?? -1
    },
    [edit, items],
  )

  const insert = useCallback(
    (content: Content, index: number) =>
      edit((list) => {
        if (list.some((item) => item.id === content.id)) return list
        const at = Math.min(Math.max(index, 0), list.length)
        return [...list.slice(0, at), content, ...list.slice(at)]
      }),
    [edit],
  )

  const clear = useCallback(() => edit(() => [], null), [edit])

  const update = useCallback(
    (content: Content) =>
      edit((list) => list.map((item) => (item.id === content.id ? content : item))),
    [edit],
  )

  const load: LoadState =
    current === null
      ? { kind: 'loading' }
      : current.kind === 'failed'
        ? { kind: 'failed', message: current.message }
        : { kind: 'ready' }

  return {
    key,
    load,
    items: ready?.items ?? [],
    hasMore: nextCursor !== null,
    loadingMore,
    moreError: currentMore?.error ?? null,
    retry,
    refresh,
    loadMore,
    remove,
    insert,
    clear,
    update,
  }
}
