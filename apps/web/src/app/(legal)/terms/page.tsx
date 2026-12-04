import type { Metadata } from 'next'
import { legalMetadata, renderLegalRoute, type LegalRouteProps } from '@/legal/legal-route'

/*
 * `/terms` — 이용약관. 로그인 없이 열린다. 로그인 화면과 스토어 등록정보가 이 주소를
 * 가리킨다 — 바꾸지 않는다.
 */

export function generateMetadata(props: LegalRouteProps): Promise<Metadata> {
  return legalMetadata('terms', props)
}

export default function Page(props: LegalRouteProps) {
  return renderLegalRoute('terms', props)
}
