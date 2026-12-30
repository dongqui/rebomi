'use client'

import type { ApiClient } from '@rebomi/api-client'
import {
  BULK_TRASH_MAX_IDS,
  CONTENT_LIST_MAX_LIMIT,
  type Content,
  type ImportedFolder,
} from '@rebomi/api-contract'
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { DetailPanel } from '@/resurfacing/detail-panel'
import { useCopy } from '@/shell/locale-context'
import { Button } from '@/ui/buttons'
import { ConfirmDialog } from '@/ui/confirm-dialog'
import { Bone, Loading, TextBone } from '@/ui/skeleton'
import { useToast } from '@/ui/toast'
import { ContentFacts } from './content-meta'
import { ContentSummary, summaryViewOf } from './content-summary'
import { useLibraryContext } from './library-provider'
import { useLibraryQuery, type LibraryView } from './library-query'
import { MemoEditor } from './memo-editor'
import { useLibraryList } from './use-library-list'

type Client = Pick<
  ApiClient,
  | 'listContents'
  | 'listImportedFolders'
  | 'trashContent'
  | 'trashContents'
  | 'restoreContent'
  | 'deleteContent'
  | 'emptyTrash'
  | 'saveNote'
  | 'deleteNote'
  | 'recordEvent'
>

/** 확인을 기다리는 동작. */
type Asking =
  | { kind: 'delete'; content: Content }
  | { kind: 'bulk'; ids: string[] }
  | { kind: 'tidy'; count: number }
  | { kind: 'forever'; content: Content }
  | { kind: 'empty' }

/** 줄을 고르는 칸 (디자인의 `rbl-check`). 표시는 글자색 토큰을 따라 밝은·어두운 화면에 맞는다. */
function PickBox({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: () => void
}) {
  return (
    <span className="relative mt-0.5 size-6 flex-none">
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        onChange={onChange}
        className="peer block size-6 cursor-pointer appearance-none rounded-lg border-2 border-muted bg-surface checked:border-brand checked:bg-brand"
      />
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="pointer-events-none absolute inset-[3px] hidden size-[18px] text-on-brand peer-checked:block"
      >
        <path d="M6 12.5l4 4l8-9" />
      </svg>
    </span>
  )
}

const SELECT_CLASS =
  'h-10 max-w-full cursor-pointer appearance-none rounded-xl border border-line bg-surface pr-9 pl-3.5 text-[15px] text-strong'

/** 정렬·폴더를 고르는 드롭다운. 브라우저의 화살표 대신 우리 것을 오른쪽 안쪽에 둔다 (디자인의 `.rbl-sel`). */
function Select(props: ComponentProps<'select'>) {
  return (
    <span className="relative inline-flex max-w-full">
      <select {...props} className={SELECT_CLASS} />
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted"
      >
        <path d="M6 9l6 6 6-6" />
      </svg>
    </span>
  )
}

/** 전체·정리·휴지통을 고르는 칩 (디자인의 Chip). */
function Chip({
  selected,
  onClick,
  children,
}: {
  selected: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`h-9 cursor-pointer rounded-full px-4 text-sm font-semibold ${
        selected ? 'bg-strong text-bg' : 'bg-fill text-sub hover:bg-fill-pressed'
      }`}
    >
      {children}
    </button>
  )
}

const ACT_CLASS =
  'inline-flex min-h-9 cursor-pointer items-center rounded-[10px] px-2.5 text-sm hover:bg-fill'

/** 줄 끝의 글자 버튼 (디자인의 `rbl-act`). */
function RowAction({
  danger = false,
  label,
  onClick,
  children,
}: {
  danger?: boolean
  label: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={`${ACT_CLASS} ${danger ? 'text-danger' : 'text-sub hover:text-strong'}`}
    >
      {children}
    </button>
  )
}

/** 불러오는 동안 보일 줄들의 제목·요약 너비. */
const SKELETON_ROWS = [
  ['w-[46%]', 'w-[70%]'],
  ['w-[62%]', 'w-[54%]'],
  ['w-[38%]', 'w-[82%]'],
  ['w-[54%]', 'w-[64%]'],
] as const

