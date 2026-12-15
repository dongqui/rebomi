import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  errorBody,
  fakeApi,
  holdRequests,
  loggedIn,
  refreshRejected,
  refreshed,
  type FakeResponse,
} from '@/test/fake-api'
import { LocaleProvider } from '@/shell/locale-context'
import { fakeAppleSdk, fakeGoogleSdk } from '@/test/fake-sdk'
import { LoginScreen } from './login-screen'
import { createAppleMethod } from './methods/apple'
import { createGoogleMethod } from './methods/google'
import type { LoginMethod } from './methods/types'
import { SessionProvider } from './session'

const replace = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }))

beforeEach(() => {
  replace.mockReset()
})

function google(sdk = fakeGoogleSdk().sdk): LoginMethod {
  return createGoogleMethod({ clientId: 'google-client', loadSdk: () => Promise.resolve(sdk) })
}

function apple(outcome: Parameters<typeof fakeAppleSdk>[0]): LoginMethod {
  return createAppleMethod({
    clientId: 'apple-service-id',
    redirectUri: () => 'http://localhost:3000/login',
    loadSdk: () => Promise.resolve(fakeAppleSdk(outcome).sdk),
  })
}

/** 로그아웃 상태로 시작하는 로그인 화면. `login` 은 `/auth/login` 의 응답이다. */
function setup(methods: LoginMethod[], login: FakeResponse = loggedIn) {
  const fake = fakeApi((request) => (request.path === '/auth/login' ? login : refreshRejected))
  render(
    <SessionProvider client={fake.api} tokens={fake.tokens}>
      <LoginScreen methods={methods} />
    </SessionProvider>,
  )
  return fake
}

const loginRequests = (requests: { path: string }[]) =>
  requests.filter((request) => request.path === '/auth/login')

/** 영어 화면. 서버가 `Accept-Language` 로 영어를 골랐을 때다. */
function setupEnglish(methods: LoginMethod[], login: FakeResponse = loggedIn) {
  const fake = fakeApi((request) => (request.path === '/auth/login' ? login : refreshRejected))
  render(
    <LocaleProvider locale="en">
      <SessionProvider client={fake.api} tokens={fake.tokens}>
        <LoginScreen methods={methods} />
      </SessionProvider>
    </LocaleProvider>,
  )
  return fake
}

