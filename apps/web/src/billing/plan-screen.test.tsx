import type { Account, BillingConfig, PlanStatus, Subscription } from '@rebomi/api-contract'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Locale } from '@/lib/locale'
import { LocaleProvider } from '@/shell/locale-context'
import {
  errorBody,
  fakeApi,
  holdRequests,
  type FakeRequest,
  type FakeResponse,
} from '@/test/fake-api'
import type { CheckoutGateway, CheckoutRequest, CheckoutSignal } from './checkout'
import { PENDING_STORAGE_KEY, PlanScreen } from './plan-screen'

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }))

afterEach(() => {
  window.localStorage.clear()
  delete document.documentElement.dataset.theme
})

const USER_ID = '2f1c1c5e-6f0b-4c0e-9d57-0b5a1b1f8a11'

function account(plan: Account['plan']): Account {
  return {
    id: USER_ID,
    email: 'mina.park@example.com',
    name: '박민아',
    plan,
    locale: 'ko',
    loginProviders: ['google'],
  }
}

const READ_ONLY: PlanStatus = { plan: 'read_only', trial: null, ai: null, subscription: null }
/** 체험에는 한도가 없다 — 서버는 처리 수만 주고 한도는 null이다 (billing.md BILL-3). */
const TRIAL: PlanStatus = {
  plan: 'trial',
  trial: { endsAt: '2026-12-16T03:00:00.000Z', daysLeft: 9 },
  ai: { used: 42, limit: null, resetsAt: null },
  subscription: null,
}

function subscription(overrides: Partial<Subscription> = {}): Subscription {
  return {
    store: 'paddle',
    status: 'active',
    // 어느 시간대에서 돌려도 1월 4일이다.
    expiresAt: '2027-01-04T03:00:00.000Z',
    willRenew: true,
    billingIssue: false,
    managementUrl: 'https://customer-portal.paddle.com/cpl_01',
    ...overrides,
  }
}

function paid(overrides: Partial<Subscription> = {}, used = 1240): PlanStatus {
  return {
    plan: 'paid',
    trial: null,
    ai: { used, limit: 3000, resetsAt: '2027-01-01T00:00:00.000Z' },
    subscription: subscription(overrides),
  }
}

const PADDLE = { environment: 'sandbox', clientToken: 'test_token', priceId: 'pri_01' } as const

function config(overrides: Partial<BillingConfig> = {}): BillingConfig {
  return {
    enabled: true,
    monthlyPriceLabel: null,
    paddle: PADDLE,
    revenueCat: { entitlementId: 'paid', iosApiKey: null, androidApiKey: null },
    ...overrides,
  }
}

/** 가짜 결제 화면. 연 요청을 쥐고, 테스트가 결제 화면의 신호를 흉내 낸다. */
function fakeCheckout(options: { fails?: boolean } = {}) {
  const opened: CheckoutRequest[] = []
  const gateway: CheckoutGateway = {
    open: (request) => {
      if (options.fails) return Promise.reject(new Error('스크립트를 받지 못했다'))
      opened.push(request)
      return Promise.resolve()
    },
  }
  const signal = (value: CheckoutSignal) => opened.at(-1)?.onSignal(value)
  return { gateway, opened, signal }
}

type Options = {
  locale?: Locale
  plan?: PlanStatus
  config?: BillingConfig | 'fails'
  /** `POST /billing/sync` 의 답. 차례로 하나씩 쓰고, 마지막 것은 계속 쓴다. */
  syncs?: (PlanStatus | FakeResponse)[]
  checkoutFails?: boolean
  planFails?: boolean
}

