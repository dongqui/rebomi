import { NativeModules, Platform } from 'react-native'
import Purchases, { PURCHASES_ERROR_CODE, type PurchasesPackage } from 'react-native-purchases'
import { outcomeOfPurchaseError } from './plan-store'
import type { PurchasesAdapter } from './purchases-session'

/**
 * 기기(RevenueCat SDK, `react-native-purchases`)와 닿는 곳. 판단은 `purchases-session.ts` 와
 * `plan-store.ts` 가 한다.
 *
 * SDK는 네이티브 모듈이 없는 곳(Expo Go, 웹)에서 스스로 흉내 모드로 바뀌어 가짜 구매를
 * 성공시킨다. 그 구매는 서버가 읽을 수 없으므로 쓰지 않는다 — 네이티브 모듈이 있을 때만 SDK를
 * 부르고, 없으면 화면이 준비 중이라고 안내한다. 네이티브 모듈을 찾는 자리는 SDK와 같다
 * (`NativeModules.RNPurchases`).
 */
const supported =
  (Platform.OS === 'ios' || Platform.OS === 'android') &&
  (NativeModules as Record<string, unknown>).RNPurchases != null

/** 한 달을 뜻하는 구독 기간 (ISO 8601). */
const ONE_MONTH = 'P1M'

/** 화면에 가격을 보인 월 구독. 산 것과 보인 것이 같아야 해서 쥐고 있는다. */
let monthly: PurchasesPackage | null = null

export const purchases: PurchasesAdapter = {
  supported,
  configure: async (apiKey, appUserId) => {
    Purchases.configure({ apiKey, appUserID: appUserId })
  },
  logIn: async (appUserId) => {
    monthly = null
    await Purchases.logIn(appUserId)
  },
  logOut: async () => {
    monthly = null
    await Purchases.logOut()
  },
  monthlyPrice: async () => {
    monthly = null
    const offerings = await Purchases.getOfferings()
    // 지금 내놓은 묶음(current offering)의 월 구독 패키지. 기간이 한 달이 아니면 화면의 "월"과
    // 어긋나므로 팔지 않는다.
    const found = offerings.current?.monthly ?? null
    if (found === null || found.product.subscriptionPeriod !== ONE_MONTH) return null
    const price = found.product.priceString.trim()
    if (price === '') return null
    monthly = found
    return price
  },
  purchaseMonthly: async () => {
    if (monthly === null) throw new Error('가격을 읽은 상품이 없습니다')
    try {
      await Purchases.purchasePackage(monthly)
      return 'purchased'
    } catch (error) {
      const outcome = outcomeOfPurchaseError(error, {
        cancelled: PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR,
        pending: PURCHASES_ERROR_CODE.PAYMENT_PENDING_ERROR,
        owned: PURCHASES_ERROR_CODE.PRODUCT_ALREADY_PURCHASED_ERROR,
      })
      if (outcome === null) throw error
      return outcome
    }
  },
  restore: async () => {
    await Purchases.restorePurchases()
  },
  entitled: async (entitlementId) => {
    const info = await Purchases.getCustomerInfo()
    return info.entitlements.active[entitlementId] !== undefined
  },
}
