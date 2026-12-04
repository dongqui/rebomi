import type { Metadata } from 'next'
import { legalMetadata, renderLegalRoute, type LegalRouteProps } from '@/legal/legal-route'

/*
 * `/privacy` — 개인정보처리방침 (capture.md §5 "본문 저장 고지"). 로그인 없이 열린다.
 * 로그인 화면, 대기 명단의 수집 고지, 스토어 등록정보가 이 주소를 가리킨다 — 바꾸지 않는다.
 */

export function generateMetadata(props: LegalRouteProps): Promise<Metadata> {
  return legalMetadata('privacy', props)
}

export default function Page(props: LegalRouteProps) {
  return renderLegalRoute('privacy', props)
}
