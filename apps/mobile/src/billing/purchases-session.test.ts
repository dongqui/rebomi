import type { BillingConfig } from '@rebomi/api-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorBody, fakeApp, loggedIn, type FakeResponse } from '../test/fake-api'
import { billingConfig, fakePurchases, USER_ID, type FakePurchases } from '../test/fake-purchases'
import { createPurchasesSession, followSession } from './purchases-session'

afterEach(() => {
  vi.unstubAllGlobals()
})

const OTHER_ID = '9d0f1a52-3b0e-4c57-8a11-5e6c1c1f2f1b'

const accountOf = (id: string): FakeResponse => ({
  status: 200,
  body: {
    id,
    email: 'user@example.com',
    name: null,
    plan: 'trial',
    locale: null,
    loginProviders: ['google'],
  },
})

function setup(
  options: {
    config?: BillingConfig
    purchases?: Partial<FakePurchases>
    platform?: string
  } = {},
) {
  const server = {
    config: options.config ?? billingConfig(),
    /** `GET /me` 가 답하는 계정. */
    userId: USER_ID,
    /** true면 서버에 닿지 않는다 (로그인·로그아웃은 된다). */
    offline: false,
  }
  const app = fakeApp((request) => {
    if (request.path === '/auth/login') return loggedIn
    if (request.path === '/auth/logout') return { status: 204 }
    if (server.offline) return 'offline'
    if (request.path === '/billing/config') return { status: 200, body: server.config }
    if (request.path === '/me') return accountOf(server.userId)
    if (request.path === '/me/delete') return { status: 204 }
    return { status: 404, body: errorBody('NOT_FOUND') }
  })
  const purchases = fakePurchases(options.purchases)
  const session = createPurchasesSession({
    client: app.api,
    purchases,
    platform: options.platform ?? 'android',
  })
  return { app, server, purchases, session }
}

async function signedIn(options: Parameters<typeof setup>[0] = {}) {
  const context = setup(options)
  await context.app.session.signIn('google', 'provider-id-token')
  return context
}

describe('SDK를 로그인한 계정의 것으로 한다', () => {
  it('처음에는 서버가 준 SDK 키와 계정 ID로 켠다', async () => {
    const { session, purchases } = await signedIn()

    await expect(session.ready()).resolves.toEqual({ kind: 'ready', entitlementId: 'paid' })

    expect(purchases.calls).toEqual([`configure goog_key ${USER_ID}`])
  })

  it('iOS에서는 iOS의 키로 켠다', async () => {
    const { session, purchases } = await signedIn({ platform: 'ios' })

    await session.ready()

    expect(purchases.calls).toEqual([`configure appl_key ${USER_ID}`])
  })

  it('이미 이 계정의 것이면 다시 켜지도 서버에 묻지도 않는다', async () => {
    const { session, purchases, app } = await signedIn()
    await session.ready()
    const before = app.requests.length

    await expect(session.ready()).resolves.toEqual({ kind: 'ready', entitlementId: 'paid' })

    expect(purchases.calls).toHaveLength(1)
    expect(app.requests).toHaveLength(before)
  })

  it('권한 식별자는 서버의 설정에서 온다', async () => {
    const { session } = await signedIn({
      config: billingConfig({
        revenueCat: { entitlementId: 'plus', iosApiKey: null, androidApiKey: 'goog_key' },
      }),
    })

    await expect(session.ready()).resolves.toEqual({ kind: 'ready', entitlementId: 'plus' })
  })

  it('겹쳐 불러도 한 번만 켠다', async () => {
    const { session, purchases } = await signedIn()

    await Promise.all([session.ready(), session.ready(), session.signedIn()])

    expect(purchases.calls).toEqual([`configure goog_key ${USER_ID}`])
  })
})

describe('앱 내 결제를 쓸 수 없는 환경', () => {
  it('네이티브 모듈이 없으면 서버에 묻지도 SDK를 부르지도 않는다', async () => {
    const { session, purchases, app } = await signedIn({ purchases: { supported: false } })
    const before = app.requests.length

    await expect(session.ready()).resolves.toEqual({ kind: 'unavailable', reason: 'unsupported' })
    await session.signedIn()
    await session.signedOut()

    expect(purchases.calls).toEqual([])
    expect(app.requests).toHaveLength(before)
  })

  it('서버가 결제를 받을 준비가 되지 않았으면 SDK를 켜지 않는다', async () => {
    const { session, purchases } = await signedIn({ config: billingConfig({ enabled: false }) })

    await expect(session.ready()).resolves.toEqual({ kind: 'unavailable', reason: 'disabled' })

    expect(purchases.calls).toEqual([])
  })

  it('이 플랫폼의 SDK 키가 없으면 SDK를 켜지 않는다', async () => {
    const config = billingConfig({
      revenueCat: { entitlementId: 'paid', iosApiKey: 'appl_key', androidApiKey: null },
    })
    const { session, purchases } = await signedIn({ config, platform: 'android' })

    await expect(session.ready()).resolves.toEqual({ kind: 'unavailable', reason: 'no_key' })

    expect(purchases.calls).toEqual([])
  })

  it('iOS도 Android도 아니면 키가 없는 것이다', async () => {
    const { session, purchases } = await signedIn({ platform: 'web' })

    await expect(session.ready()).resolves.toEqual({ kind: 'unavailable', reason: 'no_key' })

    expect(purchases.calls).toEqual([])
  })

  it('준비되지 않았던 서버가 준비되면 다음에는 켠다', async () => {
    const { session, purchases, server } = await signedIn({
      config: billingConfig({ enabled: false }),
    })
    await session.ready()

    server.config = billingConfig()

    await expect(session.ready()).resolves.toEqual({ kind: 'ready', entitlementId: 'paid' })
    expect(purchases.calls).toEqual([`configure goog_key ${USER_ID}`])
  })

  it('설정을 받지 못하면 던지고, 로그인 직후의 준비는 던지지 않는다', async () => {
    const { session, purchases, server } = await signedIn()
    server.offline = true

    await expect(session.ready()).rejects.toThrow()
    await expect(session.signedIn()).resolves.toBeUndefined()
    expect(purchases.calls).toEqual([])

    // 연결이 돌아오면 요금제 화면이 다시 부를 때 켜진다.
    server.offline = false
    await expect(session.ready()).resolves.toEqual({ kind: 'ready', entitlementId: 'paid' })
  })
})

