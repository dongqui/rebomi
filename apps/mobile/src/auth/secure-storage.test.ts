import { describe, expect, it, vi } from 'vitest'
import { APP_GROUP, REFRESH_TOKEN_KEY } from '../share/ios/constants'

// 네이티브 모듈을 불러오지 않는다. 저장소는 아래의 가짜 키체인으로 돌린다.
vi.mock('expo-secure-store', () => ({ AFTER_FIRST_UNLOCK: 'after-first-unlock' }))
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))

const { createSecureRefreshTokenStorage } = await import('./secure-storage')

type Options = { accessGroup?: string; keychainAccessible?: unknown }

const PRIVATE = 'private'

/**
 * iOS 키체인을 흉내 낸다: 항목은 접근 그룹마다 따로 있고, 접근 그룹 없이 읽거나 지우면 앱이
 * 볼 수 있는 모든 그룹에 닿는다. 접근 그룹 없이 쓰면 앱만 보는 자리에 들어간다.
 */
function fakeKeychain(initial: Record<string, string> = {}, { groupWritable = true } = {}) {
  const items = new Map<string, string>(Object.entries(initial))
  const calls: string[] = []
  const store = {
    async getItemAsync(key: string, options: Options = {}) {
      expect(key).toBe(REFRESH_TOKEN_KEY)
      calls.push(`get:${options.accessGroup ?? '*'}`)
      if (options.accessGroup !== undefined) return items.get(options.accessGroup) ?? null
      return items.get(PRIVATE) ?? [...items.values()][0] ?? null
    },
    async setItemAsync(key: string, value: string, options: Options = {}) {
      expect(key).toBe(REFRESH_TOKEN_KEY)
      expect(options.keychainAccessible).toBe('after-first-unlock')
      calls.push(`set:${options.accessGroup ?? PRIVATE}`)
      if (options.accessGroup !== undefined && !groupWritable) throw new Error('-34018')
      items.set(options.accessGroup ?? PRIVATE, value)
    },
    async deleteItemAsync(key: string, options: Options = {}) {
      expect(key).toBe(REFRESH_TOKEN_KEY)
      calls.push(`delete:${options.accessGroup ?? '*'}`)
      if (options.accessGroup !== undefined) items.delete(options.accessGroup)
      else items.clear()
    },
  }
  return { store, items, calls }
}

describe('보안 저장소 — iOS', () => {
  it('App Group의 접근 그룹에 쓰고 거기서 읽는다', async () => {
    const keychain = fakeKeychain()
    const storage = createSecureRefreshTokenStorage(keychain.store, 'ios')

    await storage.write('refresh-1')
    expect(Object.fromEntries(keychain.items)).toEqual({ [APP_GROUP]: 'refresh-1' })
    expect(await storage.read()).toBe('refresh-1')
  })

  it('저장된 것이 없으면 null이다', async () => {
    const storage = createSecureRefreshTokenStorage(fakeKeychain().store, 'ios')
    expect(await storage.read()).toBeNull()
  })

  it('그룹에 있으면 예전 자리를 보지 않는다', async () => {
    const keychain = fakeKeychain({ [APP_GROUP]: 'grouped' })
    const storage = createSecureRefreshTokenStorage(keychain.store, 'ios')

    expect(await storage.read()).toBe('grouped')
    expect(keychain.calls).toEqual([`get:${APP_GROUP}`])
  })

  it('예전 자리에만 있으면 그룹으로 옮기고 예전 것은 지운다', async () => {
    const keychain = fakeKeychain({ [PRIVATE]: 'legacy' })
    const storage = createSecureRefreshTokenStorage(keychain.store, 'ios')

    expect(await storage.read()).toBe('legacy')
    expect(Object.fromEntries(keychain.items)).toEqual({ [APP_GROUP]: 'legacy' })
    // 다음부터는 그룹에서 바로 읽는다.
    keychain.calls.length = 0
    expect(await storage.read()).toBe('legacy')
    expect(keychain.calls).toEqual([`get:${APP_GROUP}`])
  })

  it('그룹에 쓸 수 없는 빌드에서는 옮기지 않고 예전 것을 그대로 둔다', async () => {
    const keychain = fakeKeychain({ [PRIVATE]: 'legacy' }, { groupWritable: false })
    const storage = createSecureRefreshTokenStorage(keychain.store, 'ios')

    expect(await storage.read()).toBe('legacy')
    expect(Object.fromEntries(keychain.items)).toEqual({ [PRIVATE]: 'legacy' })
    expect(keychain.calls).not.toContain('delete:*')
  })

  it('옮기다가 다시 쓰지 못하면 예전 자리에 되돌려 놓는다', async () => {
    const keychain = fakeKeychain({ [PRIVATE]: 'legacy' })
    const set = keychain.store.setItemAsync
    let groupedWrites = 0
    keychain.store.setItemAsync = async (key, value, options = {}) => {
      // 그룹에 쓰는 두 번째 시도(지운 뒤)만 실패한다.
      if (options.accessGroup !== undefined && ++groupedWrites === 2) throw new Error('fail')
      await set(key, value, options)
    }
    const storage = createSecureRefreshTokenStorage(keychain.store, 'ios')

    expect(await storage.read()).toBe('legacy')
    expect(Object.fromEntries(keychain.items)).toEqual({ [PRIVATE]: 'legacy' })
  })

  it('그룹에 쓸 수 없는 빌드에서도 로그인은 저장된다', async () => {
    const keychain = fakeKeychain({}, { groupWritable: false })
    const storage = createSecureRefreshTokenStorage(keychain.store, 'ios')

    await storage.write('refresh-1')
    expect(Object.fromEntries(keychain.items)).toEqual({ [PRIVATE]: 'refresh-1' })
    expect(await storage.read()).toBe('refresh-1')
  })

  it('지울 때는 그룹의 것과 예전 자리의 것을 모두 지운다', async () => {
    const keychain = fakeKeychain({ [APP_GROUP]: 'grouped', [PRIVATE]: 'legacy' })
    const storage = createSecureRefreshTokenStorage(keychain.store, 'ios')

    await storage.remove()
    expect(keychain.items.size).toBe(0)
    expect(keychain.calls).toEqual([`delete:${APP_GROUP}`, 'delete:*'])
    expect(await storage.read()).toBeNull()
  })
})

describe('보안 저장소 — Android', () => {
  it('접근 그룹을 주지 않는다', async () => {
    const keychain = fakeKeychain()
    const storage = createSecureRefreshTokenStorage(keychain.store, 'android')

    await storage.write('refresh-1')
    expect(await storage.read()).toBe('refresh-1')
    await storage.remove()
    expect(await storage.read()).toBeNull()
    expect(keychain.calls).toEqual(['set:private', 'get:*', 'delete:*', 'get:*'])
  })
})
