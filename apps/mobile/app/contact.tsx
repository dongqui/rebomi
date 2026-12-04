import Constants from 'expo-constants'
import { useRouter } from 'expo-router'
import { Platform } from 'react-native'
import { ContactScreen } from '../src/account/contact-screen'
import { inquiryClientOf } from '../src/account/contact-store'
import { api } from '../src/api'

/** 문의 폼. 마이페이지 위에 쌓이는 화면이다 — 뒤로 가면 마이페이지로 돌아간다. */
export default function Contact() {
  const router = useRouter()
  return (
    <ContactScreen
      client={api}
      inquiryClient={inquiryClientOf(Platform.OS)}
      // 앱 설정(`app.json`)의 버전 — 네이티브 빌드의 버전과 같은 값이다.
      appVersion={Constants.expoConfig?.version ?? null}
      onBack={() => router.back()}
    />
  )
}
