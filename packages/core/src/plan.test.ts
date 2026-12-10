import { describe, expect, it } from 'vitest'
import {
  AI_LIMITS,
  aiUsagePeriod,
  canWrite,
  nextAiLimitResetAt,
  planAt,
  trialDaysLeft,
  trialEndsAt,
} from './plan.js'

const joined = new Date('2026-12-01T09:00:00Z')
const at = (iso: string) => new Date(iso)

describe('planAt()', () => {
  it('가입한 뒤 14일 동안 체험이다', () => {
    expect(planAt({ trialStartedAt: joined, paidSince: null }, joined)).toBe('trial')
    expect(
      planAt({ trialStartedAt: joined, paidSince: null }, at('2026-12-15T08:59:59.999Z')),
    ).toBe('trial')
  })

  it('체험이 끝나고 결제하지 않았으면 15일째부터 읽기 전용이다', () => {
    expect(planAt({ trialStartedAt: joined, paidSince: null }, at('2026-12-15T09:00:00Z'))).toBe(
      'read_only',
    )
    expect(planAt({ trialStartedAt: joined, paidSince: null }, at('2027-06-01T00:00:00Z'))).toBe(
      'read_only',
    )
  })

  it('구독이 끝나 유료가 아니게 되면 체험이 끝난 계정은 읽기 전용이다', () => {
    const ended = { trialStartedAt: joined, paidSince: null }
    expect(planAt(ended, at('2027-03-01T00:00:00Z'))).toBe('read_only')
  })

  it('유료는 체험 중이든 끝났든 유료다', () => {
    const paid = { trialStartedAt: joined, paidSince: at('2026-12-03T00:00:00Z') }
    expect(planAt(paid, at('2026-12-04T00:00:00Z'))).toBe('paid')
    expect(planAt(paid, at('2027-06-01T00:00:00Z'))).toBe('paid')
  })
})

describe('trialEndsAt() · trialDaysLeft()', () => {
  it('체험은 시작에서 정확히 14일 뒤에 끝난다', () => {
    expect(trialEndsAt(joined).toISOString()).toBe('2026-12-15T09:00:00.000Z')
  })

  it('남은 날은 올림한다', () => {
    expect(trialDaysLeft(joined, joined)).toBe(14)
    expect(trialDaysLeft(joined, at('2026-12-01T09:00:01Z'))).toBe(14)
    expect(trialDaysLeft(joined, at('2026-12-02T09:00:00Z'))).toBe(13)
    expect(trialDaysLeft(joined, at('2026-12-15T08:00:00Z'))).toBe(1)
  })

  it('끝났으면 0이다', () => {
    expect(trialDaysLeft(joined, at('2026-12-15T09:00:00Z'))).toBe(0)
    expect(trialDaysLeft(joined, at('2027-01-01T00:00:00Z'))).toBe(0)
  })
})

describe('aiUsagePeriod()', () => {
  it('체험은 기간 전체가 한 기간이다', () => {
    expect(aiUsagePeriod('trial', at('2026-12-01T00:00:00Z'))).toBe('trial')
    expect(aiUsagePeriod('trial', at('2027-01-05T00:00:00Z'))).toBe('trial')
  })

  it('유료는 UTC 기준의 달이고 달이 바뀌면 기간이 바뀐다', () => {
    expect(aiUsagePeriod('paid', at('2026-12-31T23:59:59Z'))).toBe('2026-12')
    expect(aiUsagePeriod('paid', at('2027-01-01T00:00:00Z'))).toBe('2027-01')
  })

  it('읽기 전용은 세지 않는다', () => {
    expect(aiUsagePeriod('read_only', at('2026-12-01T00:00:00Z'))).toBeNull()
  })
})

describe('AI_LIMITS · canWrite()', () => {
  it('체험은 한도가 없고 유료는 월 1,000개다', () => {
    expect(AI_LIMITS.trial).toBeNull()
    expect(AI_LIMITS.paid).toBe(1000)
  })

  it('읽기 전용만 쓰지 못한다', () => {
    expect(canWrite('trial')).toBe(true)
    expect(canWrite('paid')).toBe(true)
    expect(canWrite('read_only')).toBe(false)
  })
})

describe('nextAiLimitResetAt()', () => {
  it('다음 달 1일 0시(UTC)다', () => {
    expect(nextAiLimitResetAt(at('2026-12-03T10:00:00Z')).toISOString()).toBe(
      '2027-01-01T00:00:00.000Z',
    )
    expect(nextAiLimitResetAt(at('2027-01-31T23:59:59Z')).toISOString()).toBe(
      '2027-02-01T00:00:00.000Z',
    )
  })
})
