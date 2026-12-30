'use client'

import { SEARCH_MAX_TERMS, type SearchMatch, type SearchResult } from '@rebomi/api-contract'
import { useEffect, useRef, useState } from 'react'
import { ContentFacts } from '@/library/content-meta'
import { ContentSummary, summaryViewOf } from '@/library/content-summary'
import { ContentThumb } from '@/library/content-thumb'
import { DetailPanel } from '@/resurfacing/detail-panel'
import { useCopy } from '@/shell/locale-context'
import { Button, IconButton } from '@/ui/buttons'
import { ConfirmDialog } from '@/ui/confirm-dialog'
import { matchedWords, pickMatch, segmentsOf } from './evidence'
import { useSearch } from './search-provider'

const H1_SMALL = 'mt-3 mb-1 text-lg font-semibold text-strong'

/** 일치한 부분을 강조한 글. */
function Highlighted({ match }: { match: SearchMatch }) {
  return (
    <>
      {segmentsOf(match.text, match.ranges).map((segment, index) =>
        segment.hit ? (
          <mark key={index} className="rounded bg-mark px-0.5 font-semibold text-strong">
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  )
}

/**
 * 왜 이 콘텐츠가 나왔는지 (search.md SRCH-4, 디자인의 "인용 문장").
 *
 * 근거는 하나만 보인다. 본문·설명에서 일치했으면 그 글을, 제목에서만 일치했으면 어떤
 * 단어인지를, 주소에서만 일치했으면 주소를 보인다. 글자는 달라도 뜻이 가까워 찾은 구절
 * (`kind: 'semantic'`)은 "뜻이 비슷한 문장"이라고 적는다 — 강조할 글자가 없다.
 */
function Evidence({ matches }: { matches: SearchMatch[] }) {
  const copy = useCopy()
  const match = pickMatch(matches)
  if (match === null) return null

  const label =
    match.field === 'title'
      ? copy.search.titleMatch
      : match.field === 'url'
        ? copy.search.urlMatch
        : match.field === 'note'
          ? copy.search.noteMatch
          : match.field === 'summary'
            ? copy.search.summaryMatch
            : match.kind === 'semantic'
              ? copy.search.similar
              : copy.search.related
  const words = match.field === 'title' ? matchedWords(match) : []

  return (
    <div className="mt-1 rounded-xl bg-fill px-3.5 py-2.5">
      <div className="text-xs font-semibold text-muted">{label}</div>
      {match.field === 'title' ? (
        words.length > 0 && <div className="text-sm text-body">{copy.search.titleWords(words)}</div>
      ) : (
        <div className={`text-sm text-body ${match.field === 'url' ? 'break-all' : ''}`}>
          <Highlighted match={match} />
        </div>
      )}
    </div>
  )
}

/**
 * 결과 하나의 더 보기 메뉴. 삭제 하나다. 디자인(RbActions)은 원문이 사라진 콘텐츠에서 "원문
 * 보기" 대신 삭제를 버튼으로 앞에 두지만, 검색 결과는 그러지 않는다 — 링크 소멸인 결과에도
 * "원문 보기"를 두고, 열면 생존을 다시 확인해 달라고 청한다 (2026-12-10 결정, import.md §5).
 */
function RowMenu({ onDelete }: { onDelete: () => void }) {
  const copy = useCopy()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  // 바깥을 누르거나 Esc를 누르면 닫는다.
  useEffect(() => {
    if (!open) return

    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      root.current?.querySelector('button')?.focus()
    }

    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={root} className="relative ml-auto">
      <IconButton
        size="S"
        aria-label={copy.search.menu}
        title={copy.search.menu}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </IconButton>

      {open && (
        <div
          role="menu"
          aria-label={copy.search.menu}
          className="absolute top-[calc(100%+6px)] right-0 z-20 w-max min-w-40 rounded-2xl border border-line bg-floating p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.14)]"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false)
              onDelete()
            }}
            className="flex h-10 w-full cursor-pointer items-center rounded-[10px] px-3 text-left text-danger hover:bg-fill-pressed"
          >
            {copy.search.deleteLong}
          </button>
        </div>
      )}
    </div>
  )
}

