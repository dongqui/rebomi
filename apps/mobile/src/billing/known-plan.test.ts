import type { PlanName } from '@rebomi/api-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorBody, fakeApp, loggedIn, type FakeResponse } from '../test/fake-api'
import { createKnownPlanStore } from './known-plan'

afterEach(() => {
  vi.unstubAllGlobals()
})

const account = (plan: PlanName): FakeResponse => ({
  status: 200,
  body: {
    id: '2f1c1c5e-6f0b-4c0e-9d57-0b5a1b1f8a11',
    email: 'mina.park@example.com',
    name: '박민아',
    plan,
    locale: 'ko',
    loginProviders: ['google'],
  },
})

async function setup(responses: FakeResponse[]) {
  const app = fakeApp((request) => {
    if (request.path === '/auth/login') return loggedIn
    if (request.path === '/me') return responses.shift() ?? { status: 500 }
    return { status: 404, body: errorBody('NOT_FOUND') }
  })
  await app.session.signIn('google', 'provider-id-token')
  const asked = () => app.requests.filter((request) => request.path === '/me')
  return { store: createKnownPlanStore({ client: app.api }), asked }
}

describe('홈이 아는 요금제 (BILL-7)', () => {
  it('받기 전에는 모른다 — 값도 없고 물어본 적도 없다', async () => {
    const { store, asked } = await setup([account('read_only')])

    expect(store.getState()).toEqual({ value: null, settled: false })
    expect(asked()).toHaveLength(0)
  })

  it('계정 정보(GET /me)의 요금제를 받아 듣는 쪽에 알린다', async () => {
    const { store, asked } = await setup([account('read_only')])
    const heard = vi.fn()
    store.subscribe(heard)

    await store.refresh()

    expect(store.getState()).toEqual({ value: 'read_only', settled: true })
    expect(asked()).toEqual([expect.objectContaining({ method: 'GET' })])
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('다시 받으면 바뀐 요금제가 들어온다 — 결제하고 돌아오면 읽기 전용이 아니다', async () => {
    const { store } = await setup([account('read_only'), account('paid')])
    await store.refresh()

    await store.refresh()

    expect(store.getState()).toEqual({ value: 'paid', settled: true })
  })

  it('받지 못하면 물어본 것으로만 적는다 — 요금제는 모르는 채다', async () => {
    const { store } = await setup(['offline'])

    await expect(store.refresh()).resolves.toBeUndefined()

    expect(store.getState()).toEqual({ value: null, settled: true })
  })

  it('받지 못하면 알던 값을 그대로 둔다', async () => {
    const { store } = await setup([
      account('read_only'),
      { status: 500, body: errorBody('INTERNAL') },
    ])
    await store.refresh()

    await store.refresh()

    expect(store.getState()).toEqual({ value: 'read_only', settled: true })
  })

  it('같은 답이 오면 듣는 쪽을 다시 깨우지 않는다', async () => {
    const { store } = await setup([account('trial'), account('trial')])
    const heard = vi.fn()
    store.subscribe(heard)

    await store.refresh()
    await store.refresh()

    expect(heard).toHaveBeenCalledTimes(1)
  })
})
