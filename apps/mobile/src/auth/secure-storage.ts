import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'
import { APP_GROUP, REFRESH_TOKEN_KEY } from '../share/ios/constants'
import type { RefreshTokenStorage } from './token-store'

/** `expo-secure-store` 가운데 여기서 쓰는 것. 테스트에서는 가짜다. */
export type SecureStoreLike = {
  getItemAsync(key: string, options?: SecureStore.SecureStoreOptions): Promise<string | null>
  setItemAsync(key: string, value: string, options?: SecureStore.SecureStoreOptions): Promise<void>
  deleteItemAsync(key: string, options?: SecureStore.SecureStoreOptions): Promise<void>
}

/**
 * 기기의 보안 저장소(iOS 키체인, Android Keystore로 암호화한 저장소).
 *
 * `AFTER_FIRST_UNLOCK`: 기기를 한 번 잠금 해제한 뒤에는 화면이 잠겨 있어도 읽힌다 —
 * 공유 확장이나 백그라운드 작업이 세션을 써야 하기 때문이다(iOS에만 적용된다).
 * Android의 자동 백업에서는 expo-secure-store 플러그인이 이 저장소를 뺀다.
 *
 * **iOS에서는 App Group의 키체인 접근 그룹에 둔다** (capture.md CAP-11). 공유 확장
 * (`targets/share/`)이 같은 항목을 읽어 메인 앱의 로그인으로 저장한다 — 확장은 읽기만 한다.
 * Android는 공유를 메인 앱이 받아 접근 그룹이 없다.
 *
 * 접근 그룹이 생기기 전의 빌드가 쓴 항목은 앱만 보는 자리에 있다. 처음 읽을 때 한 번 그룹으로
 * 옮긴다. 접근 그룹을 주지 않은 읽기·지우기는 앱이 볼 수 있는 모든 그룹에 닿으므로(그룹의
 * 항목까지 지워진다), 그룹에 써지는 것을 먼저 확인한 뒤에 지우고 다시 쓴다.
 */
export function createSecureRefreshTokenStorage(
  store: SecureStoreLike,
  os: string,
): RefreshTokenStorage {
  const base: SecureStore.SecureStoreOptions = {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
  }

  if (os !== 'ios') {
    return {
      read: () => store.getItemAsync(REFRESH_TOKEN_KEY, base),
      write: (refreshToken) => store.setItemAsync(REFRESH_TOKEN_KEY, refreshToken, base),
      remove: () => store.deleteItemAsync(REFRESH_TOKEN_KEY, base),
    }
  }

  const grouped: SecureStore.SecureStoreOptions = { ...base, accessGroup: APP_GROUP }

  /** 예전 자리의 항목을 그룹으로 옮긴다. 옮기지 못해도 토큰은 잃지 않는다. */
  async function migrate(refreshToken: string): Promise<void> {
    try {
      // 그룹에 쓸 수 없는 빌드(App Group 권한이 없는 예전 개발 빌드)면 여기서 멈춘다.
      await store.setItemAsync(REFRESH_TOKEN_KEY, refreshToken, grouped)
    } catch {
      return
    }
    try {
      await store.deleteItemAsync(REFRESH_TOKEN_KEY, base)
      await store.setItemAsync(REFRESH_TOKEN_KEY, refreshToken, grouped)
    } catch {
      // 지운 뒤 다시 쓰지 못했다. 예전 자리에라도 남겨 로그아웃되지 않게 한다.
      await store.setItemAsync(REFRESH_TOKEN_KEY, refreshToken, base).catch(() => undefined)
    }
  }

  return {
    async read() {
      const current = await store.getItemAsync(REFRESH_TOKEN_KEY, grouped).catch(() => null)
      if (current !== null) return current

      const legacy = await store.getItemAsync(REFRESH_TOKEN_KEY, base)
      if (legacy !== null) await migrate(legacy)
      return legacy
    },
    async write(refreshToken) {
      try {
        await store.setItemAsync(REFRESH_TOKEN_KEY, refreshToken, grouped)
      } catch {
        // 그룹에 쓸 수 없는 빌드에서도 로그인은 되어야 한다. 공유 확장만 세션을 못 본다.
        await store.setItemAsync(REFRESH_TOKEN_KEY, refreshToken, base)
      }
    },
    async remove() {
      // 그룹의 것과 예전 자리의 것을 모두 지운다 — 하나라도 남으면 로그아웃한 뒤에 되살아난다.
      await store.deleteItemAsync(REFRESH_TOKEN_KEY, grouped).catch(() => undefined)
      await store.deleteItemAsync(REFRESH_TOKEN_KEY, base)
    },
  }
}

export const secureRefreshTokenStorage: RefreshTokenStorage = createSecureRefreshTokenStorage(
  SecureStore,
  Platform.OS,
)
