'use client'

import type { ResurfacingCard } from '@rebomi/api-contract'
import { useEffect, useId, useRef, useState } from 'react'
import { ContentSummary, summaryViewOf } from '@/library/content-summary'
import { ContentThumb } from '@/library/content-thumb'
import { formatSavedAgo } from '@/library/labels'
import { LIBRARY_PATH } from '@/library/library-query'
import { RESURFACING_SETTINGS_PATH } from '@/shell/app-shell'
import { useCopy } from '@/shell/locale-context'
import { ArrowLink, Button, ButtonLink, IconButton } from '@/ui/buttons'
import { ConfirmDialog } from '@/ui/confirm-dialog'
import { Bone, Loading, TextBone } from '@/ui/skeleton'
import { DetailPanel } from './detail-panel'
import { ResurfacingCardView } from './resurfacing-card'
import { useResurfacingContext } from './resurfacing-provider'
import type { MailAsk } from './use-mail-ask'
import type { Resurfacing } from './use-resurfacing'
import { useResurfacingView } from './view-store'

/** 이만큼 넘게 끌고 놓으면 그 방향의 동작을 한다. */
const SWIPE_PX = 96
/** 카드가 날아가는 시간. 아래 `transition` 과 같다. */
const FLY_MS = 280
const MOTION = 'transition-[transform,opacity] duration-[280ms] ease-[cubic-bezier(.25,.1,.25,1)]'

/** 움직임을 줄여야 하는가. 알 수 없으면 줄인다. */
const calm = () =>
  typeof window.matchMedia !== 'function' ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * 더 보기 메뉴 (디자인 RbActions에서 버튼으로 나온 것을 뺀 나머지). 카드에서는 재노출 중단
 * 하나이고 위로 열린다. 목록의 줄(`row`)에서는 작은 버튼에 아래로 열리고, 자세히 보기도 여기
 * 있다.
 */
function CardMenu({
  onStop,
  onDetail,
  row = false,
}: {
  onStop: () => void
  onDetail?: () => void
  row?: boolean
}) {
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
    <div
      ref={root}
      className={`relative flex-none ${row ? 'ml-auto' : ''} ${open || !row ? 'z-[6]' : ''}`}
    >
      <IconButton
        size={row ? 'S' : 'L'}
        aria-label={copy.resurfacing.more}
        title={copy.resurfacing.more}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <svg
          width={row ? 20 : 22}
          height={row ? 20 : 22}
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
        >
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </IconButton>

      {open && (
        <div
          role="menu"
          aria-label={copy.resurfacing.more}
          className={`absolute right-0 z-20 w-max min-w-40 rounded-2xl border border-line bg-floating p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.14)] ${
            row ? 'top-[calc(100%+6px)]' : 'bottom-[calc(100%+6px)]'
          }`}
        >
          {onDetail && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false)
                onDetail()
              }}
              className="flex h-10 w-full cursor-pointer items-center rounded-[10px] px-3 text-left text-strong hover:bg-fill-pressed"
            >
              {copy.resurfacing.details}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false)
              onStop()
            }}
            className="flex h-10 w-full cursor-pointer items-center rounded-[10px] px-3 text-left text-strong hover:bg-fill-pressed"
          >
            {copy.resurfacing.stop}
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * 카드 넘기기 (디자인 RebomiWeb의 기본 홈). 맨 위 카드 한 장을 옆으로 민다.
 *
 * 디자인은 왼쪽이 넘기기, 오른쪽이 보관이다. 보관을 없애면서(2026-11-30) 밀기를 다시 정했다
 * (2026-12-03): **왼쪽은 삭제하기, 오른쪽은 나중에 다시 보기**. 넘기기는 버튼으로 한다.
 * 삭제는 밀어도 확인을 거친다 — 카드는 제자리로 돌아오고 확인 창이 뜬다.
 * 버튼과 키보드(← →)도 같은 동작을 한다.
 */
