import { describe, expect, it, vi } from 'vitest'
import { legalUrl, openLegal } from './legal-links'
import { stringsFor } from './strings'

describe('legalUrl', () => {
  it('웹의 두 페이지 주소를 만든다', () => {
    expect(legalUrl('https://rebomi.app', 'privacy', 'en')).toBe(
      'https://rebomi.app/privacy?lang=en',
    )
    expect(legalUrl('https://rebomi.app', 'terms', 'ko')).toBe('https://rebomi.app/terms?lang=ko')
  })

  it('웹 주소 끝의 빗금을 겹치지 않는다', () => {
    expect(legalUrl('http://localhost:3000/', 'terms', 'en')).toBe(
      'http://localhost:3000/terms?lang=en',
    )
  })
})

describe('openLegal', () => {
  it('고른 문서의 웹 주소를 브라우저로 연다', () => {
    const openUrl = vi.fn()

    openLegal('privacy', { webBaseUrl: 'https://rebomi.app', lang: 'ko', openUrl })
    openLegal('terms', { webBaseUrl: 'https://rebomi.app', lang: 'ko', openUrl })

    expect(openUrl.mock.calls).toEqual([
      ['https://rebomi.app/privacy?lang=ko'],
      ['https://rebomi.app/terms?lang=ko'],
    ])
  })
})

describe('로그인 화면의 약관 문구', () => {
  it('한국어는 디자인의 문장이고 문서의 언어도 한국어다', () => {
    const { login, lang } = stringsFor('ko')
    const { before, terms, between, privacy, after } = login.legal

    expect(before + terms + between + privacy + after).toBe(
      '계속하면 이용약관과 개인정보 처리방침에 동의하게 돼요.',
    )
    expect(lang).toBe('ko')
  })

  it('그 밖의 언어는 영어다', () => {
    const { login, lang } = stringsFor('fr')
    const { before, terms, between, privacy, after } = login.legal

    expect(before + terms + between + privacy + after).toBe(
      'By continuing, you agree to our Terms and Privacy Policy.',
    )
    expect(lang).toBe('en')
  })
})
