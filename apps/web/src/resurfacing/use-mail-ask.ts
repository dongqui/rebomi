'use client'

import type { ApiClient } from '@rebomi/api-client'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useCopy } from '@/shell/locale-context'
import { useToast } from '@/ui/toast'

export type MailAskClient = Pick<ApiClient, 'getResurfacingSettings' | 'updateResurfacingSettings'>

/** 권유에 답했다는 표시를 두는 자리. 이 브라우저에만 남는다. */
export const MAIL_ASK_STORAGE_KEY = 'rebomi-resurfacing-mail-ask'

/** 이 브라우저에서 이미 답했는가. 저장소를 읽지 못하면 답한 것으로 본다 — 매번 묻지 않는다. */
function answered(): boolean {
  try {
    return window.localStorage.getItem(MAIL_ASK_STORAGE_KEY) !== null
  } catch {
    return true
  }
}

function remember() {
  try {
    window.localStorage.setItem(MAIL_ASK_STORAGE_KEY, 'done')
  } catch {
    // 남기지 못해도 이번 방문에는 다시 묻지 않는다.
  }
}

export type MailAsk = {
  /** 권유를 보일 때다. */
  visible: boolean
  /**
   * 회차를 두고 권할지 말지가 정해졌다. 정해지기 전에는 홈이 카드를 보이지 않는다 — 카드를 먼저
   * 보이고 권유를 나중에 그 위에 끼우면 카드와 그 아래가 밀린다.
   */
  settled: boolean
  /** 받겠다는 답을 서버에 보내는 중. */
  busy: boolean
  /** 메일로도 받는다 — 이메일 수신을 켠다. */
  accept(): void
  /** 받지 않는다. 이 브라우저에서 다시 묻지 않는다. */
  dismiss(): void
  /**
   * 권할 때인지 본다. 홈이 뜰 때마다 부른다 — 그 사이 설정 화면에서 수신을 켰으면 권유를 거둔다.
   * `hasRound` 가 false면(아직 회차가 없다) 묻지 않는다.
   */
  check(hasRound: boolean): void
}

/**
 * 홈에서 회차를 처음 볼 때 메일로도 받을지 한 번 권한다 (resurfacing.md §5 이메일).
 *
 * "한 번"은 이 브라우저에 남긴다 — 서버에는 권했다는 기록이 없다. 그래서 다른 기기에서는 한 번
 * 더 물을 수 있다. 이미 수신을 켠 사용자와 재노출을 끈 사용자에게는 묻지 않는다. 설정을 받지
 * 못하면 조용히 넘어가고 다음에 다시 본다.
 *
 * 상태는 `/app` 의 화면들 위에 있고(`ResurfacingProvider`), 볼 때인지는 홈이 뜰 때마다 `check` 로
 * 다시 정한다.
 */
export function useMailAsk(client: MailAskClient): MailAsk {
  const copy = useCopy()
  const toast = useToast()
  const [visible, setVisible] = useState(false)
  const [settled, setSettled] = useState(false)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  // 늦게 온 답이 새 답을 덮지 않게 한다.
  const latest = useRef(0)

  const check = useCallback(
    (hasRound: boolean) => {
      const turn = ++latest.current
      if (!hasRound || answered()) {
        setVisible(false)
        // 회차가 없을 때는 정할 것이 없다. 회차가 온 뒤에 정한다.
        if (hasRound) setSettled(true)
        return
      }

      client.getResurfacingSettings().then(
        (settings) => {
          if (turn !== latest.current) return
          // 이미 받고 있다. 권할 것이 없다.
          if (settings.emailEnabled) remember()
          setVisible(!settings.emailEnabled && settings.frequency !== 'off')
          setSettled(true)
        },
        // 설정을 받지 못했다. 권하지 않고 카드를 보인다.
        () => {
          if (turn === latest.current) setSettled(true)
        },
      )
    },
    [client],
  )

  const accept = useCallback(() => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)

    client
      .updateResurfacingSettings({ emailEnabled: true })
      .then(
        () => {
          remember()
          setVisible(false)
          toast.show(copy.resurfacing.mailAskDone)
        },
        // 켜지 못했다. 권유를 그대로 둔다.
        () => toast.show(copy.resurfacing.mailAskFailed),
      )
      .finally(() => {
        inFlight.current = false
        setBusy(false)
      })
  }, [client, toast, copy])

  const dismiss = useCallback(() => {
    remember()
    setVisible(false)
  }, [])

  return useMemo(
    () => ({ visible, settled, busy, accept, dismiss, check }),
    [visible, settled, busy, accept, dismiss, check],
  )
}