function Deck({
  resurfacing,
  now,
  onDetail,
  onDelete,
}: {
  resurfacing: Resurfacing
  now: Date
  onDetail: (card: ResurfacingCard) => void
  onDelete: (card: ResurfacingCard) => void
}) {
  const copy = useCopy()
  const t = copy.resurfacing
  const { cards, index } = resurfacing
  const card = cards[index]!
  const nextCard = cards[index + 1]

  const top = useRef<HTMLDivElement>(null)
  const next = useRef<HTMLDivElement>(null)
  const busy = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const drag = useRef({ pointer: undefined as number | undefined, x: 0, y: 0, dx: 0, on: false })

  useEffect(() => () => clearTimeout(timer.current), [])

  // 되돌려서 다시 보이는 카드로 초점을 옮긴다 — "되돌리기"를 누르면 알림이 닫혀 초점이 갈 곳이
  // 없고, 화면 읽기 프로그램은 카드가 돌아온 것을 알 수 없다. 초점이 다른 곳에 있으면 뺏지
  // 않는다 — 되돌린 뒤에 보기를 바꾸는 버튼을 눌렀을 때 초점은 그 버튼에 남는다.
  const restoredId = resurfacing.restored?.contentId
  const cardId = card.content.id
  useEffect(() => {
    if (restoredId === cardId && document.activeElement === document.body) top.current?.focus()
  }, [restoredId, cardId])

  const stamps = (shown: 'later' | 'delete' | null, opacity = 1) => {
    top.current?.querySelectorAll<HTMLElement>('[data-stamp]').forEach((stamp) => {
      stamp.style.opacity = stamp.dataset.stamp === shown ? String(opacity) : '0'
    })
  }

  /** 끄는 동안 카드를 손가락에 붙인다. `live` 가 아니면 부드럽게 제자리로 돌아간다. */
  const paint = (x: number, live: boolean) => {
    const el = top.current
    if (!el) return
    const progress = Math.min(Math.abs(x) / 110, 1)
    el.style.transition = live ? 'none' : ''
    el.style.transform = x ? `translate(${x}px,${Math.abs(x) * 0.04}px) rotate(${x / 22}deg)` : ''
    if (next.current) {
      next.current.style.transition = live ? 'none' : ''
      next.current.style.transform = x
        ? `translateY(${10 * (1 - progress)}px) scale(${0.95 + 0.05 * progress})`
        : ''
    }
    stamps(x > 0 ? 'later' : x < 0 ? 'delete' : null, progress)
  }

  /** 카드를 날려 보낸 뒤에 상태를 바꾼다. 나중에는 오른쪽으로, 넘기기는 뒤로 물러난다. */
  const fly = (kind: 'skip' | 'later') => {
    const run = kind === 'skip' ? resurfacing.skip : () => resurfacing.later(card)
    const el = top.current
    if (!el || calm()) return run()
    if (busy.current) return
    busy.current = true

    el.style.transition = ''
    if (kind === 'later') {
      el.style.transform = `translate(${el.offsetWidth + 120}px,36px) rotate(14deg)`
      stamps('later')
    } else {
      el.style.transform = 'translateY(18px) scale(.92)'
      el.style.opacity = '0'
    }
    if (next.current) {
      next.current.style.transition = ''
      next.current.style.transform = 'translateY(0) scale(1)'
    }
    timer.current = setTimeout(() => {
      busy.current = false
      run()
    }, FLY_MS)
  }

  const askDelete = () => {
    paint(0, false)
    onDelete(card)
  }

  return (
    <>
      {/* 날아가는 카드가 옆으로는 보이고 위아래로는 잘린다. */}
      <div className="-my-4 overflow-x-visible overflow-y-clip py-4">
        <div className="relative h-[clamp(500px,calc(100dvh-340px),600px)]">
          {cards[index + 2] && (
            <div
              aria-hidden="true"
              className="absolute inset-0 bottom-5 origin-bottom translate-y-5 scale-90 rounded-3xl border border-line bg-surface"
            />
          )}
          {nextCard && (
            <div
              key={nextCard.content.id}
              ref={next}
              aria-hidden="true"
              inert
              className={`pointer-events-none absolute inset-0 bottom-5 origin-bottom translate-y-2.5 scale-95 ${MOTION}`}
            >
              <ResurfacingCardView card={nextCard} now={now} />
            </div>
          )}
          <div
            key={card.content.id}
            ref={top}
            role="group"
            aria-label={t.cardLabel}
            tabIndex={0}
            className={`absolute inset-0 bottom-5 cursor-grab touch-pan-y rounded-3xl active:cursor-grabbing ${MOTION}`}
            onPointerDown={(event) => {
              if (event.button || busy.current) return
              if (event.target instanceof Element && event.target.closest('button,a,input')) return
              drag.current = {
                pointer: event.pointerId,
                x: event.clientX,
                y: event.clientY,
                dx: 0,
                on: false,
              }
            }}
            onPointerMove={(event) => {
              const state = drag.current
              if (state.pointer !== event.pointerId) return
              const x = event.clientX - state.x
              const y = event.clientY - state.y
              if (!state.on) {
                // 위아래로 움직이는 것은 화면을 굴리는 것이다.
                if (Math.abs(x) < 8 || Math.abs(x) < Math.abs(y)) return
                state.on = true
                try {
                  event.currentTarget.setPointerCapture(event.pointerId)
                } catch {
                  // 잡지 못해도 끌 수는 있다.
                }
              }
              state.dx = x
              paint(x, true)
            }}
            onPointerUp={(event) => {
              const state = drag.current
              if (state.pointer !== event.pointerId) return
              state.pointer = undefined
              if (!state.on) return
              state.on = false
              if (state.dx > SWIPE_PX) fly('later')
              else if (state.dx < -SWIPE_PX) askDelete()
              else paint(0, false)
            }}
            onPointerCancel={() => {
              drag.current.pointer = undefined
              drag.current.on = false
              paint(0, false)
            }}
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget) return
              if (event.key === 'ArrowLeft') {
                event.preventDefault()
                askDelete()
              }
              if (event.key === 'ArrowRight') {
                event.preventDefault()
                fly('later')
              }
            }}
          >
            <ResurfacingCardView
              card={card}
              now={now}
              justOpened={resurfacing.justOpened(card.content.id)}
              onOpen={() => resurfacing.open(card)}
              onDetail={() => onDetail(card)}
            />
            <div
              data-stamp="later"
              aria-hidden="true"
              className="pointer-events-none absolute top-4 left-4 rounded-[10px] bg-strong px-3 py-1.5 text-[15px] font-bold text-bg opacity-0 transition-opacity duration-[120ms]"
            >
              {t.later}
            </div>
            <div
              data-stamp="delete"
              aria-hidden="true"
              className="pointer-events-none absolute top-4 right-4 rounded-[10px] bg-strong px-3 py-1.5 text-[15px] font-bold text-bg opacity-0 transition-opacity duration-[120ms]"
            >
              {t.del}
            </div>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 pt-3 pb-1">
        <div className={`flex-none ${index === 0 ? 'opacity-30' : ''}`}>
          <IconButton
            size="L"
            aria-label={t.backLong}
            title={t.prev}
            aria-disabled={index === 0}
            onClick={() => {
              if (index > 0) resurfacing.back()
            }}
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9 14L4 9l5-5" />
              <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
            </svg>
          </IconButton>
        </div>
        <Button variant="weak" fullWidth onClick={() => fly('skip')}>
          {t.skip}
        </Button>
        <Button variant="weak" fullWidth aria-label={t.laterLong} onClick={() => fly('later')}>
          {t.later}
        </Button>
        <Button variant="weak" fullWidth aria-label={t.deleteLong} onClick={askDelete}>
          {t.del}
        </Button>
        <CardMenu onStop={() => resurfacing.stop(card)} />
      </div>
      <p className="mt-1.5 text-center text-[13px] text-muted">{t.hint}</p>
    </>
  )
}

