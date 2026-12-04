import * as SecureStore from 'expo-secure-store'
import type { PushMemory, PushStorage } from './push-store'

const KEY = 'rebomi.push'

const EMPTY: PushMemory = { asked: false, accepted: false, token: null }

function parse(raw: string | null): PushMemory {
  if (raw === null) return EMPTY
  try {
    const value = JSON.parse(raw) as Partial<PushMemory> | null
    return {
      // 읽을 수 없는 값이어도 무언가 남아 있으면 물은 것으로 본다 — 다시 묻는 것보다 낫다.
      asked: true,
      accepted: value?.accepted === true,
      token: typeof value?.token === 'string' ? value.token : null,
    }
  } catch {
    return { ...EMPTY, asked: true }
  }
}

/**
 * 푸시 권한을 물었는지와 등록해 둔 토큰. 메일 수신 권유(`mail-ask-storage.ts`)와 같은 저장소
 * (`expo-secure-store`)에 둔다. 계정이 아니라 기기에 남는다: 로그아웃해도 지우지 않는다.
 */
export const securePushStorage: PushStorage = {
  read: async () => parse(await SecureStore.getItemAsync(KEY)),
  write: ({ accepted, token }) =>
    SecureStore.setItemAsync(KEY, JSON.stringify({ accepted, token })),
}
