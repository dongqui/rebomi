'use client'

import { ImportScreen } from '@/import/import-screen'
import { api } from '@/lib/api'

/** 북마크 가져오기. 로그인 확인과 앱 틀은 `/app` 레이아웃이 한다. */
export default function ImportBookmarks() {
  return <ImportScreen client={api} />
}
