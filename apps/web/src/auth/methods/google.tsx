'use client'

import { useEffect, useRef } from 'react'
import { AUTH_COPY } from '../copy'
import { useSession } from '../session'
import { Spinner } from '../spinner'
import type { GoogleIdApi } from './sdk'
import type { LoginMethod, LoginMethodProps } from './types'
import { useLocale } from '@/shell/locale-context'

type Options = {
  clientId: string
  loadSdk: () => Promise<GoogleIdApi>
}

/** Google이 그려 주는 버튼의 너비 한계 (px). */
const MIN_WIDTH = 200
const MAX_WIDTH = 400

/** 지금 화면이 어두운 테마인가. 사용자가 고른 값(`<html data-theme>`)이 기기 설정보다 먼저다. */
function isDark(): boolean {
  const fixed = document.documentElement.dataset.theme
  if (fixed === 'dark') return true
  if (fixed === 'light') return false
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  )
}

/**
 * Google 로그인. Google Identity Services가 그리는 버튼을 쓰고, 받은 신원 토큰을 서버로 보낸다.
 *
 * 버튼의 모습과 글자는 Google이 정한다. 디자인(RebomiLogin)의 첫 버튼 — 높이 56, 모서리 16,
 * 먹색으로 채운 "Google로 계속하기" — 에 맞출 수 있는 만큼만 맞춘다:
 * - 글자: `continue_with` + 화면 언어. 문구 자체는 Google의 번역이다.
 * - 너비: 놓인 단의 너비 (Google의 한계는 200~400px). 처음 그릴 때 한 번 잰다.
 * - 높이: `large` 가 가장 크고 40px이다. 56px로는 만들 수 없다.
 * - 모서리: `rectangular`(4px)와 `pill`(20px) 가운데 16px에 가까운 `pill`.
 * - 색: 밝은 화면에서는 `filled_black`, 어두운 화면에서는 `outline`(흰 바탕). 디자인의
 *   먹색·종이색과 같은 방향이지만 값은 Google의 것이다. 처음 그릴 때의 테마를 따른다.
 *
 * 꺼진 상태가 없어서, 다른 로그인이 진행 중이면 감싼 요소가 입력을 받지 않게 한다.
 *
 * 사용자가 Google 창을 닫아 취소한 경우 이 방식은 아무 신호도 주지 않는다 — 화면은 그대로
 * 로그인 화면에 남는다.
 */
export function createGoogleMethod({ clientId, loadSdk }: Options): LoginMethod {
  function GoogleLogin({ disabled, loading, attempt, fail }: LoginMethodProps) {
    const { signIn } = useSession()
    const locale = useLocale()
    const copy = AUTH_COPY[locale]
    const container = useRef<HTMLDivElement>(null)

    // 버튼은 한 번만 그린다. 콜백은 렌더마다 바뀌므로 최신 것을 ref로 읽는다.
    const handlers = useRef({ attempt, fail, signIn, copy })
    useEffect(() => {
      handlers.current = { attempt, fail, signIn, copy }
    })

    useEffect(() => {
      let cancelled = false

      loadSdk().then(
        (sdk) => {
          const parent = container.current
          if (cancelled || !parent) return
          sdk.initialize({
            client_id: clientId,
            callback: ({ credential }) => {
              const { attempt, fail, signIn, copy } = handlers.current
              if (!credential) {
                fail(copy.googleNoCredential)
                return
              }
              attempt(() => signIn('google', credential))
            },
          })
          // 너비를 잴 수 없으면(0) 가장 넓게 그린다. 단이 400px을 넘지 않는다.
          const available = Math.round(parent.clientWidth) || MAX_WIDTH
          sdk.renderButton(parent, {
            type: 'standard',
            theme: isDark() ? 'outline' : 'filled_black',
            size: 'large',
            shape: 'pill',
            text: 'continue_with',
            logo_alignment: 'center',
            locale,
            width: Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, available)),
          })
        },
        () => {
          if (!cancelled) handlers.current.fail(handlers.current.copy.googleLoadFailed)
        },
      )

      return () => {
        cancelled = true
      }
    }, [locale])

    return (
      <div
        data-login-method="google"
        aria-disabled={disabled || undefined}
        aria-busy={loading || undefined}
        className={`relative flex min-h-10 items-center justify-center ${
          disabled ? 'pointer-events-none' : ''
        }`}
      >
        {/* Google의 버튼은 iframe이라 `inert` 로 키보드도 막는다. */}
        <div
          ref={container}
          inert={disabled}
          className={`flex w-full justify-center transition-opacity duration-[120ms] ${
            disabled ? 'opacity-30' : ''
          }`}
        />
        {loading && (
          <span className="absolute inset-0 flex items-center justify-center text-strong">
            <Spinner />
          </span>
        )}
      </div>
    )
  }

  return { id: 'google', Component: GoogleLogin }
}
