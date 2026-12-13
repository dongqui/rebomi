import { describe, expect, it } from 'vitest'
import {
  ACCOUNT_NAME_MAX_LENGTH,
  accountSchema,
  dataExportSchema,
  deleteAccountRequestSchema,
  planStatusSchema,
  updateAccountNameRequestSchema,
} from './account.js'

const account = {
  id: '0b8f3f0e-4a3e-4c58-9a0b-0a8f8f1f2d11',
  email: 'me@example.com',
  name: null,
  plan: 'read_only',
  locale: null,
  loginProviders: ['google'],
}

describe('accountSchema', () => {
  it('이름이 없는 계정을 받는다', () => {
    expect(accountSchema.parse(account)).toEqual(account)
  })

  it('요금제 이름은 체험·유료·읽기 전용뿐이다', () => {
    for (const plan of ['read_only', 'trial', 'paid']) {
      expect(accountSchema.safeParse({ ...account, plan }).success).toBe(true)
    }
    expect(accountSchema.safeParse({ ...account, plan: 'pro' }).success).toBe(false)
    expect(accountSchema.safeParse({ ...account, plan: 'free' }).success).toBe(false)
  })

  it('로그인 수단은 Google·Apple의 목록이고 순서를 그대로 둔다', () => {
    for (const loginProviders of [['google'], ['apple'], ['apple', 'google'], []]) {
      expect(accountSchema.parse({ ...account, loginProviders }).loginProviders).toEqual(
        loginProviders,
      )
    }
    expect(accountSchema.safeParse({ ...account, loginProviders: ['kakao'] }).success).toBe(false)
    expect(accountSchema.safeParse({ ...account, loginProviders: 'google' }).success).toBe(false)
  })

  it('로그인 수단은 빠질 수 없다', () => {
    const without: Record<string, unknown> = { ...account }
    delete without.loginProviders
    expect(accountSchema.safeParse(without).success).toBe(false)
  })

  it('로그인 수단에는 이름만 있다 — 제공자가 준 식별자를 실은 항목은 거부한다', () => {
    const withSubject = { ...account, loginProviders: [{ provider: 'google', subject: '1234' }] }
    expect(accountSchema.safeParse(withSubject).success).toBe(false)
  })

  it('name 은 빠질 수 없다', () => {
    const without: Record<string, unknown> = { ...account }
    delete without.name
    expect(accountSchema.safeParse(without).success).toBe(false)
  })
})

describe('updateAccountNameRequestSchema', () => {
  it('앞뒤 공백을 뗀다', () => {
    expect(updateAccountNameRequestSchema.parse({ name: '  동진  ' })).toEqual({ name: '동진' })
  })

  it('빈 이름과 공백뿐인 이름은 too_small 로 거부한다', () => {
    for (const name of ['', '   ']) {
      const result = updateAccountNameRequestSchema.safeParse({ name })
      expect(result.success).toBe(false)
      expect(result.error?.issues[0]?.code).toBe('too_small')
    }
  })

  it('50자까지 받고 51자는 too_big 으로 거부한다', () => {
    const max = '가'.repeat(ACCOUNT_NAME_MAX_LENGTH)
    expect(updateAccountNameRequestSchema.safeParse({ name: max }).success).toBe(true)

    const result = updateAccountNameRequestSchema.safeParse({ name: `${max}가` })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.code).toBe('too_big')
  })

  it('길이는 공백을 뗀 뒤에 잰다', () => {
    const name = ` ${'a'.repeat(ACCOUNT_NAME_MAX_LENGTH)} `
    expect(updateAccountNameRequestSchema.safeParse({ name }).success).toBe(true)
  })
})