function ResultRow({
  result,
  now,
  onOpen,
  onDetail,
  onDelete,
}: {
  result: SearchResult
  now: Date
  onOpen: () => void
  onDetail: () => void
  onDelete: () => void
}) {
  const copy = useCopy()
  const { content, matches } = result
  const title = content.title ?? content.url
  // 한 줄 요약에서 일치했으면 화면의 요약 안에서 강조한다. 같은 글을 근거 상자에 또 싣지 않는다.
  const inSummary = matches.find(
    (match) => match.field === 'summary' && match.text === content.summary,
  )

  return (
    <article className="flex flex-col gap-1.5 border-t border-line py-5">
      {/* 대표 이미지는 있을 때만 오른쪽에 둔다 (디자인에 없지만 넣기로 했다, 2026-12-03). */}
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <ContentFacts content={content} now={now} />
          <h2 className="text-lg leading-[1.4] font-semibold [overflow-wrap:anywhere] text-pretty text-strong">
            {title}
          </h2>
          <ContentSummary content={content} ranges={inSummary?.ranges} />
        </div>
        <ContentThumb url={content.imageUrl} className="mt-1 h-[72px] w-24 flex-none rounded-xl" />
      </div>
      <Evidence matches={matches.filter((match) => match !== inSummary)} />

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <a
          href={content.url}
          target="_blank"
          rel="noreferrer"
          // 새 탭으로 여는 가운데 클릭도 원문을 연 것이다. 링크 소멸인 콘텐츠에서도 감추지 않는다.
          onClick={onOpen}
          onAuxClick={(event) => {
            if (event.button === 1) onOpen()
          }}
          aria-label={copy.home.openLabel(title)}
          className="inline-flex h-8 items-center rounded-[10px] bg-link-weak px-3 text-[13px] leading-[1.252] font-semibold text-link hover:opacity-80"
        >
          {copy.home.open}
        </a>
        <button
          type="button"
          onClick={onDetail}
          aria-label={copy.resurfacing.detailsLabel(title)}
          className="inline-flex h-8 cursor-pointer items-center rounded-[10px] bg-fill px-3 text-[13px] leading-[1.252] font-semibold text-strong hover:bg-fill-pressed"
        >
          {copy.resurfacing.details}
        </button>
        <RowMenu onDelete={onDelete} />
      </div>
    </article>
  )
}

const SKELETON_ROWS = [
  ['w-[30%]', 'w-[70%]', 'w-[92%]'],
  ['w-[24%]', 'w-[56%]', 'w-[84%]'],
  ['w-[28%]', 'w-[64%]', 'w-[78%]'],
] as const

/**
 * 검색 화면 (search.md SRCH-4~6, 디자인 RebomiWeb의 검색).
 *
 * 뜻으로 찾은 근거는 "뜻이 비슷한 문장"으로 보인다 (`Evidence`). 요약이 아직 준비 중인
 * 결과가 섞여 있으면 제목 옆에 그것은 제목과 주소로 찾았다고 알린다. 디자인의 다른 근거
 * 보기("일치한 단어" 칩, "뜻이 비슷해요" 배지)는 없다.
 *
 * 입력 전 화면은 요금제를 따른다 (2026-12-10 결정): 뜻으로도 찾는 체험·유료에는 문장으로
 * 적어 보라는 설명과 예시 검색어를, 키워드로만 찾는 읽기 전용 계정과 요금제를 모를 때는 단어로 찾는다는
 * 설명만 보인다. 예시를 누르면 그 문장을 검색창에 넣고 찾는다.
 */
