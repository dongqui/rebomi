import type { BillingConfig, PlanStatus } from '@rebomi/api-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorBody, fakeApp, loggedIn, type FakeResponse } from '../test/fake-api'
import {
  billingConfig,
  fakePurchases,
  readOnlyPlan,
  paidPlan,
  trialPlan,
  USER_ID,
  type FakePurchases,
} from '../test/fake-purchases'
import { createPlanStore, outcomeOfPurchaseError, type PlanStore } from './plan-store'
import { createPurchasesSession } from './purchases-session'

afterEach(() => {
  vi.unstubAllGlobals()
})

type Options = {
  plan?: PlanStatus
  config?: BillingConfig
  purchases?: Partial<FakePurchases>
  platform?: string
  confirmAttempts?: number
}

/** 로그인한 앱과 그 위의 요금제 화면 상태. 서버·SDK는 가짜이고 `api-client` 는 진짜다. */
async function setup(options: Options = {}) {
  const server = {
    /** `GET /me/plan` 이 답하는 요금제. */
    plan: options.plan ?? readOnlyPlan,
    /** `POST /billing/sync` 가 차례로 답할 것. 다 쓰면 마지막 것을 되풀이한다. */
    sync: [] as (PlanStatus | FakeResponse)[],
    planResponse: null as FakeResponse | null,
    /** 동기화 요청이 올 때마다 부른다. */
    onSync: () => {},
  }
  const app = fakeApp((request) => {
    if (request.path === '/auth/login') return loggedIn
    if (request.path === '/billing/config') {
      return { status: 200, body: options.config ?? billingConfig() }
    }
    if (request.path === '/me') {
      return {
        status: 200,
        body: {
          id: USER_ID,
          email: 'user@example.com',
          name: null,
          plan: 'read_only',
          locale: null,
          loginProviders: ['google'],
        },
      }
    }
    if (request.path === '/me/plan') {
      return server.planResponse ?? { status: 200, body: server.plan }
    }
    if (request.path === '/billing/sync') {
      server.onSync()
      const next = server.sync.length > 1 ? server.sync.shift() : server.sync[0]
      if (next === undefined) return { status: 200, body: server.plan }
      return next === 'offline' || 'status' in next ? next : { status: 200, body: next }
    }
    return { status: 404, body: errorBody('NOT_FOUND') }
  })
  await app.session.signIn('google', 'provider-id-token')

  const purchases = fakePurchases(options.purchases)
  const session = createPurchasesSession({
    client: app.api,
    purchases,
    platform: options.platform ?? 'android',
  })
  const store = createPlanStore({
    client: app.api,
    session,
    purchases,
    confirmAttempts: options.confirmAttempts ?? 3,
    confirmIntervalMs: 0,
  })
  const syncs = () => app.requests.filter((request) => request.path === '/billing/sync')
  return { app, server, purchases, store, syncs }
}

/** 요금제와 상품을 다 받을 때까지 기다린다. */
const settled = (store: PlanStore) =>
  vi.waitFor(() => {
    const state = store.getState()
    if (state.load.kind === 'loading' || state.offer.kind === 'checking' || state.busy !== null) {
      throw new Error('아직 받는 중')
    }
  })

async function opened(options: Options = {}) {
  const context = await setup(options)
  context.store.start()
  await settled(context.store)
  return context
}

