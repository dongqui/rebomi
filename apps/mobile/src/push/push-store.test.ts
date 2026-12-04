import { describe, expect, it } from 'vitest'
import {
  createPushStore,
  openHomeFromPush,
  type PushMemory,
  type PushPermission,
  type PushStorage,
} from './push-store'

const TOKEN = 'ExponentPushToken[device-1]'

type Fake = ReturnType<typeof setup>

function setup(
  options: {
    memory?: Partial<PushMemory>
    permission?: PushPermission
    /** 시스템 권한 창에서 고를 답. */
    answer?: PushPermission
    signOutLimitMs?: number
  } = {},
) {
  const calls: string[] = []
  const fake = {
    calls,
    memory: { asked: false, accepted: false, token: null, ...options.memory } as PushMemory,
    permission: options.permission ?? ('undetermined' as PushPermission),
    answer: options.answer ?? ('granted' as PushPermission),
    token: TOKEN,
    /** true면 토큰을 받지 못한다 (오프라인, projectId 없음). */
    tokenBroken: false,
    /** true면 서버가 닿지 않는다. */
    offline: false,
    /** true면 서버 요청이 끝나지 않는다. */
    hanging: false,
    storageBroken: false,
  }

  const respond = (): Promise<void> => {
    if (fake.hanging) return new Promise(() => {})
    return fake.offline ? Promise.reject(new Error('offline')) : Promise.resolve()
  }

  const storage: PushStorage = {
    read: () =>
      fake.storageBroken ? Promise.reject(new Error('keystore')) : Promise.resolve(fake.memory),
    write: (memory) => {
      if (fake.storageBroken) return Promise.reject(new Error('keystore'))
      fake.memory = memory
      return Promise.resolve()
    },
  }

  const store = createPushStore({
    client: {
      registerPushDevice: (token, platform) => {
        calls.push(`register ${token} ${platform}`)
        return respond()
      },
      removePushDevice: (token) => {
        calls.push(`remove ${token}`)
        return respond()
      },
    },
    permission: {
      get: () => Promise.resolve(fake.permission),
      request: () => {
        calls.push('request-permission')
        fake.permission = fake.answer
        return Promise.resolve(fake.permission)
      },
    },
    token: {
      get: () => {
        calls.push('get-token')
        return fake.tokenBroken
          ? Promise.reject(new Error('no token'))
          : Promise.resolve(fake.token)
      },
    },
    storage,
    platform: 'android',
    signOutLimitMs: options.signOutLimitMs,
  })

  return Object.assign(fake, { store })
}

const registered = (fake: Fake) => fake.calls.filter((call) => call.startsWith('register'))
const removed = (fake: Fake) => fake.calls.filter((call) => call.startsWith('remove'))

describe('처음 저장한 직후에 묻는다', () => {
  it('앱에서 처음 저장하면 설명을 보인다 — 시스템 권한 창은 아직 띄우지 않는다', async () => {
    const fake = setup()

    expect(await fake.store.saved()).toBe(true)

    expect(fake.store.getState()).toEqual({ asking: true, notice: null })
    expect(fake.calls).toEqual([])
  })

  it('물은 것을 설명을 보일 때 기기에 남긴다 — 답하기 전에 앱이 꺼져도 다시 묻지 않는다', async () => {
    const fake = setup()

    await fake.store.saved()

    expect(fake.memory).toEqual({ asked: true, accepted: false, token: null })
  })

  it('이미 물은 기기에서는 저장해도 묻지 않는다', async () => {
    const fake = setup({ memory: { asked: true } })

    expect(await fake.store.saved()).toBe(false)

    expect(fake.store.getState().asking).toBe(false)
  })

  it('한 번 물은 뒤에는 무엇을 골랐든 다시 묻지 않는다', async () => {
    for (const choose of ['accept', 'later'] as const) {
      const fake = setup({ answer: 'denied' })
      await fake.store.saved()
      if (choose === 'accept') await fake.store.accept()
      else fake.store.later()

      expect(await fake.store.saved(), choose).toBe(false)
      expect(fake.store.getState().asking, choose).toBe(false)
    }
  })

  it('설명이 떠 있는 동안 또 저장해도 한 번만 묻는다', async () => {
    const fake = setup()

    const both = await Promise.all([fake.store.saved(), fake.store.saved()])

    expect(both).toEqual([true, false])
  })

  it('기기 저장소를 읽지 못하면 묻지 않는다 — 매번 묻게 되는 것보다 낫다', async () => {
    const fake = setup()
    fake.storageBroken = true

    expect(await fake.store.saved()).toBe(false)
    expect(fake.store.getState().asking).toBe(false)
  })

  it('물었다는 것을 남기지 못해도 앱을 켠 동안에는 다시 묻지 않는다', async () => {
    const fake = setup()
    const read = { ...fake.memory }
    // 읽기는 되고 쓰기만 실패한다.
    const store = createPushStore({
      client: {
        registerPushDevice: () => Promise.resolve(),
        removePushDevice: () => Promise.resolve(),
      },
      permission: {
        get: () => Promise.resolve('undetermined'),
        request: () => Promise.resolve('denied'),
      },
      token: { get: () => Promise.resolve(TOKEN) },
      storage: {
        read: () => Promise.resolve(read),
        write: () => Promise.reject(new Error('full')),
      },
      platform: 'ios',
    })

    expect(await store.saved()).toBe(true)
    store.later()
    expect(await store.saved()).toBe(false)
  })
})

