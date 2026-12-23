import type { Account, PlanStatus } from '@rebomi/api-contract'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RequireSession } from '@/auth/require-session'
import { SessionProvider } from '@/auth/session'
import type { Locale } from '@/lib/locale'
import { LocaleProvider } from '@/shell/locale-context'
import {
  errorBody,
  fakeApi,
  holdRequests,
  refreshRejected,
  refreshed,
  type FakeRequest,
  type FakeResponse,
} from '@/test/fake-api'
import { AccountScreen, displayName } from './account-screen'

const replace = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }))

beforeEach(() => {
  replace.mockReset()
})

afterEach(() => {
  delete document.documentElement.dataset.theme
  window.localStorage.clear()
})

function account(overrides: Partial<Account> = {}): Account {
  return {
    id: '2f1c1c5e-6f0b-4c0e-9d57-0b5a1b1f8a11',
    email: 'mina.park@example.com',
    name: '박민아',
    plan: 'trial',
    locale: 'ko',
    loginProviders: ['google'],
    ...overrides,
  }
}

/** 서버의 이름 규칙을 흉내 낸다: 앞뒤 공백을 떼고 1~50자, 아니면 400. */
function validationFailed(code: 'too_small' | 'too_big'): FakeResponse {
  return {
    status: 400,
    body: {
      error: {
        code: 'VALIDATION_FAILED',
        message: 'VALIDATION_FAILED',
        details: [{ code, path: ['name'], message: code }],
      },
    },
  }
}

type Options = {
  locale?: Locale
  signedOut?: boolean
  /** `GET /me` 를 바꿔치기한다. */
  me?: (request: FakeRequest) => FakeResponse
  /** `GET /me/plan` 의 답. 없으면 받지 못한 것(500)이다. */
  planStatus?: PlanStatus
  /** `PUT /me/name` 을 바꿔치기한다. */
  rename?: (request: FakeRequest) => FakeResponse
  /** `GET /me/export` 를 바꿔치기한다. */
  exported?: (request: FakeRequest) => FakeResponse
  /** `POST /me/delete` 를 바꿔치기한다. */
  deleted?: (request: FakeRequest) => FakeResponse
}

const EXPORT_FILE = {
  format: 'rebomi-export',
  version: 1,
  exportedAt: '2026-12-04T01:02:03.000Z',
  contents: [
    {
      url: 'https://example.com/a',
      title: '제목',
      savedAt: '2026-12-01T09:00:00.000Z',
      note: '메모',
      summary: '요약',
      summaryPoints: ['하나'],
    },
  ],
}

/**
 * 계정 하나를 쥔 가짜 서버. 이름을 고치면 그 계정에 남아, 화면을 다시 그려도(새로 고침)
 * 고친 이름이 온다.
 */
function server(initial: Account, options: Options = {}) {
  let stored = initial
  const fake = fakeApi((request) => {
    if (request.path === '/auth/refresh') return options.signedOut ? refreshRejected : refreshed
    if (request.path === '/auth/logout') return { status: 204 }
    if (request.path === '/me' && request.method === 'GET') {
      return options.me ? options.me(request) : { status: 200, body: stored }
    }
    if (request.path === '/me/plan' && request.method === 'GET') {
      return options.planStatus
        ? { status: 200, body: options.planStatus }
        : { status: 500, body: errorBody('INTERNAL') }
    }
    if (request.path === '/me/delete' && request.method === 'POST') {
      if (options.deleted) return options.deleted(request)
      // 서버의 규칙: 앞뒤 공백과 대소문자를 가리지 않고 계정의 이메일과 같아야 한다.
      const email = String((request.body as { email: unknown }).email)
      return email.trim().toLowerCase() === stored.email.toLowerCase()
        ? { status: 204 }
        : { status: 400, body: errorBody('ACCOUNT_EMAIL_MISMATCH') }
    }
    if (request.path === '/me/export' && request.method === 'GET') {
      return options.exported ? options.exported(request) : { status: 200, body: EXPORT_FILE }
    }
    if (request.path === '/me/name' && request.method === 'PUT') {
      if (options.rename) return options.rename(request)
      const name = String((request.body as { name: unknown }).name).trim()
      if (name === '') return validationFailed('too_small')
      if (name.length > 50) return validationFailed('too_big')
      stored = { ...stored, name }
      return { status: 200, body: stored }
    }
    return { status: 404, body: errorBody('NOT_FOUND') }
  })

  const open = () =>
    render(
      <LocaleProvider locale={options.locale ?? 'ko'}>
        <SessionProvider client={fake.api} tokens={fake.tokens}>
          <RequireSession>
            <AccountScreen client={fake.api} />
          </RequireSession>
        </SessionProvider>
      </LocaleProvider>,
    )

  return { ...fake, open }
}

const renames = (requests: FakeRequest[]) =>
  requests.filter((request) => request.path === '/me/name')

const shownName = async () => (await screen.findByTestId('account-name')).textContent

async function edit(name: string) {
  await userEvent.click(await screen.findByRole('button', { name: '고치기' }))
  const input = screen.getByLabelText<HTMLInputElement>('이름')
  await userEvent.clear(input)
  if (name) {
    // 한 글자씩 치면 느리다. 붙여 넣는다.
    input.focus()
    await userEvent.paste(name)
  }
  return input
}

describe('displayName', () => {
  it('이름이 있으면 이름, 없으면 이메일의 @ 앞부분이다', () => {
    expect(displayName({ name: '박민아', email: 'mina.park@example.com' })).toBe('박민아')
    expect(displayName({ name: null, email: 'mina.park@example.com' })).toBe('mina.park')
    expect(displayName({ name: '  ', email: 'mina.park@example.com' })).toBe('mina.park')
  })
})

