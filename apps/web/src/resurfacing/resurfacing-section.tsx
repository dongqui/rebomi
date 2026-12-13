'use client'

import type { ResurfacingCard } from '@rebomi/api-contract'
import { useEffect, useRef, useState } from 'react'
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

/** 이만큼 넘게 끌고 놓으면 그 방향의 동작을 한다. */
const SWIPE_PX = 96
/** 카드가 날아가는 시간. 아래 `transition` 과 같다. */
const FLY_MS = 280
const MOTION = 'transition-[transform,opacity] duration-[280ms] ease-[cubic-bezier(.25,.1,.25,1)]'

/** 움직임을 줄여야 하는가. 알 수 없으면 줄인다. */
const calm = () =>
  typeof window.matchMedia !== 'function' ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** 카드의 더 보기 메뉴: 재노출 중단 (디자인 RbActions에서 버튼으로 나온 것을 뺀 나머지). */
function CardMenu({ onStop }: { onStop: () => void }) {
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
    <div ref={root} className="relative z-[6] flex-none">
      <IconButton
        size="L"
        aria-label={copy.resurfacing.more}
        title={copy.resurfacing.more}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </IconButton>

      {open && (
        <div
          role="menu"
          aria-label={copy.resurfacing.more}
          className="absolute right-0 bottom-[calc(100%+6px)] z-20 w-max min-w-40 rounded-2xl border border-line bg-floating p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.14)]"
        >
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
  // 없고, 화면 읽기 프로그램은 카드가 돌아온 것을 알 수 없다.
  const restoredId = resurfacing.restored?.contentId
  const cardId = card.content.id
  useEffect(() => {
    if (restoredId === cardId) top.current?.focus()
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

/**
 * "오늘의 재발견" 머리: 제목, 지금 몇 번째 카드인지(카드를 넘기는 동안만), 재노출 설정으로
 * 가는 링크 (RES-6). 저장한 것이 없는 첫 사용 화면에도 같은 머리가 있다.
 */
export function ResurfacingHeading({ position }: { position?: { index: number; total: number } }) {
  const t = useCopy().resurfacing

  return (
    <div className="mb-5 flex items-baseline gap-3">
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
      <span className="ml-auto flex-none">
        <ArrowLink href={RESURFACING_SETTINGS_PATH}>{t.settings}</ArrowLink>
      </span>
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

  return (
    <section aria-labelledby="resurfacing-heading" className={RESURFACING_SECTION_CLASS}>
      <ResurfacingHeading />
      <Loading label={copy.home.loading}>
        {shape === 'deck' ? <DeckSkeleton /> : <CardSkeleton />}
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
 * 디자인의 "목록으로 보기"는 없다 — 카드를 하나씩 넘기는 보기만 있다. "나중에"·"재노출
 * 중단"·삭제의 알림에는 "되돌리기"가 있고, 되돌린 카드는 회차의 제자리에 다시 보인다
 * (`use-resurfacing.ts`, Issue #207).
 */
export function ResurfacingSection({ now }: { now: Date }) {
  const copy = useCopy()
  const t = copy.resurfacing
  const resurfacing = useResurfacingContext()
  const { load, round, cards, index, current, tally, mailAsk } = resurfacing
  const [detail, setDetail] = useState<ResurfacingCard | null>(null)
  const [deleting, setDeleting] = useState<ResurfacingCard | null>(null)

  // 홈이 뜰 때마다, 그리고 회차를 받았을 때 메일 수신을 권할지 다시 본다.
  const hasRound = load.kind === 'ready' && round !== null
  const checkMailAsk = mailAsk.check
  useEffect(() => checkMailAsk(hasRound), [checkMailAsk, hasRound])

  // 뼈대는 지난번 모양으로 잡고, 이번에 받은 모양을 다음을 위해 남긴다.
  const [skeletonShape] = useState(rememberedShape)
  // 회차는 왔지만 메일 권유를 보일지 아직 모른다. 그동안은 뼈대를 둔다 (`MailAsk.settled`).
  const askPending = hasRound && !mailAsk.settled
  const ready = load.kind === 'ready' && !askPending
  const showsDeck = hasRound && current !== undefined
  useEffect(() => {
    if (ready) rememberShape(showsDeck ? 'deck' : 'card')
  }, [ready, showsDeck])

  const doneRows = (
    [
      [tally.opened, t.rowOpened],
      [tally.later, t.rowLater],
      [tally.stopped, t.rowStopped],
      [tally.deleted, t.rowDeleted],
    ] as const
  ).filter(([count]) => count > 0)

  return (
    <section aria-labelledby="resurfacing-heading" className={RESURFACING_SECTION_CLASS}>
      <ResurfacingHeading
        position={current ? { index: index + 1, total: cards.length } : undefined}
      />

      {mailAsk.visible && <MailAskCard mailAsk={mailAsk} />}

      {load.kind === 'loading' && (
        <Loading label={copy.home.loading}>
          {skeletonShape === 'deck' ? <DeckSkeleton /> : <CardSkeleton />}
        </Loading>
      )}

      {askPending && (
        <Loading label={copy.home.loading}>
          {/* 권유가 뜰 자리. 답한 적 없는 브라우저에서만 여기 오고, 그때는 대개 권한다. */}
          <MailAskCard mailAsk={mailAsk} placeholder />
          {current ? <DeckSkeleton /> : <CardSkeleton />}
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

      {ready && round !== null && current && (
        <Deck
          resurfacing={resurfacing}
          now={now}
          onDetail={(card) => {
            setDetail(card)
            resurfacing.view(card)
          }}
          onDelete={setDeleting}
        />
      )}

      {ready && round !== null && !current && (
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
            resurfacing.trash(deleting)
            setDeleting(null)
          }}
        />
      )}
    </section>
  )
}
