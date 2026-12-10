import { render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LegalPage } from './legal-page'
import { legalOperatorFromEnv } from './operator'

const UNSET = { operator: null, contact: null }

const text = () => document.body.textContent ?? ''

describe('LegalPage — 개인정보처리방침', () => {
  it('페이지 본문을 수집해 저장한다고 적는다 (capture §5)', () => {
    render(<LegalPage doc="privacy" locale="ko" operator={UNSET} />)

    expect(screen.getByRole('heading', { level: 1, name: '개인정보처리방침' })).toBeDefined()
    expect(text()).toContain('페이지 본문을 저장해요')
    expect(text()).toContain('로그인해야 보이는 페이지')
  })

  it('영어로도 같은 사실을 적는다', () => {
    render(<LegalPage doc="privacy" locale="en" operator={UNSET} />)

    expect(screen.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeDefined()
    expect(text()).toContain('the text of the page')
    expect(text()).toContain('Google Gemini')
    expect(text()).toContain('Resend')
  })

  it('보관 기간과 삭제를 문서에 정한 대로 적는다', () => {
    render(<LegalPage doc="privacy" locale="ko" operator={UNSET} />)

    // 휴지통은 자동으로 비우지 않는다 (library LIB-9).
    expect(text()).toContain('휴지통에서 완전히 지우거나 계정을 삭제할 때까지 남아요')
    expect(text()).not.toContain('30일')
    // 행동 기록·문의·대기 명단은 1년 (architecture §6, mypage D-21, waitlist WAIT-12).
    expect(text()).toMatch(/행동의 기록은 남긴 날부터 1년/)
    expect(text()).toMatch(/문의는 받은 날부터 1년/)
    expect(text()).toMatch(/대기 명단[^.]*받은 날부터 1년/)
    // 계정 삭제는 바로 (account §4).
    expect(text()).toContain('바로 지워요')
  })

  it('계정을 지워도 신원의 해시와 체험 시작일은 남긴다고 적는다 (billing BILL-8)', () => {
    render(<LegalPage doc="privacy" locale="ko" operator={UNSET} />)

    expect(text()).toContain(
      '되돌릴 수 없게 바꾼 값(해시)과, 삭제한 계정의 체험이 시작된 날짜는 남겨요',
    )
    expect(text()).toContain('체험을 다시 드리지 않으려는 용도로만 쓰고, 기한 없이 보관해요')
    expect(text()).toContain('이메일이나 계정, 삭제한 데이터를 되찾을 수 없어요')
    // "바로 지운다"는 문장이 남는 것이 있음을 가리킨다.
    expect(text()).toContain('남는 것은 아래에 적은 것뿐이에요')
  })

  it('영어로도 남는 해시와 체험 시작일을 적는다 (billing BILL-8)', () => {
    render(<LegalPage doc="privacy" locale="en" operator={UNSET} />)

    expect(text()).toContain('We keep an irreversible hash of the identifier')
    expect(text()).toContain('the date your deleted account’s trial started')
    expect(text()).toContain('doesn’t start another trial')
    expect(text()).toContain('with no time limit')
    expect(text()).toContain('Only what’s listed below is kept')
  })

  it('본문이 나가는 곳과 메일이 거치는 곳을 이름으로 적는다 (architecture §8)', () => {
    render(<LegalPage doc="privacy" locale="ko" operator={UNSET} />)

    expect(text()).toContain('Google Gemini')
    expect(text()).toContain('Resend')
  })

  it('재노출 메일은 켠 사람에게만 Resend로 가고 메일에서 끌 수 있다고 적는다 (resurfacing §5)', () => {
    render(<LegalPage doc="privacy" locale="ko" operator={UNSET} />)

    expect(text()).toMatch(/“메일로도 받기”를 켠 분께는[^.]*Resend를 거쳐 계정 이메일로 보내요/)
    expect(text()).toContain('메일 아래의 수신 거부 링크나 재노출 설정에서 끌 수 있어요')
  })

  it('알림을 허용한 기기의 푸시 토큰을 보관하고 Expo를 거쳐 보낸다고 적는다 (resurfacing RES-7)', () => {
    render(<LegalPage doc="privacy" locale="ko" operator={UNSET} />)

    expect(text()).toContain('앱에서 알림을 허용한 기기는 그 기기의 푸시 토큰을 보관해요')
    expect(text()).toMatch(/Expo의 푸시 서비스를 거쳐 Google 또는 Apple을 통해/)
    expect(text()).toContain(
      '로그아웃하면 토큰을 지우고, 기기 설정에서 알림 권한을 끄면 다음에 앱을 열 때 지워요',
    )
  })

  it('재노출 푸시를 영어로도 적는다', () => {
    render(<LegalPage doc="privacy" locale="en" operator={UNSET} />)

    expect(text()).toContain('we keep that device’s push token')
    expect(text()).toMatch(/through Expo’s push service and then Google or Apple/)
    expect(text()).toContain(
      'We delete the token when you sign out, or the next time you open the app after turning off notification permission',
    )
  })

  it('재노출 메일을 영어로도 적는다', () => {
    render(<LegalPage doc="privacy" locale="en" operator={UNSET} />)

    expect(text()).toMatch(/If you turn on email in your resurfacing settings[^.]*through Resend/)
    expect(text()).toContain('unsubscribe link at the bottom of the email')
  })

  it.each(['ko', 'en'] as const)(
    '운영 주체와 연락처가 둘 다 없으면 아래 묶음을 그리지 않는다 (%s)',
    (locale) => {
      render(<LegalPage doc="privacy" locale={locale} operator={UNSET} />)

      expect(screen.queryByRole('contentinfo')).toBeNull()
      expect(text()).not.toMatch(/운영 주체:|연락처:|Operator:|Contact:/)
      expect(text()).not.toMatch(/운영자 정보 준비 중|연락처 준비 중|details coming soon/)
    },
  )

  it('운영 주체만 있으면 연락처 줄은 없다', () => {
    render(
      <LegalPage doc="privacy" locale="ko" operator={{ operator: '시험 운영자', contact: null }} />,
    )

    const footer = screen.getByRole('contentinfo')
    expect(footer.textContent).toBe('운영 주체: 시험 운영자')
    expect(within(footer).queryAllByRole('paragraph')).toHaveLength(1)
  })

  it('연락처만 있으면 운영 주체 줄은 없다', () => {
    render(
      <LegalPage
        doc="terms"
        locale="ko"
        operator={{ operator: null, contact: 'help@example.com' }}
      />,
    )

    const footer = screen.getByRole('contentinfo')
    expect(footer.textContent).toBe('연락처: help@example.com')
    expect(within(footer).queryAllByRole('paragraph')).toHaveLength(1)
  })

  it('운영 주체와 연락처가 있으면 그 값을 보인다', () => {
    render(
      <LegalPage
        doc="privacy"
        locale="ko"
        operator={{ operator: '시험 운영자', contact: 'help@example.com' }}
      />,
    )

    const footer = screen.getByRole('contentinfo')
    expect(footer.textContent).toContain('운영 주체: 시험 운영자')
    expect(footer.textContent).not.toContain('준비 중')
    expect(
      within(footer).getByRole('link', { name: 'help@example.com' }).getAttribute('href'),
    ).toBe('mailto:help@example.com')
  })

  it('메일 주소가 아닌 연락처는 글자로만 보인다', () => {
    render(
      <LegalPage doc="terms" locale="en" operator={{ operator: 'Test Op', contact: 'see site' }} />,
    )

    const footer = screen.getByRole('contentinfo')
    expect(footer.textContent).toContain('Contact: see site')
    expect(within(footer).queryByRole('link')).toBeNull()
  })

  it('검토를 마친 문서라고 하지 않고 초안이라고 밝힌다', () => {
    render(<LegalPage doc="privacy" locale="ko" operator={UNSET} />)

    expect(text()).toContain('초안')
    expect(text()).toContain('시행일: 정해지면 적어요')
  })
})

describe('LegalPage — 이용약관', () => {
  it('약관을 보이고, 정하지 않은 것은 준비 중이라고 적는다', () => {
    render(<LegalPage doc="terms" locale="ko" operator={UNSET} />)

    expect(screen.getByRole('heading', { level: 1, name: '이용약관' })).toBeDefined()
    expect(
      screen.getByRole('heading', { level: 2, name: '아직 정하지 않은 것 (준비 중)' }),
    ).toBeDefined()
  })

  it('요금제 문단은 체험·유료·읽기 전용을 말하고 무료 요금제가 없다 (BILL-1)', () => {
    render(<LegalPage doc="terms" locale="ko" operator={UNSET} />)

    expect(screen.getByRole('heading', { level: 2, name: '요금제' })).toBeDefined()
    expect(text()).toContain(
      '가입하면 14일 동안 모든 기능을 체험할 수 있어요. 그 뒤에는 유료(월 $5.99 구독)로 쓸 수 있어요. 체험이나 구독이 끝나고 결제하지 않으면 계정이 읽기 전용이 돼요. 저장한 것을 보고 찾고 내보낼 수는 있지만 새로 저장할 수는 없어요. 저장한 것은 그대로 남아요.',
    )
    expect(text()).not.toContain('무료')
  })

  it('영어 약관의 요금제 문단에도 free plan이 없다', () => {
    render(<LegalPage doc="terms" locale="en" operator={UNSET} />)

    expect(screen.getByRole('heading', { level: 2, name: 'Plans' })).toBeDefined()
    expect(text()).toContain(
      'When you sign up you get a 14-day trial with every feature. After that, Rebomi is a paid monthly subscription at $5.99 a month. If a trial or subscription ends without payment, your account becomes read-only: you can still view, search and export what you saved, but you can’t save anything new. What you saved is kept.',
    )
    expect(text()).not.toMatch(/\bfree\b/i)
  })

  it('두 문서를 오가는 링크가 있고 지금 문서를 표시한다', () => {
    render(<LegalPage doc="terms" locale="en" operator={UNSET} />)

    const nav = screen.getByRole('navigation', { name: 'Documents' })
    const privacy = within(nav).getByRole('link', { name: 'Privacy policy' })
    const terms = within(nav).getByRole('link', { name: 'Terms of service' })

    expect(privacy.getAttribute('href')).toBe('/privacy')
    expect(privacy.getAttribute('aria-current')).toBeNull()
    expect(terms.getAttribute('href')).toBe('/terms')
    expect(terms.getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'Rebomi home' }).getAttribute('href')).toBe('/')
  })

  it('주소로 언어를 골랐으면 문서를 오갈 때 그 언어를 유지한다', () => {
    render(<LegalPage doc="privacy" locale="ko" lang="ko" operator={UNSET} />)

    const nav = screen.getByRole('navigation', { name: '문서' })
    expect(within(nav).getByRole('link', { name: '이용약관' }).getAttribute('href')).toBe(
      '/terms?lang=ko',
    )
  })
})

describe('legalOperatorFromEnv', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('환경변수가 없거나 비어 있으면 null이다', () => {
    vi.stubEnv('NEXT_PUBLIC_LEGAL_OPERATOR', '')
    vi.stubEnv('NEXT_PUBLIC_LEGAL_CONTACT', '   ')

    expect(legalOperatorFromEnv()).toEqual({ operator: null, contact: null })
  })

  it('환경변수의 값을 앞뒤 공백을 떼고 준다', () => {
    vi.stubEnv('NEXT_PUBLIC_LEGAL_OPERATOR', ' 시험 운영자 ')
    vi.stubEnv('NEXT_PUBLIC_LEGAL_CONTACT', 'help@example.com')

    expect(legalOperatorFromEnv()).toEqual({ operator: '시험 운영자', contact: 'help@example.com' })
  })
})
