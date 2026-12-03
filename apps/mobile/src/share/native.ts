import { requireOptionalNativeModule } from 'expo'
import type { RawShare } from './parse-shared'

type ShareIntentModule = {
  takePending(): RawShare | null
  leave(): void
  addListener(event: 'onShare', listener: (share: RawShare) => void): { remove(): void }
}

/**
 * 공유를 받는 네이티브 모듈 (`modules/share-intent`, Android만). 이 모듈이 없는 빌드(iOS,
 * 예전 개발 빌드)에서는 공유가 들어오지 않을 뿐 앱은 그대로 돈다.
 */
const native = requireOptionalNativeModule<ShareIntentModule>('RebomiShareIntent')

/** 앱을 띄운 공유를 한 번 꺼낸다. 없으면 null. */
export const takePendingShare = (): RawShare | null => native?.takePending() ?? null

/** 앱이 떠 있는 동안 들어오는 공유를 듣는다. 돌려준 함수로 그만 듣는다. */
export function onShare(listener: (share: RawShare) => void): () => void {
  const subscription = native?.addListener('onShare', listener)
  return () => subscription?.remove()
}

/** 앱을 뒤로 보내 공유를 시작한 앱으로 돌아간다. */
export const leaveToCaller = (): void => native?.leave()
