import { APP_GROUP, EXTENSION_DEFAULTS_KEYS } from './constants'

/**
 * App Group의 `UserDefaults` 에 쓰는 네이티브 모듈 가운데 여기서 쓰는 것
 * (`@bacons/apple-targets` 의 `ExtensionStorage`, iOS만).
 */
export type ExtensionStorageModule = {
  setString(key: string, value: string, suite: string): void
}

/** 공유 확장이 읽을 설정. */
export type ExtensionConfig = {
  apiBaseUrl: string
  /** 앱이 지금 쓰는 화면 언어. */
  locale: 'ko' | 'en'
}

/**
 * 공유 확장(`targets/share/`)이 읽을 것을 App Group에 적어 둔다 (capture.md CAP-3).
 *
 * 확장은 메인 앱과 다른 프로세스라 앱의 환경변수와 화면 언어를 모른다 — 앱이 뜰 때와 언어가
 * 바뀔 때 적어 준다. 갱신 토큰은 여기 두지 않는다(키체인에 있다, `auth/secure-storage.ts`).
 *
 * iOS가 아니거나 네이티브 모듈이 없는 빌드(예전 개발 빌드)에서는 아무것도 하지 않는다.
 * 적지 못해도 앱은 그대로 돈다 — 그때 확장은 로그인이 필요하다고 알린다. 던지지 않는다.
 */
export function createExtensionConfigWriter({
  os,
  native,
}: {
  os: string
  native: ExtensionStorageModule | null
}): (config: ExtensionConfig) => void {
  return (config) => {
    if (os !== 'ios' || native === null) return
    try {
      native.setString(EXTENSION_DEFAULTS_KEYS.apiBaseUrl, config.apiBaseUrl, APP_GROUP)
      native.setString(EXTENSION_DEFAULTS_KEYS.locale, config.locale, APP_GROUP)
    } catch {
      // 설정을 적지 못한 것으로 앱을 멈추지 않는다.
    }
  }
}