const Dot = () => <span aria-hidden="true">·</span>

/**
 * 목록의 한 줄 (디자인 RebomiWeb의 "목록으로 보기", RES-10): 출처·저장일·본문 상태 → 제목 →
 * 요약 → 동작(RbActions `two`, S), 오른쪽에 대표 이미지.
 *
 * 동작은 카드와 같다: 원문 보기, 나중에, 삭제, 더 보기(자세히 보기·재노출 중단). 원문이 사라진
 * 줄에는 디자인대로 원문 보기와 나중에가 없다 — 삭제와 더 보기만 있다.
 */
function ListRow({
  card,
  now,
  justOpened,
  restored,
  onOpen,
  onDetail,
  onLater,
  onStop,
  onDelete,
}: {
  card: ResurfacingCard
  now: Date
  justOpened: boolean
  /** 방금 되돌려 다시 보이는 줄이다. 초점을 이 줄로 옮긴다 (`Deck` 과 같다). */
  restored: boolean
  onOpen: () => void
  onDetail: () => void
  onLater: () => void
  onStop: () => void
  onDelete: () => void
}) {
  const copy = useCopy()
  const t = copy.resurfacing
  const { content } = card
  const titleId = useId()
  const row = useRef<HTMLElement>(null)
  const title = content.title ?? content.url
  const dead = content.linkState === 'dead'
  const openedLabel = justOpened ? t.justOpened : card.openedAt !== null ? t.opened : null

  useEffect(() => {
    if (restored && document.activeElement === document.body) row.current?.focus()
  }, [restored])

  return (
    <article
      ref={row}
      aria-labelledby={titleId}
      data-card={content.id}
      tabIndex={-1}
      className="flex gap-6 border-t border-line py-5"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[13px] text-muted">
          <span>{content.domain}</span>
          <Dot />
          <time dateTime={content.savedAt}>{formatSavedAgo(content.savedAt, now, copy)}</time>
          <Dot />
          <span>{copy.extraction[content.extractionLevel]}</span>
          {openedLabel !== null && (
            <>
              <Dot />
              <span>{openedLabel}</span>
            </>
          )}
        </div>
        <h2
          id={titleId}
          className="text-lg leading-[1.4] font-semibold [overflow-wrap:anywhere] text-pretty text-strong"
        >
          {title}
        </h2>
        {dead && (
          <span className="text-xs font-semibold text-muted">
            {summaryViewOf(content).kind === 'summary' ? t.labelDead : t.dGone}
          </span>
        )}
        {/* 사라진 원문의 요약은 위의 이름표가 이미 AI 요약임을 밝힌다. */}
        <ContentSummary content={content} label={!dead} />

        <div className="mt-2 flex flex-wrap items-center gap-2">
          {!dead && (
            <a
              href={content.url}
              target="_blank"
              rel="noreferrer"
              onClick={onOpen}
              // 새 탭으로 여는 가운데 클릭도 원문을 연 것이다.
              onAuxClick={(event) => {
                if (event.button === 1) onOpen()
              }}
              aria-label={copy.home.openLabel(title)}
              className="inline-flex h-8 items-center rounded-[10px] bg-brand px-3 text-[13px] leading-[1.252] font-semibold text-on-brand hover:opacity-90"
            >
              {copy.home.open}
            </a>
          )}
          {!dead && (
            <Button variant="weak" size="S" aria-label={t.laterLong} onClick={onLater}>
              {t.later}
            </Button>
          )}
          <Button variant="danger" size="S" aria-label={t.deleteLong} onClick={onDelete}>
            {t.del}
          </Button>
          <CardMenu row onDetail={onDetail} onStop={onStop} />
        </div>
      </div>
      <ContentThumb url={content.imageUrl} className="h-[88px] w-[132px] flex-none rounded-xl" />
    </article>
  )
}

