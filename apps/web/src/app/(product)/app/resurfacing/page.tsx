'use client'

import { api } from '@/lib/api'
import { ResurfacingSettingsScreen } from '@/resurfacing/settings-screen'

/** 재노출 설정. 로그인 확인과 앱 틀은 `/app` 레이아웃이 한다. */
export default function ResurfacingSettings() {
  return <ResurfacingSettingsScreen client={api} />
}
