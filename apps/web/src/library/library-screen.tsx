'use client'

import type { ApiClient } from '@rebomi/api-client'
import type { Content, ImportedFolder } from '@rebomi/api-contract'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useCopy } from '@/shell/locale-context'
import { Button } from '@/ui/buttons'
import { ConfirmDialog } from '@/ui/confirm-dialog'
import { useToast } from '@/ui/toast'
import { ContentFacts } from './content-meta'
import { ContentSummary, summaryViewOf } from './content-summary'
import { useLibraryContext } from './library-provider'
import { useLibraryQuery, type LibraryView } from './library-query'
import { useLibraryList } from './use-library-list'

type Client = Pick<
  ApiClient,
  | 'listContents'
  | 'listImportedFolders'
  | 'trashContent'
  | 'restoreContent'
  | 'deleteContent'
  | 'emptyTrash'
>

/** 확인을 기다리는 동작. */
type Asking =
  { kind: 'delete'; content: Content } | { kind: 'forever'; content: Content } | { kind: 'empty' }

const SELECT_CLASS =
  'h-10 max-w-full cursor-pointer rounded-xl border border-line bg-surface px-3.5 text-[15px] text-strong'

/** 전체·휴지통을 고르는 칩 (디자인의 Chip). */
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

/**
 * 보관함과 휴지통 (디자인 RebomiLibrary의 웹, library.md LIB-1·3·4·6·9).
 *
 * 한 화면의 두 보기다. 보기·정렬·폴더는 주소에 있다(`library-query.ts`). 보관함은 휴지통에
 * 있지 않은 모든 콘텐츠이고, 삭제는 확인을 거쳐 휴지통으로 보낸다(되돌릴 수 있다). 휴지통의
 * 완전히 지우기와 비우기는 되돌릴 수 없어 확인만 있고 되돌리기가 없다.
 *
 * 디자인에 있지만 여기 없는 것: 메모와 "고르기"(#83), 정리 보기(#85).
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
  const { load, items } = list
  const ready = load.kind === 'ready'
  const empty = ready && items.length === 0 && !list.hasMore
  // 전체 개수는 서버가 주지 않는다. 다 받았을 때만 센다.
  const total = ready && !list.hasMore ? items.length : null

  // 주소의 폴더가 목록에 없어도(그 사이 비었다) 고른 것으로 보인다.
  const folderPaths = folders.map((folder) => folder.path)
  if (query.folder !== null && !folderPaths.includes(query.folder)) folderPaths.push(query.folder)

  // 처리 중인 항목은 앱 틀의 목록이 다시 확인하고 있다. 그쪽이 가진 새 값을 쓴다.
  const fresh = new Map(library.items.map((item) => [item.id, item]))
  const shown = trash
    ? items
    : items.map((item) => (item.metadataStatus === 'pending' ? (fresh.get(item.id) ?? item) : item))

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
    ['trash', copy.library.trash],
  ]

  const [emptyTitle, emptyDesc] = trash
    ? copy.library.emptyTrashed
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
    <section className="mx-auto max-w-[820px]">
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
      ) : (
        <div className="mt-5 flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2.5">
          <select
            aria-label={copy.library.sortLabel}
            value={query.sort}
            onChange={(event) =>
              change({ sort: event.target.value === 'oldest' ? 'oldest' : 'recent' })
            }
            className={SELECT_CLASS}
          >
            <option value="recent">{copy.library.newest}</option>
            <option value="oldest">{copy.library.oldest}</option>
          </select>
          {folderPaths.length > 0 && (
            <select
              aria-label={copy.library.folderLabel}
              value={query.folder ?? ''}
              onChange={(event) => change({ folder: event.target.value || null })}
              className={SELECT_CLASS}
            >
              <option value="">{copy.library.allFolders}</option>
              {folderPaths.map((path) => (
                <option key={path} value={path}>
                  {path}
                </option>
              ))}
            </select>
          )}
          <span className="flex-1" />
          {total !== null && total > 0 && (
            <span className="text-sub">{copy.library.count(total)}</span>
          )}
        </div>
      )}

      {load.kind === 'loading' && (
        <p role="status" className="mt-3 py-5 text-sub">
          {copy.home.loading}
        </p>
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
            return (
              <li
                key={content.id}
                className="flex flex-col gap-x-3.5 gap-y-1 border-t border-line py-5 first:border-t-0 roomy:flex-row roomy:items-start"
              >
                <div className="min-w-0 flex-1">
                  <h2 className="text-[17px] leading-[1.4] font-semibold [overflow-wrap:anywhere] text-strong">
                    {title}
                  </h2>
                  <div className="mt-[3px]">
                    <ContentFacts content={content} now={now} />
                  </div>
                  {summaryViewOf(content).kind === 'summary' && (
                    <ContentSummary content={content} clamp={2} className="mt-2" />
                  )}
                  {dead && <p className="mt-2 text-sm text-sub">{copy.library.deadNote}</p>}
                </div>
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
