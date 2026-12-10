'use client'

import type { ApiClient } from '@rebomi/api-client'
import type { ResurfacingCard, ResurfacingFeed } from '@rebomi/api-contract'
import { useCallback, useEffect, useRef, useState } from 'react'
import { isReadOnlyRefusal } from '@/library/labels'
import type { Library } from '@/library/use-library'
import { useCopy } from '@/shell/locale-context'
import { useToast } from '@/ui/toast'
import { useMailAsk, type MailAsk, type MailAskClient } from './use-mail-ask'

export type ResurfacingClient = Pick<
  ApiClient,
  'getResurfacingFeed' | 'actOnResurfacingCard' | 'restoreContent'
> &
  MailAskClient

/** 피드를 받았는지. 받지 못한 것과 회차가 없는 것을 구분한다. */
export type FeedLoad = { kind: 'loading' } | { kind: 'ready' } | { kind: 'failed' }

/** 이번에 한 일. 마친 화면이 조용히 돌려준다. 넘긴 것은 세지 않는다. */
export type Tally = { opened: number; later: number; stopped: number; deleted: number }

export type Resurfacing = {
  load: FeedLoad
  /** 가장 최근 회차. 만들어진 적이 없으면 null이다. */
  round: ResurfacingFeed['round']
  /** 아직 처리하지 않은 카드. 넘긴 카드도 여기 남아 있다. */
  cards: ResurfacingCard[]
  /** 지금 맨 위에 있는 카드의 자리. `cards.length` 면 끝까지 본 것이다. */
  index: number
  current: ResurfacingCard | undefined
  tally: Tally
  /** 회차를 처음 볼 때 한 번 권하는 메일 수신 (resurfacing.md §5 이메일). */
  mailAsk: MailAsk
  /** 이번에 원문을 연 콘텐츠인가 ("방금 열어 봄"). */
  justOpened(contentId: string): boolean
  reload(): void
  /** 넘기기 — 아무것도 바꾸지 않고 다음 카드로 간다. */
  skip(): void
  /** 이전 카드로 돌아간다. 넘긴 카드만 돌아갈 수 있다 — 처리한 카드는 없다. */
  back(): void
  /** 넘긴 카드를 처음부터 다시 본다. */
  restart(): void
  /** 원문을 열었다고 알린다. 여는 것은 링크가 한다. */
  open(card: ResurfacingCard): void
  /** 자세히 보기를 열었다고 알린다. */
  view(card: ResurfacingCard): void
  later(card: ResurfacingCard): void
  stop(card: ResurfacingCard): void
  trash(card: ResurfacingCard): void
}

const NO_TALLY: Tally = { opened: 0, later: 0, stopped: 0, deleted: 0 }

/**
 * 홈의 "오늘의 재발견" (resurfacing.md RES-4~5).
 *
 * 카드를 처리하면(나중에 다시 보기·재노출 중단·삭제하기) 먼저 화면에서 빼고 서버에 알린다.
 * 서버가 받지 못하면 카드를 제자리에 되돌린다 — 처리하지 못한 것을 처리한 것처럼 두지 않는다.
 */
