'use client'

import { AccountScreen } from '@/account/account-screen'
import { api } from '@/lib/api'

/** 마이페이지. 로그인 확인과 앱 틀은 `/app` 레이아웃이 한다. */
export default function Account() {
  return <AccountScreen client={api} />
}