describe('화면을 열면', () => {
  it('서버의 요금제와 스토어의 가격을 받는다', async () => {
    const { store, purchases } = await opened({ plan: trialPlan })

    expect(store.getState()).toEqual({
      load: { kind: 'ready' },
      status: trialPlan,
      offer: { kind: 'ready', price: '₩6,900' },
      busy: null,
      reflecting: false,
      notice: null,
    })
    // 가격을 읽기 전에 SDK를 이 계정의 것으로 한다.
    expect(purchases.calls).toEqual([`configure goog_key ${USER_ID}`, 'price'])
  })

  it('유료의 구독 정보를 서버가 준 그대로 쥔다', async () => {
    const { store } = await opened({ plan: paidPlan })

    expect(store.getState().status).toEqual(paidPlan)
  })

  it('요금제를 받지 못하면 실패로 두고, 다시 시도하면 받는다', async () => {
    const context = await setup({ plan: trialPlan })
    context.server.planResponse = 'offline'
    context.store.start()
    await settled(context.store)
    expect(context.store.getState().load).toEqual({ kind: 'failed', reason: 'unreachable' })

    context.server.planResponse = { status: 500, body: errorBody('INTERNAL') }
    context.store.retry()
    await settled(context.store)
    expect(context.store.getState().load).toEqual({ kind: 'failed', reason: 'failed' })

    context.server.planResponse = null
    context.store.retry()
    await settled(context.store)
    expect(context.store.getState().load).toEqual({ kind: 'ready' })
    expect(context.store.getState().status).toEqual(trialPlan)
  })

  it('여러 번 시작해도 한 번만 받는다', async () => {
    const context = await setup()
    context.store.start()
    context.store.start()
    await settled(context.store)

    expect(context.app.requests.filter((request) => request.path === '/me/plan')).toHaveLength(1)
  })
})

describe('앱 내 결제를 쓸 수 없으면', () => {
  it.each([
    ['서버의 결제가 꺼져 있다', { config: billingConfig({ enabled: false }) }],
    [
      '이 플랫폼의 SDK 키가 없다',
      {
        config: billingConfig({
          revenueCat: { entitlementId: 'paid', iosApiKey: 'appl_key', androidApiKey: null },
        }),
      },
    ],
    ['네이티브 모듈이 없다', { purchases: { supported: false } }],
  ] satisfies [string, Options][])(
    '%s — 준비 중으로 두고 SDK를 부르지 않는다',
    async (_, options) => {
      const { store, purchases, syncs } = await opened(options)

      expect(store.getState().offer).toEqual({ kind: 'unavailable' })
      // 요금제는 그대로 보인다.
      expect(store.getState().status).toEqual(readOnlyPlan)

      await store.purchase()
      await store.restore()

      expect(purchases.calls).toEqual([])
      expect(syncs()).toHaveLength(0)
      expect(store.getState().notice).toBeNull()
    },
  )
})

describe('스토어에서 상품을 읽지 못하면', () => {
  it('가격 없이 두고 구매하지 못한다', async () => {
    const { store, purchases } = await opened({ purchases: { priceBroken: true } })

    expect(store.getState().offer).toEqual({ kind: 'unreadable' })

    await store.purchase()
    expect(purchases.calls).not.toContain('purchase')
  })

  it('월 구독 상품이 없어도 가격을 지어내지 않는다', async () => {
    const { store } = await opened({ purchases: { price: null } })

    expect(store.getState().offer).toEqual({ kind: 'unreadable' })
  })

  it('다시 시도하면 읽는다', async () => {
    const { store, purchases } = await opened({ purchases: { priceBroken: true } })

    purchases.priceBroken = false
    store.retryOffer()
    await settled(store)

    expect(store.getState().offer).toEqual({ kind: 'ready', price: '₩6,900' })
  })

  it('서버의 설정을 받지 못한 것도 읽지 못한 것이다', async () => {
    const context = await setup()
    const original = context.app.api.getBillingConfig
    context.app.api.getBillingConfig = () => Promise.reject(new Error('offline'))
    context.store.start()
    await settled(context.store)
    expect(context.store.getState().offer).toEqual({ kind: 'unreadable' })

    context.app.api.getBillingConfig = original
    context.store.retryOffer()
    await settled(context.store)
    expect(context.store.getState().offer).toEqual({ kind: 'ready', price: '₩6,900' })
  })
})

