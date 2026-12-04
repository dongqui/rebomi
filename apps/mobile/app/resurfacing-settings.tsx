import { useRouter } from 'expo-router'
import { api } from '../src/api'
import { ResurfacingSettingsScreen } from '../src/resurfacing/settings-screen'

/** 재노출 설정. 마이페이지 위에 쌓이는 화면이다 — 뒤로 가면 마이페이지로 돌아간다. */
export default function ResurfacingSettings() {
  const router = useRouter()
  return <ResurfacingSettingsScreen client={api} onBack={() => router.back()} />
}
