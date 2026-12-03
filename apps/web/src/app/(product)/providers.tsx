'use client'

import type { ReactNode } from 'react'
import { AccountLocaleSync } from '@/auth/account-locale-sync'
import { SessionProvider } from '@/auth/session'
import { api, tokenStore } from '@/lib/api'
import type { Locale } from '@/lib/locale'
import { LocaleProvider } from '@/shell/locale-context'

export function Providers({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <LocaleProvider locale={locale}>
      <SessionProvider client={api} tokens={tokenStore}>
        <AccountLocaleSync client={api} locale={locale} />
        {children}
      </SessionProvider>
    </LocaleProvider>
  )
}