export function useResurfacing(client: ResurfacingClient, library: Library): Resurfacing {
  const copy = useCopy()
  const toast = useToast()
  const [load, setLoad] = useState<FeedLoad>({ kind: 'loading' })
  const [round, setRound] = useState<ResurfacingFeed['round']>(null)
  const [cards, setCards] = useState<ResurfacingCard[]>([])
  const [index, setIndex] = useState(0)
  const [tally, setTally] = useState<Tally>(NO_TALLY)
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const openedRef = useRef<ReadonlySet<string>>(opened)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false

    client.getResurfacingFeed().then(
      (feed) => {
        if (cancelled) return
        setRound(feed.round)
        setCards(feed.cards)
        setIndex(0)
        setLoad({ kind: 'ready' })
      },
      () => {
        if (!cancelled) setLoad({ kind: 'failed' })
      },
    )

    return () => {
      cancelled = true
    }
  }, [client, attempt])

  const reload = useCallback(() => {
    setLoad({ kind: 'loading' })
    setAttempt((count) => count + 1)
  }, [])

  // 콜백이 매번 최신 목록을 보게 한다.
  const cardsRef = useRef(cards)
  useEffect(() => {
    cardsRef.current = cards
  }, [cards])

  const skip = useCallback(
    () => setIndex((current) => Math.min(current + 1, cardsRef.current.length)),
    [],
  )
  const back = useCallback(() => setIndex((current) => Math.max(current - 1, 0)), [])
  const restart = useCallback(() => setIndex(0), [])

  const open = useCallback(
    ({ content }: ResurfacingCard) => {
      if (!openedRef.current.has(content.id)) {
        openedRef.current = new Set(openedRef.current).add(content.id)
        setOpened(openedRef.current)
        setTally((current) => ({ ...current, opened: current.opened + 1 }))
      }
      // 확인을 남기는 기록이다. 실패해도 원문은 열리고, 사용자에게 알리지 않는다.
      client.actOnResurfacingCard(content.id, 'open').catch(() => {})
    },
    [client],
  )

  const view = useCallback(
    ({ content }: ResurfacingCard) => {
      client.actOnResurfacingCard(content.id, 'view').catch(() => {})
    },
    [client],
  )

  /** 카드를 화면에서 빼고 서버에 알린다. 실패하면 제자리에 되돌린다. */
  const handle = useCallback(
    (card: ResurfacingCard, action: 'snooze' | 'stop' | 'trash', onDone: () => void) => {
      const { id } = card.content
      const position = cardsRef.current.findIndex((item) => item.content.id === id)
      if (position === -1) return
      setCards((current) => current.filter((item) => item.content.id !== id))

      client.actOnResurfacingCard(id, action).then(onDone, (error: unknown) => {
        setCards((current) =>
          current.some((item) => item.content.id === id)
            ? current
            : [...current.slice(0, position), card, ...current.slice(position)],
        )
        // 읽기 전용 계정이라 거부된 것은 이유를 알린다 — 다시 시도해도 되지 않는다.
        toast.show(
          action === 'trash'
            ? copy.search.deleteFailed
            : isReadOnlyRefusal(error)
              ? copy.readOnly.change
              : copy.resurfacing.actionFailed,
        )
      })
    },
    [client, toast, copy],
  )

  const later = useCallback(
    (card: ResurfacingCard) =>
      handle(card, 'snooze', () => {
        setTally((current) => ({ ...current, later: current.later + 1 }))
        toast.show(copy.resurfacing.msgLater)
      }),
    [handle, toast, copy],
  )

  const stop = useCallback(
    (card: ResurfacingCard) =>
      handle(card, 'stop', () => {
        setTally((current) => ({ ...current, stopped: current.stopped + 1 }))
        toast.show(copy.resurfacing.msgStop)
      }),
    [handle, toast, copy],
  )

  const trash = useCallback(
    (card: ResurfacingCard) => {
      const { id } = card.content
      // 되돌리면 콘텐츠는 휴지통에서 나오지만 카드는 돌아오지 않는다 — 서버가 이미 처리한
      // 카드로 적었다. 최근 저장에서 다시 볼 수 있다고 알린다.
      const undo = () => {
        client.restoreContent(id).then(
          () => {
            library.reload()
            toast.show(copy.resurfacing.restored)
          },
          () => toast.show(copy.search.undoFailed),
        )
      }

      handle(card, 'trash', () => {
        setTally((current) => ({ ...current, deleted: current.deleted + 1 }))
        library.remove(id)
        toast.show(copy.search.trashed, { label: copy.search.undo, run: undo })
      })
    },
    [client, handle, library, toast, copy],
  )

  const justOpened = useCallback((contentId: string) => opened.has(contentId), [opened])
  const mailAsk = useMailAsk(client)
  const at = Math.min(index, cards.length)

  return {
    load,
    round,
    cards,
    index: at,
    current: cards[at],
    tally,
    mailAsk,
    justOpened,
    reload,
    skip,
    back,
    restart,
    open,
    view,
    later,
    stop,
    trash,
  }
}