describe('마이페이지', () => {
  it('이름, 이메일, 요금제 이름을 보여준다', async () => {
    server(account()).open()

    expect(await screen.findByRole('heading', { level: 1, name: '마이페이지' })).toBeDefined()
    expect(await shownName()).toBe('박민아')
    expect(screen.getByTestId('account-email').textContent).toBe('mina.park@example.com')
    expect(screen.getByRole('heading', { level: 2, name: '구독' })).toBeDefined()
    expect(screen.getByText('체험')).toBeDefined()
  })

  describe('로그인 수단 줄 (MY-8, 디자인 RebomiAccount의 signedWith)', () => {
    it.each([
      [['google'], 'ko', 'Google로 로그인함'],
      [['google'], 'en', 'Signed in with Google'],
      [['apple'], 'ko', 'Apple로 로그인함'],
      [['apple'], 'en', 'Signed in with Apple'],
      [['google', 'apple'], 'ko', 'Google, Apple로 로그인함'],
      [['google', 'apple'], 'en', 'Signed in with Google and Apple'],
      [['apple', 'google'], 'ko', 'Apple, Google로 로그인함'],
      [['apple', 'google'], 'en', 'Signed in with Apple and Google'],
    ] as const)('%j (%s) 는 "%s"', async (loginProviders, locale, line) => {
      server(account({ loginProviders: [...loginProviders] }), { locale }).open()

      expect((await screen.findByTestId('account-signed-with')).textContent).toBe(line)
    })

    it('이메일 바로 아래에 있다', async () => {
      server(account()).open()

      const line = await screen.findByTestId('account-signed-with')
      expect(line.previousElementSibling).toBe(screen.getByTestId('account-email'))
    })

    it('수단이 없으면 줄이 없다', async () => {
      server(account({ loginProviders: [] })).open()

      await screen.findByTestId('account-email')
      expect(screen.queryByTestId('account-signed-with')).toBeNull()
    })
  })

  it.each([
    ['read_only', '읽기 전용'],
    ['trial', '체험'],
    ['paid', '유료'],
  ] as const)('요금제 %s 는 %s 로 보인다', async (plan, label) => {
    server(account({ plan })).open()

    expect(await screen.findByText(label)).toBeDefined()
  })

  describe('구독 카드 (billing BILL-4, #99)', () => {
    const paidStatus = (
      subscription: Partial<NonNullable<PlanStatus['subscription']>> = {},
    ): PlanStatus => ({
      plan: 'paid',
      trial: null,
      ai: { used: 10, limit: 3000, resetsAt: '2027-01-01T00:00:00.000Z' },
      subscription: {
        store: 'paddle',
        status: 'active',
        // 어느 시간대에서 돌려도 12월 24일이다.
        expiresAt: '2026-12-24T03:00:00.000Z',
        willRenew: true,
        billingIssue: false,
        managementUrl: null,
        ...subscription,
      },
    })
    const planLink = (name: string) => screen.findByRole('link', { name })
    const line = async () => (await screen.findByTestId('account-plan-line')).textContent

    it('읽기 전용: 체험이나 구독이 끝났다고 알리고 "구독하기"가 요금제 화면으로 간다', async () => {
      server(account({ plan: 'read_only' }), {
        planStatus: { plan: 'read_only', trial: null, ai: null, subscription: null },
      }).open()

      expect(await line()).toBe('체험이나 구독이 끝났어요. 저장한 것은 그대로 보고 찾을 수 있어요.')
      expect(screen.getByTestId('account-plan').textContent).toBe('읽기 전용')
      expect((await planLink('구독하기')).getAttribute('href')).toBe('/app/plan')
      expect(screen.queryByRole('link', { name: '플랜 보기' })).toBeNull()
      expect(document.body.textContent).not.toContain('무료')
    })

    it('읽기 전용: 요금제 상태를 받지 못해도 이유와 "구독하기"가 보인다', async () => {
      server(account({ plan: 'read_only' })).open()

      expect(await line()).toBe('체험이나 구독이 끝났어요. 저장한 것은 그대로 보고 찾을 수 있어요.')
      expect((await planLink('구독하기')).getAttribute('href')).toBe('/app/plan')
    })

    it('영어: 읽기 전용의 이름과 이유, Subscribe', async () => {
      server(account({ plan: 'read_only' }), { locale: 'en' }).open()

      expect(await line()).toBe(
        'Your trial or subscription has ended. You can still view and search what you saved.',
      )
      expect(screen.getByTestId('account-plan').textContent).toBe('Read-only')
      expect((await planLink('Subscribe')).getAttribute('href')).toBe('/app/plan')
    })

    it('체험: 남은 날만 보이고 사용량은 보이지 않는다', async () => {
      server(account({ plan: 'trial' }), {
        planStatus: {
          plan: 'trial',
          trial: { endsAt: '2026-12-16T03:00:00.000Z', daysLeft: 9 },
          ai: { used: 37, limit: null, resetsAt: null },
          subscription: null,
        },
      }).open()

      expect(await line()).toBe('체험이 9일 남았어요.')
      expect((await planLink('플랜 보기')).getAttribute('href')).toBe('/app/plan')
      expect(document.body.textContent).not.toContain('37')
    })

    it('유료: 갱신일을 보이고 "구독 관리"가 요금제 화면으로 간다', async () => {
      server(account({ plan: 'paid' }), { planStatus: paidStatus() }).open()

      expect(await line()).toBe('2026년 12월 24일에 갱신돼요.')
      expect(screen.getByTestId('account-plan').textContent).toBe('유료')
      expect((await planLink('구독 관리')).getAttribute('href')).toBe('/app/plan')
      expect(screen.queryByRole('link', { name: '플랜 보기' })).toBeNull()
    })

    it('유료 · 해지 예약: 끝나는 날을 보인다', async () => {
      server(account({ plan: 'paid' }), { planStatus: paidStatus({ willRenew: false }) }).open()

      expect(await line()).toBe('2026년 12월 24일에 끝나요. 더 결제되지 않아요.')
    })

    it('유료 · 결제 문제: 결제 수단을 확인하라고 알린다', async () => {
      server(account({ plan: 'paid' }), { planStatus: paidStatus({ billingIssue: true }) }).open()

      expect(await line()).toBe('결제에 문제가 있어요. 결제 수단을 확인해 주세요.')
    })

    it('방금 유료가 돼 `GET /me` 보다 요금제 상태가 새로우면 그쪽을 따른다', async () => {
      server(account({ plan: 'trial' }), { planStatus: paidStatus() }).open()

      await line()
      expect(screen.getByTestId('account-plan').textContent).toBe('유료')
    })

    it('요금제 상태를 받지 못해도 요금제 이름과 요금제 화면으로 가는 링크는 있다', async () => {
      server(account({ plan: 'trial' })).open()

      expect((await screen.findByTestId('account-plan')).textContent).toBe('체험')
      expect((await planLink('플랜 보기')).getAttribute('href')).toBe('/app/plan')
      expect(screen.queryByTestId('account-plan-line')).toBeNull()
    })

    it('영어로도 보인다', async () => {
      server(account({ plan: 'paid' }), { planStatus: paidStatus(), locale: 'en' }).open()

      expect(await line()).toBe('Renews on Dec 24, 2026.')
      expect((await planLink('Manage subscription')).getAttribute('href')).toBe('/app/plan')
    })
  })

  it('로그인하지 않았으면 화면을 보이지 않고 로그인 화면으로 보낸다', async () => {
    const { requests, open } = server(account(), { signedOut: true })
    open()

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'))
    expect(screen.queryByRole('heading', { name: '마이페이지' })).toBeNull()
    expect(requests.some((request) => request.path === '/me')).toBe(false)
  })

  it('이름이 없는 계정은 이메일의 앞부분이 이름 자리에 보인다', async () => {
    server(account({ name: null })).open()

    expect(await shownName()).toBe('mina.park')
  })

  it('이름을 고치면 저장되고, 새로 고쳐도 그대로다', async () => {
    const { requests, open } = server(account())
    const first = open()

    await edit('  민아  ')
    await userEvent.click(screen.getByRole('button', { name: '저장' }))

    await waitFor(async () => expect(await shownName()).toBe('민아'))
    // 앞뒤 공백을 떼고 보낸다.
    expect(renames(requests).map((request) => request.body)).toEqual([{ name: '민아' }])
    expect(screen.queryByLabelText('이름')).toBeNull()

    // 새로 고침: 화면을 버리고 서버에서 다시 받는다.
    first.unmount()
    open()
    expect(await shownName()).toBe('민아')
  })

  it('Enter 로도 저장한다', async () => {
    const { requests, open } = server(account())
    open()

    await edit('민아')
    await userEvent.keyboard('{Enter}')

    await waitFor(async () => expect(await shownName()).toBe('민아'))
    expect(renames(requests)).toHaveLength(1)
  })

  it('취소하면 저장하지 않고 원래 이름으로 돌아간다', async () => {
    const { requests, open } = server(account())
    open()

    await edit('다른 이름')
    await userEvent.click(screen.getByRole('button', { name: '취소' }))

    expect(await shownName()).toBe('박민아')
    expect(renames(requests)).toHaveLength(0)
  })

  it('빈 이름은 저장되지 않고 이유가 보인다', async () => {
    const { requests, open } = server(account())
    open()

    const input = await edit('   ')

    expect(screen.getByRole('alert').textContent).toBe('이름을 입력해 주세요.')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '저장' }).disabled).toBe(true)

    await userEvent.keyboard('{Enter}')
    expect(renames(requests)).toHaveLength(0)
  })

  it('50자까지는 저장되고, 50자를 넘으면 저장되지 않고 이유가 보인다', async () => {
    const { requests, open } = server(account())
    open()

    const input = await edit('가'.repeat(51))

    expect(screen.getByRole('alert').textContent).toBe('50자까지 쓸 수 있어요.')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '저장' }).disabled).toBe(true)
    await userEvent.keyboard('{Enter}')
    expect(renames(requests)).toHaveLength(0)

    // 한 글자 지우면 50자다.
    await userEvent.type(input, '{Backspace}')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('50자까지 쓸 수 있어요.')).toBeDefined()
    await userEvent.click(screen.getByRole('button', { name: '저장' }))

    await waitFor(async () => expect(await shownName()).toBe('가'.repeat(50)))
  })

  it.each([
    ['too_small', '이름을 입력해 주세요.'],
    ['too_big', '50자까지 쓸 수 있어요.'],
  ] as const)('서버가 %s 로 거부하면 이유를 보이고 입력을 남긴다', async (code, message) => {
    const { open } = server(account(), { rename: () => validationFailed(code) })
    open()

    const input = await edit('민아')
    await userEvent.click(screen.getByRole('button', { name: '저장' }))

    expect((await screen.findByRole('alert')).textContent).toBe(message)
    expect(input.value).toBe('민아')
  })

  it('저장에 실패하면 알리고 입력을 남긴다. 서버에 닿지 못한 것은 다르게 알린다', async () => {
    let response: FakeResponse = { status: 500, body: errorBody('INTERNAL') }
    const { open } = server(account(), { rename: () => response })
    open()

    const input = await edit('민아')
    await userEvent.click(screen.getByRole('button', { name: '저장' }))
    expect((await screen.findByRole('alert')).textContent).toBe(
      '저장하지 못했어요. 다시 시도해 주세요.',
    )
    expect(input.value).toBe('민아')

    response = 'offline'
    await userEvent.click(screen.getByRole('button', { name: '저장' }))
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        '서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.',
      ),
    )
  })

  it('이메일은 고칠 수 없다', async () => {
    const { requests, open } = server(account())
    open()

    const email = await screen.findByTestId('account-email')
    expect(email.closest('input, textarea, [contenteditable]')).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()

    // 이름을 고치는 중에도 입력은 이름 하나뿐이고, 보내는 것도 이름뿐이다.
    await edit('민아')
    expect(screen.getAllByRole('textbox')).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: '저장' }))
    await waitFor(() => expect(renames(requests)).toHaveLength(1))
    expect(renames(requests)[0]?.body).toEqual({ name: '민아' })
    expect(screen.getByTestId('account-email').textContent).toBe('mina.park@example.com')
  })

  it('로그아웃하면 서버에 알리고 로그인 화면으로 보낸다', async () => {
    const { requests, open } = server(account())
    open()

    await userEvent.click(await screen.findByRole('button', { name: '로그아웃' }))

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'))
    expect(requests.some((request) => request.path === '/auth/logout')).toBe(true)
    expect(screen.queryByRole('heading', { name: '마이페이지' })).toBeNull()
  })

  it('계정 정보를 불러오지 못하면 알리고, 다시 시도하면 보인다. 그때도 로그아웃은 할 수 있다', async () => {
    let online = false
    const { open } = server(account(), {
      me: () =>
        online ? { status: 200, body: account() } : { status: 500, body: errorBody('INTERNAL') },
    })
    open()

    expect((await screen.findByRole('alert')).textContent).toBe(
      '계정 정보를 불러오지 못했어요. 다시 시도해 주세요.',
    )
    expect(screen.getByRole('button', { name: '로그아웃' })).toBeDefined()

    online = true
    await userEvent.click(screen.getByRole('button', { name: '다시 시도하기' }))
    expect(await shownName()).toBe('박민아')
  })

  it('화면 테마를 고르면 적용되고 이 브라우저에 남는다', async () => {
    server(account()).open()

    const group = await screen.findByRole('radiogroup', { name: '화면' })
    expect(group).toBeDefined()
    expect(screen.getByRole<HTMLInputElement>('radio', { name: '시스템 설정' }).checked).toBe(true)

    await userEvent.click(screen.getByRole('radio', { name: '다크' }))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(window.localStorage.getItem('rebomi-theme')).toBe('dark')
    expect(screen.getByRole<HTMLInputElement>('radio', { name: '다크' }).checked).toBe(true)

    // 시스템 설정으로 돌리면 고정을 푼다.
    await userEvent.click(screen.getByRole('radio', { name: '시스템 설정' }))
    expect(document.documentElement.dataset.theme).toBeUndefined()
    expect(window.localStorage.getItem('rebomi-theme')).toBeNull()
  })

  it('"내 데이터" 묶음에 북마크 가져오기 화면으로 가는 줄이 있다 (import.md §3)', async () => {
    server(account()).open()
    await shownName()

    const row = screen.getByRole('link', { name: /북마크 가져오기/ })
    expect(row.getAttribute('href')).toBe('/app/import')
    expect(row.textContent).toContain('브라우저에 저장해 둔 북마크를 가져와요.')
    // 데이터 내보내기와 같은 묶음이다.
    const card = screen.getByRole('button', { name: /데이터 내보내기/ }).parentElement
    expect(card?.contains(row)).toBe(true)
  })

  it('계정 정보를 불러오지 못했을 때도 북마크 가져오기로 갈 수 있다', async () => {
    server(account(), { me: () => ({ status: 500, body: errorBody('INTERNAL') }) }).open()

    expect(
      (await screen.findByRole('link', { name: /북마크 가져오기/ })).getAttribute('href'),
    ).toBe('/app/import')
  })

  it('고객센터 묶음에 문의 폼으로 가는 "문의하기" 줄이 있다', async () => {
    server(account()).open()
    await shownName()

    expect(screen.getByRole('heading', { level: 2, name: '고객센터' })).toBeDefined()
    expect(screen.getByRole('link', { name: '문의하기' }).getAttribute('href')).toBe('/app/contact')
  })

  it('재노출 묶음에 재노출 설정으로 가는 줄이 있다 — 계정 정보를 불러오지 못했을 때도 있다', async () => {
    const first = server(account()).open()
    await shownName()

    expect(screen.getByRole('heading', { level: 2, name: '재노출' })).toBeDefined()
    expect(screen.getByRole('link', { name: '재노출 설정' }).getAttribute('href')).toBe(
      '/app/resurfacing',
    )

    first.unmount()
    server(account(), { me: () => ({ status: 500, body: errorBody('INTERNAL') }) }).open()
    await screen.findByRole('alert')
    expect(screen.getByRole('link', { name: '재노출 설정' }).getAttribute('href')).toBe(
      '/app/resurfacing',
    )
  })

  it('계정 정보를 불러오지 못했을 때도 문의하기로 갈 수 있다', async () => {
    server(account(), { me: () => ({ status: 500, body: errorBody('INTERNAL') }) }).open()

    await screen.findByRole('alert')
    expect(screen.getByRole('link', { name: '문의하기' }).getAttribute('href')).toBe('/app/contact')
  })

  it('브라우저 언어가 영어면 영어로 보인다', async () => {
    server(account({ plan: 'read_only' }), { locale: 'en' }).open()

    expect(await screen.findByRole('heading', { level: 1, name: 'Account' })).toBeDefined()
    expect(await screen.findByText('Read-only')).toBeDefined()
    expect(document.body.textContent).not.toMatch(/\bfree\b/i)
    expect(screen.getByRole('heading', { level: 2, name: 'Subscription' })).toBeDefined()
    expect(screen.getByRole('radiogroup', { name: 'Appearance' })).toBeDefined()
    expect(screen.getByRole('radio', { name: 'System' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeDefined()
    expect(screen.getByRole('heading', { level: 2, name: 'Help' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Contact us' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Terms' }).getAttribute('href')).toBe('/terms')
    expect(screen.getByRole('link', { name: 'Privacy Policy' }).getAttribute('href')).toBe(
      '/privacy',
    )

    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    await userEvent.clear(screen.getByLabelText('Name'))
    expect(screen.getByRole('alert').textContent).toBe('Enter a name.')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDefined()
  })

  it('디자인에 있지만 만들지 않은 것은 보이지 않는다', async () => {
    server(account()).open()
    await shownName()

    // 버전 표기는 디자인에서도 앱 화면에만 있다 — 웹에는 없다.
    for (const name of [/도움말/, /구독 계속하기/, /Rebomi Plus/, /버전 \d/, /Version \d/]) {
      expect(screen.queryByText(name)).toBeNull()
    }
  })

  it('고객센터 묶음에 문의하기, 이용약관, 개인정보 처리방침이 차례로 있다', async () => {
    server(account()).open()
    await shownName()

    const heading = screen.getByRole('heading', { level: 2, name: '고객센터' })
    const links = within(heading.closest('section')!).getAllByRole('link')
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['문의하기', '/app/contact'],
      ['이용약관', '/terms'],
      ['개인정보 처리방침', '/privacy'],
    ])
    // 한 줄짜리 줄은 56px이다 (디자인 `.rba-row`).
    for (const link of links) expect(link.className).toContain('min-h-14')
  })

  it('로그아웃과 계정 삭제는 세로로 쌓이고 계정 삭제가 아래다', async () => {
    server(account()).open()
    await shownName()

    const signOut = screen.getByRole('button', { name: '로그아웃' })
    const remove = screen.getByRole('button', { name: '계정 삭제' })
    const box = signOut.parentElement!
    expect(remove.parentElement).toBe(box)
    expect(box.className).toContain('flex-col')
    expect(box.className).toContain('items-start')
    expect([...box.children].indexOf(signOut)).toBeLessThan([...box.children].indexOf(remove))
  })

  describe('내 데이터 — 데이터 내보내기 (ACC-4)', () => {
    /** 브라우저가 파일로 받은 것: 눌린 링크의 파일 이름과 그 주소에 담긴 내용. */
    function downloads() {
      const blobs = new Map<string, Blob>()
      const saved: { name: string; blob: Blob | undefined }[] = []
      const revoked: string[] = []
      URL.createObjectURL = (blob: Blob) => {
        const url = `blob:test/${blobs.size}`
        blobs.set(url, blob)
        return url
      }
      URL.revokeObjectURL = (url: string) => void revoked.push(url)
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        saved.push({ name: this.download, blob: blobs.get(this.href) })
      })
      return { saved, revoked }
    }

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('고객센터 앞에 "내 데이터" 묶음과 내보내기 줄이 있다', async () => {
      server(account()).open()
      await shownName()

      const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
      expect(headings.indexOf('내 데이터')).toBeGreaterThan(-1)
      expect(headings.indexOf('내 데이터')).toBe(headings.indexOf('고객센터') - 1)
      const row = screen.getByRole('button', { name: /데이터 내보내기/ })
      expect(row.textContent).toContain('저장한 링크와 메모, 요약을 JSON 파일로 받아요.')
    })

    it('누르면 서버에서 받아 JSON 파일로 내려받는다', async () => {
      const { saved, revoked } = downloads()
      const { requests, open } = server(account())
      open()

      await userEvent.click(await screen.findByRole('button', { name: /데이터 내보내기/ }))

      await waitFor(() => expect(saved).toHaveLength(1))
      expect(requests.filter((request) => request.path === '/me/export')).toHaveLength(1)
      expect(saved[0]?.name).toBe('rebomi-export-2026-12-04.json')
      expect(saved[0]?.blob?.type).toBe('application/json')
      expect(JSON.parse(await saved[0]!.blob!.text())).toEqual(EXPORT_FILE)
      expect(revoked).toHaveLength(1)
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('받는 동안에는 다시 누를 수 없다', async () => {
      downloads()
      let release: (() => void) | undefined
      const gate = new Promise<void>((resolve) => (release = resolve))
      const { requests, open, api } = server(account())
      const exportData = api.exportData
      api.exportData = async () => {
        const data = await exportData()
        await gate
        return data
      }
      open()

      const row = await screen.findByRole<HTMLButtonElement>('button', { name: /데이터 내보내기/ })
      await userEvent.click(row)

      await waitFor(() => expect(row.disabled).toBe(true))
      expect(row.getAttribute('aria-busy')).toBe('true')
      await userEvent.click(row)
      release?.()
      await waitFor(() => expect(row.disabled).toBe(false))
      expect(requests.filter((request) => request.path === '/me/export')).toHaveLength(1)
    })

    it('받지 못하면 알리고 파일은 만들지 않는다. 다시 누르면 받는다', async () => {
      const { saved } = downloads()
      let response: FakeResponse = { status: 500, body: errorBody('INTERNAL') }
      server(account(), { exported: () => response }).open()

      const row = await screen.findByRole('button', { name: /데이터 내보내기/ })
      await userEvent.click(row)

      expect((await screen.findByRole('alert')).textContent).toBe(
        '내보내지 못했어요. 다시 시도해 주세요.',
      )
      expect(saved).toHaveLength(0)

      response = { status: 200, body: EXPORT_FILE }
      await userEvent.click(row)
      await waitFor(() => expect(saved).toHaveLength(1))
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('너무 자주 받으면 잠시 뒤에 하라고 알린다', async () => {
      downloads()
      server(account(), {
        exported: () => ({ status: 429, body: errorBody('RATE_LIMITED') }),
      }).open()

      await userEvent.click(await screen.findByRole('button', { name: /데이터 내보내기/ }))

      expect((await screen.findByRole('alert')).textContent).toBe('잠시 뒤에 다시 시도해 주세요.')
    })

    it('서버에 닿지 못하면 연결 문제라고 알린다', async () => {
      downloads()
      server(account(), { exported: () => 'offline' }).open()

      await userEvent.click(await screen.findByRole('button', { name: /데이터 내보내기/ }))

      expect((await screen.findByRole('alert')).textContent).toBe(
        '서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.',
      )
    })

    it('영어로도 보인다', async () => {
      server(account(), { locale: 'en' }).open()
      await shownName()

      expect(screen.getByRole('heading', { level: 2, name: 'Your data' })).toBeDefined()
      const row = screen.getByRole('button', { name: /Export data/ })
      expect(row.textContent).toContain(
        'Download your saved links, notes and summaries as a JSON file.',
      )
    })
  })

  describe('계정 삭제 (ACC-5)', () => {
    const deletes = (requests: FakeRequest[]) =>
      requests.filter((request) => request.path === '/me/delete')

    async function openDialog() {
      await userEvent.click(await screen.findByRole('button', { name: '계정 삭제' }))
      const dialog = screen.getByRole('alertdialog', { name: '계정을 삭제할까요?' })
      const input =
        screen.getByLabelText<HTMLInputElement>('확인을 위해 계정 이메일을 입력해 주세요.')
      const confirm = screen.getByRole<HTMLButtonElement>('button', { name: '삭제하기' })
      return { dialog, input, confirm }
    }

    async function type(input: HTMLInputElement, text: string) {
      await userEvent.clear(input)
      input.focus()
      await userEvent.paste(text)
    }

    it('로그아웃 옆의 "계정 삭제"를 누르면 무엇이 지워지는지 알리고 계정 이메일을 묻는다', async () => {
      const { requests, open } = server(account())
      open()

      const { dialog, input, confirm } = await openDialog()

      expect(dialog.textContent).toContain(
        '저장한 것과 메모, 요약이 모두 영구히 삭제돼요. 되돌릴 수 없어요.',
      )
      // 써야 할 이메일이 대화상자 안에 보인다.
      expect(within(dialog).getByTestId('delete-email').textContent).toBe('mina.park@example.com')
      expect(input.value).toBe('')
      expect(document.activeElement).toBe(input)
      expect(confirm.disabled).toBe(true)
      expect(deletes(requests)).toHaveLength(0)
    })

    it('입력한 이메일이 계정의 이메일과 같아야 삭제 버튼이 켜진다 — 공백과 대소문자는 가리지 않는다', async () => {
      server(account()).open()
      const { input, confirm } = await openDialog()

      await type(input, 'mina.park@example.co')
      expect(confirm.disabled).toBe(true)
      await type(input, 'someone@example.com')
      expect(confirm.disabled).toBe(true)
      await type(input, '  Mina.Park@Example.com ')
      expect(confirm.disabled).toBe(false)
      await type(input, 'mina.park@example.com')
      expect(confirm.disabled).toBe(false)
    })

    it('삭제하면 서버에 확인 이메일을 보내고, 세션이 끝나 로그인 화면으로 간다', async () => {
      const { requests, tokens, open } = server(account())
      open()
      const { input, confirm } = await openDialog()
      await type(input, ' Mina.Park@example.com ')

      await userEvent.click(confirm)

      await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'))
      expect(deletes(requests)).toHaveLength(1)
      expect(deletes(requests)[0]).toMatchObject({
        body: { email: 'Mina.Park@example.com' },
        credentials: 'include',
      })
      expect(await tokens.get()).toBeNull()
      expect(screen.queryByRole('heading', { name: '마이페이지' })).toBeNull()
      expect(screen.queryByRole('alertdialog')).toBeNull()
    })

    it('이메일을 맞게 쓰고 Enter를 눌러도 삭제한다. 맞지 않으면 Enter는 아무것도 하지 않는다', async () => {
      const { requests, open } = server(account())
      open()
      const { input } = await openDialog()

      await type(input, 'wrong@example.com')
      await userEvent.keyboard('{Enter}')
      expect(deletes(requests)).toHaveLength(0)

      await type(input, 'mina.park@example.com')
      await userEvent.keyboard('{Enter}')
      await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'))
      expect(deletes(requests)).toHaveLength(1)
    })

    it('취소하거나 Esc를 누르면 닫히고 아무것도 보내지 않는다. 다시 열면 입력이 비어 있다', async () => {
      const { requests, open } = server(account())
      open()
      const first = await openDialog()
      await type(first.input, 'mina.park@example.com')

      await userEvent.click(screen.getByRole('button', { name: '취소' }))
      expect(screen.queryByRole('alertdialog')).toBeNull()

      const second = await openDialog()
      expect(second.input.value).toBe('')
      await userEvent.keyboard('{Escape}')
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(deletes(requests)).toHaveLength(0)
      expect(replace).not.toHaveBeenCalled()
      expect(screen.getByRole('heading', { name: '마이페이지' })).toBeDefined()
    })

    it('삭제하지 못하면 알리고 대화상자와 입력을 그대로 둔다. 다시 누르면 삭제한다', async () => {
      let response: FakeResponse = { status: 500, body: errorBody('INTERNAL') }
      const { requests, tokens, open } = server(account(), { deleted: () => response })
      open()
      const { dialog, input, confirm } = await openDialog()
      await type(input, 'mina.park@example.com')

      await userEvent.click(confirm)

      expect((await screen.findByRole('alert')).textContent).toBe(
        '계정을 삭제하지 못했어요. 다시 시도해 주세요.',
      )
      expect(dialog.isConnected).toBe(true)
      expect(input.value).toBe('mina.park@example.com')
      expect(await tokens.get()).not.toBeNull()
      expect(replace).not.toHaveBeenCalled()
      await waitFor(() => expect(confirm.disabled).toBe(false))

      response = { status: 204 }
      await userEvent.click(confirm)
      await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'))
      expect(deletes(requests)).toHaveLength(2)
    })

    it('서버가 이메일이 다르다고 하면 그렇게 알린다', async () => {
      server(account(), {
        deleted: () => ({ status: 400, body: errorBody('ACCOUNT_EMAIL_MISMATCH') }),
      }).open()
      const { input, confirm } = await openDialog()
      await type(input, 'mina.park@example.com')

      await userEvent.click(confirm)

      expect((await screen.findByRole('alert')).textContent).toBe(
        '계정의 이메일과 달라요. 다시 확인해 주세요.',
      )
      expect(screen.getByRole('alertdialog')).toBeDefined()
    })

    it('서버에 닿지 못하면 연결 문제라고 알린다', async () => {
      server(account(), { deleted: () => 'offline' }).open()
      const { input, confirm } = await openDialog()
      await type(input, 'mina.park@example.com')

      await userEvent.click(confirm)

      expect((await screen.findByRole('alert')).textContent).toBe(
        '서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.',
      )
    })

    it('삭제하는 동안에는 다시 누르거나 닫을 수 없다', async () => {
      let release: (() => void) | undefined
      const gate = new Promise<void>((resolve) => (release = resolve))
      const { requests, open, api } = server(account())
      const deleteAccount = api.deleteAccount
      api.deleteAccount = async (email) => {
        await gate
        await deleteAccount(email)
      }
      open()
      const { input, confirm } = await openDialog()
      await type(input, 'mina.park@example.com')

      await userEvent.click(confirm)

      await waitFor(() => expect(confirm.disabled).toBe(true))
      expect(screen.getByRole<HTMLButtonElement>('button', { name: '취소' }).disabled).toBe(true)
      await userEvent.keyboard('{Escape}')
      expect(screen.getByRole('alertdialog')).toBeDefined()
      release?.()
      await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'))
      expect(deletes(requests)).toHaveLength(1)
    })

    it('계정 정보를 받지 못했으면 계정 삭제는 보이지 않는다 — 확인할 이메일을 모른다', async () => {
      server(account(), { me: () => ({ status: 500, body: errorBody('INTERNAL') }) }).open()

      await screen.findByRole('alert')
      expect(screen.queryByRole('button', { name: '계정 삭제' })).toBeNull()
      expect(screen.getByRole('button', { name: '로그아웃' })).toBeDefined()
    })

    describe('구독 안내 (billing BILL-11)', () => {
      const subscribed = (
        subscription: Partial<NonNullable<PlanStatus['subscription']>> = {},
      ): PlanStatus => ({
        plan: 'paid',
        trial: null,
        ai: { used: 10, limit: 1000, resetsAt: '2027-01-01T00:00:00.000Z' },
        subscription: {
          store: 'paddle',
          status: 'active',
          expiresAt: '2027-01-23T03:00:00.000Z',
          willRenew: true,
          billingIssue: false,
          managementUrl: 'https://customer-portal.paddle.com/cpl_test',
          ...subscription,
        },
      })
      const notice = () => screen.queryByTestId('delete-subscription')

      async function openWithPlan(planStatus: PlanStatus | undefined, locale: Locale = 'ko') {
        const fake = server(account({ plan: planStatus?.plan ?? 'trial' }), { planStatus, locale })
        fake.open()
        // 요금제 정보가 온 뒤에 연다.
        await waitFor(() =>
          expect(fake.requests.some((request) => request.path === '/me/plan')).toBe(true),
        )
        await screen.findByTestId('account-plan-line')
        await userEvent.click(
          await screen.findByRole('button', {
            name: locale === 'ko' ? '계정 삭제' : 'Delete account',
          }),
        )
        return fake
      }

      it('자동 갱신 중인 웹 구독이 있으면 먼저 해지하라고 알리고 구독 관리로 가는 링크를 둔다', async () => {
        await openWithPlan(subscribed())

        expect(notice()?.textContent).toContain(
          '구독이 아직 갱신되고 있어요. 계정을 삭제해도 구독은 해지되지 않고 계속 결제돼요. 삭제하기 전에 웹의 구독 관리에서 해지해 주세요.',
        )
        const link = within(notice()!).getByRole('link', { name: '구독 관리 열기' })
        expect(link.getAttribute('href')).toBe('https://customer-portal.paddle.com/cpl_test')
      })

      it.each([
        ['app_store', 'App Store에서 해지해 주세요'],
        ['play_store', 'Google Play에서 해지해 주세요'],
        ['other', '결제한 곳에서 해지해 주세요'],
      ] as const)('%s 에서 결제한 구독은 그곳을 말하고 링크가 없다', async (store, where) => {
        await openWithPlan(subscribed({ store, managementUrl: 'https://store.example/manage' }))

        expect(notice()?.textContent).toContain(where)
        expect(within(notice()!).queryByRole('link')).toBeNull()
      })

      it('관리 주소가 없는 웹 구독은 글로만 알린다', async () => {
        await openWithPlan(subscribed({ managementUrl: null }))

        expect(notice()?.textContent).toContain('웹의 구독 관리에서 해지해 주세요')
        expect(within(notice()!).queryByRole('link')).toBeNull()
      })

      it('해지를 예약한 구독에는 안내가 없다', async () => {
        await openWithPlan(subscribed({ willRenew: false }))

        expect(notice()).toBeNull()
      })

      it('끝난 구독에는 안내가 없다', async () => {
        await openWithPlan(subscribed({ status: 'expired' }))

        expect(notice()).toBeNull()
      })

      it('구독이 없는 계정에는 안내가 없다', async () => {
        await openWithPlan({
          plan: 'trial',
          trial: { endsAt: '2027-01-01T00:00:00.000Z', daysLeft: 9 },
          ai: null,
          subscription: null,
        })

        expect(notice()).toBeNull()
      })

      it('안내가 보여도 이메일을 쓰면 지울 수 있다', async () => {
        const fake = await openWithPlan(subscribed())

        const input =
          screen.getByLabelText<HTMLInputElement>('확인을 위해 계정 이메일을 입력해 주세요.')
        await type(input, 'mina.park@example.com')
        await userEvent.click(screen.getByRole('button', { name: '삭제하기' }))

        await waitFor(() => expect(deletes(fake.requests)).toHaveLength(1))
      })

      it('영어로도 알린다', async () => {
        await openWithPlan(subscribed({ store: 'app_store' }), 'en')

        expect(notice()?.textContent).toContain(
          'Deleting your account doesn’t cancel it, and you’ll keep being charged. Cancel it in the App Store first.',
        )
      })
    })

    it('영어로도 보인다', async () => {
      server(account(), { locale: 'en' }).open()

      await userEvent.click(await screen.findByRole('button', { name: 'Delete account' }))

      const dialog = screen.getByRole('alertdialog', { name: 'Delete your account?' })
      expect(dialog.textContent).toContain(
        'Everything you saved, with its notes and summaries, will be deleted for good. This can’t be undone.',
      )
      expect(screen.getByLabelText('Type your account email to confirm.')).toBeDefined()
      expect(within(dialog).getByRole('button', { name: 'Delete account' })).toBeDefined()
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDefined()
    })
  })
})

describe('마이페이지 — 불러오는 동안 (Issue #197)', () => {
  it('계정 정보를 받는 동안 뼈대를 보이고, 받으면 뼈대는 사라진다', async () => {
    const app = server(account())
    const release = holdRequests((path) => path === '/me')
    app.open()

    // 뼈대는 "불러오는 중"으로 읽힌다. 아래 묶음들은 이미 제자리에 있다.
    const status = await screen.findByRole('status')
    expect(within(status).getByText('불러오는 중이에요')).toBeDefined()
    expect(screen.getByRole('heading', { level: 2, name: '재노출' })).toBeDefined()
    expect(screen.queryByTestId('account-name')).toBeNull()

    release()

    expect(await shownName()).toBe('박민아')
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getAllByRole('heading', { level: 2, name: '구독' })).toHaveLength(1)
  })

  it('요금제 상태를 받는 동안 설명 줄의 자리를 잡아 두고, 받으면 그 자리에 설명이 온다', async () => {
    // 읽기 전용의 설명은 요금제 상태 없이도 정해진다. 기다리는 것은 체험의 남은 날이다.
    const app = server(account({ plan: 'trial' }), {
      planStatus: {
        plan: 'trial',
        trial: { endsAt: '2026-12-16T03:00:00.000Z', daysLeft: 9 },
        ai: { used: 1, limit: null, resetsAt: null },
        subscription: null,
      },
    })
    const release = holdRequests((path) => path === '/me/plan')
    app.open()

    const plan = await screen.findByTestId('account-plan')
    const card = plan.parentElement!
    expect(screen.queryByTestId('account-plan-line')).toBeNull()
    // 요금제 이름 아래에 자리만 있는 줄이 하나 있다.
    expect(card.children).toHaveLength(2)
    expect(card.children[1]!.getAttribute('aria-hidden')).toBe('true')

    release()

    expect(await screen.findByTestId('account-plan-line')).toBeDefined()
    expect(card.children).toHaveLength(2)
  })

  it('요금제 상태를 받지 못하면 잡아 둔 자리를 거둔다', async () => {
    server(account()).open()

    const plan = await screen.findByTestId('account-plan')
    await waitFor(() => expect(plan.parentElement!.children).toHaveLength(1))
  })
})