describe('알림 받기', () => {
  it('시스템 권한 창을 띄우고, 허용하면 토큰을 받아 기기를 등록한다', async () => {
    const fake = setup({ answer: 'granted' })
    await fake.store.saved()

    await fake.store.accept()

    expect(fake.calls).toEqual(['request-permission', 'get-token', `register ${TOKEN} android`])
    expect(fake.store.getState()).toEqual({ asking: false, notice: 'allowed' })
    expect(fake.memory).toEqual({ asked: true, accepted: true, token: TOKEN })
  })

  it('시스템 권한 창에서 거부하면 등록하지 않는다', async () => {
    const fake = setup({ answer: 'denied' })
    await fake.store.saved()

    await fake.store.accept()

    expect(fake.calls).toEqual(['request-permission'])
    expect(fake.store.getState()).toEqual({ asking: false, notice: 'deferred' })
    expect(fake.memory).toEqual({ asked: true, accepted: false, token: null })
  })

  it('허용했는데 서버에 닿지 못하면 동의만 남긴다 — 다음에 앱을 켤 때 등록한다', async () => {
    const fake = setup({ answer: 'granted' })
    fake.offline = true
    await fake.store.saved()

    await fake.store.accept()

    expect(fake.store.getState()).toEqual({ asking: false, notice: 'allowed' })
    expect(fake.memory).toEqual({ asked: true, accepted: true, token: null })

    fake.offline = false
    await fake.store.start()
    expect(fake.memory.token).toBe(TOKEN)
  })

  it('토큰을 받지 못해도 던지지 않는다', async () => {
    const fake = setup({ answer: 'granted' })
    fake.tokenBroken = true
    await fake.store.saved()

    await expect(fake.store.accept()).resolves.toBeUndefined()

    expect(registered(fake)).toEqual([])
    expect(fake.memory.accepted).toBe(true)
  })

  it('묻는 중이 아니면 아무것도 하지 않는다', async () => {
    const fake = setup()

    await fake.store.accept()
    fake.store.later()

    expect(fake.calls).toEqual([])
    expect(fake.store.getState()).toEqual({ asking: false, notice: null })
    expect(fake.memory.asked).toBe(false)
  })

  it('두 번 눌러도 권한을 한 번만 묻는다', async () => {
    const fake = setup()
    await fake.store.saved()

    await Promise.all([fake.store.accept(), fake.store.accept()])

    expect(fake.calls.filter((call) => call === 'request-permission')).toHaveLength(1)
    expect(registered(fake)).toHaveLength(1)
  })
})

describe('나중에', () => {
  it('시스템 권한 창을 띄우지 않고 닫는다. 등록하지 않는다', async () => {
    const fake = setup()
    await fake.store.saved()

    fake.store.later()

    expect(fake.calls).toEqual([])
    expect(fake.store.getState()).toEqual({ asking: false, notice: 'deferred' })
    expect(fake.memory).toEqual({ asked: true, accepted: false, token: null })
  })

  it('알림을 닫으면 사라진다', async () => {
    const fake = setup()
    await fake.store.saved()
    fake.store.later()

    fake.store.closeNotice()

    expect(fake.store.getState()).toEqual({ asking: false, notice: null })
  })
})

