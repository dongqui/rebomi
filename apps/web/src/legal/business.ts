import type { Locale } from '@/lib/locale'

/**
 * 사업자 정보 (전자상거래법 제10조, 2026-12-24 결정). 네 문서와 랜딩의 아래에 보인다 (디자인
 * RebomiLegal, RebomiLanding). 사업자등록과 통신판매업 신고에 적힌 그대로다 — 이름과 주소는
 * 영어에서도 한글로 둔다. 신고 내용이 바뀌면 여기를 고친다.
 */
export const BUSINESS_INFO: Record<Locale, readonly [string, string]> = {
  ko: [
    '프로젝트엔 · 대표 김동진 · 사업자등록번호 432-33-01882 · 통신판매업신고 제2026-경기이천-0577호',
    '경기도 이천시 경충대로2762번길 29-107, 102-S21호 (관고동) · 전화 070-8095-3631',
  ],
  en: [
    'Project N (프로젝트엔) · Representative 김동진 · Business registration no. 432-33-01882 · Mail-order business report no. 제2026-경기이천-0577호',
    '경기도 이천시 경충대로2762번길 29-107, 102-S21호 (관고동), Republic of Korea · Tel +82 70-8095-3631',
  ],
}

/** 랜딩의 사업자 정보 아래에 붙는 문의 줄의 앞말. */
export const BUSINESS_CONTACT_LABEL: Record<Locale, string> = { ko: '문의', en: 'Contact' }