describe('planStatusSchema', () => {
  const trial = {
    plan: 'trial',
    trial: { endsAt: '2026-12-15T09:00:00.000Z', daysLeft: 12 },
    ai: { used: 12, limit: null, resetsAt: null },
    subscription: null,
  }
  const subscription = {
    store: 'paddle',
    status: 'active',
    expiresAt: '2027-01-07T09:00:00.000Z',
    willRenew: true,
    billingIssue: false,
    managementUrl: 'https://customer-portal.paddle.com/cpl_test',
  }

  it('체험·유료·읽기 전용의 모양을 받는다', () => {
    expect(planStatusSchema.parse(trial)).toEqual(trial)
    const paid = {
      plan: 'paid',
      trial: null,
      ai: { used: 0, limit: 1000, resetsAt: '2027-01-01T00:00:00.000Z' },
      subscription,
    }
    expect(planStatusSchema.parse(paid)).toEqual(paid)
    const readOnly = { plan: 'read_only', trial: null, ai: null, subscription: null }
    expect(planStatusSchema.parse(readOnly)).toEqual(readOnly)
  })

  it('없어진 요금제 이름 free 는 거부한다', () => {
    expect(planStatusSchema.safeParse({ plan: 'free', trial: null, ai: null }).success).toBe(false)
  })

  it('한도가 없으면 limit 이 null이다. 0과 빠진 limit 은 거부한다', () => {
    expect(planStatusSchema.parse(trial).ai).toEqual({ used: 12, limit: null, resetsAt: null })
    expect(planStatusSchema.safeParse({ ...trial, ai: { ...trial.ai, limit: 0 } }).success).toBe(
      false,
    )
    expect(planStatusSchema.safeParse({ ...trial, ai: { used: 1, resetsAt: null } }).success).toBe(
      false,
    )
  })

  it('구독 필드가 없는 응답(이전 서버)은 구독이 없는 것으로 읽는다', () => {
    expect(planStatusSchema.parse({ plan: 'read_only', trial: null, ai: null })).toEqual({
      plan: 'read_only',
      trial: null,
      ai: null,
      subscription: null,
    })
  })

  it('끝난 구독과 끝이 없는 권한, 관리 주소가 없는 구독을 받는다', () => {
    const base = { plan: 'read_only', trial: null, ai: null }
    for (const variant of [
      { ...subscription, status: 'expired', willRenew: false },
      { ...subscription, store: 'other', expiresAt: null, willRenew: false },
      { ...subscription, store: 'app_store', managementUrl: null },
      { ...subscription, store: 'play_store', billingIssue: true },
    ]) {
      expect(planStatusSchema.safeParse({ ...base, subscription: variant }).success).toBe(true)
    }
  })

  it('모르는 스토어와 상태는 거부한다', () => {
    const base = { plan: 'paid', trial: null, ai: null }
    expect(
      planStatusSchema.safeParse({ ...base, subscription: { ...subscription, store: 'stripe' } })
        .success,
    ).toBe(false)
    expect(
      planStatusSchema.safeParse({ ...base, subscription: { ...subscription, status: 'paused' } })
        .success,
    ).toBe(false)
  })

  it('남은 날 0과 음수 처리 수는 거부한다', () => {
    expect(
      planStatusSchema.safeParse({ ...trial, trial: { ...trial.trial, daysLeft: 0 } }).success,
    ).toBe(false)
    expect(planStatusSchema.safeParse({ ...trial, ai: { ...trial.ai, used: -1 } }).success).toBe(
      false,
    )
  })

  it('trial 과 ai 는 빠질 수 없다', () => {
    expect(planStatusSchema.safeParse({ plan: 'read_only' }).success).toBe(false)
  })
})

describe('dataExportSchema', () => {
  const item = {
    url: 'https://example.com/a',
    title: null,
    savedAt: '2026-12-01T09:00:00.000Z',
    note: null,
    summary: null,
    summaryPoints: [],
  }
  const file = {
    format: 'rebomi-export',
    version: 1,
    exportedAt: '2026-12-03T00:00:00.000Z',
    contents: [
      item,
      { ...item, title: '제목', note: '메모', summary: '요약', summaryPoints: ['a'] },
    ],
  }

  it('내보낸 파일의 모양을 받는다. 콘텐츠가 없어도 된다', () => {
    expect(dataExportSchema.parse(file)).toEqual(file)
    expect(dataExportSchema.parse({ ...file, contents: [] }).contents).toEqual([])
  })

  it('다른 형식·버전과 저장일이 없는 항목은 거부한다', () => {
    expect(dataExportSchema.safeParse({ ...file, format: 'other' }).success).toBe(false)
    expect(dataExportSchema.safeParse({ ...file, version: 2 }).success).toBe(false)
    const noDate = { ...item, savedAt: undefined }
    expect(dataExportSchema.safeParse({ ...file, contents: [noDate] }).success).toBe(false)
  })
})

describe('deleteAccountRequestSchema', () => {
  it('확인으로 입력한 이메일을 받고 앞뒤 공백을 뗀다', () => {
    expect(deleteAccountRequestSchema.parse({ email: ' me@example.com ' })).toEqual({
      email: 'me@example.com',
    })
  })

  it.each([{}, { email: '' }, { email: '   ' }, { email: 1 }])('%j 는 거부한다', (request) => {
    expect(deleteAccountRequestSchema.safeParse(request).success).toBe(false)
  })
})
