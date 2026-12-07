/*
 * 구독 권한의 조회와 동기화. api(결제 직후의 동기화, 웹훅)와 워커(끝난 구독의 주기 확인)가 같은
 * 구현을 쓴다 — 앱끼리는 서로 의존하지 않는다. 서버는 결제 서비스(RevenueCat) 하나만 본다:
 * Paddle·App Store·Google Play의 구매는 RevenueCat이 받아 하나의 권한으로 만든다
 * (architecture.md §7 "구독 상태").
 */
export { type BillingProvider, type EntitlementSnapshot, type PaidEntitlement } from './provider.js'
export {
  DEFAULT_ENTITLEMENT_ID,
  createRevenueCatProvider,
  type RevenueCatProviderOptions,
} from './revenuecat.js'
export { createFakeBillingProvider, type FakeBillingProvider } from './fake.js'
export { syncSubscription, type SyncSubscriptionDeps, type SyncSubscriptionResult } from './sync.js'
