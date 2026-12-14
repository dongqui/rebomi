import type { SessionStatus } from '../../auth/session-store'
import { APP_GROUP, EXTENSION_SAVED_KEY } from './constants'

/**
 * App Group의 `UserDefaults` 를 읽고 지우는 네이티브 모듈 가운데 여기서 쓰는 것
 * (`@bacons/apple-targets` 의 `ExtensionStorage`, iOS만). `get` 은 없으면 null, 있으면 글자를 준다.
 */
export type ExtensionSavedModule = {
  get(key: string, suite: string): string | null | undefined
  remove(key: string, suite: string): void
}

/**
 * 공유 확장으로 저장한 뒤 앱을 처음 열 때 푸시 권한을 묻는다 (resurfacing.md §5 알림,
 * 2026-12-14 결정). iOS는 저장이 확장 안에서 끝나고 확장은 권한 창을 띄우지 못한다 — 확장이
 * 남긴 표시(`targets/share/ShareSaver.swift` 의 `markSaved`)를 앱이 열릴 때 본다.
 *
 * - 로그인해 있을 때만 본다. 로그인 화면 위에서 묻지 않는다 — 표시는 남겨 두었다가 로그인하면 묻는다.
 * - 표시는 한 번 보면 지운다. 이 기기에서 이미 물었는지는 `ask`(`pushStore.saved`)가 가린다.
 * - iOS가 아니거나 네이티브 모듈이 없는 빌드에서는 아무것도 하지 않는다. 던지지 않는다.
 */
export function createExtensionSaveAsk({
  os,
  native,
  ask,
}: {
  os: string
  native: ExtensionSavedModule | null
  ask: () => Promise<unknown>
}): (status: SessionStatus) => Promise<void> {
  return async (status) => {
    if (os !== 'ios' || native === null || status !== 'signed-in') return
    try {
      if (native.get(EXTENSION_SAVED_KEY, APP_GROUP) == null) return
      native.remove(EXTENSION_SAVED_KEY, APP_GROUP)
      await ask()
    } catch {
      // 표시를 읽지 못한 것으로 앱을 멈추지 않는다.
    }
  }
}
