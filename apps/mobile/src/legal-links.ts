/**
 * 개인정보처리방침과 이용약관. 앱 안에 따로 만들지 않고 웹의 페이지(`<웹 주소>/privacy`,
 * `/terms`)를 기기의 브라우저로 연다 (디자인 RebomiLegal).
 */
export type LegalDoc = 'privacy' | 'terms'

/** 웹의 경로. `apps/web/src/legal/copy.ts` 의 `LEGAL_PATHS` 와 같아야 한다. */
const PATHS: Record<LegalDoc, string> = { privacy: '/privacy', terms: '/terms' }

/**
 * 문서의 웹 주소. `lang` 은 앱이 보이는 언어다 — 브라우저의 언어 설정이 달라도 앱과 같은
 * 언어로 열리게 주소에 붙인다.
 */
export function legalUrl(webBaseUrl: string, doc: LegalDoc, lang: 'ko' | 'en'): string {
  return `${webBaseUrl.replace(/\/+$/, '')}${PATHS[doc]}?lang=${lang}`
}

export type OpenLegalDeps = {
  /** 웹의 오리진 (`EXPO_PUBLIC_WEB_BASE_URL`). */
  webBaseUrl: string
  lang: 'ko' | 'en'
  /** 주소를 기기의 브라우저로 연다. */
  openUrl(url: string): void
}

export function openLegal(doc: LegalDoc, { webBaseUrl, lang, openUrl }: OpenLegalDeps): void {
  openUrl(legalUrl(webBaseUrl, doc, lang))
}
