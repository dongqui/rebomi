import Constants from 'expo-constants'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useState } from 'react'
import { AccountScreen } from '../src/account/account-screen'
import { api } from '../src/api'
import { createPlanSummaryStore } from '../src/billing/plan-view'
import { webBaseUrl } from '../src/env'
import { openLegal } from '../src/legal-links'
import { openOriginal } from '../src/open-original'
import { useStrings } from '../src/use-strings'

/** 마이페이지. 탭 위에 쌓이는 화면이다 — 뒤로 가면 보던 탭으로 돌아간다. */
export default function Account() {
  const router = useRouter()
  const { lang } = useStrings()
  const [planSummary] = useState(() => createPlanSummaryStore({ client: api }))

  // 화면이 앞에 올 때마다 요금제를 다시 받는다 — 요금제 화면에서 결제하고 돌아오면 바뀐 것이 보인다.
  useFocusEffect(useCallback(() => void planSummary.refresh(), [planSummary]))

  return (
    <AccountScreen
      client={api}
      planSummary={planSummary}
      // 앱 설정(`app.json`)의 버전 — 네이티브 빌드의 버전과 같은 값이다.
      appVersion={Constants.expoConfig?.version ?? null}
      onBack={() => router.back()}
      onPlan={() => router.push('/plan')}
      onContact={() => router.push('/contact')}
      onResurfacingSettings={() => router.push('/resurfacing-settings')}
      onOpenLegal={(doc) => openLegal(doc, { webBaseUrl, lang, openUrl: openOriginal })}
    />
  )
}
