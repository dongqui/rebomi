import { useRouter } from 'expo-router'
import { HomeScreen } from '../../src/library/home-screen'
import { openOriginal } from '../../src/open-original'
import { useAppStores } from '../../src/shell/app-stores'

/** 홈 탭. */
export default function Home() {
  const { recent, resurfacing } = useAppStores()
  const router = useRouter()
  return (
    <HomeScreen
      store={recent}
      resurfacing={resurfacing}
      openUrl={openOriginal}
      onOpenAccount={() => router.push('/account')}
    />
  )
}
