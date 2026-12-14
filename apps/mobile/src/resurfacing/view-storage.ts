import * as SecureStore from 'expo-secure-store'
import type { ViewStorage } from './view-store'

const KEY = 'rebomi.resurfacing-view'

/**
 * "오늘의 재발견"의 고른 보기. 메일 수신 권유(`mail-ask-storage.ts`)와 같은 저장소
 * (`expo-secure-store`)에 둔다 — 값 하나 때문에 네이티브 모듈을 더 들이지 않는다.
 * 계정이 아니라 기기에 남는다: 로그아웃해도 지우지 않는다.
 */
export const secureViewStorage: ViewStorage = {
  read: async () => {
    const raw = await SecureStore.getItemAsync(KEY)
    return raw === 'list' || raw === 'deck' ? raw : null
  },
  write: (view) => SecureStore.setItemAsync(KEY, view),
}
