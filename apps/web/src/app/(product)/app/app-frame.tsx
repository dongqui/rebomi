'use client'

import type { ReactNode } from 'react'
import { RequireSession } from '@/auth/require-session'
import { api } from '@/lib/api'
import { LibraryProvider } from '@/library/library-provider'
import { ResurfacingProvider } from '@/resurfacing/resurfacing-provider'
import { SearchProvider } from '@/search/search-provider'
import { AppShell, AppShellSkeleton } from '@/shell/app-shell'
import { ToastProvider } from '@/ui/toast'

/**
 * `/app` 의 공통 틀을 조립한다: 로그인 확인 → 알림 → 저장한 콘텐츠 → 재노출 → 검색 → 내비게이션과
 * 상단 영역.
 *
 * 클라이언트 컴포넌트인 것이 요점이다. 서버 컴포넌트에서 API를 부르면 확장·모바일이
 * 실제로 쓰는 브라우저→API 경로와 CORS가 검증되지 않고, 갱신 쿠키도 닿지 않는다.
 */
export function AppFrame({ children }: { children: ReactNode }) {
  return (
    <RequireSession pending={<AppShellSkeleton />}>
      <ToastProvider>
        <LibraryProvider client={api}>
          <ResurfacingProvider client={api}>
            <SearchProvider client={api}>
              <AppShell>{children}</AppShell>
            </SearchProvider>
          </ResurfacingProvider>
        </LibraryProvider>
      </ToastProvider>
    </RequireSession>
  )
}