function server(options: Options = {}) {
  const plan = options.plan ?? READ_ONLY
  const syncs = [...(options.syncs ?? [paid()])]
  const fake = fakeApi((request) => {
    if (request.path === '/auth/refresh')
      return { status: 200, body: { accessToken: 'access-2', expiresIn: 900 } }
    if (request.path === '/me') return { status: 200, body: account(plan.plan) }
    if (request.path === '/me/plan') {
      return options.planFails
        ? { status: 500, body: errorBody('INTERNAL') }
        : { status: 200, body: plan }
    }
    if (request.path === '/billing/config') {
      return options.config === 'fails'
        ? { status: 500, body: errorBody('INTERNAL') }
        : { status: 200, body: options.config ?? config() }
    }
    if (request.path === '/billing/sync' && request.method === 'POST') {
      const next = syncs.length > 1 ? syncs.shift() : syncs[0]
      if (next === undefined) return { status: 500, body: errorBody('INTERNAL') }
      return next === 'offline' || 'status' in next ? next : { status: 200, body: next }
    }
    return { status: 404, body: errorBody('NOT_FOUND') }
  })
  const checkout = fakeCheckout({ fails: options.checkoutFails })

  const open = () =>
    render(
      <LocaleProvider locale={options.locale ?? 'ko'}>
        <PlanScreen client={fake.api} checkout={checkout.gateway} retryDelaysMs={[0, 0]} />
      </LocaleProvider>,
    )

  const syncsSent = () => fake.requests.filter((request) => request.path === '/billing/sync')
  return { ...fake, ...checkout, open, syncsSent }
}

const planName = async () => (await screen.findByTestId('plan-name')).textContent
const subscribeButton = () => screen.queryByRole('button', { name: '구독하기' })

async function startCheckout(opened: CheckoutRequest[]) {
  await userEvent.click(await screen.findByRole('button', { name: '구독하기' }))
  await waitFor(() => expect(opened).toHaveLength(1))
}

