'use client'

import { paddleCheckout } from '@/billing/checkout'
import { PlanScreen } from '@/billing/plan-screen'
import { api } from '@/lib/api'

/** 요금제와 웹 결제. 로그인 확인과 앱 틀은 `/app` 레이아웃이 한다. */
export default function Plan() {
  return <PlanScreen client={api} checkout={paddleCheckout} />
}
