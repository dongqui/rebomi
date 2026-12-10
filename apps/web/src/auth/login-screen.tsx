'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AuthChecking, AuthError, AuthFrame } from './auth-frame'
import { ConnectionError } from './connection-error'
import { AUTH_COPY } from './copy'
import { loginErrorMessage } from './messages'
import type { LoginMethod } from './methods/types'
import { useSession } from './session'
import { LEGAL_CONSENT_COPY, LEGAL_PATHS } from '@/legal/copy'
import { useLocale } from '@/shell/locale-context'

const legalLink = 'underline underline-offset-2'

/**
 * 로그인 화면 (디자인 RebomiLogin의 웹 판). 수단은 `methods` 로 받는다 — 화면은 수단이 몇
 * 개인지, 각 수단이 서버에 무엇을 보내는지 모른다.
 *
 * 화면 전체가 한 언어를 따른다 (요청의 `Accept-Language` 로 정한 것, 약관 문구와 같다).
 *
 * 디자인 파일에 없는 상태가 둘 있다: 로그인 여부를 확인하는 동안(`AuthChecking`)과 서버에
 * 닿지 못했을 때(`ConnectionError`). 같은 틀에서 버튼 자리에 놓는다. 서버가 알려 준 이유별
 * 오류 문구도 디자인에는 없다 — 디자인의 오류는 한 가지다 (`copy.ts`).
 */
export function LoginScreen({ methods }: { methods: LoginMethod[] }) {
  const { status, retry } = useSession()
  const router = useRouter()
  // 로그인을 서버에 보내고 있는 수단. 그 버튼이 진행 표시를 하고 나머지는 꺼진다.
  const [busyId, setBusyId] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const running = useRef(false)
  const locale = useLocale()
  const copy = AUTH_COPY[locale]
  const legal = LEGAL_CONSENT_COPY[locale]

  // 로그인에 성공했거나 이미 로그인된 상태로 왔으면 앱 화면으로 보낸다.
  useEffect(() => {
    if (status === 'signed-in') router.replace('/app')
  }, [status, router])

  const attempt = useCallback(
    (id: string, run: () => Promise<void>) => {
      if (running.current) return
      running.current = true
      setBusyId(id)
      setMessage(null)

      run()
        .catch((error: unknown) => setMessage(loginErrorMessage(error, copy)))
        .finally(() => {
          running.current = false
          setBusyId(null)
        })
    },
    [copy],
  )

  const fail = useCallback((reason: string) => setMessage(reason), [])

  return (
    <AuthFrame>
      <div>
        <h1 className="text-[34px] leading-[1.12] font-bold tracking-[-0.02em] text-balance text-strong roomy:text-[44px]">
          {copy.title}
        </h1>
        <p className="mt-3 text-[17px] text-pretty text-sub roomy:text-[19px]">{copy.sub}</p>
      </div>

      {(status === 'checking' || status === 'signed-in') && (
        <AuthChecking>{copy.checking}</AuthChecking>
      )}

      {status === 'unreachable' && <ConnectionError onRetry={retry} />}

      {status === 'signed-out' && (
        <>
          {message !== null && <AuthError>{message}</AuthError>}

          <div className="flex flex-col gap-2.5">
            {methods.map(({ id, Component }) => (
              <Component
                key={id}
                disabled={busyId !== null}
                loading={busyId === id}
                attempt={(run) => attempt(id, run)}
                fail={fail}
              />
            ))}
          </div>

          {/* 약관 문구. 두 문서는 로그인 없이 열린다. */}
          <p className="text-[13px] leading-normal text-muted">
            {legal.before}
            <a href={LEGAL_PATHS.terms} className={legalLink}>
              {legal.terms}
            </a>
            {legal.between}
            <a href={LEGAL_PATHS.privacy} className={legalLink}>
              {legal.privacy}
            </a>
            {legal.after}
          </p>

          {/* 진행은 누른 버튼이 보인다. 이 줄은 화면을 읽어 주는 도구에만 들린다. */}
          <p role="status" className="sr-only">
            {busyId !== null ? copy.signingIn : ''}
          </p>
        </>
      )}
    </AuthFrame>
  )
}
