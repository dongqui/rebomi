import { describe, expect, it, vi } from 'vitest'
import { APP_GROUP } from './constants'
import { createExtensionSaveAsk } from './extension-saved'

function setup(value: string | null = '1', os = 'ios') {
  let stored = value
  const native = {
    get: vi.fn(() => stored),
    remove: vi.fn(() => {
      stored = null
    }),
  }
  const ask = vi.fn(async () => true)
  return { native, ask, run: createExtensionSaveAsk({ os, native, ask }) }
}

describe('createExtensionSaveAsk', () => {
  it('확장으로 저장한 표시가 있으면 묻고 표시를 지운다', async () => {
    const { native, ask, run } = setup()
    await run('signed-in')
    expect(native.get).toHaveBeenCalledWith('savedByExtension', APP_GROUP)
    expect(native.remove).toHaveBeenCalledWith('savedByExtension', APP_GROUP)
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('표시는 한 번만 쓴다 — 다시 앞으로 돌아와도 또 묻지 않는다', async () => {
    const { ask, run } = setup()
    await run('signed-in')
    await run('signed-in')
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('확장으로 저장한 적이 없으면 묻지 않는다', async () => {
    const { native, ask, run } = setup(null)
    await run('signed-in')
    expect(ask).not.toHaveBeenCalled()
    expect(native.remove).not.toHaveBeenCalled()
  })

  it('로그인해 있지 않으면 표시를 남겨 두고, 로그인한 뒤에 묻는다', async () => {
    const { native, ask, run } = setup()
    await run('signed-out')
    expect(native.get).not.toHaveBeenCalled()
    expect(ask).not.toHaveBeenCalled()
    await run('signed-in')
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('Android에서는 모듈이 있어도 아무것도 하지 않는다', async () => {
    const { native, ask, run } = setup('1', 'android')
    await run('signed-in')
    expect(native.get).not.toHaveBeenCalled()
    expect(ask).not.toHaveBeenCalled()
  })

  it('네이티브 모듈이 없는 빌드에서도 던지지 않는다', async () => {
    const ask = vi.fn(async () => true)
    await createExtensionSaveAsk({ os: 'ios', native: null, ask })('signed-in')
    expect(ask).not.toHaveBeenCalled()
  })

  it('네이티브 모듈이 던져도 앱을 멈추지 않는다', async () => {
    const native = {
      get: vi.fn(() => {
        throw new Error('no app group')
      }),
      remove: vi.fn(),
    }
    const ask = vi.fn(async () => true)
    await expect(
      createExtensionSaveAsk({ os: 'ios', native, ask })('signed-in'),
    ).resolves.toBeUndefined()
    expect(ask).not.toHaveBeenCalled()
  })
})
