import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback } from 'react'
import { HomeScreen } from '../../src/library/home-screen'
import { openOriginal } from '../../src/open-original'
import { useAppStores } from '../../src/shell/app-stores'

/** 홈 탭. */
export default function Home() {
  const { recent, resurfacing, mailAsk, resurfacingView, plan } = useAppStores()
  const router = useRouter()
  // 재노출 설정에 다녀왔으면 메일 수신 권유를 다시 본다 — 거기서 켰으면 거둔다.
  useFocusEffect(useCallback(() => void mailAsk.recheck(), [mailAsk]))
  // 요금제도 홈이 앞에 올 때마다 다시 받는다 — 결제하고 돌아오면 읽기 전용 안내가 사라진다.
  useFocusEffect(useCallback(() => void plan.refresh(), [plan]))
  return (
    <HomeScreen
      store={recent}
      resurfacing={resurfacing}
      mailAsk={mailAsk}
      resurfacingView={resurfacingView}
      plan={plan}
      openUrl={openOriginal}
      onOpenAccount={() => router.push('/account')}
      onOpenPlan={() => router.push('/plan')}
      onOpenLibrary={() => router.navigate('/library')}
    />
  )
}
