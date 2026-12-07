/**
 * 구독을 결제한 곳 (billing.md BILL-4). 웹은 Paddle, 앱은 App Store와 Google Play다.
 * `other` 는 그 밖에서 온 권한(프로모션으로 준 것 등)이다. 같은 목록이 DB 스키마에 있다.
 */
export const SUBSCRIPTION_STORES = ['app_store', 'play_store', 'paddle', 'other'] as const
export type SubscriptionStore = (typeof SUBSCRIPTION_STORES)[number]

/**
 * 유료 권한이 그 시각에 유효한가. 끝나는 시각이 없으면(null) 끝이 없는 권한이다.
 * 끝나는 바로 그 시각부터 유효하지 않다.
 */
export function entitlementActiveAt(expiresAt: Date | null, now: Date): boolean {
  return expiresAt === null || now.getTime() < expiresAt.getTime()
}

/** 처리한 결제 웹훅의 `id` 를 기억해 두는 기간. RevenueCat의 재시도는 80분 남짓 안에 끝난다. */
export const BILLING_WEBHOOK_EVENT_RETENTION_DAYS = 90
