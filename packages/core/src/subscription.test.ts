import { describe, expect, it } from 'vitest'
import { SUBSCRIPTION_STORES, entitlementActiveAt } from './index.js'

describe('entitlementActiveAt', () => {
  const expiresAt = new Date('2027-01-07T09:00:00Z')

  it('끝나는 시각 전까지 유효하다', () => {
    expect(entitlementActiveAt(expiresAt, new Date('2027-01-07T08:59:59.999Z'))).toBe(true)
  })

  it('끝나는 바로 그 시각부터 유효하지 않다', () => {
    expect(entitlementActiveAt(expiresAt, expiresAt)).toBe(false)
    expect(entitlementActiveAt(expiresAt, new Date('2027-02-01T00:00:00Z'))).toBe(false)
  })

  it('끝나는 시각이 없으면 언제나 유효하다', () => {
    expect(entitlementActiveAt(null, new Date('2099-01-01T00:00:00Z'))).toBe(true)
  })
})

describe('SUBSCRIPTION_STORES', () => {
  it('우리가 파는 세 곳과 그 밖이다', () => {
    expect(SUBSCRIPTION_STORES).toEqual(['app_store', 'play_store', 'paddle', 'other'])
  })
})
