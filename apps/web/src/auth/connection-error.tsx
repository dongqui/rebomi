'use client'

import { AuthError } from './auth-frame'
import { AUTH_COPY } from './copy'
import { useLocale } from '@/shell/locale-context'
import { Button } from '@/ui/buttons'

/**
 * 서버에 닿지 못해 로그인 여부를 모를 때. 로그인 화면으로 보내지 않고 다시 시도하게 한다.
 *
 * 디자인 파일(RebomiLogin)에 없는 상태다. 오류 상자는 로그인 화면의 것을 그대로 쓴다.
 */
export function ConnectionError({ onRetry }: { onRetry: () => void }) {
  const copy = AUTH_COPY[useLocale()]

  return (
    <div className="flex flex-col items-start gap-4">
      <AuthError>{copy.unreachable}</AuthError>
      <Button variant="weak" size="M" onClick={onRetry}>
        {copy.retry}
      </Button>
    </div>
  )
}
