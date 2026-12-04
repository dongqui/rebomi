import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { LEGAL_COPY, type LegalDoc } from './copy'
import { LegalPage } from './legal-page'
import { pickLegalLocale } from './locale'
import { legalOperatorFromEnv } from './operator'

export type LegalRouteProps = {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}

async function localeOf({ searchParams }: LegalRouteProps) {
  const [params, requestHeaders] = await Promise.all([searchParams, headers()])
  return pickLegalLocale(params.lang, requestHeaders.get('accept-language'))
}

/** `/privacy` 와 `/terms` 의 본문. 두 경로가 문서 이름만 달리해 함께 쓴다. */
export async function renderLegalRoute(doc: LegalDoc, props: LegalRouteProps) {
  const { locale, lang } = await localeOf(props)
  return <LegalPage doc={doc} locale={locale} lang={lang} operator={legalOperatorFromEnv()} />
}

export async function legalMetadata(doc: LegalDoc, props: LegalRouteProps): Promise<Metadata> {
  const { locale } = await localeOf(props)
  return { title: `${LEGAL_COPY[locale].titles[doc]} · Rebomi` }
}