describe('구매', () => {
  it('성공하면 서버에 동기화를 요청하고 유료가 된다', async () => {
    const { store, server, purchases, syncs } = await opened()
    server.sync = [paidPlan]

    await store.purchase()

    expect(purchases.calls).toContain('purchase')
    expect(syncs()).toHaveLength(1)
    expect(syncs()[0]).toMatchObject({ method: 'POST', authorization: 'Bearer access-1' })
    expect(store.getState()).toMatchObject({
      status: paidPlan,
      busy: null,
      reflecting: false,
      notice: 'purchased',
    })
  })

  it('체험 중에도 구매할 수 있다', async () => {
    const { store, server } = await opened({ plan: trialPlan })
    server.sync = [paidPlan]

    await store.purchase()

    expect(store.getState().status?.plan).toBe('paid')
  })

  it('구매하는 동안과 확인하는 동안을 알린다', async () => {
    const { store, server } = await opened()
    server.sync = [paidPlan]
    const seen: (string | null)[] = []
    store.subscribe(() => seen.push(store.getState().busy))

    await store.purchase()

    expect(seen).toEqual(['purchasing', 'confirming', null])
  })

  it('SDK가 결제됐다고 해도 서버가 유료라고 하기 전에는 유료로 바꾸지 않는다', async () => {
    const { store, server } = await opened({ confirmAttempts: 1 })
    server.sync = [readOnlyPlan]

    await store.purchase()

    expect(store.getState().status?.plan).toBe('read_only')
  })

  it('사용자가 결제 창을 닫으면 아무 일도 없다', async () => {
    const { store, syncs } = await opened({ purchases: { outcome: 'cancelled' } })

    await store.purchase()

    expect(syncs()).toHaveLength(0)
    expect(store.getState()).toMatchObject({
      status: readOnlyPlan,
      busy: null,
      reflecting: false,
      notice: null,
    })
  })

  it('실패하면 요금제는 그대로이고 알린다', async () => {
    const { store, syncs } = await opened({ purchases: { outcome: 'error' } })

    await store.purchase()

    expect(syncs()).toHaveLength(0)
    expect(store.getState()).toMatchObject({
      status: readOnlyPlan,
      busy: null,
      reflecting: false,
      notice: 'failed',
    })
  })

  it('실패한 뒤 다시 구매할 수 있고, 알림은 지워진다', async () => {
    const { store, server, purchases } = await opened({ purchases: { outcome: 'error' } })
    await store.purchase()

    purchases.outcome = 'purchased'
    server.sync = [paidPlan]
    await store.purchase()

    expect(store.getState()).toMatchObject({ status: paidPlan, notice: 'purchased' })
  })

  it('스토어가 아직 승인하지 않은 결제는 기다린다고 알리고 동기화하지 않는다', async () => {
    const { store, syncs } = await opened({ purchases: { outcome: 'pending' } })

    await store.purchase()

    expect(syncs()).toHaveLength(0)
    expect(store.getState()).toMatchObject({ status: readOnlyPlan, busy: null, notice: 'pending' })
  })

  it('스토어 계정이 이미 가진 구독이면 복원해서 잇는다', async () => {
    const { store, server, purchases } = await opened({ purchases: { outcome: 'owned' } })
    server.sync = [paidPlan]

    await store.purchase()

    expect(purchases.calls.slice(-2)).toEqual(['purchase', 'restore'])
    expect(store.getState()).toMatchObject({ status: paidPlan, notice: 'purchased' })
  })

  it('결제 창을 띄우기 전에 SDK의 사용자를 이 계정으로 맞춘다', async () => {
    const { store, server, purchases } = await opened()
    server.sync = [paidPlan]

    await store.purchase()

    const configured = purchases.calls.indexOf(`configure goog_key ${USER_ID}`)
    expect(configured).toBeGreaterThanOrEqual(0)
    expect(configured).toBeLessThan(purchases.calls.indexOf('purchase'))
    expect(purchases.user).toBe(USER_ID)
  })

  it('겹쳐 눌러도 한 번만 산다', async () => {
    const { store, server, purchases } = await opened()
    server.sync = [paidPlan]

    await Promise.all([store.purchase(), store.purchase(), store.restore()])

    expect(purchases.calls.filter((call) => call === 'purchase')).toHaveLength(1)
    expect(purchases.calls).not.toContain('restore')
  })

  it('이미 유료면 사지 않는다', async () => {
    const { store, purchases } = await opened({ plan: paidPlan })

    await store.purchase()
    await store.restore()

    expect(purchases.calls).not.toContain('purchase')
    expect(purchases.calls).not.toContain('restore')
  })
})

