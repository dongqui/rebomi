'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ConnectionError } from './connection-error'
import { loginErrorMessage } from './messages'
import type { LoginMethod } from './methods/types'
import { useSession } from './session'
import { LEGAL_CONSENT_COPY, LEGAL_PATHS } from '@/legal/copy'
import { useLocale } from '@/shell/locale-context'

const legalLink = { color: 'inherit', textDecoration: 'underline', textUnderlineOffset: '2px' }

/**
 * 로그인 화면. 수단은 `methods` 로 받는다 — 화면은 수단이 몇 개인지, 각 수단이 서버에
 * 무엇을 보내는지 모른다.
 */
export function LoginScreen({ methods }: { methods: LoginMethod[] }) {
  const { status, retry } = useSession()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const running = useRef(false)
  const legal = LEGAL_CONSENT_COPY[useLocale()]

  // 로그인에 성공했거나 이미 로그인된 상태로 왔으면 앱 화면으로 보낸다.
  useEffect(() => {
    if (status === 'signed-in') router.replace('/app')
  }, [status, router])

  const attempt = useCallback((run: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setMessage(null)

    run()
      .catch((error: unknown) => setMessage(loginErrorMessage(error)))
      .finally(() => {
        running.current = false
        setBusy(false)
      })
  }, [])

  const fail = useCallback((reason: string) => setMessage(reason), [])

  return (
    // 로그인 화면에는 아직 디자인을 입히지 않았다 (`rb-plain`).
    <div className="rb-plain">
      <main style={{ maxWidth: '20rem', margin: '0 auto' }}>
        <h1 style={{ fontSize: '1.5rem' }}>Rebomi 로그인</h1>

        {(status === 'checking' || status === 'signed-in') && <p>확인 중…</p>}

        {status === 'unreachable' && <ConnectionError onRetry={retry} />}

        {status === 'signed-out' && (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {methods.map(({ id, Component }) => (
                <Component key={id} disabled={busy} attempt={attempt} fail={fail} />
              ))}
            </div>

            {/* 약관 문구 (디자인 RebomiLogin). 두 문서는 로그인 없이 열린다. */}
            <p style={{ fontSize: '13px', lineHeight: 1.5, color: 'var(--rb-text-muted)' }}>
              {legal.before}
              <a href={LEGAL_PATHS.terms} style={legalLink}>
                {legal.terms}
              </a>
              {legal.between}
              <a href={LEGAL_PATHS.privacy} style={legalLink}>
                {legal.privacy}
              </a>
              {legal.after}
            </p>

            {busy && <p>로그인하는 중…</p>}

            {message !== null && (
              <p role="alert" style={{ color: '#b00' }}>
                {message}
              </p>
            )}
          </>
        )}
      </main>
    </div>
  )
}
