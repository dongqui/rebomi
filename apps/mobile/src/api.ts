import { createApiClient } from '@rebomi/api-client'
import { Platform } from 'react-native'
import { secureRefreshTokenStorage } from './auth/secure-storage'
import { createSessionStore } from './auth/session-store'
import { createTokenStore } from './auth/token-store'
import { purchases } from './billing/purchases'
import { createPurchasesSession, followSession } from './billing/purchases-session'
import { apiBaseUrl } from './env'
import { pushPermission, pushPlatform, pushToken } from './push/notifications'
import { securePushStorage } from './push/push-storage'
import { createPushStore } from './push/push-store'
import { createShareStore } from './share/share-store'

/** 갱신 토큰은 기기의 보안 저장소에, 액세스 토큰은 메모리에 둔다 (architecture §3). */
export const tokenStore = createTokenStore(secureRefreshTokenStorage)

/** 앱이 서버와 통신하는 유일한 경로. 갱신 토큰은 응답 본문으로 받는다(`session: 'body'`). */
export const api = createApiClient({ baseUrl: apiBaseUrl, tokenStore })

/**
 * 푸시 권한 동의와 기기 등록 (resurfacing.md RES-7). 처음 저장이 공유 메뉴로 들어오고 로그아웃이
 * 등록을 지워야 해서 화면 트리 밖에 둔다.
 */
export const pushStore = createPushStore({
  client: api,
  permission: pushPermission,
  token: pushToken,
  storage: securePushStorage,
  platform: pushPlatform,
})

export const sessionStore = createSessionStore({
  client: api,
  tokens: tokenStore,
  // 등록을 지우려면 로그인해 있어야 한다 — 토큰을 지우기 전에 한다.
  beforeSignOut: pushStore.signOut,
})

/**
 * 앱 내 결제 SDK의 사용자를 로그인한 계정에 맞춘다 (billing.md BILL-4). 로그인하면 계정 ID로
 * 켜고, 로그아웃·계정 삭제·갱신 거부로 세션이 끝나면 SDK의 사용자를 지운다.
 */
export const purchasesSession = createPurchasesSession({
  client: api,
  purchases,
  platform: Platform.OS,
})
followSession(sessionStore, purchasesSession)

/** 공유 메뉴로 들어온 저장. 로그인 화면 위에서도 떠야 해서 화면 트리 밖에 둔다. */
export const shareStore = createShareStore({ client: api })
