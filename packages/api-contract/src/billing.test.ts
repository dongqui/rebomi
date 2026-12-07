import { describe, expect, it } from 'vitest'
import { PADDLE_APP_USER_ID_KEY, billingConfigJsonSchema, billingConfigSchema } from './billing.js'

const config = {
  enabled: true,
  monthlyPriceLabel: '월 6,900원',
  paddle: { environment: 'sandbox', clientToken: 'test_token', priceId: 'pri_test' },
  revenueCat: { entitlementId: 'paid', iosApiKey: 'ios_public', androidApiKey: null },
}

describe('billingConfigSchema', () => {
  it('결제가 준비된 설정을 받는다', () => {
    expect(billingConfigSchema.parse(config)).toEqual(config)
  })

  it('결제가 꺼진 서버의 설정을 받는다 — 가격과 Paddle 값이 없다', () => {
    const off = {
      enabled: false,
      monthlyPriceLabel: null,
      paddle: null,
      revenueCat: { entitlementId: 'paid', iosApiKey: null, androidApiKey: null },
    }
    expect(billingConfigSchema.parse(off)).toEqual(off)
  })

  it('Paddle 환경은 sandbox 와 production 뿐이다', () => {
    expect(
      billingConfigSchema.safeParse({
        ...config,
        paddle: { ...config.paddle, environment: 'live' },
      }).success,
    ).toBe(false)
  })

  it('응답 스키마는 계약에 없는 필드를 내보내지 않는다', () => {
    expect(billingConfigJsonSchema).toMatchObject({ type: 'object', additionalProperties: false })
  })
})

describe('PADDLE_APP_USER_ID_KEY', () => {
  it('RevenueCat의 Paddle 설정에 넣는 이름과 같아야 한다 (docs/workflow/billing-setup.md)', () => {
    expect(PADDLE_APP_USER_ID_KEY).toBe('rebomi_user_id')
  })
})