describe('요금제 화면', () => {
  describe('지금 요금제', () => {
    it('읽기 전용: 이름과 이유를 보이고 AI 처리 수는 없으며 구독할 수 있다', async () => {
      server({ plan: READ_ONLY }).open()

      expect(await planName()).toBe('읽기 전용')
      expect(
        screen.getByText(
          '체험이나 구독이 끝났어요. 저장한 것은 그대로 보고 찾을 수 있지만, 새로 저장할 수는 없어요.',
        ),
      ).toBeTruthy()
      expect(screen.queryByRole('progressbar')).toBeNull()
      expect(screen.queryByTestId('plan-usage')).toBeNull()
      expect(screen.queryByTestId('plan-side')).toBeNull()
      expect(screen.queryByTestId('plan-manage')).toBeNull()
      expect(subscribeButton()).toBeTruthy()
    })

    it('체험: 남은 날을 보이고, 한도가 없어 AI 처리 수와 막대는 보이지 않는다', async () => {
      server({ plan: TRIAL }).open()

      expect(await planName()).toBe('체험')
      expect(screen.getByTestId('plan-side').textContent).toBe('9일 남음')
      expect(
        screen.getByText(
          '가입하고 14일 동안 모든 기능을 한도 없이 쓸 수 있어요. 끝나고 구독하지 않으면 읽기 전용이 돼요.',
        ),
      ).toBeTruthy()
      expect(screen.queryByRole('progressbar')).toBeNull()
      expect(screen.queryByTestId('plan-usage')).toBeNull()
      // 쓴 수(42)는 화면 어디에도 없다.
      expect(screen.getByTestId('plan-current').textContent).not.toMatch(/42/)
      expect(subscribeButton()).toBeTruthy()
    })

    it('체험: 서버가 한도를 수로 주더라도 사용량은 보이지 않는다', async () => {
      const ai = { used: 42, limit: 300, resetsAt: null }
      server({ plan: { ...TRIAL, ai } }).open()

      expect(await planName()).toBe('체험')
      expect(screen.queryByRole('progressbar')).toBeNull()
      expect(screen.queryByTestId('plan-usage')).toBeNull()
      expect(screen.queryByText(/한도를 다 썼어요/)).toBeNull()
    })

    it('유료: 다음 갱신일과 이번 달 AI 처리 수·한도를 보이고 결제 버튼은 없다', async () => {
      server({ plan: paid() }).open()

      expect(await planName()).toBe('유료')
      expect(screen.getByTestId('plan-side').textContent).toBe('1월 4일에 갱신')
      expect(screen.getByTestId('plan-usage').textContent).toBe('1,240 / 3,000')
      expect(screen.getByRole('progressbar', { name: '이번 달 AI 요약' })).toBeTruthy()
      expect(screen.getByText('월 3,000개')).toBeTruthy()
      expect(subscribeButton()).toBeNull()
      expect(screen.queryByText(/해지했어요/)).toBeNull()
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it.each([
      ['읽기 전용', READ_ONLY],
      ['체험', TRIAL],
    ])('%s: 비교표는 체험과 유료 두 열이고 무료가 없다', async (_name, plan) => {
      server({ plan }).open()

      await planName()
      const table = within(screen.getByRole('table'))
      expect(table.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
        '체험',
        '유료',
      ])
      const row = (name: string) =>
        within(table.getByRole('rowheader', { name }).closest('tr')!)
          .getAllByRole('cell')
          .map((cell) => cell.textContent)
      expect(row('저장')).toEqual(['제한 없음', '제한 없음'])
      expect(row('키워드 검색')).toEqual(['가능', '가능'])
      expect(row('다시 보여주기')).toEqual(['가능', '가능'])
      // 유료가 아니면 서버가 유료의 한도를 주지 않는다. 정해진 수(월 1,000개)를 적는다.
      expect(row('AI 요약 · 의미 검색')).toEqual(['한도 없음', '월 1,000개'])
      expect(row('북마크 가져오기')).toEqual(['제한 없음', '제한 없음'])
      expect(
        screen.getByText(
          '14일 체험이 끝나고 구독하지 않으면 읽기 전용이 돼요. 저장한 것은 그대로 보고 찾을 수 있지만, 새 저장과 다시 보여주기는 멈춰요. 가져온 북마크는 월 1,000개에 세지 않아요.',
        ),
      ).toBeTruthy()
      expect(document.body.textContent).not.toMatch(/무료|300/)
    })

    it('유료면 비교표와 그 아래 안내의 한도는 서버가 준 수다', async () => {
      server({ plan: paid() }).open()

      await planName()
      expect(screen.getByText('월 3,000개')).toBeTruthy()
      expect(screen.getByText(/가져온 북마크는 월 3,000개에 세지 않아요/)).toBeTruthy()
      expect(screen.queryByText(/1,000/)).toBeNull()
    })

    it('해지를 예약했으면 끝나는 날과 그 뒤에 읽기 전용이 된다는 것을 알린다', async () => {
      server({ plan: paid({ willRenew: false }) }).open()

      expect(await planName()).toBe('유료')
      expect(screen.getByTestId('plan-side').textContent).toBe('1월 4일에 끝남')
      expect(
        screen.getByText(
          '해지했어요. 1월 4일까지는 모든 기능을 쓰고, 그 뒤로 읽기 전용이 돼요. 저장한 것은 그대로 보고 찾을 수 있지만, 새로 저장할 수는 없어요.',
        ),
      ).toBeTruthy()
    })

    it('결제에 문제가 있으면 알린다', async () => {
      server({ plan: paid({ billingIssue: true }) }).open()

      expect((await screen.findByRole('alert')).textContent).toMatch(/결제에 문제가 있어요/)
    })

    it('유료가 이번 달 한도를 다 쓰면 다음 달에 이어진다고 알린다', async () => {
      server({ plan: paid({}, 3000) }).open()

      expect(await screen.findByText(/이번 달 한도를 다 썼어요/)).toBeTruthy()
      expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('100')
    })

    it('영어로도 보인다', async () => {
      server({ plan: paid(), locale: 'en' }).open()

      expect(await planName()).toBe('Paid')
      expect(screen.getByTestId('plan-side').textContent).toBe('Renews Jan 4')
      expect(screen.getByRole('link', { name: 'Manage subscription' })).toBeTruthy()
    })

    it('영어: 읽기 전용의 이름과 이유, 체험·유료 비교표를 보이고 Free가 없다', async () => {
      server({ plan: READ_ONLY, locale: 'en' }).open()

      expect(await planName()).toBe('Read-only')
      expect(
        screen.getByText(
          'Your trial or subscription has ended. You can still view and search what you saved, but you can’t save anything new.',
        ),
      ).toBeTruthy()
      expect(
        screen.getByText(
          'You get every feature for 14 days after signing up. After that, a subscription keeps everything going.',
        ),
      ).toBeTruthy()
      expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
        'Trial',
        'Paid',
      ])
      expect(screen.getByText('No limit')).toBeTruthy()
      expect(screen.getByText('1,000 a month')).toBeTruthy()
      expect(
        screen.getByText(
          'When the 14-day trial ends without a subscription, your account becomes read-only: you can still view and search what you saved, but saving and bringing things back are paused. Imported bookmarks don’t count toward the 1,000 a month.',
        ),
      ).toBeTruthy()
      expect(document.body.textContent).not.toMatch(/\bfree\b/i)
    })

    it('영어: 체험의 설명', async () => {
      server({ plan: TRIAL, locale: 'en' }).open()

      expect(await planName()).toBe('Trial')
      expect(screen.getByTestId('plan-side').textContent).toBe('9 days left')
      expect(
        screen.getByText(
          'You have every feature, with no limits, for 14 days after signing up. After that, without a subscription, your account becomes read-only.',
        ),
      ).toBeTruthy()
    })

    it('요금제를 받지 못하면 알리고, 다시 시도할 수 있다', async () => {
      server({ planFails: true }).open()

      expect((await screen.findByRole('alert')).textContent).toMatch(/요금제를 불러오지 못했어요/)
      expect(screen.getByRole('button', { name: '다시 시도하기' })).toBeTruthy()
    })
  })

  describe('구독 관리', () => {
    it('웹에서 결제한 구독은 관리 주소로 보낸다', async () => {
      server({ plan: paid() }).open()

      const manage = within(await screen.findByTestId('plan-manage'))
      expect(manage.getByText('웹에서 결제한 구독이에요.')).toBeTruthy()
      const link = manage.getByRole('link', { name: '구독 관리' })
      expect(link.getAttribute('href')).toBe('https://customer-portal.paddle.com/cpl_01')
      expect(link.getAttribute('rel')).toContain('noopener')
    })

    it('웹에서 결제했는데 관리 주소가 없으면 문의로 이끈다', async () => {
      server({ plan: paid({ managementUrl: null }) }).open()

      const manage = within(await screen.findByTestId('plan-manage'))
      expect(manage.queryByRole('link', { name: '구독 관리' })).toBeNull()
      expect(manage.getByText(/주소를 아직 받지 못했어요/)).toBeTruthy()
      expect(manage.getByRole('link', { name: '문의하기' }).getAttribute('href')).toBe(
        '/app/contact',
      )
    })

    it('https가 아닌 관리 주소는 링크로 만들지 않는다', async () => {
      server({ plan: paid({ managementUrl: 'javascript:alert(1)' }) }).open()

      const manage = within(await screen.findByTestId('plan-manage'))
      expect(manage.queryByRole('link', { name: '구독 관리' })).toBeNull()
    })

    it.each([
      ['app_store', 'App Store에서 결제한 구독이에요.', 'App Store에서 관리'],
      ['play_store', 'Google Play에서 결제한 구독이에요.', 'Google Play에서 관리'],
    ] as const)(
      '%s 구독은 웹에서 바꿀 수 없다고 알리고 스토어로 보낸다',
      async (store, via, label) => {
        server({
          plan: paid({ store, managementUrl: 'https://store.example.com/subscriptions' }),
        }).open()

        const manage = within(await screen.findByTestId('plan-manage'))
        expect(manage.getByText(via)).toBeTruthy()
        expect(manage.getByText(/웹에서는 바꿀 수 없어요/)).toBeTruthy()
        expect(manage.getByRole('link', { name: label }).getAttribute('href')).toBe(
          'https://store.example.com/subscriptions',
        )
        expect(manage.queryByRole('link', { name: '구독 관리' })).toBeNull()
      },
    )

    it('스토어 구독에 관리 주소가 없으면 안내만 보인다', async () => {
      server({ plan: paid({ store: 'app_store', managementUrl: null }) }).open()

      const manage = within(await screen.findByTestId('plan-manage'))
      expect(manage.getByText(/App Store의 구독 관리에서 해요/)).toBeTruthy()
      expect(manage.queryByRole('link')).toBeNull()
    })
  })

  describe('가격', () => {
    it('서버가 준 가격을 그대로 보인다', async () => {
      server({ config: config({ monthlyPriceLabel: '월 6,900원' }) }).open()

      expect((await screen.findByTestId('plan-price')).textContent).toBe('월 6,900원')
    })

    it('가격이 정해지지 않았으면 가격 없이 보인다', async () => {
      server({ config: config({ monthlyPriceLabel: null }) }).open()

      expect(await screen.findByRole('button', { name: '구독하기' })).toBeTruthy()
      expect(screen.queryByTestId('plan-price')).toBeNull()
      expect(screen.queryByText(/가격 미정/)).toBeNull()
      expect(screen.queryByText(/원/)).toBeNull()
    })
  })

  describe('결제', () => {
    it('결제 화면을 내 계정 ID와 서버의 Paddle 설정으로 연다', async () => {
      document.documentElement.dataset.theme = 'dark'
      const { open, opened } = server()
      open()

      await startCheckout(opened)

      expect(opened[0]).toMatchObject({
        paddle: PADDLE,
        userId: USER_ID,
        locale: 'ko',
        theme: 'dark',
      })
    })

    it('결제가 끝나면 구독을 동기화하고 바로 유료로 보인다', async () => {
      const { open, opened, signal, syncsSent } = server({ plan: TRIAL, syncs: [paid()] })
      open()
      await startCheckout(opened)
      expect(syncsSent()).toHaveLength(0)

      signal('completed')

      await waitFor(async () => expect(await planName()).toBe('유료'))
      expect(syncsSent()).toHaveLength(1)
      expect(screen.getByRole('status').textContent).toMatch(/구독을 시작했어요/)
      expect(screen.getByTestId('plan-side').textContent).toBe('1월 4일에 갱신')
      expect(subscribeButton()).toBeNull()
      expect(window.localStorage.getItem(PENDING_STORAGE_KEY)).toBeNull()
    })

    it('결제를 마친 뒤 결제 화면을 닫아도 유료로 남는다', async () => {
      const { open, opened, signal, syncsSent } = server({ syncs: [paid()] })
      open()
      await startCheckout(opened)

      signal('completed')
      signal('closed')

      await waitFor(async () => expect(await planName()).toBe('유료'))
      expect(syncsSent()).toHaveLength(1)
    })

    it('결제 화면이 같은 결제의 완료를 두 번 알려도 한 번만 확인한다', async () => {
      const { open, opened, signal, syncsSent } = server({ syncs: [paid()] })
      open()
      await startCheckout(opened)

      signal('completed')
      signal('completed')

      await waitFor(async () => expect(await planName()).toBe('유료'))
      expect(syncsSent()).toHaveLength(1)
    })

    it('결제하지 않고 닫으면 요금제도 화면도 그대로다', async () => {
      const { open, opened, signal, syncsSent } = server({ plan: READ_ONLY })
      open()
      await startCheckout(opened)
      expect(subscribeButton()?.hasAttribute('disabled')).toBe(true)

      signal('closed')

      await waitFor(() => expect(subscribeButton()?.hasAttribute('disabled')).toBe(false))
      expect(await planName()).toBe('읽기 전용')
      expect(syncsSent()).toHaveLength(0)
      expect(screen.queryByRole('alert')).toBeNull()
      expect(window.localStorage.getItem(PENDING_STORAGE_KEY)).toBeNull()
    })

    it('결제에 실패하고 닫으면 요금제는 그대로이고 결제하지 못했다고 알린다', async () => {
      const { open, opened, signal, syncsSent } = server({ plan: READ_ONLY })
      open()
      await startCheckout(opened)

      signal('payment_failed')
      // 결제 화면이 떠 있는 동안에는 우리 화면이 끼어들지 않는다.
      expect(screen.queryByRole('alert')).toBeNull()
      signal('closed')

      expect((await screen.findByRole('alert')).textContent).toBe(
        '결제하지 못했어요. 요금제는 그대로예요.',
      )
      expect(await planName()).toBe('읽기 전용')
      expect(syncsSent()).toHaveLength(0)
      expect(subscribeButton()?.hasAttribute('disabled')).toBe(false)
    })

    it('실패한 뒤 같은 결제 화면에서 다시 결제해 끝내면 유료가 된다', async () => {
      const { open, opened, signal } = server({ syncs: [paid()] })
      open()
      await startCheckout(opened)

      signal('payment_failed')
      signal('completed')
      signal('closed')

      await waitFor(async () => expect(await planName()).toBe('유료'))
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('결제 화면을 열지 못하면 알리고 요금제는 그대로다', async () => {
      const { open, syncsSent } = server({ checkoutFails: true })
      open()

      await userEvent.click(await screen.findByRole('button', { name: '구독하기' }))

      expect((await screen.findByRole('alert')).textContent).toMatch(/결제 화면을 열지 못했어요/)
      expect(await planName()).toBe('읽기 전용')
      expect(syncsSent()).toHaveLength(0)
    })
  })

  describe('반영 지연', () => {
    it('바로 유료가 아니면 몇 번 다시 묻고, 유료가 되면 보인다', async () => {
      const { open, opened, signal, syncsSent } = server({ syncs: [READ_ONLY, READ_ONLY, paid()] })
      open()
      await startCheckout(opened)

      signal('completed')

      await waitFor(async () => expect(await planName()).toBe('유료'))
      expect(syncsSent()).toHaveLength(3)
      expect(screen.queryByTestId('plan-pending')).toBeNull()
    })

    it('동기화 요청이 실패해도 다시 묻는다', async () => {
      const { open, opened, signal, syncsSent } = server({
        syncs: [{ status: 502, body: errorBody('BILLING_PROVIDER_FAILED') }, 'offline', paid()],
      })
      open()
      await startCheckout(opened)

      signal('completed')

      await waitFor(async () => expect(await planName()).toBe('유료'))
      expect(syncsSent()).toHaveLength(3)
    })

    it('끝내 반영되지 않으면 결제는 됐고 반영 중이라고 알리고, 결제 버튼을 감춘다', async () => {
      const { open, opened, signal, syncsSent } = server({ syncs: [READ_ONLY] })
      open()
      await startCheckout(opened)

      signal('completed')

      const pending = within(await screen.findByTestId('plan-pending'))
      expect(pending.getByRole('status').textContent).toMatch(
        /결제는 됐어요. 요금제에 반영하는 중이에요/,
      )
      // 처음 한 번과 간격 둘: 세 번에서 멈춘다.
      expect(syncsSent()).toHaveLength(3)
      expect(await planName()).toBe('읽기 전용')
      expect(subscribeButton()).toBeNull()
      expect(pending.getByRole('button', { name: '다시 확인' })).toBeTruthy()
    })

    it('"다시 확인"으로 유료가 된 것을 받는다', async () => {
      const { open, opened, signal, syncsSent } = server({
        syncs: [READ_ONLY, READ_ONLY, READ_ONLY, paid()],
      })
      open()
      await startCheckout(opened)
      signal('completed')

      await userEvent.click(await screen.findByRole('button', { name: '다시 확인' }))

      await waitFor(async () => expect(await planName()).toBe('유료'))
      expect(syncsSent()).toHaveLength(4)
      expect(screen.queryByTestId('plan-pending')).toBeNull()
    })

    it('"다시 확인"해도 그대로면 그렇다고 알리고 반영 중으로 남는다', async () => {
      const { open, opened, signal, syncsSent } = server({ syncs: [READ_ONLY] })
      open()
      await startCheckout(opened)
      signal('completed')

      await userEvent.click(await screen.findByRole('button', { name: '다시 확인' }))

      expect((await screen.findByRole('alert')).textContent).toMatch(/아직 반영되지 않았어요/)
      expect(syncsSent()).toHaveLength(4)
      expect(screen.getByTestId('plan-pending')).toBeTruthy()
      expect(subscribeButton()).toBeNull()
    })

    it('반영되기 전에 떠났다 돌아오면 결제 버튼 대신 반영 중으로 이어지고 한 번 더 묻는다', async () => {
      const first = server({ syncs: [READ_ONLY] })
      const view = first.open()
      await startCheckout(first.opened)
      first.signal('completed')
      await screen.findByTestId('plan-pending')
      view.unmount()

      const second = server({ syncs: [READ_ONLY] })
      second.open()

      expect(await screen.findByTestId('plan-pending')).toBeTruthy()
      await waitFor(() => expect(second.syncsSent()).toHaveLength(1))
      expect(subscribeButton()).toBeNull()
    })

    it('결제 화면을 띄운 채 떠난 뒤에 결제가 끝나도 서버에 알리고 적어 둔다', async () => {
      const { open, opened, signal, syncsSent } = server({ syncs: [READ_ONLY] })
      const view = open()
      await startCheckout(opened)
      view.unmount()

      signal('completed')

      await waitFor(() => expect(syncsSent()).toHaveLength(1))
      expect(window.localStorage.getItem(PENDING_STORAGE_KEY)).toContain(USER_ID)
    })

    it('돌아왔을 때 유료가 돼 있으면 적어 둔 것을 지운다', async () => {
      window.localStorage.setItem(
        PENDING_STORAGE_KEY,
        JSON.stringify({ userId: USER_ID, at: Date.now() }),
      )
      const { open, syncsSent } = server({ plan: paid() })
      open()

      expect(await planName()).toBe('유료')
      expect(window.localStorage.getItem(PENDING_STORAGE_KEY)).toBeNull()
      expect(syncsSent()).toHaveLength(0)
    })

    it('다른 계정이 적어 둔 것이나 하루가 지난 것은 따르지 않는다', async () => {
      window.localStorage.setItem(
        PENDING_STORAGE_KEY,
        JSON.stringify({ userId: USER_ID, at: Date.now() - 25 * 60 * 60 * 1000 }),
      )
      const { open, syncsSent } = server({ plan: READ_ONLY })
      open()

      expect(await screen.findByRole('button', { name: '구독하기' })).toBeTruthy()
      expect(screen.queryByTestId('plan-pending')).toBeNull()
      expect(syncsSent()).toHaveLength(0)
    })
  })

  describe('결제가 꺼져 있을 때', () => {
    it.each([
      ['서버의 결제가 꺼져 있으면', config({ enabled: false })],
      ['웹 결제가 준비되지 않았으면', config({ paddle: null })],
    ])('%s 결제 버튼 대신 준비 중이라고 알린다', async (_name, billing) => {
      const { open, opened } = server({ plan: TRIAL, config: billing })
      open()

      expect((await screen.findByTestId('plan-not-ready')).textContent).toMatch(
        /웹 결제를 준비하고 있어요/,
      )
      expect(subscribeButton()).toBeNull()
      expect(opened).toHaveLength(0)
      // 요금제는 그대로 보인다.
      expect(await planName()).toBe('체험')
    })

    it('결제 설정을 받지 못하면 요금제는 보이고 결제 자리에서 다시 시도하게 한다', async () => {
      server({ plan: TRIAL, config: 'fails' }).open()

      expect(await planName()).toBe('체험')
      expect((await screen.findByRole('alert')).textContent).toMatch(
        /결제 정보를 불러오지 못했어요/,
      )
      expect(subscribeButton()).toBeNull()
    })
  })

  it('서버에는 정해진 경로로만 묻는다', async () => {
    const { open, opened, signal, requests } = server({ syncs: [paid()] })
    open()
    await startCheckout(opened)
    signal('completed')
    await waitFor(async () => expect(await planName()).toBe('유료'))

    const paths = new Set(
      requests.map((request: FakeRequest) => `${request.method} ${request.path}`),
    )
    expect([...paths].sort()).toEqual(
      ['GET /billing/config', 'GET /me', 'GET /me/plan', 'POST /billing/sync'].sort(),
    )
  })
})

describe('불러오는 동안 (Issue #197)', () => {
  it('요금제를 받는 동안에는 자리를 잡아 둔 뼈대를 보이고, 받으면 뼈대가 없다', async () => {
    const { open } = server({ plan: TRIAL })
    const release = holdRequests((path) => path === '/me/plan')
    open()

    const loading = await screen.findByRole('status')
    expect(loading.textContent).toContain('불러오는 중이에요')
    expect(loading.querySelector('[aria-hidden="true"] .bg-fill')).not.toBeNull()
    expect(screen.queryByTestId('plan-current')).toBeNull()

    release()
    expect(await planName()).toBe('체험')
    expect(screen.queryByRole('status')).toBeNull()
  })
})
