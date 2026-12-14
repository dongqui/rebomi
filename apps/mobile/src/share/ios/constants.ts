/**
 * 메인 앱과 iOS 공유 확장(`targets/share/`, Swift)이 함께 쓰는 이름들 (capture.md CAP-3·CAP-11).
 *
 * 확장은 React Native 없이 도는 별도 프로세스라 이 파일을 불러오지 못한다 — 같은 글자를
 * `targets/share/ShareConstants.swift` 에 한 번 더 적는다. 한쪽만 바뀌면
 * `swift-literals.test.ts` 가 실패한다.
 */

/** App Group. `app.json` 의 `ios.entitlements` 에도 같은 값이 있다. 키체인 접근 그룹으로도 쓴다. */
export const APP_GROUP = 'group.app.rebomi'

/** 갱신 토큰을 두는 보안 저장소의 키 (architecture §3). */
export const REFRESH_TOKEN_KEY = 'rebomi.refresh-token'

/**
 * `expo-secure-store` 가 iOS 키체인 항목에 붙이는 서비스 이름. `keychainService` 를 주지 않고
 * 인증(Face ID)을 요구하지 않으면 `app:no-auth` 다 — 확장은 이 이름으로 항목을 찾는다.
 */
export const KEYCHAIN_SERVICE = 'app:no-auth'

/** App Group의 `UserDefaults` 에 메인 앱이 적어 두는 것. 확장은 읽기만 한다. */
export const EXTENSION_DEFAULTS_KEYS = {
  apiBaseUrl: 'apiBaseUrl',
  /** `ko` 또는 `en`. */
  locale: 'locale',
} as const

/**
 * 확장이 저장에 성공하면 App Group의 `UserDefaults` 에 남기는 표시. 메인 앱은 열릴 때 이것을 보고
 * 푸시 권한을 묻는다 (resurfacing.md §5 알림) — 확장은 권한 창을 띄우지 못한다.
 */
export const EXTENSION_SAVED_KEY = 'savedByExtension'

/** 확장이 직접 부르는 API 경로. 확장은 `packages/api-client` 를 쓸 수 없다. */
export const EXTENSION_API_PATHS = {
  refresh: '/auth/refresh',
  contents: '/contents',
} as const

/** 확장의 타깃 이름과 Safari에서 페이지를 읽는 스크립트의 파일 이름(확장자 없이). */
export const EXTENSION_PREPROCESSING_FILE = 'RebomiSharePage'
