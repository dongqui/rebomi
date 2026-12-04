import { z } from 'zod'

/** 푸시를 받는 기기의 종류. 웹과 확장은 푸시를 받지 않는다. */
export const pushPlatformSchema = z.enum(['ios', 'android'])
export type PushPlatform = z.infer<typeof pushPlatformSchema>

/** Expo 푸시 토큰의 최대 길이. 실제 토큰은 40자 남짓이다. */
export const PUSH_TOKEN_MAX_LENGTH = 200

/**
 * Expo 푸시 토큰 (`ExponentPushToken[…]`, 새 표기는 `ExpoPushToken[…]`). 푸시는 Expo 푸시
 * 서비스로 보낸다 (architecture.md §9) — 그 밖의 모양(FCM·APNs 토큰)은 받지 않는다.
 */
export const pushTokenSchema = z
  .string()
  .max(PUSH_TOKEN_MAX_LENGTH)
  .regex(/^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$/)

/**
 * `PUT /push/devices` 요청 — 이 기기를 로그인한 계정의 푸시 수신 기기로 등록한다
 * (resurfacing.md RES-7). 응답은 본문 없는 204다.
 *
 * 같은 토큰을 다시 보내도 한 행이다. 다른 계정이 등록했던 토큰이면 지금 계정의 것이 된다 —
 * 한 기기는 마지막으로 등록한 계정의 푸시만 받는다.
 */
export const registerPushDeviceRequestSchema = z.object({
  token: pushTokenSchema,
  platform: pushPlatformSchema,
})
export type RegisterPushDeviceRequest = z.infer<typeof registerPushDeviceRequestSchema>

/**
 * `POST /push/devices/remove` 요청 — 이 기기의 등록을 지운다 (로그아웃, 알림 권한 회수).
 * 응답은 본문 없는 204이고, 등록이 없었거나 남의 것이어도 같다 — 남의 등록은 지우지 않는다.
 *
 * 토큰은 주소가 아니라 본문으로 보낸다 — 주소는 서버 로그에 남는다.
 */
export const removePushDeviceRequestSchema = z.object({ token: pushTokenSchema })
export type RemovePushDeviceRequest = z.infer<typeof removePushDeviceRequestSchema>
