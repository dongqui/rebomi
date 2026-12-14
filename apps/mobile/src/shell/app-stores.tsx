import type { ApiClient } from '@rebomi/api-client'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { createKnownPlanStore, type KnownPlanStore } from '../billing/known-plan'
import { createLibraryStore, type LibraryStore } from '../library/library-store'
import { createRecentStore, type RecentStore } from '../library/recent-store'
import { secureMailAskStorage } from '../resurfacing/mail-ask-storage'
import { createMailAskStore, type MailAskStore } from '../resurfacing/mail-ask-store'
import { createResurfacingStore, type ResurfacingStore } from '../resurfacing/resurfacing-store'
import { secureViewStorage } from '../resurfacing/view-storage'
import { createViewStore, type ViewStore } from '../resurfacing/view-store'
import { createSearchStore, type SearchStore } from '../search/search-store'

export type AppStores = {
  recent: RecentStore
  resurfacing: ResurfacingStore
  /** 홈에서 회차를 처음 볼 때 한 번 권하는 메일 수신 (resurfacing.md §5 이메일). */
  mailAsk: MailAskStore
  /** "오늘의 재발견"을 하나씩 볼지 목록으로 볼지 (RES-10). 기기에 남는다. */
  resurfacingView: ViewStore
  search: SearchStore
  library: LibraryStore
  /** 홈의 읽기 전용 안내를 정하는 요금제 (billing.md BILL-7). 홈이 앞에 올 때마다 다시 받는다. */
  plan: KnownPlanStore
}

/**
 * 로그인해 있는 동안의 화면 상태를 만든다. 탭끼리 이어져야 하는 것이 여기서 이어진다 —
 * 검색·재노출 카드·보관함에서 지운 것은 홈의 최근 저장과 보관함에서도 빠지고, 되돌리면 홈이
 * 다시 받는다. 보관함은 탭이 보일 때마다 스스로 새로 받는다.
 */
export function createAppStores(client: ApiClient): AppStores {
  const recent = createRecentStore({ client })
  const onRestored = () => void recent.refresh({ silent: true })
  // 보관함은 아래에서 만든다 — 재노출 카드에서 지운 것을 보관함에서 빼려면 서로를 알아야 한다.
  const resurfacing = createResurfacingStore({
    client,
    onTrashed: (id) => {
      recent.remove(id)
      library.forget(id)
    },
    onRestored,
  })
  const library: LibraryStore = createLibraryStore({
    client,
    onTrashed: (id) => {
      recent.remove(id)
      resurfacing.forget(id)
    },
    onRestored,
  })
  const search = createSearchStore({
    client,
    onTrashed: (id) => {
      recent.remove(id)
      resurfacing.forget(id)
      library.forget(id)
    },
    onRestored,
  })
  const mailAsk = createMailAskStore({ client, storage: secureMailAskStorage })
  const resurfacingView = createViewStore({ storage: secureViewStorage })
  const plan = createKnownPlanStore({ client })
  return { recent, resurfacing, mailAsk, resurfacingView, search, library, plan }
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