/**
 * 불러오는 동안의 자리. 뒤에 올 수 있는 것(회차가 없다는 안내, 카드, 마쳤다는 화면) 가운데
 * 카드 넘기기(`Deck`)와 같은 상자를 쓴다: 카드 한 장, 버튼 줄, 안내 한 줄. 회차가 없거나 다
 * 본 날에는 뒤에 오는 것이 이보다 낮다.
 */
/**
 * 지난번에 이 자리에 무엇이 있었는지 — 카드 덱인지, 안내·마침 카드인지. 둘의 높이가 300px 넘게
 * 달라서, 불러오는 동안의 뼈대를 지난번 모양으로 잡아야 아래 "최근 저장"이 밀리지 않는다.
 * 처음 온 브라우저는 회차가 없을 때의 작은 카드로 본다.
 */
export const RESURFACING_SHAPE_STORAGE_KEY = 'rebomi.resurfacing.shape'
type Shape = 'deck' | 'card'

function rememberedShape(): Shape {
  try {
    return window.localStorage.getItem(RESURFACING_SHAPE_STORAGE_KEY) === 'deck' ? 'deck' : 'card'
  } catch {
    return 'card'
  }
}

function rememberShape(shape: Shape) {
  try {
    window.localStorage.setItem(RESURFACING_SHAPE_STORAGE_KEY, shape)
  } catch {
    // 저장소를 못 쓰는 브라우저에서는 늘 작은 카드로 잡는다.
  }
}

