import { pickLocale, type Locale } from '@/lib/locale'

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)

/**
 * 문서의 언어. 주소의 `?lang=ko|en` 이 있으면 그것이고, 없으면 `/login`·`/app` 처럼 요청의
 * `Accept-Language` 로 정한다.
 *
 * `lang` 은 주소로 고른 값이다(없으면 null) — 두 문서를 오가는 링크가 그대로 이어 붙인다.
 * 앱은 기기 언어를 `?lang=` 으로 넘겨, 브라우저의 언어 설정과 달라도 앱과 같은 언어로 연다.
 */
export function pickLegalLocale(
  langParam: string | string[] | undefined,
  acceptLanguage: string | null | undefined,
): { locale: Locale; lang: Locale | null } {
  const lang = first(langParam)
  if (lang === 'ko' || lang === 'en') return { locale: lang, lang }
  return { locale: pickLocale(acceptLanguage), lang: null }
}
