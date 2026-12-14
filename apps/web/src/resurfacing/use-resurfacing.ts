'use client'

import type { ApiClient } from '@rebomi/api-client'
import { ApiError } from '@rebomi/api-client'
import { ERROR_CODES, type ResurfacingCard, type ResurfacingFeed } from '@rebomi/api-contract'
import { useCallback, useEffect, useRef, useState } from 'react'
import { isReadOnlyRefusal } from '@/library/labels'
import type { Library } from '@/library/use-library'
import { useCopy } from '@/shell/locale-context'
import { useToast } from '@/ui/toast'
import { useMailAsk, type MailAsk, type MailAskClient } from './use-mail-ask'

export type ResurfacingClient = Pick<
  ApiClient,
  'getResurfacingFeed' | 'actOnResurfacingCard' | 'undoResurfacingCard' | 'restoreContent'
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
  /** 아직 처리하지 않은 카드. 넘긴 카드도 여기 남아 있다. 목록 보기는 이것을 모두 보인다. */
  cards: ResurfacingCard[]
  /** 지금 맨 위에 있는 카드의 자리. `cards.length` 면 끝까지 본 것이다. */
  index: number
  current: ResurfacingCard | undefined
  tally: Tally
  /**
   * 방금 되돌려 다시 보이는 카드. 화면이 그 카드로 초점을 옮긴다 — "되돌리기"를 누르면 알림이
   * 닫혀 초점이 갈 곳이 없어진다. 다른 카드로 옮기거나 카드를 처리하면 비운다.
   */
  restored: { contentId: string } | null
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
 * 되돌린 카드가 들어갈 자리 — 회차의 순서(`order`)에서 그 카드 뒤에 오는 첫 카드의 앞이다.
 * 그 사이에 다른 카드가 빠졌어도 회차 안의 순서가 지켜진다. 순서를 모르는 카드는 맨 뒤에 둔다.
 */
function placeInRound(cards: ResurfacingCard[], contentId: string, order: string[]): number {
  const rank = order.indexOf(contentId)
  if (rank === -1) return cards.length
  const at = cards.findIndex((item) => order.indexOf(item.content.id) > rank)
  return at === -1 ? cards.length : at
}

/** 카드를 회차의 제자리에 넣는다. 이미 있으면 그대로 둔다. */
function putInRound(
  cards: ResurfacingCard[],
  card: ResurfacingCard,
  order: string[],
): ResurfacingCard[] {
  if (cards.some((item) => item.content.id === card.content.id)) return cards
  const at = placeInRound(cards, card.content.id, order)
  return [...cards.slice(0, at), card, ...cards.slice(at)]
}

/**
 * 홈의 "오늘의 재발견" (resurfacing.md RES-4~5).
 *
 * 카드를 처리하면(나중에 다시 보기·재노출 중단·삭제하기) 먼저 화면에서 빼고 서버에 알린다.
 * 서버가 받지 못하면 카드를 제자리에 되돌린다 — 처리하지 못한 것을 처리한 것처럼 두지 않는다.
 *
 * 처리한 뒤의 알림에는 "되돌리기"가 있다 (Issue #207). 서버에서 처리를 되돌리고
 * (`undoResurfacingCard`) 카드를 회차의 제자리에 다시 보인다. 삭제는 콘텐츠를 휴지통에서
 * 복구한 다음에 카드를 되돌린다. 되돌리지 못하면 카드는 처리된 채로 두고 이유를 알린다.
 */
