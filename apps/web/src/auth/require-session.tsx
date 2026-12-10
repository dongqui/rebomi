'use client'

import { useRouter } from 'next/navigation'
import { useEffect, type ReactNode } from 'react'
import { AuthChecking, AuthFrame } from './auth-frame'
import { ConnectionError } from './connection-error'
import { AUTH_COPY } from './copy'
import { useSession } from './session'
import { useLocale } from '@/shell/locale-context'

/**
 * 로그인한 사용자에게만 `children` 을 보인다. 로그인하지 않았으면 로그인 화면으로 보낸다.
 *
 * 브라우저에서 판단한다. 갱신 쿠키는 API의 `/auth` 경로에만 붙어 Next 서버에는 보이지 않는다.
 */
export function RequireSession({
  children,
  pending,
}: {
  children: ReactNode
  /** 로그인 여부를 확인하는 동안 보일 것. 없으면 로그인 화면의 틀에 글 한 줄이다. */
  pending?: ReactNode
}) {
  const { status, retry } = useSession()
  const router = useRouter()
  const copy = AUTH_COPY[useLocale()]

  useEffect(() => {
    if (status === 'signed-out') router.replace('/login')
  }, [status, router])

  if (status === 'signed-in') return <>{children}</>
  // 아래 두 상태(연결 오류, 확인 중)는 디자인 파일에 없다. 로그인 화면의 틀(RebomiLogin의
  // 워드마크와 가운데 단)을 빌려 쓴다.
  if (status === 'unreachable') {
    return (
      <AuthFrame>
        <ConnectionError onRetry={retry} />
      </AuthFrame>
    )
  }
  if (pending !== undefined) return <>{pending}</>
  return (
    <AuthFrame>
      <AuthChecking>{copy.checking}</AuthChecking>
    </AuthFrame>
  )
}