describe('결제 뒤 서버의 반영이 늦으면', () => {
  it('유료가 될 때까지 몇 번 다시 묻는다', async () => {
    const { store, server, syncs } = await opened({ confirmAttempts: 3 })
    server.sync = [readOnlyPlan, readOnlyPlan, paidPlan]

    await store.purchase()

    expect(syncs()).toHaveLength(3)
    expect(store.getState()).toMatchObject({
      status: paidPlan,
      reflecting: false,
      notice: 'purchased',
    })
  })

  it('서버가 답하지 못한 것도 한 번으로 세고 이어서 묻는다', async () => {
    const { store, server, syncs } = await opened({ confirmAttempts: 3 })
    server.sync = [{ status: 502, body: errorBody('BILLING_PROVIDER_FAILED') }, 'offline', paidPlan]

    await store.purchase()

    expect(syncs()).toHaveLength(3)
    expect(store.getState()).toMatchObject({ status: paidPlan, notice: 'purchased' })
  })

  it('정해 둔 횟수 안에 유료가 되지 않으면 "반영 중"으로 두고 더 묻지 않는다', async () => {
    const { store, server, syncs } = await opened({ confirmAttempts: 3 })
    server.sync = [readOnlyPlan]

    await store.purchase()

    expect(syncs()).toHaveLength(3)
    expect(store.getState()).toMatchObject({
      status: readOnlyPlan,
      busy: null,
      reflecting: true,
      notice: null,
    })
  })

  it('"반영 중"에는 다시 결제하지 못한다', async () => {
    const { store, server, purchases } = await opened({ confirmAttempts: 1 })
    server.sync = [readOnlyPlan]
    await store.purchase()

    await store.purchase()

    expect(purchases.calls.filter((call) => call === 'purchase')).toHaveLength(1)
  })

  it('"다시 확인"으로 서버에 다시 묻고, 유료가 되면 반영 중이 끝난다', async () => {
    const { store, server, syncs } = await opened({ confirmAttempts: 1 })
    server.sync = [readOnlyPlan]
    await store.purchase()
    expect(store.getState().reflecting).toBe(true)

    server.sync = [paidPlan]
    await store.recheck()

    expect(syncs()).toHaveLength(2)
    expect(store.getState()).toMatchObject({
      status: paidPlan,
      reflecting: false,
      notice: 'purchased',
    })
  })

  it('"다시 확인"해도 아직이면 반영 중인 채로 둔다', async () => {
    const { store, server } = await opened({ confirmAttempts: 1 })
    server.sync = [{ status: 503, body: errorBody('BILLING_NOT_CONFIGURED') }]
    await store.purchase()

    await store.recheck()

    expect(store.getState()).toMatchObject({ status: readOnlyPlan, busy: null, reflecting: true })
  })

  it('반영 중이 아니면 "다시 확인"은 아무것도 하지 않는다', async () => {
    const { store, syncs } = await opened()

    await store.recheck()

    expect(syncs()).toHaveLength(0)
  })

  it('화면이 사라지면 더 묻지 않는다', async () => {
    const { store, server, syncs } = await opened({ confirmAttempts: 5 })
    server.sync = [readOnlyPlan]

    // 첫 확인을 보낸 사이에 화면을 떠났다.
    server.onSync = store.stop

    await store.purchase()

    expect(syncs()).toHaveLength(1)
  })

  it('결제했는데 서버가 아직 모르는 계정으로 화면을 열면 한 번 맞춰 본다', async () => {
    const context = await setup({ purchases: { active: true } })
    context.server.sync = [paidPlan]

    context.store.start()
    await vi.waitFor(() => expect(context.store.getState().status?.plan).toBe('paid'))

    expect(context.syncs()).toHaveLength(1)
    expect(context.purchases.calls).not.toContain('purchase')
    expect(context.store.getState()).toMatchObject({ reflecting: false, notice: 'purchased' })
  })

  it('그래도 유료가 아니면 반영 중으로 연다', async () => {
    const context = await setup({ purchases: { active: true } })
    context.server.sync = [readOnlyPlan]

    context.store.start()
    await vi.waitFor(() => expect(context.store.getState().reflecting).toBe(true))

    expect(context.syncs()).toHaveLength(1)
    expect(context.store.getState()).toMatchObject({ status: readOnlyPlan, busy: null })
  })

  it('SDK가 결제한 적이 없다고 하면 화면을 여는 것만으로는 동기화하지 않는다', async () => {
    const { syncs } = await opened()

    expect(syncs()).toHaveLength(0)
  })
})

