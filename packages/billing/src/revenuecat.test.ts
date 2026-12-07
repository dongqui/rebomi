import { describe, expect, it, vi } from 'vitest'
import { createRevenueCatProvider } from './revenuecat.js'

/*
 * RevenueCat REST API v1 `GET /v1/subscribers/{app_user_id}` 의 응답을 읽는 규칙.
 * 응답의 모양은 공식 문서의 예시를 따랐다 (https://www.revenuecat.com/docs/api-v1, 2026-12-07).
 * 실제 RevenueCat은 부르지 않는다 — fetch를 끼운다.
 */

const USER_ID = '0b8f3f0e-4a3e-4c58-9a0b-0a8f8f1f2d11'

type Json = Record<string, unknown>

const subscription = (over: Json = {}): Json => ({
  auto_resume_date: null,
  billing_issues_detected_at: null,
  expires_date: '2027-01-07T09:00:00Z',
  grace_period_expires_date: null,
  is_sandbox: false,
  original_purchase_date: '2026-12-07T09:00:00Z',
  ownership_type: 'PURCHASED',
  period_type: 'normal',
  purchase_date: '2026-12-07T09:00:00Z',
  refunded_at: null,
  store: 'paddle',
  store_transaction_id: 'txn_test',
  unsubscribe_detected_at: null,
  ...over,
})

const body = (over: {
  entitlements?: Json
  subscriptions?: Json
  managementUrl?: string | null
}) => ({
  request_date: '2026-12-07T09:00:10Z',
  request_date_ms: Date.parse('2026-12-07T09:00:10Z'),
  subscriber: {
    entitlements: over.entitlements ?? {},
    first_seen: '2026-12-01T00:00:00Z',
    management_url: over.managementUrl === undefined ? null : over.managementUrl,
    non_subscriptions: {},
    original_app_user_id: USER_ID,
    subscriptions: over.subscriptions ?? {},
  },
})

const paid = (over: Json = {}) => ({
  paid: {
    expires_date: '2027-01-07T09:00:00Z',
    grace_period_expires_date: null,
    product_identifier: 'monthly',
    purchase_date: '2026-12-07T09:00:00Z',
    ...over,
  },
})

