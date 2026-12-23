import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import PricingPage from '@/app/(legal)/pricing/page'
import PrivacyPage from '@/app/(legal)/privacy/page'
import RefundPage from '@/app/(legal)/refund/page'
import TermsPage from '@/app/(legal)/terms/page'
import { pickLegalLocale } from './locale'

let acceptLanguage: string | null = null
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve({ get: () => acceptLanguage }),
}))

afterEach(() => {
  acceptLanguage = null
  vi.unstubAllEnvs()
})

/**
 * 로그인 확인(`SessionProvider`·`RequireSession`)도 API도 없이 그린다 — 세션을 읽으려 하면
 * 제공자가 없어 던지고, 서버에 닿으려 하면 여기서 잡힌다.
 */
function withoutNetwork() {
  const fetchSpy = vi.fn(() => Promise.reject(new Error('network')))
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

describe('/privacy 와 /terms', () => {
  it('/privacy 는 로그인 없이 열리고 본문 수집을 적는다', async () => {
    const fetchSpy = withoutNetwork()
    acceptLanguage = 'ko-KR,ko;q=0.9'

    render(await PrivacyPage({ searchParams: Promise.resolve({}) }))

    expect(screen.getByRole('heading', { level: 1, name: '개인정보처리방침' })).toBeDefined()
    expect(document.body.textContent).toContain('페이지 본문을 저장해요')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('/terms 는 로그인 없이 열린다', async () => {
    const fetchSpy = withoutNetwork()

    render(await TermsPage({ searchParams: Promise.resolve({}) }))

    expect(screen.getByRole('heading', { level: 1, name: 'Terms of service' })).toBeDefined()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('/pricing 과 /refund 는 로그인 없이 열린다 (BILL-12)', async () => {
    const fetchSpy = withoutNetwork()
    acceptLanguage = 'ko-KR,ko;q=0.9'

    const pricing = render(await PricingPage({ searchParams: Promise.resolve({}) }))
    expect(screen.getByRole('heading', { level: 1, name: '요금' })).toBeDefined()
    expect(document.body.textContent).toContain('월 $5.99')
    pricing.unmount()

    render(await RefundPage({ searchParams: Promise.resolve({}) }))
    expect(screen.getByRole('heading', { level: 1, name: '환불 정책' })).toBeDefined()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('운영 주체는 환경변수로 바꿀 수 있고, 없으면 정해진 값이다', async () => {
    vi.stubEnv('NEXT_PUBLIC_LEGAL_OPERATOR', 'Test Operator')
    vi.stubEnv('NEXT_PUBLIC_LEGAL_CONTACT', '')

    render(await PrivacyPage({ searchParams: Promise.resolve({}) }))

    const footer = screen.getByRole('contentinfo')
    expect(footer.textContent).toContain('Operator: Test Operator')
    expect(footer.textContent).toContain('Contact: projectn.contact@gmail.com')
  })

  it('주소의 ?lang= 이 브라우저 언어보다 먼저다', async () => {
    acceptLanguage = 'en-US'

    render(await TermsPage({ searchParams: Promise.resolve({ lang: 'ko' }) }))

    expect(screen.getByRole('heading', { level: 1, name: '이용약관' })).toBeDefined()
  })
})

describe('pickLegalLocale', () => {
  it('?lang= 이 ko·en 이면 그 언어다', () => {
    expect(pickLegalLocale('ko', 'en-US')).toEqual({ locale: 'ko', lang: 'ko' })
    expect(pickLegalLocale(['en', 'ko'], 'ko-KR')).toEqual({ locale: 'en', lang: 'en' })
  })

  it('없거나 모르는 값이면 브라우저 언어로 정한다', () => {
    expect(pickLegalLocale(undefined, 'ko-KR')).toEqual({ locale: 'ko', lang: null })
    expect(pickLegalLocale('fr', 'ko-KR')).toEqual({ locale: 'ko', lang: null })
    expect(pickLegalLocale(undefined, null)).toEqual({ locale: 'en', lang: null })
  })
})
