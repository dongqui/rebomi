import type { PushPlatform } from '@rebomi/api-contract'
import { getLocales } from 'expo-localization'
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'
import { easProjectId } from '../env'
import { stringsFor } from '../strings'
import type { PushPermission, PushPermissionAdapter, PushTokenAdapter } from './push-store'

/** 기기(`expo-notifications`)와 닿는 곳. 판단은 `push-store.ts` 가 한다. */

/** Android의 알림 채널. Expo 푸시는 채널을 정하지 않은 알림을 이 이름의 채널로 보낸다. */
const CHANNEL_ID = 'default'

export const pushPlatform: PushPlatform = Platform.OS === 'ios' ? 'ios' : 'android'

function permissionOf(status: Notifications.NotificationPermissionsStatus): PushPermission {
  // iOS의 임시 허용(조용히 전달)도 받을 수 있는 상태다.
  const provisional = status.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL
  if (status.granted || provisional) return 'granted'
  return status.status === Notifications.PermissionStatus.UNDETERMINED ? 'undetermined' : 'denied'
}

/**
 * Android 13부터는 알림 채널이 하나라도 있어야 시스템 권한 창이 뜬다. 채널의 이름은 기기의
 * 알림 설정에 보인다.
 */
async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: stringsFor(getLocales()[0]?.languageCode).push.channel,
    importance: Notifications.AndroidImportance.DEFAULT,
  })
}

export const pushPermission: PushPermissionAdapter = {
  get: async () => permissionOf(await Notifications.getPermissionsAsync()),
  request: async () => {
    await ensureChannel()
    return permissionOf(await Notifications.requestPermissionsAsync())
  },
}

/**
 * Expo 푸시 토큰. Expo 서버에 묻는 요청이라 오프라인이면 던진다. EAS 프로젝트 ID가 있어야
 * 한다 — 환경변수(`EXPO_PUBLIC_EAS_PROJECT_ID`)가 없으면 앱 설정(`extra.eas.projectId`)에서
 * 찾고, 거기에도 없으면 던진다.
 */
export const pushToken: PushTokenAdapter = {
  get: async () => {
    await ensureChannel()
    const token = await Notifications.getExpoPushTokenAsync(
      easProjectId ? { projectId: easProjectId } : {},
    )
    return token.data
  },
}

/**
 * 사용자가 푸시를 눌러 앱에 들어올 때마다 부른다 — 앱을 띄운 푸시도 한 번 부른다.
 * 돌려주는 함수로 그만 듣는다.
 */
export function onPushOpened(listener: () => void): () => void {
  if (Notifications.getLastNotificationResponse() !== null) {
    Notifications.clearLastNotificationResponse()
    listener()
  }
  const subscription = Notifications.addNotificationResponseReceivedListener(() => listener())
  return () => subscription.remove()
}
