import type { ResurfacingSettings } from '@rebomi/api-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorBody, fakeApp, loggedIn, type FakeRequest, type FakeResponse } from '../test/fake-api'
import { createMailAskStore, type MailAskStorage, type MailAskStore } from './mail-ask-store'

afterEach(() => {
  vi.unstubAllGlobals()
})

type Device = MailAskStorage & { answered: boolean; broken: boolean }

/** 기기의 저장소 자리. 앱을 다시 켜도 남는다. */
function device(answered = false): Device {
  const storage: Device = {
    answered,
    broken: false,
    read: async () => {
      if (storage.broken) throw new Error('keystore unavailable')
      return storage.answered
    },
    write: async () => {
      if (storage.broken) throw new Error('keystore unavailable')
      storage.answered = true
    },
  }
  return storage
}

type Options = {
  settings?: Partial<ResurfacingSettings>
  storage?: Device
  get?: () => FakeResponse | undefined
  put?: () => FakeResponse | undefined
}

/** 설정을 기억하는 가짜 서버와 로그인한 앱. `launch` 는 앱을 새로 켠 것이다(상태가 새로 만들어진다). */
async function setup(options: Options = {}) {
  let saved: ResurfacingSettings = {
    frequency: 'thrice_weekly',
    includedFolders: [],
    timezone: null,
    emailEnabled: false,
    ...options.settings,
  }
  const app = fakeApp((request) => {
    if (request.path === '/auth/login') return loggedIn
    if (request.path === '/resurfacing/settings' && request.method === 'GET') {
      return options.get?.() ?? { status: 200, body: saved }
    }
    if (request.path === '/resurfacing/settings' && request.method === 'PUT') {
      const replaced = options.put?.()
      if (replaced) return replaced
      saved = { ...saved, ...(request.body as Partial<ResurfacingSettings>) }
      return { status: 200, body: saved }
    }
    return { status: 404, body: errorBody('NOT_FOUND') }
  })
  await app.session.signIn('google', 'provider-id-token')
  const storage = options.storage ?? device()
  const launch = (): MailAskStore => createMailAskStore({ client: app.api, storage })
  const calls = (method: string): FakeRequest[] =>
    app.requests.filter((r) => r.path === '/resurfacing/settings' && r.method === method)
  /** 다른 화면(재노출 설정)에서 바꾼 것. */
  const change = (patch: Partial<ResurfacingSettings>) => {
    saved = { ...saved, ...patch }
  }
  return { launch, storage, calls, change, saved: () => saved }
}