describe('앱을 켤 때', () => {
  it('동의했고 권한이 있으면 다시 등록한다 — 토큰은 바뀔 수 있다', async () => {
    const fake = setup({
      memory: { asked: true, accepted: true, token: 'ExponentPushToken[old]' },
      permission: 'granted',
    })

    await fake.store.start()

    // 예전 토큰의 등록은 지운다 — 쓰지 않는 토큰이 서버에 남지 않게.
    expect(fake.calls).toEqual([
      'get-token',
      `register ${TOKEN} android`,
      'remove ExponentPushToken[old]',
    ])
    expect(fake.memory.token).toBe(TOKEN)
  })

  it('토큰이 그대로면 등록만 한다', async () => {
    const fake = setup({
      memory: { asked: true, accepted: true, token: TOKEN },
      permission: 'granted',
    })

    await fake.store.start()

    expect(fake.calls).toEqual(['get-token', `register ${TOKEN} android`])
  })

  it('이 기기에서 동의한 적이 없으면 권한이 있어도 등록하지 않는다', async () => {
    for (const memory of [{}, { asked: true }]) {
      const fake = setup({ memory, permission: 'granted' })

      await fake.store.start()

      expect(fake.calls).toEqual([])
    }
  })

  it('기기 설정에서 권한을 거뒀으면 등록을 지운다', async () => {
    const fake = setup({
      memory: { asked: true, accepted: true, token: TOKEN },
      permission: 'denied',
    })

    await fake.store.start()

    expect(fake.calls).toEqual([`remove ${TOKEN}`])
    expect(fake.memory).toEqual({ asked: true, accepted: true, token: null })
  })

  it('권한을 거뒀다가 다시 허용하면 다음에 켤 때 다시 등록한다', async () => {
    const fake = setup({
      memory: { asked: true, accepted: true, token: TOKEN },
      permission: 'denied',
    })
    await fake.store.start()

    fake.permission = 'granted'
    await fake.store.start()

    expect(registered(fake)).toEqual([`register ${TOKEN} android`])
  })

  it('지우지 못했으면 토큰을 쥐고 있다가 다음에 다시 지운다', async () => {
    const fake = setup({
      memory: { asked: true, accepted: true, token: TOKEN },
      permission: 'denied',
    })
    fake.offline = true
    await fake.store.start()
    expect(fake.memory.token).toBe(TOKEN)

    fake.offline = false
    await fake.store.start()

    expect(removed(fake)).toHaveLength(2)
    expect(fake.memory.token).toBeNull()
  })

  it('서버에 닿지 못해도 던지지 않고 묻지도 않는다', async () => {
    const fake = setup({ memory: { asked: true, accepted: true }, permission: 'granted' })
    fake.offline = true

    await expect(fake.store.start()).resolves.toBeUndefined()

    expect(fake.store.getState()).toEqual({ asking: false, notice: null })
    expect(fake.memory.token).toBeNull()
  })
})

describe('로그아웃', () => {
  it('등록한 기기를 지운다', async () => {
    const fake = setup({ answer: 'granted' })
    await fake.store.saved()
    await fake.store.accept()

    await fake.store.signOut()

    expect(removed(fake)).toEqual([`remove ${TOKEN}`])
    // 동의는 기기에 남는다 — 다시 로그인하면 묻지 않고 등록한다.
    expect(fake.memory).toEqual({ asked: true, accepted: true, token: null })
  })

  it('등록한 적이 없으면 서버에 묻지 않는다', async () => {
    const fake = setup({ memory: { asked: true } })

    await fake.store.signOut()

    expect(fake.calls).toEqual([])
  })

  it('서버에 닿지 못해도 던지지 않는다 — 로그아웃을 막지 않는다', async () => {
    const fake = setup({ memory: { asked: true, accepted: true, token: TOKEN } })
    fake.offline = true

    await expect(fake.store.signOut()).resolves.toBeUndefined()
  })

  it('서버가 답하지 않으면 정해 둔 시간만 기다리고 넘어간다', async () => {
    const fake = setup({
      memory: { asked: true, accepted: true, token: TOKEN },
      signOutLimitMs: 10,
    })
    fake.hanging = true

    await expect(fake.store.signOut()).resolves.toBeUndefined()

    expect(removed(fake)).toHaveLength(1)
  })

  it('떠 있던 설명과 알림을 거둔다', async () => {
    const fake = setup()
    await fake.store.saved()

    await fake.store.signOut()

    expect(fake.store.getState()).toEqual({ asking: false, notice: null })
  })

  it('다시 로그인하면 묻지 않고 다시 등록한다', async () => {
    const fake = setup({ answer: 'granted' })
    await fake.store.saved()
    await fake.store.accept()
    await fake.store.signOut()

    await fake.store.start()

    expect(registered(fake)).toHaveLength(2)
    expect(fake.memory.token).toBe(TOKEN)
    expect(fake.store.getState().asking).toBe(false)
  })
})

describe('푸시를 누르면 홈이 열린다', () => {
  function fakeRouter(canDismiss: boolean) {
    const calls: string[] = []
    return {
      calls,
      canDismiss: () => canDismiss,
      dismissAll: () => void calls.push('dismissAll'),
      navigate: (href: '/') => void calls.push(`navigate ${href}`),
    }
  }

  it('홈 탭으로 간다', () => {
    const router = fakeRouter(false)

    openHomeFromPush(router, 'signed-in')

    expect(router.calls).toEqual(['navigate /'])
  })

  it('위에 쌓인 화면(마이페이지 등)이 있으면 걷어 낸다', () => {
    const router = fakeRouter(true)

    openHomeFromPush(router, 'signed-in')

    expect(router.calls).toEqual(['dismissAll', 'navigate /'])
  })

  it('로그인해 있지 않으면 화면을 옮기지 않는다 — 로그인 화면이 그대로다', () => {
    for (const status of ['checking', 'signed-out', 'unreachable'] as const) {
      const router = fakeRouter(true)

      openHomeFromPush(router, status)

      expect(router.calls).toEqual([])
    }
  })
})