describe('LoginScreen', () => {
  it('워드마크와 제목, 설명을 보인다', async () => {
    setup([google()])

    expect(screen.getByRole('banner').textContent).toBe('Rebomi')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Rebomi에 로그인')
    expect(await screen.findByText('저장해 두고 잊은 것들을 다시 만나 보세요.')).toBeTruthy()
  })

  it('영어 화면에서는 제목과 설명, Apple 버튼이 모두 영어다', async () => {
    setupEnglish([apple({ idToken: 'apple-id-token' })])

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Sign in to Rebomi')
    expect(screen.getByText('Pick up the things you saved and forgot about.')).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Continue with Apple' })).toBeTruthy()
  })

  it('로그인 여부를 확인하는 동안에는 확인하고 있다고 보이고 로그인 수단은 보이지 않는다', async () => {
    const fake = fakeApi(() => refreshRejected)
    const release = holdRequests((path) => path === '/auth/refresh')
    render(
      <SessionProvider client={fake.api} tokens={fake.tokens}>
        <LoginScreen methods={[apple({ idToken: 'apple-id-token' })]} />
      </SessionProvider>,
    )

    expect(screen.getByText('확인하고 있어요')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Apple로 계속하기' })).toBeNull()

    release()
    expect(await screen.findByRole('button', { name: 'Apple로 계속하기' })).toBeTruthy()
    expect(screen.queryByText('확인하고 있어요')).toBeNull()
  })

  it('Google 버튼을 화면 언어의 "계속하기" 글자로, 단의 너비만큼 그리게 한다', async () => {
    const { sdk } = fakeGoogleSdk()
    const renderButton = vi.fn(sdk.renderButton)
    setupEnglish([google({ ...sdk, renderButton })])

    await waitFor(() => expect(renderButton).toHaveBeenCalledTimes(1))
    expect(renderButton.mock.calls[0]?.[1]).toMatchObject({
      text: 'continue_with',
      locale: 'en',
      size: 'large',
      shape: 'pill',
      width: 400,
    })
  })

  it('한국어 화면에서는 Google 버튼도 한국어로 그리게 한다', async () => {
    const { sdk } = fakeGoogleSdk()
    const renderButton = vi.fn(sdk.renderButton)
    setup([google({ ...sdk, renderButton })])

    await waitFor(() => expect(renderButton).toHaveBeenCalledTimes(1))
    expect(renderButton.mock.calls[0]?.[1]).toMatchObject({ locale: 'ko' })
  })

  it('로그인하는 동안 누른 버튼이 진행 표시를 하고 두 버튼 모두 누를 수 없다', async () => {
    const { requests } = setup([google(), apple({ idToken: 'apple-id-token' })])
    const release = holdRequests((path) => path === '/auth/login')

    const appleButton = await screen.findByRole<HTMLButtonElement>('button', {
      name: 'Apple로 계속하기',
    })
    await userEvent.click(appleButton)

    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('로그인하고 있어요'))
    const googleBox = document.querySelector('[data-login-method="google"]')
    expect(appleButton.disabled).toBe(true)
    expect(appleButton.getAttribute('aria-busy')).toBe('true')
    expect(appleButton.querySelector('[data-testid="login-progress"]')).not.toBeNull()
    expect(googleBox?.getAttribute('aria-disabled')).toBe('true')
    expect(googleBox?.className).toContain('pointer-events-none')
    expect(googleBox?.getAttribute('aria-busy')).toBeNull()
    release()
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/app'))
    expect(loginRequests(requests)).toHaveLength(1)
  })

  it('Google로 로그인하는 동안에는 Google 버튼 자리에 진행 표시를 하고 Apple 버튼이 꺼진다', async () => {
    const { requests } = setup([google(), apple({ idToken: 'apple-id-token' })])
    const release = holdRequests((path) => path === '/auth/login')

    const appleButton = await screen.findByRole<HTMLButtonElement>('button', {
      name: 'Apple로 계속하기',
    })
    await userEvent.click(screen.getByText('Google로 계속하기'))

    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('로그인하고 있어요'))
    const googleBox = document.querySelector('[data-login-method="google"]')
    expect(googleBox?.getAttribute('aria-busy')).toBe('true')
    expect(googleBox?.getAttribute('aria-disabled')).toBe('true')
    expect(googleBox?.querySelector('[data-testid="login-progress"]')).not.toBeNull()
    expect(appleButton.disabled).toBe(true)
    expect(appleButton.getAttribute('aria-busy')).toBeNull()

    release()
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/app'))
    expect(loginRequests(requests)).toHaveLength(1)
  })

  it('오류는 버튼 위에 보인다', async () => {
    setup([apple({ error: 'invalid_client' })])

    const button = await screen.findByRole('button', { name: 'Apple로 계속하기' })
    await userEvent.click(button)

    const alert = await screen.findByRole('alert')
    expect(alert.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('영어 화면에서는 오류도 영어다', async () => {
    setupEnglish([google()], { status: 403, body: errorBody('EMAIL_NOT_VERIFIED') })

    await userEvent.click(await screen.findByText('Google로 계속하기'))

    expect((await screen.findByRole('alert')).textContent).toBe(
      'This account’s email isn’t verified. Please use a different account.',
    )
  })

  it('이유를 모르는 실패는 영어 화면에서 영어 기본 문구로 알린다', async () => {
    setupEnglish([google()], { status: 500, body: errorBody('INTERNAL') })

    await userEvent.click(await screen.findByText('Google로 계속하기'))

    expect((await screen.findByRole('alert')).textContent).toBe(
      'We couldn’t sign you in. Please try again.',
    )
  })

  it('이용약관과 개인정보 처리방침으로 가는 링크가 있다', async () => {
    setup([google()])

    const terms = await screen.findByRole('link', { name: '이용약관' })
    const privacy = screen.getByRole('link', { name: '개인정보 처리방침' })

    expect(terms.getAttribute('href')).toBe('/terms')
    expect(privacy.getAttribute('href')).toBe('/privacy')
    expect(terms.closest('p')?.textContent).toBe(
      '계속하면 이용약관과 개인정보 처리방침에 동의하게 돼요.',
    )
  })

  it('영어 화면에서는 약관 문구도 영어다', async () => {
    setupEnglish([google()])

    const terms = await screen.findByRole('link', { name: 'Terms' })
    expect(terms.closest('p')?.textContent).toBe(
      'By continuing, you agree to our Terms and Privacy Policy.',
    )
    expect(screen.getByRole('link', { name: 'Privacy Policy' }).getAttribute('href')).toBe(
      '/privacy',
    )
  })

  it('Google로 로그인하면 신원 토큰을 서버에 보내고 앱 화면으로 간다', async () => {
    const { requests } = setup([google()])

    await userEvent.click(await screen.findByText('Google로 계속하기'))

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/app'))
    expect(loginRequests(requests)[0]).toMatchObject({
      body: { provider: 'google', idToken: 'google-id-token', session: 'cookie' },
    })
  })

  it('Apple로 로그인하면 신원 토큰을 서버에 보내고 앱 화면으로 간다', async () => {
    const { requests } = setup([apple({ idToken: 'apple-id-token' })])

    await userEvent.click(await screen.findByRole('button', { name: 'Apple로 계속하기' }))

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/app'))
    expect(loginRequests(requests)[0]).toMatchObject({
      body: { provider: 'apple', idToken: 'apple-id-token', session: 'cookie' },
    })
    expect(loginRequests(requests)[0]).not.toHaveProperty('body.name')
  })

  it('Apple이 첫 로그인에 준 이름을 로그인 요청에 함께 보낸다', async () => {
    const user = { name: { firstName: '리보', lastName: '김' }, email: 'a@example.com' }
    const { requests } = setup([apple({ idToken: 'apple-id-token', user })])

    await userEvent.click(await screen.findByRole('button', { name: 'Apple로 계속하기' }))

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/app'))
    expect(loginRequests(requests)[0]).toMatchObject({
      body: { provider: 'apple', idToken: 'apple-id-token', name: '김리보' },
    })
  })

  it('Apple 로그인 창을 닫으면 아무것도 알리지 않고 서버에 로그인을 보내지 않는다', async () => {
    const { requests } = setup([apple({ error: 'popup_closed_by_user' })])

    const button = await screen.findByRole('button', { name: 'Apple로 계속하기' })
    await userEvent.click(button)

    // 진행 표시가 걷히고 버튼을 다시 누를 수 있다.
    await waitFor(() => expect(button).toHaveProperty('disabled', false))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(loginRequests(requests)).toHaveLength(0)
    expect(replace).not.toHaveBeenCalled()
  })

  it('Apple 로그인이 다른 이유로 실패하면 실패를 알린다', async () => {
    setup([apple({ error: 'invalid_client' })])

    await userEvent.click(await screen.findByRole('button', { name: 'Apple로 계속하기' }))

    expect((await screen.findByRole('alert')).textContent).toMatch(/Apple로 로그인하지 못했어요/)
    expect(replace).not.toHaveBeenCalled()
  })

  it('Google이 신원 토큰을 주지 않으면 실패를 알린다', async () => {
    const { requests } = setup([google(fakeGoogleSdk('').sdk)])

    await userEvent.click(await screen.findByText('Google로 계속하기'))

    expect((await screen.findByRole('alert')).textContent).toMatch(/Google/)
    expect(loginRequests(requests)).toHaveLength(0)
  })

  it('로그인 스크립트를 불러오지 못하면 그 수단을 쓸 수 없다고 알린다', async () => {
    setup([
      createGoogleMethod({
        clientId: 'google-client',
        loadSdk: () => Promise.reject(new Error('blocked')),
      }),
    ])

    expect((await screen.findByRole('alert')).textContent).toMatch(
      /Google 로그인을 불러오지 못했어요/,
    )
  })

  it.each([
    ['INVALID_PROVIDER_TOKEN', 401, /로그인 정보를 확인하지 못했어요/],
    ['EMAIL_NOT_VERIFIED', 403, /이메일이 확인되지 않은 계정이에요/],
    ['PROVIDER_NOT_CONFIGURED', 503, /지금은 이 로그인 방법을 쓸 수 없어요/],
  ])('서버가 %s 로 거부하면 이유를 보이고 로그인되지 않는다', async (code, status, message) => {
    setup([google()], { status, body: errorBody(code) })

    await userEvent.click(await screen.findByText('Google로 계속하기'))

    expect((await screen.findByRole('alert')).textContent).toMatch(message)
    expect(replace).not.toHaveBeenCalled()
  })

  it('로그인 중 서버에 닿지 못하면 연결 오류를 보인다', async () => {
    setup([google()], 'offline')

    await userEvent.click(await screen.findByText('Google로 계속하기'))

    expect((await screen.findByRole('alert')).textContent).toMatch(/서버에 연결할 수 없어요/)
    expect(replace).not.toHaveBeenCalled()
  })

  it('실패한 뒤 다시 시도해 성공하면 오류가 사라지고 앱 화면으로 간다', async () => {
    let attempts = 0
    const fake = fakeApi((request) => {
      if (request.path !== '/auth/login') return refreshRejected
      attempts += 1
      return attempts === 1 ? { status: 401, body: errorBody('INVALID_PROVIDER_TOKEN') } : loggedIn
    })
    render(
      <SessionProvider client={fake.api} tokens={fake.tokens}>
        <LoginScreen methods={[google()]} />
      </SessionProvider>,
    )

    await userEvent.click(await screen.findByText('Google로 계속하기'))
    await screen.findByRole('alert')
    await userEvent.click(screen.getByText('Google로 계속하기'))

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/app'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('이미 로그인된 상태로 오면 로그인 수단을 보이지 않고 앱 화면으로 보낸다', async () => {
    const fake = fakeApi(() => refreshed)
    render(
      <SessionProvider client={fake.api} tokens={fake.tokens}>
        <LoginScreen methods={[google()]} />
      </SessionProvider>,
    )

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/app'))
    expect(screen.queryByText('Google로 계속하기')).toBeNull()
  })

  it('서버에 닿지 못해 로그인 여부를 모르면 연결 오류와 다시 시도를 보인다', async () => {
    const fake = fakeApi(() => 'offline')
    render(
      <SessionProvider client={fake.api} tokens={fake.tokens}>
        <LoginScreen methods={[google()]} />
      </SessionProvider>,
    )

    expect((await screen.findByRole('alert')).textContent).toMatch(/서버에 연결할 수 없어요/)
    expect(screen.getByRole('button', { name: '다시 시도하기' })).toBeTruthy()
  })

  it('목록에 넣은 수단을 모두 보인다 (수단은 목록으로 늘린다)', async () => {
    const email: LoginMethod = {
      id: 'email',
      Component: ({ attempt }) => (
        <button onClick={() => attempt(() => Promise.reject(new Error('아직 없음')))}>
          이메일로 로그인
        </button>
      ),
    }
    setup([google(), email])

    expect(await screen.findByText('Google로 계속하기')).toBeTruthy()
    await userEvent.click(screen.getByText('이메일로 로그인'))
    expect((await screen.findByRole('alert')).textContent).toMatch(/로그인하지 못했어요/)
  })
})