describe('홈의 메일 수신 권유 (RES-8)', () => {
  it('회차가 있고 메일 수신이 꺼져 있으면 권한다', async () => {
    const { launch } = await setup()
    const store = launch()
    expect(store.getState().phase).toBe('hidden')

    await store.check(true)

    expect(store.getState()).toEqual({ phase: 'asking', busy: false, failure: null })
  })

  it('아직 회차가 없으면 권하지 않고 서버에 묻지도 않는다. 회차가 생기면 권한다', async () => {
    const { launch, calls } = await setup()
    const store = launch()

    await store.check(false)
    expect(store.getState().phase).toBe('hidden')
    expect(calls('GET')).toHaveLength(0)

    await store.check(true)
    expect(store.getState().phase).toBe('asking')
  })

  it('받겠다고 하면 이메일 수신이 켜지고 확인이 보인다. 앱을 다시 켜도 묻지 않는다', async () => {
    const { launch, calls, saved, storage } = await setup()
    const store = launch()
    await store.check(true)

    const accepting = store.accept()
    expect(store.getState()).toEqual({ phase: 'asking', busy: true, failure: null })
    await accepting

    expect(store.getState().phase).toBe('done')
    expect(calls('PUT').map((r) => r.body)).toEqual([{ emailEnabled: true }])
    expect(saved().emailEnabled).toBe(true)
    expect(storage.answered).toBe(true)

    store.close()
    expect(store.getState().phase).toBe('hidden')
    // 닫은 뒤 홈이 다시 보여도 묻지 않는다.
    await store.check(true)
    expect(store.getState().phase).toBe('hidden')

    const again = launch()
    await again.check(true)
    expect(again.getState().phase).toBe('hidden')
  })

  it('괜찮다고 하면 켜지 않고, 이 기기에서 다시 묻지 않는다', async () => {
    const { launch, calls, saved, storage } = await setup()
    const store = launch()
    await store.check(true)

    store.dismiss()

    expect(store.getState().phase).toBe('hidden')
    expect(calls('PUT')).toHaveLength(0)
    expect(saved().emailEnabled).toBe(false)
    expect(storage.answered).toBe(true)

    await store.check(true)
    expect(store.getState().phase).toBe('hidden')

    const before = calls('GET').length
    const again = launch()
    await again.check(true)
    expect(again.getState().phase).toBe('hidden')
    // 답한 기기는 설정을 물어보지도 않는다.
    expect(calls('GET')).toHaveLength(before)
  })

  it('답하지 않고 앱을 껐다 켜면 아직 권한다', async () => {
    const { launch } = await setup()
    await launch().check(true)

    const again = launch()
    await again.check(true)
    expect(again.getState().phase).toBe('asking')
  })

  it('켜지 못하면 이유를 남기고 권유를 그대로 둔다. 다시 누르면 켜진다', async () => {
    let response: FakeResponse | undefined = { status: 500, body: errorBody('INTERNAL') }
    const { launch, saved, storage } = await setup({ put: () => response })
    const store = launch()
    await store.check(true)

    await store.accept()
    expect(store.getState()).toEqual({ phase: 'asking', busy: false, failure: 'failed' })
    expect(storage.answered).toBe(false)

    response = 'offline'
    await store.accept()
    expect(store.getState().failure).toBe('unreachable')

    response = undefined
    await store.accept()
    expect(store.getState()).toEqual({ phase: 'done', busy: false, failure: null })
    expect(saved().emailEnabled).toBe(true)
  })

  it('읽기 전용 계정이라 거부되면(403 PAID_PLAN_REQUIRED) 그 이유를 남긴다', async () => {
    const { launch, storage } = await setup({
      put: () => ({ status: 403, body: errorBody('PAID_PLAN_REQUIRED') }),
    })
    const store = launch()
    await store.check(true)

    await store.accept()

    expect(store.getState()).toEqual({ phase: 'asking', busy: false, failure: 'readOnly' })
    expect(storage.answered).toBe(false)
  })

  it('보내는 동안 두 번 눌러도 한 번만 보낸다', async () => {
    const { launch, calls } = await setup()
    const store = launch()
    await store.check(true)

    await Promise.all([store.accept(), store.accept()])

    expect(calls('PUT')).toHaveLength(1)
  })

  it('이미 메일로 받고 있으면 권하지 않고, 그 뒤로는 묻지 않는다', async () => {
    const { launch, storage } = await setup({ settings: { emailEnabled: true } })
    const store = launch()

    await store.check(true)

    expect(store.getState().phase).toBe('hidden')
    expect(storage.answered).toBe(true)
  })

  it('재노출을 꺼 둔 사용자에게는 권하지 않는다 — 답한 것으로 치지는 않는다', async () => {
    const { launch, storage } = await setup({ settings: { frequency: 'off' } })
    const store = launch()

    await store.check(true)

    expect(store.getState().phase).toBe('hidden')
    expect(storage.answered).toBe(false)
  })

  it('설정을 받지 못하면 권하지 않고, 다음에 다시 본다', async () => {
    let broken = true
    const { launch } = await setup({
      get: () => (broken ? { status: 500, body: errorBody('INTERNAL') } : undefined),
    })
    const store = launch()

    await store.check(true)
    expect(store.getState().phase).toBe('hidden')

    broken = false
    await store.check(true)
    expect(store.getState().phase).toBe('asking')
  })

  it('기기의 저장소를 읽지 못하면 권하지 않는다', async () => {
    const storage = device()
    storage.broken = true
    const { launch, calls } = await setup({ storage })
    const store = launch()

    await store.check(true)

    expect(store.getState().phase).toBe('hidden')
    expect(calls('GET')).toHaveLength(0)
  })

  it('답을 기기에 남기지 못해도 이번에 켠 동안에는 다시 묻지 않는다', async () => {
    const storage = device()
    const { launch } = await setup({ storage })
    const store = launch()
    await store.check(true)
    storage.broken = true

    store.dismiss()
    storage.broken = false
    await store.check(true)

    expect(store.getState().phase).toBe('hidden')
  })

  it('권하는 중에 설정에서 수신을 켜고 홈으로 돌아오면 권유를 거두고, 그 뒤로는 묻지 않는다', async () => {
    const { launch, change, storage, calls } = await setup()
    const store = launch()
    await store.check(true)
    expect(store.getState().phase).toBe('asking')

    change({ emailEnabled: true })
    await store.recheck()

    expect(store.getState().phase).toBe('hidden')
    expect(storage.answered).toBe(true)
    expect(calls('PUT')).toHaveLength(0)
  })

  it('권하는 중에 재노출을 끄고 돌아오면 권유를 거두고, 다시 켜고 돌아오면 다시 권한다', async () => {
    const { launch, change } = await setup()
    const store = launch()
    await store.check(true)

    change({ frequency: 'off' })
    await store.recheck()
    expect(store.getState().phase).toBe('hidden')

    change({ frequency: 'daily' })
    await store.recheck()
    expect(store.getState().phase).toBe('asking')
  })

  it('회차를 본 적이 없으면 홈으로 돌아와도 묻지 않는다', async () => {
    const { launch, calls } = await setup()
    const store = launch()

    await store.recheck()
    await store.check(false)
    await store.recheck()

    expect(store.getState().phase).toBe('hidden')
    expect(calls('GET')).toHaveLength(0)
  })

  it('상태가 바뀌면 듣는 쪽에 알린다', async () => {
    const { launch } = await setup()
    const store = launch()
    const heard = vi.fn()
    const stop = store.subscribe(heard)

    await store.check(true)
    expect(heard).toHaveBeenCalledTimes(1)

    stop()
    store.dismiss()
    expect(heard).toHaveBeenCalledTimes(1)
  })
})