describe('로그아웃과 계정 바꾸기', () => {
  it('로그아웃하면 SDK의 사용자를 지운다', async () => {
    const { session, purchases } = await signedIn()
    await session.ready()

    await session.signedOut()

    expect(purchases.calls).toEqual([`configure goog_key ${USER_ID}`, 'logOut'])
    expect(purchases.user).toBeNull()
  })

  it('SDK를 켠 적이 없으면 로그아웃해도 SDK를 부르지 않는다', async () => {
    const { session, purchases } = await signedIn()

    await session.signedOut()

    expect(purchases.calls).toEqual([])
  })

  it('두 번 로그아웃해도 SDK의 로그아웃은 한 번이다', async () => {
    const { session, purchases } = await signedIn()
    await session.ready()

    await session.signedOut()
    await session.signedOut()

    expect(purchases.calls.filter((call) => call === 'logOut')).toHaveLength(1)
  })

  it('SDK의 로그아웃이 실패해도 던지지 않는다', async () => {
    const { session, purchases } = await signedIn()
    await session.ready()
    purchases.logOut = () => Promise.reject(new Error('logOut failed'))

    await expect(session.signedOut()).resolves.toBeUndefined()
  })

  it('다른 계정으로 로그인하면 켜 둔 SDK의 사용자를 그 계정으로 바꾼다', async () => {
    const { session, purchases, server } = await signedIn()
    await session.ready()
    await session.signedOut()

    server.userId = OTHER_ID
    await session.ready()

    expect(purchases.calls).toEqual([
      `configure goog_key ${USER_ID}`,
      'logOut',
      `logIn ${OTHER_ID}`,
    ])
    expect(purchases.user).toBe(OTHER_ID)
  })

  it('사용자를 바꾸지 못하면 준비된 것으로 치지 않는다', async () => {
    const { session, purchases, server } = await signedIn()
    await session.ready()
    await session.signedOut()
    server.userId = OTHER_ID
    purchases.logInBroken = true

    await expect(session.ready()).rejects.toThrow()

    // 다음에 다시 바꿔 본다 — 앞 계정의 것으로 결제하지 않는다.
    purchases.logInBroken = false
    await session.ready()
    expect(purchases.user).toBe(OTHER_ID)
  })
})

describe('세션을 따라간다', () => {
  it('로그인하면 계정 ID로 켜고, 로그아웃하면 지운다', async () => {
    const { app, session, purchases } = setup()
    followSession(app.session, session)
    expect(purchases.calls).toEqual([])

    await app.session.signIn('google', 'provider-id-token')
    await vi.waitFor(() => expect(purchases.calls).toEqual([`configure goog_key ${USER_ID}`]))

    await app.session.signOut()
    await vi.waitFor(() => expect(purchases.calls.at(-1)).toBe('logOut'))
    expect(purchases.user).toBeNull()
  })

  it('이미 로그인해 있으면 바로 켠다', async () => {
    const { app, session, purchases } = await signedIn()

    followSession(app.session, session)

    await vi.waitFor(() => expect(purchases.calls).toEqual([`configure goog_key ${USER_ID}`]))
  })

  it('계정을 삭제해도 SDK의 사용자를 지운다', async () => {
    const { app, session, purchases } = await signedIn()
    followSession(app.session, session)
    await vi.waitFor(() => expect(purchases.calls).toHaveLength(1))

    // 로그아웃 버튼을 거치지 않는다 — `api-client` 가 토큰을 지워 세션이 끝난다.
    await app.api.deleteAccount('user@example.com')

    await vi.waitFor(() => expect(purchases.calls.at(-1)).toBe('logOut'))
    expect(app.session.getStatus()).toBe('signed-out')
  })

  it('그만 들으면 더 따라가지 않는다', async () => {
    const { app, session, purchases } = setup()
    const stop = followSession(app.session, session)
    stop()

    await app.session.signIn('google', 'provider-id-token')
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(purchases.calls).toEqual([])
  })
})
