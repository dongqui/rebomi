import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback } from 'react'
import { HomeScreen } from '../../src/library/home-screen'
import { openOriginal } from '../../src/open-original'
import { useAppStores } from '../../src/shell/app-stores'

/** 홈 탭. */
export default function Home() {
  const { recent, resurfacing, mailAsk } = useAppStores()
  const router = useRouter()
  // 재노출 설정에 다녀왔으면 메일 수신 권유를 다시 본다 — 거기서 켰으면 거둔다.
  useFocusEffect(useCallback(() => void mailAsk.recheck(), [mailAsk]))
  return (
    <HomeScreen
      store={recent}
      resurfacing={resurfacing}
      mailAsk={mailAsk}
      openUrl={openOriginal}
      onOpenAccount={() => router.push('/account')}
      onOpenLibrary={() => router.navigate('/library')}
    />
  )
}