export function SearchScreen({ now: clock = () => new Date() }: { now?: () => Date }) {
  const copy = useCopy()
  const search = useSearch()
  const { view } = search
  // 저장일 표기의 기준 시각. 화면이 뜰 때 한 번 정한다.
  const [now] = useState(clock)
  const [deleting, setDeleting] = useState<SearchResult | null>(null)
  // 자세히 보기로 연 결과와 그 순위. 패널에서 원문을 열면 그 결과를 연 것으로 센다.
  const [detail, setDetail] = useState<{ result: SearchResult; rank: number } | null>(null)
  // 받은 결과 가운데 요약을 아직 만드는 것이 있을 때만 그 안내를 붙인다 — 없는데 말하지 않는다.
  const somePending =
    view.kind === 'results' &&
    view.items.some((result) => summaryViewOf(result.content).kind === 'pending')

  return (
    <section aria-label={copy.search.results} className="max-w-[880px]">
      {view.kind === 'idle' && (
        <>
          <h1 className="mt-3 mb-1 text-2xl leading-[1.35] font-bold text-strong">
            {copy.search.placeholder}
          </h1>
          {search.semantic ? (
            <>
              <p className="text-sub">{copy.search.idleDesc}</p>
              <button
                type="button"
                onClick={() => search.submit(copy.search.idleExample)}
                className="mt-4 cursor-pointer rounded-xl bg-fill px-3.5 py-2.5 text-left text-body hover:bg-fill-pressed"
              >
                {copy.search.idleExample}
              </button>
            </>
          ) : (
            <p className="text-sub">{copy.search.idleDescReadOnly}</p>
          )}
        </>
      )}

      {view.kind === 'loading' && (
        <>
          <p role="status" className="mt-3 mb-2 text-sub">
            {copy.search.searching}
          </p>
          <div aria-hidden="true">
            {SKELETON_ROWS.map(([meta, title, text]) => (
              <div key={title} className="flex flex-col gap-2.5 border-t border-line py-5">
                <div className={`h-3 rounded-md bg-fill ${meta}`} />
                <div className={`h-[18px] rounded-md bg-fill ${title}`} />
                <div className={`h-3.5 rounded-md bg-fill ${text}`} />
              </div>
            ))}
          </div>
        </>
      )}

      {view.kind === 'empty' && (
        <>
          <h1 className={H1_SMALL}>{copy.search.noMatch}</h1>
          <p className="text-sub">
            {copy.search.emptyLine1}
            <br />
            {copy.search.emptyLine2}
          </p>
        </>
      )}

      {/* 받지 못한 것을 결과 없음처럼 보이게 하지 않는다. */}
      {view.kind === 'failed' &&
        (view.reason === 'invalid' ? (
          <>
            <h1 className={H1_SMALL}>{copy.search.tooLong}</h1>
            <p className="text-sub">{copy.search.tooLongDesc(SEARCH_MAX_TERMS)}</p>
          </>
        ) : (
          <>
            <h1 className={H1_SMALL}>{copy.search.failed}</h1>
            <p className="mb-4 text-sub">
              {copy.search.errLine1}
              <br />
              {copy.search.errLine2}
            </p>
            <Button variant="weak" size="M" onClick={search.retry}>
              {copy.home.retry}
            </Button>
          </>
        ))}

      {view.kind === 'results' && (
        <>
          <div className="mt-3 mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-[17px] font-semibold text-strong">
              {/* 전체 개수는 서버가 주지 않는다. 다 받았을 때만 센다. */}
              {search.hasMore || view.items.length === 0
                ? copy.search.results
                : copy.search.found(view.items.length)}
            </h1>
            {somePending && (
              <span className="text-[13px] text-muted">{copy.search.pendingNote}</span>
            )}
          </div>

          {view.items.map((result, index) => (
            <ResultRow
              key={result.content.id}
              result={result}
              now={now}
              onOpen={() => search.opened(result, index + 1)}
              onDetail={() => setDetail({ result, rank: index + 1 })}
              onDelete={() => setDeleting(result)}
            />
          ))}

          {search.moreError !== null && (
            <p role="alert" className="mt-3 text-sm text-danger">
              {search.moreError}
            </p>
          )}
          {search.hasMore && (
            <div className="mt-4">
              <Button
                variant="weak"
                size="M"
                onClick={search.loadMore}
                disabled={search.loadingMore}
              >
                {copy.search.more}
              </Button>
            </div>
          )}
        </>
      )}

      {detail !== null && (
        <DetailPanel
          content={detail.result.content}
          onOpen={() => search.opened(detail.result, detail.rank)}
          onClose={() => setDetail(null)}
        />
      )}

      {deleting !== null && (
        <ConfirmDialog
          title={copy.search.deleteTitle}
          description={copy.search.deleteDesc}
          confirmLabel={copy.search.deleteLong}
          cancelLabel={copy.search.cancel}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            search.trash(deleting)
            setDeleting(null)
          }}
        />
      )}
    </section>
  )
}
