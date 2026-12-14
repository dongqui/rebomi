import { requireOptionalNativeModule } from 'expo'
import { useLocales } from 'expo-localization'
import { useEffect } from 'react'
import { Platform } from 'react-native'
import { apiBaseUrl } from '../../env'
import { createExtensionConfigWriter, type ExtensionStorageModule } from './extension-config'

/**
 * `@bacons/apple-targets` 가 싣는 네이티브 모듈. 그 패키지의 JS(`ExtensionStorage` 클래스)는
 * 쓰지 않고 모듈을 직접 찾는다 — 없는 빌드와 Android에서 null이 되는 것이 분명해서다
 * (`share/native.ts` 와 같은 방식).
 */
const writeExtensionConfig = createExtensionConfigWriter({
  os: Platform.OS,
  native: requireOptionalNativeModule<ExtensionStorageModule>('ExtensionStorage'),
})

/** 앱이 뜰 때와 기기 언어가 바뀔 때 공유 확장이 읽을 설정을 적는다. 문구의 언어는 `useStrings` 와 같다. */
export function useExtensionConfig(): void {
  const languageCode = useLocales()[0]?.languageCode
  useEffect(() => {
    writeExtensionConfig({ apiBaseUrl, locale: languageCode === 'ko' ? 'ko' : 'en' })
  }, [languageCode])
}
