import { describe, expect, it, vi } from 'vitest'
import { createViewStore, type ResurfacingView, type ViewStorage } from './view-store'

type Device = ViewStorage & { saved: ResurfacingView | null; broken: boolean; writes: string[] }

/** 기기의 저장소 자리. 앱을 다시 켜도 남는다. */
function device(saved: ResurfacingView | null = null): Device {
  const storage: Device = {
    saved,
    broken: false,
    writes: [],
    read: async () => {
      if (storage.broken) throw new Error('keystore unavailable')
      return storage.saved
    },
    write: async (view) => {
      if (storage.broken) throw new Error('keystore unavailable')
      storage.writes.push(view)
      storage.saved = view
    },
  }
  return storage
}

/** 앱을 켠다 — 상태가 새로 만들어지고 기기에 남겨 둔 값을 읽는다. */
async function launch(storage: Device) {
  const store = createViewStore({ storage })
  store.start()
  await vi.waitFor(() => {
    if (!store.getState().loaded) throw new Error('아직 읽는 중')
  })
  return store
}

describe('고른 보기 (RES-10, Issue #210)', () => {
  it('읽기 전에는 어느 보기인지 모르고, 고른 적이 없으면 하나씩 보기다', async () => {
    const storage = device()
    const store = createViewStore({ storage })
    expect(store.getState()).toEqual({ view: 'deck', loaded: false })

    store.start()
    store.start()
    await vi.waitFor(() => expect(store.getState()).toEqual({ view: 'deck', loaded: true }))
    expect(storage.writes).toEqual([])
  })

  it('바꾸면 바로 바뀌고 기기에 남는다. 듣는 쪽에 알린다', async () => {
    const storage = device()
    const store = await launch(storage)
    const heard = vi.fn()
    const stop = store.subscribe(heard)

    store.toggle()
    expect(store.getState().view).toBe('list')
    expect(heard).toHaveBeenCalledTimes(1)
    expect(storage.saved).toBe('list')

    store.toggle()
    expect(store.getState().view).toBe('deck')
    expect(storage.saved).toBe('deck')

    // 같은 보기를 또 고르면 아무 일도 없다.
    store.set('deck')
    expect(heard).toHaveBeenCalledTimes(2)
    expect(storage.writes).toEqual(['list', 'deck'])

    stop()
    store.set('list')
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('앱을 다시 열어도 고른 보기가 남아 있다', async () => {
    const storage = device()
    const first = await launch(storage)
    first.set('list')

    const second = await launch(storage)
    expect(second.getState()).toEqual({ view: 'list', loaded: true })

    second.set('deck')
    expect((await launch(storage)).getState().view).toBe('deck')
  })

  it('저장소를 읽지 못하면 하나씩 보기다', async () => {
    const storage = device('list')
    storage.broken = true

    expect((await launch(storage)).getState()).toEqual({ view: 'deck', loaded: true })
  })

  it('남기지 못해도 앱을 켠 동안에는 고른 대로 보인다', async () => {
    const storage = device()
    const store = await launch(storage)
    storage.broken = true

    store.set('list')
    await Promise.resolve()

    expect(store.getState().view).toBe('list')
    expect(storage.saved).toBeNull()
  })

  it('읽는 동안 고른 것을 읽은 값으로 덮지 않는다', async () => {
    const storage = device('deck')
    let answer: (view: ResurfacingView | null) => void = () => {}
    storage.read = () => new Promise((resolve) => (answer = resolve))
    const store = createViewStore({ storage })
    store.start()

    store.set('list')
    answer('deck')
    await Promise.resolve()
    await Promise.resolve()

    expect(store.getState()).toEqual({ view: 'list', loaded: true })
    expect(storage.saved).toBe('list')
  })
})
