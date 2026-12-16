'use client'

import { useEffect, useRef, useState } from 'react'
import { appleUserName } from '../apple-name'
import { AUTH_COPY } from '../copy'
import { useSession } from '../session'
import { Spinner } from '../spinner'
import type { AppleAuthApi } from './sdk'
import type { LoginMethod, LoginMethodProps } from './types'
import { useLocale } from '@/shell/locale-context'

type Options = {
  /** Apple Developer의 Service ID. */
  clientId: string
  /**
   * Service ID에 등록한 Return URL. 팝업 모드에서도 Apple이 요구한다.
   * 브라우저에서만 알 수 있는 값(현재 오리진)이라 함수로 받아 화면이 뜬 뒤에 읽는다.
   */
  redirectUri: () => string
  loadSdk: () => Promise<AppleAuthApi>
}

/** Apple이 사용자의 취소를 알릴 때 쓰는 값. */
const CANCELLED = new Set(['popup_closed_by_user', 'user_cancelled_authorize'])

function appleErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('error' in error)) return null
  return typeof error.error === 'string' ? error.error : null
}

/** Apple 로고. 버튼의 글자색으로 그린다. */
function AppleLogo() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="currentColor"
      className="size-[18px] flex-none"
    >
      <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
    </svg>
  )
}

/**
 * Apple 로그인. Sign in with Apple JS의 팝업으로 신원 토큰을 받아 서버로 보낸다.
 *
 * 버튼은 디자인(RebomiLogin)의 둘째 버튼이다: TDS Button XL(높이 56, 모서리 16)의 옅은
 * 중립색. 웹의 `Button` 에는 이 크기가 없어 여기서 그린다.
 */
export function createAppleMethod({ clientId, redirectUri, loadSdk }: Options): LoginMethod {
  function AppleLogin({ disabled, loading, attempt, fail }: LoginMethodProps) {
    const { signIn } = useSession()
    const copy = AUTH_COPY[useLocale()]
    // 미리 불러 둔다. 누른 뒤에 불러오면 브라우저가 팝업을 사용자 동작으로 보지 않아 막는다.
    const [sdk, setSdk] = useState<AppleAuthApi | null>(null)
    const [unavailable, setUnavailable] = useState(false)
    const [waiting, setWaiting] = useState(false)

    // 불러오기는 한 번만 한다. 그때 쓸 것은 최신 값을 ref로 읽는다.
    const latest = useRef({ fail, copy })
    useEffect(() => {
      latest.current = { fail, copy }
    })

    useEffect(() => {
      let cancelled = false

      loadSdk().then(
        (loaded) => {
          if (cancelled) return
          // 이름은 계정을 처음 만들 때 채운다 (mypage.md MY-2). Apple은 첫 로그인에만 준다.
          loaded.init({
            clientId,
            scope: 'name email',
            redirectURI: redirectUri(),
            usePopup: true,
          })
          setSdk(loaded)
        },
        () => {
          if (cancelled) return
          setUnavailable(true)
          latest.current.fail(latest.current.copy.appleLoadFailed)
        },
      )

      return () => {
        cancelled = true
      }
    }, [])

    async function start(loaded: AppleAuthApi) {
      setWaiting(true)
      let idToken: string
      let name: string | null
      try {
        const result = await loaded.signIn()
        idToken = result.authorization.id_token
        name = appleUserName(result.user)
      } catch (error) {
        const code = appleErrorCode(error)
        // 사용자가 창을 닫아 그만둔 것은 알리지 않는다 — 화면은 그대로다 (Google과 같다).
        if (code === null || !CANCELLED.has(code)) fail(copy.appleFailed)
        return
      } finally {
        setWaiting(false)
      }
      attempt(() => signIn('apple', idToken, name ?? undefined))
    }

    // Apple 창이 떠 있는 동안과 서버에 보내는 동안 진행 표시를 한다.
    const busy = waiting || loading
    // 진행 중인 버튼은 흐리게 하지 않는다. 스크립트를 불러오는 잠깐 동안도 그대로 둔다.
    const dimmed = !busy && (disabled || unavailable)

    return (
      <button
        type="button"
        data-login-method="apple"
        disabled={disabled || waiting || sdk === null}
        aria-busy={busy || undefined}
        onClick={() => {
          if (sdk) void start(sdk)
        }}
        className={`relative inline-flex h-14 w-full cursor-pointer items-center justify-center gap-2.5 overflow-hidden rounded-2xl bg-fill px-5 text-[17px] leading-[1.252] font-semibold text-sub transition-opacity duration-[120ms] after:pointer-events-none after:absolute after:inset-0 after:bg-fill-pressed after:opacity-0 after:transition-opacity after:duration-[120ms] enabled:active:after:opacity-100 disabled:cursor-default ${
          dimmed ? 'opacity-30' : ''
        }`}
      >
        {busy ? <Spinner /> : <AppleLogo />}
        {/* 진행 중에도 버튼의 이름은 남긴다. */}
        <span className={busy ? 'sr-only' : 'relative'}>{copy.apple}</span>
      </button>
    )
  }

  return { id: 'apple', Component: AppleLogin }
}