describe('구매 복원', () => {
  it('되살릴 구독이 있으면 서버에 동기화를 요청하고 유료가 된다', async () => {
    const { store, server, purchases, syncs } = await opened({ purchases: { restorable: true } })
    server.sync = [paidPlan]

    await store.restore()

    expect(purchases.calls).toContain('restore')
    expect(syncs()).toHaveLength(1)
    expect(store.getState()).toMatchObject({
      status: paidPlan,
      busy: null,
      reflecting: false,
      notice: 'restored',
    })
  })

  it('되살릴 구독이 없으면 그렇다고 알리고 동기화하지 않는다', async () => {
    const { store, syncs } = await opened({ purchases: { restorable: false } })

    await store.restore()

    expect(syncs()).toHaveLength(0)
    expect(store.getState()).toMatchObject({
      status: readOnlyPlan,
      busy: null,
      notice: 'nothing_to_restore',
    })
  })

  it('복원하지 못하면 요금제는 그대로이고 알린다', async () => {
    const { store, syncs } = await opened({ purchases: { restorable: 'error' } })

    await store.restore()

    expect(syncs()).toHaveLength(0)
    expect(store.getState()).toMatchObject({
      status: readOnlyPlan,
      busy: null,
      notice: 'restore_failed',
    })
  })

  it('복원했는데 서버의 반영이 늦으면 "반영 중"으로 둔다', async () => {
    const { store, server, syncs } = await opened({
      purchases: { restorable: true },
      confirmAttempts: 2,
    })
    server.sync = [readOnlyPlan]

    await store.restore()

    expect(syncs()).toHaveLength(2)
    expect(store.getState()).toMatchObject({ status: readOnlyPlan, reflecting: true, notice: null })
  })

  it('스토어의 가격을 읽지 못했어도 복원은 할 수 있다', async () => {
    const { store, server } = await opened({ purchases: { price: null, restorable: true } })
    server.sync = [paidPlan]

    await store.restore()

    expect(store.getState()).toMatchObject({ status: paidPlan, notice: 'restored' })
  })
})

describe('SDK가 구매를 거부한 이유', () => {
  const codes = { cancelled: '1', pending: '20', owned: '6' }

  it('사용자가 닫은 것은 취소다 — 오류 코드로도, 옛 표시(userCancelled)로도 알아본다', () => {
    expect(outcomeOfPurchaseError({ code: '1', message: 'cancelled' }, codes)).toBe('cancelled')
    expect(outcomeOfPurchaseError({ code: '0', userCancelled: true }, codes)).toBe('cancelled')
  })

  it('승인을 기다리는 결제와 이미 가진 구독을 가른다', () => {
    expect(outcomeOfPurchaseError({ code: '20' }, codes)).toBe('pending')
    expect(outcomeOfPurchaseError({ code: '6' }, codes)).toBe('owned')
  })

  it('그 밖은 실패다', () => {
    expect(outcomeOfPurchaseError({ code: '2', userCancelled: false }, codes)).toBeNull()
    expect(outcomeOfPurchaseError({ code: '10', userCancelled: null }, codes)).toBeNull()
    expect(outcomeOfPurchaseError(new Error('boom'), codes)).toBeNull()
    expect(outcomeOfPurchaseError(null, codes)).toBeNull()
    expect(outcomeOfPurchaseError('1', codes)).toBeNull()
  })
})
