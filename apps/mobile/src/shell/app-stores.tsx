import type { ApiClient } from '@rebomi/api-client'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { createRecentStore, type RecentStore } from '../library/recent-store'
import { createResurfacingStore, type ResurfacingStore } from '../resurfacing/resurfacing-store'
import { createSearchStore, type SearchStore } from '../search/search-store'

export type AppStores = {
  recent: RecentStore
  resurfacing: ResurfacingStore
  search: SearchStore
}

/**
 * 로그인해 있는 동안의 화면 상태를 만든다. 탭끼리 이어져야 하는 것이 여기서 이어진다 —
 * 검색이나 재노출 카드에서 지운 것은 홈의 최근 저장에서도 빠지고, 되돌리면 홈이 다시 받는다.
 */
export function createAppStores(client: ApiClient): AppStores {
  const recent = createRecentStore({ client })
  const onRestored = () => void recent.refresh({ silent: true })
  const resurfacing = createResurfacingStore({ client, onTrashed: recent.remove, onRestored })
  const search = createSearchStore({
    client,
    onTrashed: (id) => {
      recent.remove(id)
      resurfacing.forget(id)
    },
    onRestored,
  })
  return { recent, resurfacing, search }
}

const AppStoresContext = createContext<AppStores | null>(null)

/** 로그인한 화면들(`app/(app)`)을 감싼다. 로그아웃하면 이 상태도 함께 사라진다. */
export function AppStoresProvider({
  client,
  children,
}: {
  client: ApiClient
  children: ReactNode
}) {
  const [stores] = useState(() => createAppStores(client))
  return <AppStoresContext.Provider value={stores}>{children}</AppStoresContext.Provider>
}

export function useAppStores(): AppStores {
  const stores = useContext(AppStoresContext)
  if (!stores) throw new Error('AppStoresProvider 안에서만 쓸 수 있습니다')
  return stores
}
