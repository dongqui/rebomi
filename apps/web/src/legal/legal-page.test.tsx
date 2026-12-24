import { render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MONTHLY_PRICE } from './copy'
import { LegalPage } from './legal-page'
import { DEFAULT_LEGAL_OPERATOR, legalOperatorFromEnv } from './operator'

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
    expect(text()).not.toMatch(/휴지통[^.]*30일/)
    // 행동 기록·문의·대기 명단은 1년 (architecture §6, mypage D-21, waitlist WAIT-12).
    expect(text()).toMatch(/행동의 기록은 남긴 날부터 1년/)
    expect(text()).toMatch(/문의는 받은 날부터 1년/)
    expect(text()).toMatch(/대기 명단[^.]*받은 날부터 1년/)
    // 계정 삭제는 바로 (account §4).
    expect(text()).toContain('바로 지워요')
  })

  it('계정을 지운 뒤 신원의 해시를 남긴다는 문단이 없다 (billing BILL-8, 2026-12-21)', () => {
    render(<LegalPage doc="privacy" locale="ko" operator={UNSET} />)

    expect(text()).not.toContain('해시')
    expect(text()).not.toContain('체험을 다시 드리지')
    // 비용 기록처럼 남는 것은 여전히 있다.
    expect(text()).toContain('남는 것은 아래에 적은 것뿐이에요')
  })

  it('영어에도 해시를 남긴다는 문단이 없다 (billing BILL-8, 2026-12-21)', () => {
    render(<LegalPage doc="privacy" locale="en" operator={UNSET} />)

    expect(text()).not.toContain('irreversible hash')
    expect(text()).not.toContain('another trial')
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
    '운영 주체와 연락처가 둘 다 없으면 그 두 줄이 없고 사업자 정보만 있다 (%s)',
    (locale) => {
      render(<LegalPage doc="privacy" locale={locale} operator={UNSET} />)

      const footer = screen.getByRole('contentinfo')
      expect(within(footer).queryAllByRole('paragraph')).toHaveLength(1)
      expect(within(footer).getByTestId('business-info')).toBeDefined()
      expect(text()).not.toMatch(/운영 주체:|연락처:|Operator:|Contact:/)
      expect(text()).not.toMatch(/운영자 정보 준비 중|연락처 준비 중|details coming soon/)
    },
  )

  it('운영 주체만 있으면 연락처 줄은 없다', () => {
    render(
      <LegalPage doc="privacy" locale="ko" operator={{ operator: '시험 운영자', contact: null }} />,
    )

    const footer = screen.getByRole('contentinfo')
    expect(footer.textContent).toContain('운영 주체: 시험 운영자')
    expect(footer.textContent).not.toContain('연락처:')
    expect(within(footer).queryAllByRole('paragraph')).toHaveLength(2)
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
    expect(footer.textContent).toContain('연락처: help@example.com')
    expect(footer.textContent).not.toContain('운영 주체:')
    expect(within(footer).queryAllByRole('paragraph')).toHaveLength(2)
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

  it('시행일을 적고 초안이나 준비 중이라고 하지 않는다 (2026-12-23 확정)', () => {
    render(<LegalPage doc="privacy" locale="ko" operator={UNSET} />)

    expect(text()).toContain('시행일: 2026년 12월 23일')
    expect(text()).not.toContain('초안')
    expect(text()).not.toContain('준비 중')
  })

  it('호스팅 업체와 한국 밖으로 옮기는 것을 업체마다 적는다 (개인정보 보호법 제28조의8)', () => {
    render(<LegalPage doc="privacy" locale="ko" operator={UNSET} />)

    expect(screen.getByRole('heading', { level: 2, name: '한국 밖으로 옮기는 것' })).toBeDefined()
    for (const vendor of [
      'Supabase (미국',
      'Railway (미국',
      'Vercel (미국',
      'Google (미국',
      'Apple (미국',
      'Resend (미국',
      'Expo (미국',
      'RevenueCat (미국',
      'Paddle (영국',
    ]) {
      expect(text()).toContain(vendor)
    }
    expect(text()).toContain('제28조의8 제1항 제3호')
    // 거부하는 방법과 그 효과.
    expect(text()).toContain('옮기는 것만 따로 거부할 수는 없어요')
  })

  it('검색어가 Gemini로 나가는 것과 학습에 쓰이지 않는 것을 적는다 (architecture §8)', () => {
    render(<LegalPage doc="privacy" locale="ko" operator={UNSET} />)

    expect(text()).toContain('검색하면 검색어도 Google Gemini API로 보내요')
    expect(text()).toContain('AI를 학습시키는 데 쓰지 않아요')
  })

  it('처리방침의 필수 항목이 있다: 목적, 권리, 쿠키, 안전 조치, 만 14세, 보호책임자, 변경 (제30조)', () => {
    render(<LegalPage doc="privacy" locale="ko" operator={UNSET} />)

    for (const name of [
      '쓰는 목적',
      '내 정보에 대한 권리',
      '쿠키',
      '안전하게 지키는 방법',
      '어린이',
      '개인정보 보호책임자와 도움받을 곳',
      '방침의 변경',
    ]) {
      expect(screen.getByRole('heading', { level: 2, name })).toBeDefined()
    }
    expect(text()).toContain('만 14세 미만은 Rebomi를 쓸 수 없어요')
    expect(text()).toContain('10일 안에 답해요')
  })

  it('영어에는 EEA·영국의 법적 근거와 감독 기관에 알릴 권리가 있다', () => {
    render(<LegalPage doc="privacy" locale="en" operator={UNSET} />)

    expect(text()).toContain('Effective 23 December 2026')
    expect(text()).not.toMatch(/Draft|Coming soon/i)
    expect(
      screen.getByRole('heading', { level: 2, name: 'Legal bases (EEA and UK)' }),
    ).toBeDefined()
    expect(text()).toContain('complain to your local data protection authority')
    expect(text()).toContain('Supabase (United States')
  })
})

describe('LegalPage — 이용약관', () => {
  it('약관을 보이고, 시행일이 있고 준비 중인 절이 없다 (2026-12-23 확정)', () => {
    render(<LegalPage doc="terms" locale="ko" operator={UNSET} />)

    expect(screen.getByRole('heading', { level: 1, name: '이용약관' })).toBeDefined()
    expect(text()).toContain('시행일: 2026년 12월 23일')
    expect(text()).not.toContain('초안')
    expect(text()).not.toContain('준비 중')
  })

  it('나이, 책임의 범위, 준거법을 적는다', () => {
    render(<LegalPage doc="terms" locale="ko" operator={UNSET} />)

    expect(text()).toContain('만 14세 이상이어야 가입할 수 있어요')
    expect(screen.getByRole('heading', { level: 2, name: '책임의 범위' })).toBeDefined()
    // 고의·중과실은 제한하지 않는다 (약관법 제7조).
    expect(text()).toContain('고의나 중대한 과실로 생긴 손해는 제한 없이 책임져요')
    expect(text()).toContain('12개월 동안 Rebomi에 결제한 금액까지')
    expect(screen.getByRole('heading', { level: 2, name: '준거법과 분쟁' })).toBeDefined()
    // 관할을 특정 법원으로 못박지 않는다 (약관법 제14조).
    expect(text()).toContain('민사소송법에 따른 관할 법원')
    // 외국 소비자의 보호는 그대로다 (국제사법 제47조).
    expect(text()).toContain('사는 나라의 법이 소비자에게 보장하는 보호를 그대로 받고')
  })

  it('영어 약관에도 같은 조건이 있다', () => {
    render(<LegalPage doc="terms" locale="en" operator={UNSET} />)

    expect(text()).toContain('Effective 23 December 2026')
    expect(text()).not.toMatch(/Draft|coming soon/i)
    expect(text()).toContain('You must be at least 14 to sign up')
    expect(text()).toContain('fully responsible for harm caused by our intent or gross negligence')
    expect(text()).toContain('governed by the law of the Republic of Korea')
    expect(text()).toContain('courts of the country where you live')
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

  it('결제·갱신·해지·환불 조건을 적고 준비 중이라고 하지 않는다 (BILL-9, BILL-12)', () => {
    render(<LegalPage doc="terms" locale="ko" operator={UNSET} />)

    expect(screen.getByRole('heading', { level: 2, name: '결제, 갱신, 해지' })).toBeDefined()
    expect(screen.getByRole('heading', { level: 2, name: '환불' })).toBeDefined()
    expect(text()).toContain('매달 자동으로 갱신돼요')
    expect(text()).toContain('Paddle이 판매자(Merchant of Record)로서')
    expect(text()).toContain('결제한 기간이 끝날 때까지 쓸 수 있고')
    expect(text()).toContain('결제한 날부터 14일 안에 요청하면 전액 환불해요')
    expect(text()).not.toContain('결제·환불 조건은 준비 중')
  })

  it('영어 약관에도 결제·환불 조건이 있다', () => {
    render(<LegalPage doc="terms" locale="en" operator={UNSET} />)

    expect(text()).toContain('renews automatically each month until you cancel')
    expect(text()).toContain('Paddle is the merchant of record')
    expect(text()).toContain('ask within 14 days of a payment and we refund it in full')
    expect(text()).not.toContain('Payment and refund terms are coming soon')
  })

  it('네 문서를 오가는 링크가 있다', () => {
    render(<LegalPage doc="terms" locale="ko" operator={UNSET} />)

    const nav = screen.getByRole('navigation', { name: '문서' })
    const hrefs = within(nav)
      .getAllByRole('link')
      .map((link) => [link.textContent, link.getAttribute('href')])
    expect(hrefs).toEqual([
      ['개인정보처리방침', '/privacy'],
      ['이용약관', '/terms'],
      ['환불 정책', '/refund'],
      ['요금', '/pricing'],
    ])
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

describe('LegalPage — 환불 정책 (BILL-9)', () => {
  it('웹 결제는 14일 안에 전액 환불하고, 스토어 결제는 스토어가 정한다고 적는다', () => {
    render(<LegalPage doc="refund" locale="ko" operator={UNSET} />)

    expect(screen.getByRole('heading', { level: 1, name: '환불 정책' })).toBeDefined()
    expect(text()).toContain('결제한 날부터 14일 안에 요청하면 그 결제를 전액 환불해요')
    expect(text()).toContain('아래 연락처로 계정 이메일을 적어 보내 주세요')
    expect(text()).toContain('구독이 바로 끝나고 계정이 읽기 전용이 돼요')
    expect(text()).toContain('14일이 지난 결제는 환불하지 않아요')
    expect(text()).toContain('Apple과 Google이 정하고 처리해요')
  })

  it('영어로도 같은 내용이다', () => {
    render(<LegalPage doc="refund" locale="en" operator={UNSET} />)

    expect(screen.getByRole('heading', { level: 1, name: 'Refund policy' })).toBeDefined()
    expect(text()).toContain('Ask within 14 days of a payment and we refund that payment in full')
    expect(text()).toContain('decided and handled by Apple and Google')
  })

  it('초안이라고 적지 않고, 지금 문서가 표시된다', () => {
    render(<LegalPage doc="refund" locale="ko" operator={UNSET} />)

    expect(text()).not.toContain('초안')
    const nav = screen.getByRole('navigation', { name: '문서' })
    expect(within(nav).getByRole('link', { name: '환불 정책' }).getAttribute('aria-current')).toBe(
      'page',
    )
  })

  it('환불을 요청할 연락처가 아래에 보인다', () => {
    render(<LegalPage doc="refund" locale="ko" operator={DEFAULT_LEGAL_OPERATOR} />)

    const footer = screen.getByRole('contentinfo')
    expect(footer.textContent).toContain('운영 주체: Project N (프로젝트엔)')
    expect(within(footer).getByRole('link').getAttribute('href')).toMatch(/^mailto:/)
  })
})

describe('LegalPage — 요금 (BILL-12)', () => {
  it('체험과 유료의 가격, 끝난 뒤의 읽기 전용, 환불을 적는다', () => {
    render(<LegalPage doc="pricing" locale="ko" operator={UNSET} />)

    expect(screen.getByRole('heading', { level: 1, name: '요금' })).toBeDefined()
    expect(screen.getByRole('heading', { level: 2, name: '무료 체험 — 14일' })).toBeDefined()
    expect(
      screen.getByRole('heading', { level: 2, name: `유료 — 월 ${MONTHLY_PRICE}` }),
    ).toBeDefined()
    expect(text()).toContain('AI 요약(월 1,000개까지)')
    expect(text()).toContain('계정이 읽기 전용이 돼요')
    expect(text()).toContain('결제한 날부터 14일 안에 요청하면 전액 환불해요')
    expect(text()).not.toContain('초안')
  })

  it('영어로도 같은 가격이다', () => {
    render(<LegalPage doc="pricing" locale="en" operator={UNSET} />)

    expect(screen.getByRole('heading', { level: 1, name: 'Pricing' })).toBeDefined()
    expect(
      screen.getByRole('heading', { level: 2, name: `Paid — ${MONTHLY_PRICE} a month` }),
    ).toBeDefined()
  })

  it('가격은 약관과 같은 값이고 $5.99다 (billing §2)', () => {
    expect(MONTHLY_PRICE).toBe('$5.99')
    render(<LegalPage doc="terms" locale="ko" operator={UNSET} />)
    expect(text()).toContain(`월 ${MONTHLY_PRICE} 구독`)
  })
})

describe('LegalPage — 개인정보처리방침의 결제', () => {
  it('결제를 맡는 곳과 넘어가는 정보를 적는다 (BILL-12)', () => {
    render(<LegalPage doc="privacy" locale="ko" operator={UNSET} />)

    expect(text()).toContain('웹에서는 Paddle이, 앱에서는 App Store나 Google Play가 처리해요')
    expect(text()).toContain('카드 정보는 저희에게 오지 않아요')
    expect(text()).toContain('RevenueCat에 계정의 식별 번호를 보내요')
  })

  it('영어로도 적는다', () => {
    render(<LegalPage doc="privacy" locale="en" operator={UNSET} />)

    expect(text()).toContain('handled by Paddle on the web')
    expect(text()).toContain('RevenueCat')
  })
})

describe('legalOperatorFromEnv', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('환경변수가 없거나 비어 있으면 정해진 값이다 (2026-12-23)', () => {
    vi.stubEnv('NEXT_PUBLIC_LEGAL_OPERATOR', '')
    vi.stubEnv('NEXT_PUBLIC_LEGAL_CONTACT', '   ')

    expect(legalOperatorFromEnv()).toEqual(DEFAULT_LEGAL_OPERATOR)
    expect(DEFAULT_LEGAL_OPERATOR.operator).toBe('Project N (프로젝트엔)')
    expect(DEFAULT_LEGAL_OPERATOR.contact).toMatch(/^[^\s@]+@[^\s@]+$/)
  })

  it('환경변수의 값을 앞뒤 공백을 떼고 준다', () => {
    vi.stubEnv('NEXT_PUBLIC_LEGAL_OPERATOR', ' 시험 운영자 ')
    vi.stubEnv('NEXT_PUBLIC_LEGAL_CONTACT', 'help@example.com')

    expect(legalOperatorFromEnv()).toEqual({ operator: '시험 운영자', contact: 'help@example.com' })
  })
})

describe('LegalPage — 사업자 정보 (전자상거래법 제10조)', () => {
  it.each(['privacy', 'terms', 'refund', 'pricing'] as const)(
    '%s 문서 아래에 상호, 대표, 사업자등록번호, 통신판매업 신고번호, 주소, 전화가 있다',
    (doc) => {
      render(<LegalPage doc={doc} locale="ko" operator={UNSET} />)

      const info = screen.getByTestId('business-info').textContent
      expect(info).toContain('프로젝트엔 · 대표 김동진')
      expect(info).toContain('사업자등록번호 432-33-01882')
      expect(info).toContain('통신판매업신고 제2026-경기이천-0577호')
      expect(info).toContain('경기도 이천시 경충대로2762번길 29-107, 102-S21호 (관고동)')
      expect(info).toContain('전화 070-8095-3631')
    },
  )

  it('영어에서도 같은 번호가 보인다', () => {
    render(<LegalPage doc="terms" locale="en" operator={UNSET} />)

    const info = screen.getByTestId('business-info').textContent
    expect(info).toContain('Business registration no. 432-33-01882')
    expect(info).toContain('Mail-order business report no. 제2026-경기이천-0577호')
    expect(info).toContain('Tel +82 70-8095-3631')
  })
})
