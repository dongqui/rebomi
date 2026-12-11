import type { BillingConfig, PlanStatus } from '@rebomi/api-contract'
import type { PurchaseOutcome, PurchasesAdapter } from '../billing/purchases-session'

/** 테스트용: 기기의 앱 내 결제(RevenueCat SDK) 자리의 가짜. 무엇을 불렀는지 테스트가 본다. */
export type FakePurchases = PurchasesAdapter & {
  /** 부른 순서대로: `configure <키> <사용자>`, `logIn <사용자>`, `logOut`, `price`, `purchase`, `restore`. */
  calls: string[]
  /** SDK가 지금 누구의 것인가. 켜지 않았으면 undefined, 이름 없는 사용자면 null. */
  user: string | null | undefined
  /** 스토어가 주는 월 구독의 가격. null이면 상품이 없다. */
  price: string | null
  /** true면 상품을 읽다가 던진다. */
  priceBroken: boolean
  /** 구매를 누르면 일어날 일. `'error'` 는 던진다. */
  outcome: PurchaseOutcome | 'error'
  /** SDK가 아는 지금 사용자의 권한. 구매·복원이 성공하면 true가 된다. */
  active: boolean
  /** 복원하면 권한이 생기는가. `'error'` 는 던진다. */
  restorable: boolean | 'error'
  /** true면 `logIn` 이 던진다. */
  logInBroken: boolean
}

export function fakePurchases(patch: Partial<FakePurchases> = {}): FakePurchases {
  const fake: FakePurchases = {
    supported: true,
    calls: [],
    user: undefined,
    price: '₩6,900',
    priceBroken: false,
    outcome: 'purchased',
    active: false,
    restorable: false,
    logInBroken: false,
    configure: async (apiKey, appUserId) => {
      fake.calls.push(`configure ${apiKey} ${appUserId}`)
      fake.user = appUserId
    },
    logIn: async (appUserId) => {
      fake.calls.push(`logIn ${appUserId}`)
      if (fake.logInBroken) throw new Error('logIn failed')
      fake.user = appUserId
    },
    logOut: async () => {
      fake.calls.push('logOut')
      if (fake.user === null) throw new Error('이름 없는 사용자는 로그아웃할 수 없다')
      fake.user = null
    },
    monthlyPrice: async () => {
      fake.calls.push('price')
      if (fake.priceBroken) throw new Error('offerings failed')
      return fake.price
    },
    purchaseMonthly: async () => {
      fake.calls.push('purchase')
      if (fake.outcome === 'error') throw new Error('store problem')
      if (fake.outcome === 'purchased') fake.active = true
      return fake.outcome
    },
    restore: async () => {
      fake.calls.push('restore')
      if (fake.restorable === 'error') throw new Error('restore failed')
      if (fake.restorable) fake.active = true
    },
    entitled: async () => fake.active,
    ...patch,
  }
  return fake
}

export const USER_ID = '2f1c1c5e-6f0b-4c0e-9d57-0b5a1b1f8a11'

export const billingConfig = (patch: Partial<BillingConfig> = {}): BillingConfig => ({
  enabled: true,
  monthlyPriceLabel: '월 6,900원',
  paddle: null,
  revenueCat: { entitlementId: 'paid', iosApiKey: 'appl_key', androidApiKey: 'goog_key' },
  ...patch,
})

/** 체험: 한도가 없다 — 처리 수는 세지만 `limit` 과 `resetsAt` 이 null이다 (architecture §7). */
export const trialPlan: PlanStatus = {
  plan: 'trial',
  trial: { endsAt: '2026-12-16T00:00:00.000Z', daysLeft: 9 },
  ai: { used: 42, limit: null, resetsAt: null },
  subscription: null,
}

/** 읽기 전용: 체험이나 구독이 끝나고 결제하지 않은 계정. AI 처리가 없다. */
export const readOnlyPlan: PlanStatus = {
  plan: 'read_only',
  trial: null,
  ai: null,
  subscription: null,
}

export const paidPlan: PlanStatus = {
  plan: 'paid',
  trial: null,
  ai: { used: 412, limit: 1000, resetsAt: '2027-01-01T00:00:00.000Z' },
  subscription: {
    store: 'play_store',
    status: 'active',
    expiresAt: '2027-01-04T12:00:00.000Z',
    willRenew: true,
    billingIssue: false,
    managementUrl: null,
  },
}
