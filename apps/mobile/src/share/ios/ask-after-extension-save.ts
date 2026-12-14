import { requireOptionalNativeModule } from 'expo'
import { Platform } from 'react-native'
import { pushStore } from '../../api'
import { createExtensionSaveAsk, type ExtensionSavedModule } from './extension-saved'

/**
 * 공유 확장으로 저장한 것이 있으면 푸시 권한을 묻는다. 네이티브 모듈은 `use-extension-config.ts`
 * 와 같은 것(`ExtensionStorage`)이다 — 없는 빌드와 Android에서는 null이라 아무것도 하지 않는다.
 */
export const askAfterExtensionSave = createExtensionSaveAsk({
  os: Platform.OS,
  native: requireOptionalNativeModule<ExtensionSavedModule>('ExtensionStorage'),
  ask: pushStore.saved,
})