export function useResurfacing(client: ResurfacingClient, library: Library): Resurfacing {
  const copy = useCopy()
  const toast = useToast()
  const [load, setLoad] = useState<FeedLoad>({ kind: 'loading' })
  const [round, setRound] = useState<ResurfacingFeed['round']>(null)
  const [cards, setCards] = useState<ResurfacingCard[]>([])
  const [index, setIndex] = useState(0)
  const [tally, setTally] = useState<Tally>(NO_TALLY)
  const [restored, setRestored] = useState<{ contentId: string } | null>(null)
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const openedRef = useRef<ReadonlySet<string>>(opened)
  const [attempt, setAttempt] = useState(0)
  /** 받은 회차의 카드 순서. 처리한 카드를 되돌릴 때 제자리를 찾는다. */
  const orderRef = useRef<string[]>([])

  useEffect(() => {
    let cancelled = false

    client.getResurfacingFeed().then(
      (feed) => {
        if (cancelled) return
        orderRef.current = feed.cards.map((item) => item.content.id)
        setRound(feed.round)
        setCards(feed.cards)
        setIndex(0)
        setRestored(null)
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
  const indexRef = useRef(index)
  useEffect(() => {
    indexRef.current = index
  }, [index])

  const skip = useCallback(() => {
    setRestored(null)
    setIndex((current) => Math.min(current + 1, cardsRef.current.length))
  }, [])
  const back = useCallback(() => {
    setRestored(null)
    setIndex((current) => Math.max(current - 1, 0))
  }, [])
  const restart = useCallback(() => {
    setRestored(null)
    setIndex(0)
  }, [])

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

  /**
   * 카드를 화면에서 빼고 서버에 알린다. 실패하면 제자리에 되돌린다.
   *
   * 목록 보기에서는 지금 보던 카드보다 앞의 카드도 처리한다 (Issue #209). 그때는 자리를 하나
   * 당겨, 하나씩 보기로 돌아가도 보던 카드가 그대로 맨 위에 있게 한다.
   */
  const handle = useCallback(
    (card: ResurfacingCard, action: 'snooze' | 'stop' | 'trash', onDone: () => void) => {
      const { id } = card.content
      const at = cardsRef.current.findIndex((item) => item.content.id === id)
      if (at === -1) return
      const ahead = at < indexRef.current
      setRestored(null)
      setCards((current) => current.filter((item) => item.content.id !== id))
      if (ahead) setIndex((current) => Math.max(current - 1, 0))

      client.actOnResurfacingCard(id, action).then(onDone, (error: unknown) => {
        setCards((current) => putInRound(current, card, orderRef.current))
        if (ahead) setIndex((current) => current + 1)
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

  /**
   * 서버에서 카드 처리를 되돌리고, 돌려받은 카드를 회차의 제자리에 넣어 그 카드를 맨 위에
   * 보인다 — 마친 화면이 떠 있었으면 카드로 돌아온다. 되돌리지 못하면 던진다.
   */
  const putBack = useCallback(
    async (contentId: string) => {
      const card = await client.undoResurfacingCard(contentId)
      // 그 사이 피드를 다시 받아 이미 와 있을 수도 있다. 어느 쪽이든 그 카드의 자리로 간다.
      const shown = cardsRef.current.findIndex((item) => item.content.id === contentId)
      const at = shown === -1 ? placeInRound(cardsRef.current, contentId, orderRef.current) : shown
      setCards((current) => putInRound(current, card, orderRef.current))
      setIndex(at)
      setRestored({ contentId })
    },
    [client],
  )

  /** "나중에"·"재노출 중단"의 되돌리기. 되돌린 만큼 마친 화면의 개수도 줄인다. */
  const undo = useCallback(
    (contentId: string, counted: 'later' | 'stopped') => {
      putBack(contentId).then(
        () => setTally((current) => ({ ...current, [counted]: Math.max(current[counted] - 1, 0) })),
        // 카드는 처리된 채로 둔다. 지나간 회차라 되돌릴 수 없는 것은 그 이유를 알린다.
        (error: unknown) =>
          toast.show(
            error instanceof ApiError && error.code === ERROR_CODES.RESURFACING_ROUND_PASSED
              ? copy.resurfacing.undoRoundPassed
              : copy.search.undoFailed,
          ),
      )
    },
    [putBack, toast, copy],
  )

  const later = useCallback(
    (card: ResurfacingCard) =>
      handle(card, 'snooze', () => {
        setTally((current) => ({ ...current, later: current.later + 1 }))
        toast.show(copy.resurfacing.msgLater, {
          label: copy.search.undo,
          run: () => undo(card.content.id, 'later'),
        })
      }),
    [handle, undo, toast, copy],
  )

  const stop = useCallback(
    (card: ResurfacingCard) =>
      handle(card, 'stop', () => {
        setTally((current) => ({ ...current, stopped: current.stopped + 1 }))
        toast.show(copy.resurfacing.msgStop, {
          label: copy.search.undo,
          run: () => undo(card.content.id, 'stopped'),
        })
      }),
    [handle, undo, toast, copy],
  )

  const trash = useCallback(
    (card: ResurfacingCard) => {
      const { id } = card.content
      // 콘텐츠를 휴지통에서 복구한 다음에 카드를 되돌린다 — 휴지통에 있는 콘텐츠의 카드는 서버가
      // 되돌려 주지 않는다. 복구는 됐는데 카드를 되돌리지 못하면 콘텐츠는 복구된 채로 두고 알린다.
      const undoTrash = () => {
        client.restoreContent(id).then(
          () => {
            library.reload()
            setTally((current) => ({ ...current, deleted: Math.max(current.deleted - 1, 0) }))
            putBack(id).catch(() => toast.show(copy.resurfacing.undoCardFailed))
          },
          () => toast.show(copy.search.undoFailed),
        )
      }

      handle(card, 'trash', () => {
        setTally((current) => ({ ...current, deleted: current.deleted + 1 }))
        library.remove(id)
        toast.show(copy.search.trashed, { label: copy.search.undo, run: undoTrash })
      })
    },
    [client, handle, putBack, library, toast, copy],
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
    restored,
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
