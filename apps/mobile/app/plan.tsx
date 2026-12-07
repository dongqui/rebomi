import { useRouter } from 'expo-router'
import { Platform } from 'react-native'
import { api, purchasesSession } from '../src/api'
import { PlanScreen } from '../src/billing/plan-screen'
import { purchases } from '../src/billing/purchases'
import { webBaseUrl } from '../src/env'
import { openLegal } from '../src/legal-links'
import { openOriginal } from '../src/open-original'
import { useStrings } from '../src/use-strings'

/** 요금제. 마이페이지 위에 쌓이는 화면이다 — 뒤로 가면 마이페이지로 돌아간다. */
export default function Plan() {
  const router = useRouter()
  const { lang } = useStrings()
  return (
    <PlanScreen
      client={api}
      session={purchasesSession}
      purchases={purchases}
      platform={Platform.OS}
      onBack={() => router.back()}
      onOpenLegal={(doc) => openLegal(doc, { webBaseUrl, lang, openUrl: openOriginal })}
      onOpenUrl={openOriginal}
    />
  )
}