/** 회차가 없을 때의 안내 카드와 같은 자리. */
function CardSkeleton() {
  return (
    <div data-testid="resurfacing-skeleton-card" className="rounded-3xl bg-surface p-8">
      <div className="mb-1 text-lg">
        <TextBone className="w-56" />
      </div>
      <div>
        <TextBone className="w-[70%]" />
      </div>
      <div>
        <TextBone className="w-[58%]" />
      </div>
    </div>
  )
}

function DeckSkeleton() {
  const t = useCopy().resurfacing

  return (
    <>
      <div
        data-testid="resurfacing-skeleton-deck"
        className="relative h-[clamp(500px,calc(100dvh-340px),600px)]"
      >
        <div className="absolute inset-0 bottom-5 flex flex-col gap-2 rounded-3xl border border-line bg-surface px-5 pt-6 pb-5 text-[15px] leading-[1.5]">
          <div className="text-[22px] leading-[1.4] font-bold">
            <TextBone className="w-[78%]" />
          </div>
          <div className="text-[13px]">
            <TextBone className="w-36" />
          </div>
          <div className="mt-1 text-[17px] leading-[1.55]">
            <TextBone className="w-full" />
            <TextBone className="w-full" />
            <TextBone className="w-[62%]" />
          </div>
          <Bone className="mt-auto h-12 rounded-[14px]" />
        </div>
      </div>

      <div className="flex items-center gap-2 pt-3 pb-1">
        <Bone className="size-12 flex-none rounded-2xl" />
        <Bone className="h-12 flex-1 rounded-[14px]" />
        <Bone className="h-12 flex-1 rounded-[14px]" />
        <Bone className="h-12 flex-1 rounded-[14px]" />
        <Bone className="size-12 flex-none rounded-2xl" />
      </div>
      {/* 안내 글은 늘 같다. 보이지 않게 두어 줄이 넘어가는 좁은 화면에서도 같은 높이를 잡는다. */}
      <p className="invisible mt-1.5 text-center text-[13px]">{t.hint}</p>
    </>
  )
}

