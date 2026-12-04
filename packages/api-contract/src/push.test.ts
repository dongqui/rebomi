import { describe, expect, it } from 'vitest'
import {
  PUSH_TOKEN_MAX_LENGTH,
  registerPushDeviceRequestSchema,
  removePushDeviceRequestSchema,
} from './push.js'

const TOKEN = 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]'

describe('registerPushDeviceRequestSchema', () => {
  it('Expo 푸시 토큰과 기기 종류를 받는다', () => {
    for (const platform of ['ios', 'android']) {
      expect(registerPushDeviceRequestSchema.parse({ token: TOKEN, platform })).toEqual({
        token: TOKEN,
        platform,
      })
    }
  })

  it('새 표기(ExpoPushToken[…])도 받는다', () => {
    const token = 'ExpoPushToken[Ab_c-123]'
    expect(registerPushDeviceRequestSchema.parse({ token, platform: 'ios' }).token).toBe(token)
  })

  it('Expo 토큰의 모양이 아니면 거부한다', () => {
    const bad = [
      '',
      'abc',
      'ExponentPushToken[]',
      'ExponentPushToken[abc',
      'ExponentPushToken[a b]',
      ' ExponentPushToken[abc]',
      'ExponentPushToken[abc]\n',
      'fcm:APA91bH-device-token',
      `ExponentPushToken[${'a'.repeat(PUSH_TOKEN_MAX_LENGTH)}]`,
      123,
      null,
    ]
    for (const token of bad) {
      const result = registerPushDeviceRequestSchema.safeParse({ token, platform: 'android' })
      expect(result.success, String(token)).toBe(false)
    }
  })

  it('웹은 푸시 기기가 아니다', () => {
    const web = registerPushDeviceRequestSchema.safeParse({ token: TOKEN, platform: 'web' })
    expect(web.success).toBe(false)
    expect(registerPushDeviceRequestSchema.safeParse({ token: TOKEN }).success).toBe(false)
  })
})

describe('removePushDeviceRequestSchema', () => {
  it('토큰 하나를 받는다', () => {
    expect(removePushDeviceRequestSchema.parse({ token: TOKEN })).toEqual({ token: TOKEN })
  })

  it('Expo 토큰의 모양이 아니면 거부한다', () => {
    expect(removePushDeviceRequestSchema.safeParse({ token: 'nope' }).success).toBe(false)
    expect(removePushDeviceRequestSchema.safeParse({}).success).toBe(false)
  })
})