function providerWith(response: unknown, init: ResponseInit = { status: 200 }, options = {}) {
  const fetchSpy = vi.fn<typeof fetch>(() =>
    Promise.resolve(
      new Response(JSON.stringify(response), {
        ...init,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  )
  const provider = createRevenueCatProvider({ apiKey: 'sk_test', fetch: fetchSpy, ...options })
  return { provider, fetchSpy }
}

describe('createRevenueCatProvider — 요청', () => {
  it('계정 ID를 주소에 넣고 비밀 키를 Bearer로 보낸다', async () => {
    const { provider, fetchSpy } = providerWith(body({}))

    await provider.getEntitlement(USER_ID)

    const [url, init] = fetchSpy.mock.calls[0]!
    expect(url).toBe(`https://api.revenuecat.com/v1/subscribers/${USER_ID}`)
    expect(init?.method).toBe('GET')
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer sk_test')
  })

  it('2xx가 아니면 상태 코드만 든 오류를 던진다 — 본문과 키는 싣지 않는다', async () => {
    const { provider } = providerWith(
      { code: 7225, message: 'Invalid API Key sk_test' },
      { status: 401 },
    )

    const failure = await provider.getEntitlement(USER_ID).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toBe('revenuecat responded 401')
  })

  it('모양이 다른 응답은 오류다 — 권한이 없는 것으로 읽지 않는다', async () => {
    const { provider } = providerWith({ unexpected: true })

    await expect(provider.getEntitlement(USER_ID)).rejects.toThrow(
      'revenuecat responded with an unexpected body',
    )
  })
})

describe('createRevenueCatProvider — 권한 읽기', () => {
  it('권한이 없는 계정은 null이고, 답한 시각은 RevenueCat의 것이다', async () => {
    const { provider } = providerWith(body({}))

    expect(await provider.getEntitlement(USER_ID)).toEqual({
      asOf: new Date('2026-12-07T09:00:10Z'),
      entitlement: null,
    })
  })

  it('자동 갱신 중인 Paddle 구독', async () => {
    const { provider } = providerWith(
      body({
        entitlements: paid(),
        subscriptions: { monthly: subscription() },
        managementUrl: 'https://customer-portal.paddle.com/cpl_test',
      }),
    )

    expect((await provider.getEntitlement(USER_ID)).entitlement).toEqual({
      store: 'paddle',
      productId: 'monthly',
      expiresAt: new Date('2027-01-07T09:00:00Z'),
      willRenew: true,
      billingIssueAt: null,
      managementUrl: 'https://customer-portal.paddle.com/cpl_test',
    })
  })

  it('스토어 이름을 우리 것으로 옮긴다 — 모르는 곳은 other', async () => {
    const stores = [
      ['app_store', 'app_store'],
      ['mac_app_store', 'app_store'],
      ['play_store', 'play_store'],
      ['paddle', 'paddle'],
      ['stripe', 'other'],
      ['promotional', 'other'],
    ] as const
    for (const [given, expected] of stores) {
      const { provider } = providerWith(
        body({ entitlements: paid(), subscriptions: { monthly: subscription({ store: given }) } }),
      )
      expect((await provider.getEntitlement(USER_ID)).entitlement?.store).toBe(expected)
    }
  })

  it('해지를 예약한 구독은 갱신되지 않는다 — 끝나는 시각은 그대로다', async () => {
    const { provider } = providerWith(
      body({
        entitlements: paid(),
        subscriptions: {
          monthly: subscription({ unsubscribe_detected_at: '2026-12-10T00:00:00Z' }),
        },
      }),
    )

    const { entitlement } = await provider.getEntitlement(USER_ID)
    expect(entitlement?.willRenew).toBe(false)
    expect(entitlement?.expiresAt).toEqual(new Date('2027-01-07T09:00:00Z'))
  })

  it('환불된 구독은 갱신되지 않고, 끝나는 시각은 RevenueCat이 준 그대로다', async () => {
    const { provider } = providerWith(
      body({
        entitlements: paid({ expires_date: '2026-12-08T00:00:00Z' }),
        subscriptions: {
          monthly: subscription({
            expires_date: '2026-12-08T00:00:00Z',
            refunded_at: '2026-12-08T00:00:00Z',
          }),
        },
      }),
    )

    const { entitlement } = await provider.getEntitlement(USER_ID)
    expect(entitlement?.willRenew).toBe(false)
    expect(entitlement?.expiresAt).toEqual(new Date('2026-12-08T00:00:00Z'))
  })

  it('결제 실패를 알린 시각을 싣는다. 유예 기간의 끝은 권한의 끝에 더하지 않는다', async () => {
    const { provider } = providerWith(
      body({
        entitlements: paid({ grace_period_expires_date: '2027-01-23T09:00:00Z' }),
        subscriptions: {
          monthly: subscription({
            billing_issues_detected_at: '2027-01-07T09:00:00Z',
            grace_period_expires_date: '2027-01-23T09:00:00Z',
          }),
        },
      }),
    )

    const { entitlement } = await provider.getEntitlement(USER_ID)
    expect(entitlement?.billingIssueAt).toEqual(new Date('2027-01-07T09:00:00Z'))
    expect(entitlement?.expiresAt).toEqual(new Date('2027-01-07T09:00:00Z'))
  })

  it('끝이 없는 권한은 expiresAt 이 null이고 갱신되지 않는다', async () => {
    const { provider } = providerWith(body({ entitlements: paid({ expires_date: null }) }))

    expect((await provider.getEntitlement(USER_ID)).entitlement).toMatchObject({
      store: 'other',
      expiresAt: null,
      willRenew: false,
    })
  })

  it('다른 이름의 권한은 유료가 아니다. 권한의 이름은 설정으로 바꾼다', async () => {
    const response = body({
      entitlements: { pro: paid().paid },
      subscriptions: { monthly: subscription() },
    })

    expect((await providerWith(response).provider.getEntitlement(USER_ID)).entitlement).toBeNull()
    expect(
      (
        await providerWith(
          response,
          { status: 200 },
          { entitlementId: 'pro' },
        ).provider.getEntitlement(USER_ID)
      ).entitlement,
    ).not.toBeNull()
  })

  it('샌드박스 결제로 얻은 권한은 기본으로 보지 않는다. 켜면 본다', async () => {
    const response = body({
      entitlements: paid(),
      subscriptions: { monthly: subscription({ is_sandbox: true }) },
    })

    expect((await providerWith(response).provider.getEntitlement(USER_ID)).entitlement).toBeNull()
    expect(
      (
        await providerWith(
          response,
          { status: 200 },
          { allowSandbox: true },
        ).provider.getEntitlement(USER_ID)
      ).entitlement?.store,
    ).toBe('paddle')
  })

  it('계정이 없어 RevenueCat이 새로 만들어 답해도(201) 권한 없는 답으로 읽는다', async () => {
    const { provider } = providerWith(body({}), { status: 201 })

    expect((await provider.getEntitlement(USER_ID)).entitlement).toBeNull()
  })
})
