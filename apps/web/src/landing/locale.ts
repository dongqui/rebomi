import {
  WAITLIST_HEADLINES,
  WAITLIST_HEROES,
  WAITLIST_UTM_MAX_LENGTH,
  type WaitlistHeadline,
  type WaitlistHero,
  type WaitlistLocale,
} from '@rebomi/api-contract'

/**
 * 랜딩의 언어 (WAIT-5). 지금은 방문자의 브라우저 언어와 무관하게 영어다 (2026-11-20).
 * 한국어 문구는 `copy.ts` 에 그대로 있다 — 다시 고르게 할 때 여기서 정한다.
 */
export const LANDING_LOCALE: WaitlistLocale = 'en'

export const DEFAULT_HEADLINE: WaitlistHeadline = 'progress'
/** 글만. */
export const DEFAULT_HERO: WaitlistHero = 'none'

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)

/**
 * 주소의 `?h=` 로 헤드라인(광고 소재)을 고른다 (WAIT-6). 없거나 모르는 값이면 기본이다.
 */
export function pickHeadline(value: string | string[] | undefined): WaitlistHeadline {
  return WAITLIST_HEADLINES.find((headline) => headline === first(value)) ?? DEFAULT_HEADLINE
}

/**
 * 주소의 `?hero=` 로 첫 화면 그림(광고 소재)을 고른다 (WAIT-10). 없거나 모르는 값이면 글만이다.
 */
export function pickHero(value: string | string[] | undefined): WaitlistHero {
  return WAITLIST_HEROES.find((hero) => hero === first(value)) ?? DEFAULT_HERO
}

/** 방문자가 타고 온 주소의 유입 파라미터. 없는 값은 빠진다. */
export type LandingUtm = { utmSource?: string; utmMedium?: string; utmCampaign?: string }

type Params = { [key: string]: string | string[] | undefined }

/**
 * 주소의 `utm_source` · `utm_medium` · `utm_campaign` 을 읽는다 (WAIT-13). 설문 응답과 함께
 * 저장한다. 너무 긴 값은 잘라서 싣는다 — 주소가 이상하다고 등록이 막히면 안 된다.
 */
export function pickUtm(params: Params): LandingUtm {
  const utm: LandingUtm = {}
  const read = (key: string) => first(params[key])?.trim().slice(0, WAITLIST_UTM_MAX_LENGTH).trim()

  const source = read('utm_source')
  const medium = read('utm_medium')
  const campaign = read('utm_campaign')
  if (source) utm.utmSource = source
  if (medium) utm.utmMedium = medium
  if (campaign) utm.utmCampaign = campaign
  return utm
}