/** 불러오는 동안의 목록. 줄과 같은 상자를 쓴다: 제목, 한 줄 정보, 요약 두 줄, 줄 끝의 버튼들. */
function ListSkeleton() {
  return (
    <div>
      {SKELETON_ROWS.map(([title, summary]) => (
        <div
          key={title}
          className="flex items-start gap-3.5 border-t border-line py-5 first:border-t-0"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-x-3.5 gap-y-1 roomy:flex-row roomy:items-start">
            <div className="min-w-0 flex-1">
              <div className="text-[17px] leading-[1.4] font-semibold">
                <TextBone className={title} />
              </div>
              <div className="mt-[3px] text-[13px]">
                <TextBone className="w-48 max-w-full" />
              </div>
              <div className="mt-2">
                <TextBone className="w-full" />
                <TextBone className={summary} />
              </div>
            </div>
            <Bone className="h-9 w-28 flex-none rounded-[10px]" />
          </div>
        </div>
      ))}
    </div>
  )
}

/** 요약이나 페이지 설명처럼 글이 있는가. 없으면 요약 자리에는 상태 안내가 온다. */
function hasSummaryText(content: Content): boolean {
  const kind = summaryViewOf(content).kind
  return kind === 'summary' || kind === 'description'
}

/**
 * 보관함·정리·휴지통 (디자인 RebomiLibrary의 웹, library.md LIB-1·3·4·5·6·7·8·9).
 *
 * 한 화면의 세 보기다. 보기·정렬·폴더는 주소에 있다(`library-query.ts`). 보관함은 휴지통에
 * 있지 않은 모든 콘텐츠이고, 삭제는 확인을 거쳐 휴지통으로 보낸다(되돌릴 수 있다). 휴지통의
 * 완전히 지우기와 비우기는 되돌릴 수 없어 확인만 있고 되돌리기가 없다.
 *
 * 보관함에서는 줄마다 메모를 쓰고 고치며(`memo-editor.tsx`), "고르기"로 여러 줄을 골라 한
 * 번에 삭제한다. 고르는 중과 메모를 고치는 중은 그 목록(보기·정렬·폴더)에 묶여 있어, 목록이
 * 바뀌면 끝난다.
 *
 * 정리는 링크 소멸로 분류된 콘텐츠를 모아 보이고 "모두 삭제"로 한 번에 휴지통으로 보낸다
 * (LIB-7). 무엇이 소멸인지는 서버가 정한다 — 여기서는 서버가 준 목록과 개수를 그대로 쓴다.
 * 정리에는 정렬·폴더·고르기·메모 고치기가 없다.
 */
