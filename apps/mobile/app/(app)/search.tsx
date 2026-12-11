import { useFocusEffect } from 'expo-router'
import { useCallback, useState, useSyncExternalStore } from 'react'
import { api } from '../../src/api'
import { createPlanSummaryStore } from '../../src/billing/plan-view'
import { openOriginal } from '../../src/open-original'
import { SearchScreen } from '../../src/search/search-screen'
import { useAppStores } from '../../src/shell/app-stores'

/** 검색 탭. */
export default function Search() {
  const { search } = useAppStores()
  const [planStatus] = useState(() => createPlanSummaryStore({ client: api }))
  const status = useSyncExternalStore(planStatus.subscribe, planStatus.getState)

  // 탭이 앞에 올 때 한 번 요금제를 받는다 — 입력 전 안내가 요금제에 따라 다르다. 글자를 칠 때마다
  // 받지 않는다. 받기 전이거나 받지 못했으면 읽기 전용의 안내(키워드로 찾는다)가 보인다.
  useFocusEffect(useCallback(() => void planStatus.refresh(), [planStatus]))

  return <SearchScreen store={search} plan={status?.plan ?? null} openUrl={openOriginal} />
}
