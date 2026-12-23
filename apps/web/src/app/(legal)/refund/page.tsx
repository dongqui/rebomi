import type { Metadata } from 'next'
import { legalMetadata, renderLegalRoute, type LegalRouteProps } from '@/legal/legal-route'

/*
 * `/refund` — 환불 정책 (billing.md BILL-12, Issue #256). 로그인 없이 열린다. 결제 서비스의 심사와 약관이 이 주소를 가리킨다 —
 * 바꾸지 않는다.
 */

export function generateMetadata(props: LegalRouteProps): Promise<Metadata> {
  return legalMetadata('refund', props)
}

export default function Page(props: LegalRouteProps) {
  return renderLegalRoute('refund', props)
}
