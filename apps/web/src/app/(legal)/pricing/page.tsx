import type { Metadata } from 'next'
import { legalMetadata, renderLegalRoute, type LegalRouteProps } from '@/legal/legal-route'

/*
 * `/pricing` — 요금 (billing.md BILL-12, Issue #256). 로그인 없이 열린다. 결제 서비스의 심사와 랜딩이 이 주소를 가리킨다 —
 * 바꾸지 않는다.
 */

export function generateMetadata(props: LegalRouteProps): Promise<Metadata> {
  return legalMetadata('pricing', props)
}

export default function Page(props: LegalRouteProps) {
  return renderLegalRoute('pricing', props)
}
