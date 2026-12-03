'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { useLibraryContext } from '@/library/library-provider'
import { useResurfacing, type Resurfacing, type ResurfacingClient } from './use-resurfacing'

const ResurfacingContext = createContext<Resurfacing | null>(null)

export function useResurfacingContext(): Resurfacing {
  const value = useContext(ResurfacingContext)
  if (!value) throw new Error('ResurfacingProvider 안에서만 쓸 수 있습니다')
  return value
}

/**
 * "오늘의 재발견"의 상태를 `/app` 의 화면들 위에 둔다.
 *
 * 홈이 아니라 여기에 있는 이유: 검색에 다녀와도 어디까지 넘겼는지와 이번에 한 일이 남아
 * 있어야 한다. 삭제한 콘텐츠를 최근 저장에서도 빼야 해서 `LibraryProvider` 안에 둔다.
 */
export function ResurfacingProvider({
  client,
  children,
}: {
  client: ResurfacingClient
  children: ReactNode
}) {
  const { library } = useLibraryContext()
  const resurfacing = useResurfacing(client, library)
  return <ResurfacingContext.Provider value={resurfacing}>{children}</ResurfacingContext.Provider>
}
