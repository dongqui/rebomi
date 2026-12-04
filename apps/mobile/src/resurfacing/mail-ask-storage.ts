import * as SecureStore from 'expo-secure-store'
import type { MailAskStorage } from './mail-ask-store'

const KEY = 'rebomi.resurfacing-mail-ask'

/**
 * 메일 수신 권유에 답했다는 표시. 비밀은 아니지만 앱에 다른 저장소가 없어 갱신 토큰과 같은
 * 저장소(`expo-secure-store`)에 둔다 — 표시 하나 때문에 네이티브 모듈을 더 들이지 않는다.
 * 계정이 아니라 기기에 남는다: 로그아웃해도 지우지 않는다.
 */
export const secureMailAskStorage: MailAskStorage = {
  read: async () => (await SecureStore.getItemAsync(KEY)) !== null,
  write: () => SecureStore.setItemAsync(KEY, 'done'),
}