/** 목록 보기의 뼈대. 줄 수는 미리 알 수 없어 세 줄을 둔다. */
function ListSkeleton() {
  return (
    <div data-testid="resurfacing-skeleton-list">
      {(['w-[64%]', 'w-[48%]', 'w-[72%]'] as const).map((title) => (
        <div key={title} className="flex flex-col gap-1.5 border-t border-line py-5">
          <div className="text-[13px]">
            <TextBone className="w-44 max-w-full" />
          </div>
          <div className="text-lg leading-[1.4]">
            <TextBone className={title} />
          </div>
          <div>
            <TextBone className="w-full" />
            <TextBone className="w-[58%]" />
          </div>
          <div className="mt-2 flex gap-2">
            <Bone className="h-8 w-[74px] rounded-[10px]" />
            <Bone className="h-8 w-[58px] rounded-[10px]" />
            <Bone className="h-8 w-[46px] rounded-[10px]" />
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * 메일로도 받을지 권하는 카드 (`use-mail-ask.ts`). `placeholder` 면 같은 크기의 빈 카드다 —
 * 권할지 정해지기 전에 자리를 잡아 둔다.
 */
function MailAskCard({
  mailAsk,
  placeholder = false,
}: {
  mailAsk: MailAsk
  placeholder?: boolean
}) {
  const t = useCopy().resurfacing
  const hidden = placeholder ? 'invisible' : ''

  return (
    <div
      role={placeholder ? undefined : 'group'}
      aria-labelledby={placeholder ? undefined : 'resurfacing-mail-ask'}
      inert={placeholder}
      className="mb-5 rounded-3xl border border-line bg-surface p-5"
    >
      <h2
        id={placeholder ? undefined : 'resurfacing-mail-ask'}
        className={`text-[17px] font-semibold text-strong ${hidden}`}
      >
        {t.mailAskTitle}
      </h2>
      <p className={`mt-1 text-[15px] text-sub ${hidden}`}>{t.mailAskDesc}</p>
      <div className={`mt-3.5 flex flex-wrap gap-2 ${hidden}`}>
        <Button size="M" disabled={mailAsk.busy} aria-busy={mailAsk.busy} onClick={mailAsk.accept}>
          {t.mailAskAccept}
        </Button>
        <Button variant="weak" size="M" disabled={mailAsk.busy} onClick={mailAsk.dismiss}>
          {t.mailAskDismiss}
        </Button>
      </div>
    </div>
  )
}

/** "오늘의 재발견" 구역의 너비. 첫 사용 안내(`home-screen.tsx`)도 같은 자리에 놓인다. */
export const RESURFACING_SECTION_CLASS = 'mx-auto mt-3 max-w-[560px] wide:mx-0 wide:max-w-[600px]'
/** 목록 보기일 때의 너비 (디자인의 780px). 홈은 그때 한 단이다 (`home-screen.tsx`). */
export const RESURFACING_LIST_SECTION_CLASS = 'mt-3 max-w-[780px]'

/**
 * "오늘의 재발견" 머리: 제목, 지금 몇 번째 카드인지(카드를 넘기는 동안만), 보기를 바꾸는
 * 버튼(카드가 있을 때만, RES-10), 재노출 설정으로 가는 링크 (RES-6). 목록 보기(`sub`)에서는
 * 제목 아래에 한 줄이 붙는다. 저장한 것이 없는 첫 사용 화면에도 같은 머리가 있다.
 *
 * 보기를 바꾸는 버튼의 이름은 누르면 바뀔 보기다("목록으로 보기" ↔ "하나씩 보기", 디자인의
 * `viewLabel`). 이름이 바뀌므로 `aria-pressed` 는 두지 않는다 — 둘을 함께 쓰면 거꾸로 읽힌다.
 */
export function ResurfacingHeading({
  position,
  toggle,
  sub = false,
}: {
  position?: { index: number; total: number }
  toggle?: { label: string; onToggle: () => void }
  sub?: boolean
}) {
  const t = useCopy().resurfacing

  return (
    // 좁은 화면에서 버튼과 링크가 제목 옆에 들어가지 않으면 다음 줄로 내려간다.
    <div
      className={`mb-5 flex flex-wrap justify-between gap-x-4 gap-y-1 ${sub ? 'items-end' : 'items-baseline'}`}
    >
      <div className="min-w-0">
        <div className="flex items-baseline gap-3">
          <h1 id="resurfacing-heading" className="text-2xl leading-[1.35] font-bold text-strong">
            {t.today}
          </h1>
          {position && (
            <span
              aria-label={t.position(position.index, position.total)}
              className="text-sm text-muted tabular-nums"
            >
              {position.index} / {position.total}
            </span>
          )}
        </div>
        {sub && <p className="mt-1 text-sub">{t.sub}</p>}
      </div>
      <div className="ml-auto flex flex-none items-center gap-5">
        {toggle && (
          <button
            type="button"
            onClick={toggle.onToggle}
            className="inline-flex flex-none cursor-pointer items-center text-sm leading-[1.5] font-medium text-link hover:underline"
          >
            {toggle.label}
          </button>
        )}
        <ArrowLink href={RESURFACING_SETTINGS_PATH}>{t.settings}</ArrowLink>
      </div>
    </div>
  )
}

/**
 * 요금제를 아직 모르는 동안의 "오늘의 재발견" 자리 (`home-screen.tsx`). 읽기 전용 계정에는 이
 * 구역이 없으므로(billing.md BILL-7), 요금제를 알기 전에는 카드를 보이지 않고 뼈대만 둔다 —
 * 그동안에는 메일 수신도 권하지 않는다.
 */
export function ResurfacingPending() {
  const copy = useCopy()
  const [shape] = useState(rememberedShape)
  const list = useResurfacingView()[0] === 'list'

  return (
    <section
      aria-labelledby="resurfacing-heading"
      className={list ? RESURFACING_LIST_SECTION_CLASS : RESURFACING_SECTION_CLASS}
    >
      <ResurfacingHeading sub={list} />
      <Loading label={copy.home.loading}>
        {shape !== 'deck' ? <CardSkeleton /> : list ? <ListSkeleton /> : <DeckSkeleton />}
      </Loading>
    </section>
  )
}

/**
 * 홈의 "오늘의 재발견" (resurfacing.md RES-4~5, 디자인 RebomiWeb의 홈).
 *
 * - 회차가 없으면 안내와 "가져온 폴더 고르기"(재노출 설정으로 간다)를, 모두 처리했거나 끝까지
 *   넘겼으면 마쳤다는 화면을 보인다. 마친 화면에는 "보관함 보기"가 있다.
 * - 피드를 받지 못한 것을 회차가 없는 것처럼 보이게 하지 않는다.
 *
 * 회차를 처음 보는 브라우저에서는 카드 위에 메일로도 받을지 한 번 권한다 (§5 이메일,
 * `use-mail-ask.ts`, 디자인의 같은 카드).
 *
 * 카드가 있으면 머리의 버튼으로 하나씩 넘기는 보기와 목록 보기를 오간다 (RES-10, Issue #209,
 * `view-store.ts`). 목록은 이번 회차에서 아직 처리하지 않은 카드를 — 넘긴 것도 — 모두 줄로
 * 보이고, 줄의 동작은 카드와 같은 상태·같은 알림을 쓴다. 목록에서 모두 처리하면 하나씩 보기와
 * 같은 마친 화면이 나온다. 목록에는 넘기기가 없어서, 줄이 남아 있는 동안에는 마친 화면이 없다.
 *
 * "나중에"·"재노출 중단"·삭제의 알림에는 "되돌리기"가 있고, 되돌린 카드는 회차의 제자리에
 * 다시 보인다 (`use-resurfacing.ts`, Issue #207).
 */
export function ResurfacingSection({ now }: { now: Date }) {
  const copy = useCopy()
  const t = copy.resurfacing
  const resurfacing = useResurfacingContext()
  const { load, round, cards, index, current, tally, mailAsk } = resurfacing
  const [detail, setDetail] = useState<ResurfacingCard | null>(null)
  const [deleting, setDeleting] = useState<ResurfacingCard | null>(null)
  const [view, setView] = useResurfacingView()
  const list = view === 'list'

  // 홈이 뜰 때마다, 그리고 회차를 받았을 때 메일 수신을 권할지 다시 본다.
  const hasRound = load.kind === 'ready' && round !== null
  const checkMailAsk = mailAsk.check
  useEffect(() => checkMailAsk(hasRound), [checkMailAsk, hasRound])

  // 뼈대는 지난번 모양으로 잡고, 이번에 받은 모양을 다음을 위해 남긴다.
  const [skeletonShape] = useState(rememberedShape)
  // 회차는 왔지만 메일 권유를 보일지 아직 모른다. 그동안은 뼈대를 둔다 (`MailAsk.settled`).
  const askPending = hasRound && !mailAsk.settled
  const ready = load.kind === 'ready' && !askPending
  // 목록은 넘긴 카드도 보인다 — 카드가 하나라도 남아 있으면 마친 화면이 아니다.
  const showsCards = hasRound && (list ? cards.length > 0 : current !== undefined)
  const cardsSkeleton = list ? <ListSkeleton /> : <DeckSkeleton />
  const openDetail = (card: ResurfacingCard) => {
    setDetail(card)
    resurfacing.view(card)
  }
  useEffect(() => {
    if (ready) rememberShape(showsCards ? 'deck' : 'card')
  }, [ready, showsCards])

  // 목록에서 줄을 처리하면 그 줄의 버튼이 사라져 초점이 갈 곳이 없다. 처리하기 직전에 초점을
  // 넘겨받을 줄(다음 줄, 없으면 앞줄)을 정해 두고, 줄이 빠진 뒤에 그리로 옮긴다.
  const rows = useRef<HTMLDivElement>(null)
  const heir = useRef<string | null>(null)
  const handOver = (card: ResurfacingCard) => {
    if (!list) return
    const at = cards.findIndex((item) => item.content.id === card.content.id)
    heir.current = (cards[at + 1] ?? cards[at - 1])?.content.id ?? null
  }
  const shown = cards.map((card) => card.content.id).join(' ')
  useEffect(() => {
    const id = heir.current
    heir.current = null
    if (id === null || document.activeElement !== document.body) return
    rows.current?.querySelector<HTMLElement>(`[data-card="${id}"]`)?.focus()
  }, [shown])

  const doneRows = (
    [
      [tally.opened, t.rowOpened],
      [tally.later, t.rowLater],
      [tally.stopped, t.rowStopped],
      [tally.deleted, t.rowDeleted],
    ] as const
  ).filter(([count]) => count > 0)

  return (
    <section
      aria-labelledby="resurfacing-heading"
      className={list ? RESURFACING_LIST_SECTION_CLASS : RESURFACING_SECTION_CLASS}
    >
      <ResurfacingHeading
        position={!list && current ? { index: index + 1, total: cards.length } : undefined}
        toggle={
          ready && round !== null && cards.length > 0
            ? {
                label: list ? t.oneView : t.listView,
                onToggle: () => setView(list ? 'deck' : 'list'),
              }
            : undefined
        }
        sub={list}
      />

      {mailAsk.visible && <MailAskCard mailAsk={mailAsk} />}

      {load.kind === 'loading' && (
        <Loading label={copy.home.loading}>
          {skeletonShape === 'deck' ? cardsSkeleton : <CardSkeleton />}
        </Loading>
      )}

      {askPending && (
        <Loading label={copy.home.loading}>
          {/* 권유가 뜰 자리. 답한 적 없는 브라우저에서만 여기 오고, 그때는 대개 권한다. */}
          <MailAskCard mailAsk={mailAsk} placeholder />
          {showsCards ? cardsSkeleton : <CardSkeleton />}
        </Loading>
      )}

      {load.kind === 'failed' && (
        <div className="rounded-3xl bg-surface p-8">
          <p role="alert" className="mb-4 text-sub">
            {t.loadFailed}
          </p>
          <Button variant="weak" size="M" onClick={resurfacing.reload}>
            {copy.home.retry}
          </Button>
        </div>
      )}

      {load.kind === 'ready' && round === null && (
        <div className="rounded-3xl bg-surface p-8">
          <h2 className="mb-1 text-lg font-semibold text-strong">{t.noneTitle}</h2>
          <p className="mb-4 text-sub">
            {t.noneDesc}
            <br />
            {t.noneDesc2}
          </p>
          <ButtonLink href={RESURFACING_SETTINGS_PATH} variant="weak">
            {t.chooseFolders}
          </ButtonLink>
        </div>
      )}

      {ready && showsCards && list && (
        <div ref={rows}>
          {cards.map((card) => (
            <ListRow
              key={card.content.id}
              card={card}
              now={now}
              justOpened={resurfacing.justOpened(card.content.id)}
              restored={resurfacing.restored?.contentId === card.content.id}
              onOpen={() => resurfacing.open(card)}
              onDetail={() => openDetail(card)}
              onLater={() => {
                handOver(card)
                resurfacing.later(card)
              }}
              onStop={() => {
                handOver(card)
                resurfacing.stop(card)
              }}
              onDelete={() => setDeleting(card)}
            />
          ))}
        </div>
      )}

      {ready && showsCards && !list && (
        <Deck resurfacing={resurfacing} now={now} onDetail={openDetail} onDelete={setDeleting} />
      )}

      {ready && round !== null && !showsCards && (
        <div className="rounded-3xl border border-line bg-surface p-6">
          <h2 className="mb-1.5 text-xl leading-[1.4] font-bold text-strong">{t.doneTitle}</h2>
          <p className="text-base text-sub">{cards.length > 0 ? t.doneSkipped : t.nextTime}</p>
          {doneRows.length > 0 && (
            <dl className="mt-3.5 flex flex-col">
              {doneRows.map(([count, label]) => (
                <div key={label} className="flex justify-between gap-3 border-t border-line py-2.5">
                  <dt>{label}</dt>
                  <dd className="font-semibold text-strong tabular-nums">{t.count(count)}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            {cards.length > 0 && (
              <Button variant="weak" size="M" onClick={resurfacing.restart}>
                {t.reviewSkipped}
              </Button>
            )}
            <ButtonLink href={LIBRARY_PATH} variant="weak">
              {t.openLibrary}
            </ButtonLink>
          </div>
        </div>
      )}

      {detail !== null && (
        <DetailPanel
          content={detail.content}
          onOpen={() => resurfacing.open(detail)}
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
            handOver(deleting)
            resurfacing.trash(deleting)
            setDeleting(null)
          }}
        />
      )}
    </section>
  )
}
