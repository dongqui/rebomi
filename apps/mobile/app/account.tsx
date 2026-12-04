import { useRouter } from 'expo-router'
import { AccountScreen } from '../src/account/account-screen'
import { api } from '../src/api'

/** 마이페이지. 탭 위에 쌓이는 화면이다 — 뒤로 가면 보던 탭으로 돌아간다. */
export default function Account() {
  const router = useRouter()
  return (
    <AccountScreen
      client={api}
      onBack={() => router.back()}
      onContact={() => router.push('/contact')}
      onResurfacingSettings={() => router.push('/resurfacing-settings')}
    />
  )
}
