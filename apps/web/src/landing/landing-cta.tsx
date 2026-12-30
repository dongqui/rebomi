'use client'

import { useSyncExternalStore } from 'react'
import { readSignedInHint, subscribeSignedInHint } from '@/auth/signed-in-hint'
import { ButtonLink } from '@/ui/buttons'

/**
 * 랜딩의 버튼 (waitlist.md WAIT-14). 로그인하지 않았으면 로그인 화면으로, 이 브라우저에서
 * 로그인해 있으면 앱으로 간다. 서버에서는 늘 "로그인"으로 그리고, 브라우저에서 표시를 읽어 바꾼다.
 */
export function LandingCta({ login, openApp }: { login: string; openApp: string }) {
  const signedIn = useSyncExternalStore(subscribeSignedInHint, readSignedInHint, () => false)
  return (
    <ButtonLink href={signedIn ? '/app' : '/login'} size="L">
      {signedIn ? openApp : login}
    </ButtonLink>
  )
}
