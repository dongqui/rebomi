/** 랜딩 문구의 언어. */
export const LANDING_LOCALES = ['ko', 'en'] as const
export type LandingLocale = (typeof LANDING_LOCALES)[number]

/** 헤드라인(광고 소재) 네 가지 (WAIT-6). */
export const LANDING_HEADLINES = ['progress', 'forgot', 'scattered', 'find'] as const
export type LandingHeadline = (typeof LANDING_HEADLINES)[number]

/** 첫 화면 그림 네 가지 (WAIT-10). `none` 은 글만이다. */
export const LANDING_HEROES = ['none', 'card', 'notice', 'phone'] as const
export type LandingHero = (typeof LANDING_HEROES)[number]

/**
 * 랜딩의 언어 (WAIT-5). 지금은 방문자의 브라우저 언어와 무관하게 영어다 (2026-11-20).
 * 한국어 문구는 `copy.ts` 에 그대로 있다 — 다시 고르게 할 때 여기서 정한다.
 */
export const LANDING_LOCALE: LandingLocale = 'en'

export const DEFAULT_HEADLINE: LandingHeadline = 'progress'
/** 글만. */
export const DEFAULT_HERO: LandingHero = 'none'

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)

/**
 * 주소의 `?h=` 로 헤드라인(광고 소재)을 고른다 (WAIT-6). 없거나 모르는 값이면 기본이다.
 */
export function pickHeadline(value: string | string[] | undefined): LandingHeadline {
  return LANDING_HEADLINES.find((headline) => headline === first(value)) ?? DEFAULT_HEADLINE
}

/**
 * 주소의 `?hero=` 로 첫 화면 그림(광고 소재)을 고른다 (WAIT-10). 없거나 모르는 값이면 글만이다.
 */
export function pickHero(value: string | string[] | undefined): LandingHero {
  return LANDING_HEROES.find((hero) => hero === first(value)) ?? DEFAULT_HERO
}
