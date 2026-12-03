'use client'

import type { ApiClient } from '@rebomi/api-client'
import { useEffect } from 'react'
import type { Locale } from '@/lib/locale'
import { useSession } from './session'

/**
 * 로그인돼 있으면 지금의 화면 언어를 계정에 알린다. 요약은 그 언어로 만들어진다
 * (summary.md §5). 알리지 못해도 화면은 그대로다 — 다음에 열 때 다시 알린다.
 */
export function AccountLocaleSync({
  client,
  locale,
}: {
  client: Pick<ApiClient, 'updateAccountLocale'>
  locale: Locale
}) {
  const { status } = useSession()

  useEffect(() => {
    if (status !== 'signed-in') return
    client.updateAccountLocale(locale).catch(() => {})
  }, [client, locale, status])

  return null
}
