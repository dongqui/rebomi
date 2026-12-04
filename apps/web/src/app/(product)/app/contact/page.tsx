'use client'

import { ContactScreen } from '@/account/contact-screen'
import { api } from '@/lib/api'
import { APP_VERSION } from '@/lib/version'

/** 문의 폼. 로그인 확인과 앱 틀은 `/app` 레이아웃이 한다. */
export default function Contact() {
  return <ContactScreen client={api} appVersion={APP_VERSION} />
}