export function LibraryScreen({
  client,
  now: clock = () => new Date(),
}: {
  client: Client
  now?: () => Date
}) {
  const copy = useCopy()
  const toast = useToast()
  const { library } = useLibraryContext()
  const [query, change] = useLibraryQuery()
  const list = useLibraryList(client, query, library.saves)
  // 저장일 표기의 기준 시각. 화면이 뜰 때 한 번 정한다.
  const [now] = useState(clock)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [folders, setFolders] = useState<ImportedFolder[]>([])
  // 고르는 중과 메모를 고치는 중은 시작한 목록의 이름을 함께 기억한다. 목록이 바뀌면 끝난다.
  const [picking, setPicking] = useState<{ key: string; ids: ReadonlySet<string> } | null>(null)
  const [memoOf, setMemoOf] = useState<{ key: string; id: string } | null>(null)
  const [deleting, setDeleting] = useState(false)
  // 자세히 보기로 연 콘텐츠의 id. 목록에서 빠지면(삭제·보기 전환) 패널도 닫힌다.
  const [detailId, setDetailId] = useState<string | null>(null)
  // 같은 목록으로 돌아와도 이어지지 않게, 목록이 바뀌는 그때 비운다.
  const [seenKey, setSeenKey] = useState(list.key)
  if (seenKey !== list.key) {
    setSeenKey(list.key)
    setPicking(null)
    setMemoOf(null)
  }

  // 알림의 되돌리기는 나중에 눌린다. 그때의 목록을 보게 한다.
  const latest = useRef(list)
  useEffect(() => {
    latest.current = list
  }, [list])

  // 폴더 목록은 고르는 자리를 위한 것이다. 받지 못하면 그 자리가 없을 뿐이다.
  useEffect(() => {
    let cancelled = false
    client.listImportedFolders().then(
      (response) => {
        if (!cancelled) setFolders(response.folders)
      },
      () => {},
    )
    return () => {
      cancelled = true
    }
  }, [client, library.saves])

  const trash = query.view === 'trash'
  const tidy = query.view === 'tidy'
  const all = query.view === 'all'
  const { load, items } = list
  const ready = load.kind === 'ready'
  const empty = ready && items.length === 0 && !list.hasMore
  // 전체 개수는 서버가 주지 않는다. 다 받았을 때만 센다.
  const total = ready && !list.hasMore ? items.length : null

  // 정리의 개수는 서버가 준다. 받지 않은 줄까지 센 값이다.
  const tidyCount = list.total ?? items.length

  // 계측: 정리 화면에 들어왔다 (library.md §6). 실패해도 사용자에게 알리지 않는다.
  useEffect(() => {
    if (tidy) client.recordEvent({ type: 'tidy_viewed' }).catch(() => {})
  }, [client, tidy])

  // 주소의 폴더가 목록에 없어도(그 사이 비었다) 고른 것으로 보인다.
  const folderPaths = folders.map((folder) => folder.path)
  if (query.folder !== null && !folderPaths.includes(query.folder)) folderPaths.push(query.folder)

  // 처리 중인 항목은 앱 틀의 목록이 다시 확인하고 있다. 그쪽이 가진 새 값을 쓴다.
  const fresh = new Map(library.items.map((item) => [item.id, item]))
  // 메모는 이 화면에서 고치므로 이 목록의 것이 새 값이다.
  const shown = trash
    ? items
    : items.map((item) => {
        const polled = item.metadataStatus === 'pending' ? fresh.get(item.id) : undefined
        return polled ? { ...polled, note: item.note } : item
      })
  const detail = detailId === null ? undefined : shown.find((item) => item.id === detailId)

  const selecting = all && picking !== null && picking.key === list.key
  const picked = selecting ? shown.filter((item) => picking.ids.has(item.id)) : []
  const editingId = all && !selecting && memoOf?.key === list.key ? memoOf.id : null

  const togglePick = (id: string) =>
    setPicking((current) => {
      if (current === null) return current
      const ids = new Set(current.ids)
      if (!ids.delete(id)) ids.add(id)
      return { ...current, ids }
    })

  /** 링크 소멸로 분류된 콘텐츠의 ID 전부. 화면에 받아 둔 줄이 아니라 서버에 끝까지 묻는다. */
  const collectDead = async () => {
    const ids = new Set<string>()
    let cursor: string | null = null
    do {
      const page = await client.listContents({
        linkState: 'dead',
        limit: CONTENT_LIST_MAX_LIMIT,
        ...(cursor === null ? {} : { cursor }),
      })
      for (const item of page.items) ids.add(item.id)
      cursor = page.nextCursor
    } while (cursor !== null)
    return [...ids]
  }

  /**
   * 여러 콘텐츠를 한 번에 휴지통으로 보낸다. 서버가 한 번에 받는 만큼씩 나눠 보낸다.
   * `everything` 이면 보내는 것이 이 목록의 전부다 (정리의 모두 삭제).
   */
  const trashMany = (collect: () => Promise<string[]>, everything = false) => {
    const from = list.key
    setDeleting(true)

    const send = async () => {
      const trashed: string[] = []
      const gone: string[] = []
      let ids: string[]
      try {
        ids = await collect()
      } catch {
        return { trashed, gone, failed: true }
      }
      for (let start = 0; start < ids.length; start += BULK_TRASH_MAX_IDS) {
        try {
          const result = await client.trashContents(ids.slice(start, start + BULK_TRASH_MAX_IDS))
          trashed.push(...result.trashed)
          gone.push(...result.notFound)
        } catch {
          return { trashed, gone, failed: true }
        }
      }
      return { trashed, gone, failed: false }
    }

    void send().then(({ trashed, gone, failed }) => {
      setDeleting(false)
      // 없어진 것(`gone`)도 목록에서 뺀다 — 이미 없는 콘텐츠다.
      const removed = [...trashed, ...gone]
      const same = latest.current.key === from
      const places = new Map<string, number>()
      for (const id of removed) {
        if (same) places.set(id, latest.current.remove(id))
        library.remove(id)
      }
      // 전부를 보냈으면 받지 않은 줄도 남아 있지 않다. 다 보내지 못했으면 서버에 다시 묻는다.
      if (same && everything && !failed) latest.current.clear()
      else if ((!same || everything) && removed.length > 0) latest.current.refresh()
      // 다 보내지 못했으면 남은 것을 고른 채로 둔다.
      if (!failed) setPicking((current) => (current?.key === from ? null : current))
      if (trashed.length === 0) {
        if (failed) toast.show(copy.search.deleteFailed)
        return
      }

      const undo = () => {
        // 복구는 하나씩 한다 (api-client의 `trashContents`).
        void Promise.allSettled(trashed.map((id) => client.restoreContent(id))).then((results) => {
          const back: { content: Content; at: number }[] = []
          // 돌아오지 않는 것들이 있던 자리. 그만큼 앞으로 당겨 넣는다.
          const lost = gone.map((id) => places.get(id) ?? -1)
          results.forEach((result, index) => {
            const at = places.get(trashed[index]!) ?? -1
            if (result.status === 'fulfilled') back.push({ content: result.value, at })
            else lost.push(at)
          })

          if (latest.current.key === from && back.every(({ at }) => at >= 0)) {
            back.sort((a, b) => a.at - b.at)
            for (const { content, at } of back) {
              const skipped = lost.filter((place) => place >= 0 && place < at).length
              latest.current.insert(content, at - skipped)
            }
          } else {
            latest.current.refresh()
          }
          if (back.length > 0) library.reload()
          if (back.length < trashed.length) toast.show(copy.search.undoFailed)
        })
      }
      toast.show(copy.library.bulkTrashed(trashed.length), { label: copy.search.undo, run: undo })
    })
  }

  const moveToTrash = (content: Content) => {
    const from = list.key
    client.trashContent(content.id).then(
      () => {
        const index = latest.current.key === from ? latest.current.remove(content.id) : -1
        library.remove(content.id)

        const undo = () => {
          client.restoreContent(content.id).then(
            (restored) => {
              // 같은 목록을 보고 있으면 제자리에 넣는다. 아니면 서버에 다시 묻는다.
              if (latest.current.key === from && index >= 0) {
                latest.current.insert(restored, index)
              } else {
                latest.current.refresh()
              }
              // 최근 저장의 어디에 있었는지는 서버가 안다.
              library.reload()
            },
            () => toast.show(copy.search.undoFailed),
          )
        }
        toast.show(copy.search.trashed, { label: copy.search.undo, run: undo })
      },
      () => toast.show(copy.search.deleteFailed),
    )
  }

  const restore = (content: Content) => {
    const from = list.key
    client.restoreContent(content.id).then(
      () => {
        // 그 사이 다른 보기로 갔으면 거기에 나타나야 한다.
        if (latest.current.key === from) latest.current.remove(content.id)
        else latest.current.refresh()
        library.reload()
        toast.show(copy.library.restored)
      },
      () => toast.show(copy.library.restoreFailed),
    )
  }

  const deleteForever = (content: Content) => {
    client.deleteContent(content.id).then(
      () => latest.current.remove(content.id),
      () => toast.show(copy.library.foreverFailed),
    )
  }

  const emptyTrash = () => {
    const from = list.key
    client.emptyTrash().then(
      () => {
        if (latest.current.key === from) latest.current.clear()
        else latest.current.refresh()
      },
      () => toast.show(copy.library.emptyFailed),
    )
  }

  const views: [LibraryView, string][] = [
    ['all', copy.library.all],
    ['tidy', copy.library.tidy],
    ['trash', copy.library.trash],
  ]

  const [emptyTitle, emptyDesc] = trash
    ? copy.library.emptyTrashed
    : tidy
      ? copy.library.emptyTidy
      : query.folder !== null
        ? copy.library.emptyFolder
        : copy.library.emptyAll

  const confirm =
    asking === null
      ? null
      : asking.kind === 'delete'
        ? {
            title: copy.library.deleteTitle,
            description: copy.library.deleteDesc,
            confirmLabel: copy.library.del,
            run: () => moveToTrash(asking.content),
          }
        : asking.kind === 'bulk'
          ? {
              title: copy.library.bulkTitle(asking.ids.length),
              description: copy.library.bulkDesc(asking.ids.length),
              confirmLabel: copy.library.del,
              run: () => trashMany(() => Promise.resolve(asking.ids)),
            }
          : asking.kind === 'tidy'
            ? {
                title: copy.library.bulkTitle(asking.count),
                description: copy.library.bulkDesc(asking.count),
                confirmLabel: copy.library.tidyAll,
                run: () => trashMany(collectDead, true),
              }
            : asking.kind === 'forever'
              ? {
                  title: copy.library.foreverTitle,
                  description: copy.library.foreverDesc,
                  confirmLabel: copy.library.forever,
                  run: () => deleteForever(asking.content),
                }
              : {
                  title: copy.library.emptyTitle,
                  description: copy.library.emptyDesc(total),
                  confirmLabel: copy.library.emptyTrash,
                  run: emptyTrash,
                }

  return (
    <section>
      <h1 className="mt-3 text-2xl leading-[1.35] font-bold text-strong">{copy.library.title}</h1>

      <div role="group" aria-label={copy.library.views} className="mt-4 flex flex-wrap gap-2">
        {views.map(([view, label]) => (
          <Chip key={view} selected={query.view === view} onClick={() => change({ view })}>
            {label}
          </Chip>
        ))}
      </div>

      {trash ? (
        <div className="mt-5 flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2.5">
          <p className="flex-[1_1_260px] text-sub">{copy.library.trashNote}</p>
          <Button
            variant="danger"
            size="M"
            disabled={!ready || empty}
            onClick={() => setAsking({ kind: 'empty' })}
          >
            {copy.library.emptyTrash}
          </Button>
        </div>
      ) : tidy ? (
        ready &&
        tidyCount > 0 && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-x-5 gap-y-3.5 rounded-[20px] border border-line bg-surface p-5">
            <div className="min-w-0 flex-[1_1_260px]">
              <p className="text-lg leading-[1.35] font-bold text-strong">
                {copy.library.tidyTitle(tidyCount)}
              </p>
              <p className="mt-0.5 text-sub">{copy.library.tidyDesc}</p>
            </div>
            <Button
              variant="danger"
              size="M"
              disabled={deleting}
              onClick={() => setAsking({ kind: 'tidy', count: tidyCount })}
            >
              {copy.library.tidyAll}
            </Button>
          </div>
        )
      ) : selecting ? (
        <div className="mt-5 flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2.5">
          <span role="status" className="font-semibold text-strong">
            {copy.library.picked(picked.length)}
          </span>
          <span className="flex-1" />
          <Button
            variant="danger"
            size="M"
            disabled={picked.length === 0 || deleting}
            onClick={() => setAsking({ kind: 'bulk', ids: picked.map((item) => item.id) })}
          >
            {copy.library.del}
          </Button>
          <Button variant="weak" size="M" onClick={() => setPicking(null)}>
            {copy.search.cancel}
          </Button>
        </div>
      ) : (
        <div className="mt-5 flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2.5">
          <Select
            aria-label={copy.library.sortLabel}
            value={query.sort}
            onChange={(event) =>
              change({ sort: event.target.value === 'oldest' ? 'oldest' : 'recent' })
            }
          >
            <option value="recent">{copy.library.newest}</option>
            <option value="oldest">{copy.library.oldest}</option>
          </Select>
          {folderPaths.length > 0 && (
            <Select
              aria-label={copy.library.folderLabel}
              value={query.folder ?? ''}
              onChange={(event) => change({ folder: event.target.value || null })}
            >
              <option value="">{copy.library.allFolders}</option>
              {folderPaths.map((path) => (
                <option key={path} value={path}>
                  {path}
                </option>
              ))}
            </Select>
          )}
          <span className="flex-1" />
          {total !== null && total > 0 && (
            <span className="text-sub">{copy.library.count(total)}</span>
          )}
          <Button
            variant="weak"
            size="M"
            disabled={!ready || shown.length === 0}
            onClick={() => {
              setMemoOf(null)
              setPicking({ key: list.key, ids: new Set() })
            }}
          >
            {copy.library.select}
          </Button>
        </div>
      )}

      {load.kind === 'loading' && (
        <Loading label={copy.home.loading} className="mt-3">
          <ListSkeleton />
        </Loading>
      )}

      {/* 받지 못한 것을 빈 목록처럼 보이게 하지 않는다. */}
      {load.kind === 'failed' && (
        <div className="mt-3 py-5">
          <p role="alert" className="mb-4 text-sub">
            {load.message}
          </p>
          <Button variant="weak" size="M" onClick={list.retry}>
            {copy.home.retry}
          </Button>
        </div>
      )}

      {shown.length > 0 && (
        <ul className="mt-3">
          {shown.map((content) => {
            const title = content.title ?? content.url
            const dead = content.linkState === 'dead'
            const editing = editingId === content.id
            return (
              <li
                key={content.id}
                className="flex items-start gap-3.5 border-t border-line py-5 first:border-t-0"
              >
                {selecting && (
                  <PickBox
                    label={copy.library.pickLabel(title)}
                    checked={picking.ids.has(content.id)}
                    onChange={() => togglePick(content.id)}
                  />
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-x-3.5 gap-y-1 roomy:flex-row roomy:items-start">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-[17px] leading-[1.4] font-semibold [overflow-wrap:anywhere] text-strong">
                      {title}
                    </h2>
                    <div className="mt-[3px]">
                      <ContentFacts content={content} now={now} />
                    </div>
                    {/* 요약이 없으면 그 까닭을 같은 자리에 적는다 (summary.md SUM-3). 원문이 사라진
                        줄은 아래의 안내가 대신한다. */}
                    {(!dead || hasSummaryText(content)) && (
                      <ContentSummary content={content} clamp={2} className="mt-2" />
                    )}
                    {dead && <p className="mt-2 text-sm text-sub">{copy.library.deadNote}</p>}
                    {content.note !== null && !editing && (
                      <p className="mt-2.5 flex items-baseline gap-2 rounded-xl bg-fill px-3 py-2.5 text-sm text-body">
                        <span className="flex-none text-xs font-semibold text-muted">
                          {copy.library.memo}
                        </span>
                        <span className="min-w-0 [overflow-wrap:anywhere]">{content.note}</span>
                      </p>
                    )}
                    {editing && (
                      <MemoEditor
                        client={client}
                        content={content}
                        onSaved={(saved) => latest.current.update(saved)}
                        onClose={() => setMemoOf(null)}
                      />
                    )}
                  </div>
                  {!selecting && (
                    <div className="-ml-2.5 flex flex-none items-center gap-0.5 roomy:ml-0">
                      {trash ? (
                        <>
                          <RowAction
                            label={copy.library.restoreLabel(title)}
                            onClick={() => restore(content)}
                          >
                            {copy.library.restore}
                          </RowAction>
                          <RowAction
                            danger
                            label={copy.library.foreverLabel(title)}
                            onClick={() => setAsking({ kind: 'forever', content })}
                          >
                            {copy.library.forever}
                          </RowAction>
                        </>
                      ) : (
                        <>
                          <RowAction
                            label={copy.resurfacing.detailsLabel(title)}
                            onClick={() => setDetailId(content.id)}
                          >
                            {copy.resurfacing.details}
                          </RowAction>
                          {!dead && (
                            <a
                              href={content.url}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={copy.library.openLabel(title)}
                              className={`${ACT_CLASS} text-sub hover:text-strong`}
                            >
                              {copy.library.open}
                            </a>
                          )}
                          {all && (
                            <RowAction
                              label={
                                content.note === null
                                  ? copy.library.memoAddLabel(title)
                                  : copy.library.memoEditLabel(title)
                              }
                              onClick={() => setMemoOf({ key: list.key, id: content.id })}
                            >
                              {content.note === null ? copy.library.memoAdd : copy.library.memoEdit}
                            </RowAction>
                          )}
                          <RowAction
                            danger
                            label={copy.library.delLabel(title)}
                            onClick={() => setAsking({ kind: 'delete', content })}
                          >
                            {copy.library.del}
                          </RowAction>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {empty && (
        <div className="mt-6 rounded-3xl border border-line bg-surface px-6 py-9 text-center">
          <p className="text-xl leading-[1.35] font-bold text-strong">{emptyTitle}</p>
          <p className="mt-1.5 text-sub">{emptyDesc}</p>
        </div>
      )}

      {list.moreError !== null && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {list.moreError}
        </p>
      )}
      {list.hasMore && (
        <div className="mt-4">
          <Button variant="weak" size="M" onClick={list.loadMore} disabled={list.loadingMore}>
            {copy.home.more}
          </Button>
        </div>
      )}

      {detail !== undefined && (
        <DetailPanel content={detail} onOpen={() => {}} onClose={() => setDetailId(null)} />
      )}

      {confirm !== null && (
        <ConfirmDialog
          title={confirm.title}
          description={confirm.description}
          confirmLabel={confirm.confirmLabel}
          cancelLabel={copy.search.cancel}
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null)
            confirm.run()
          }}
        />
      )}
    </section>
  )
}
