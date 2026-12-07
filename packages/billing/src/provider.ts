import type { SubscriptionStore } from '@rebomi/core'

/** 한 계정의 유료 권한. 결제 서비스가 지금 알고 있는 모습이다. */
export type PaidEntitlement = {
  /** 결제한 곳. */
  store: SubscriptionStore
  /** 스토어의 상품 식별자. */
  productId: string
  /**
   * 권한이 끝나는 시각. 지났을 수도 있다 — 끝난 구독도 결제 서비스는 기억한다. 끝이 없는
   * 권한이면 null이다.
   */
  expiresAt: Date | null
  /** 자동으로 갱신되는가. 사용자가 해지를 예약했거나 환불됐으면 false다. */
  willRenew: boolean
  /** 결제 실패를 스토어가 알린 시각. 없으면 null이다. */
  billingIssueAt: Date | null
  /** 사용자가 구독을 관리하는 주소. 없으면 null이다. */
  managementUrl: string | null
}

/** 결제 서비스에서 읽은 한 계정의 상태. */
export type EntitlementSnapshot = {
  /** 결제 서비스가 이 답을 만든 시각. 답이 뒤바뀌어 도착해도 옛것이 새것을 덮지 않게 한다. */
  asOf: Date
  /** 유료 권한을 가진 적이 없으면 null이다. */
  entitlement: PaidEntitlement | null
}

/**
 * 구독 권한을 한곳에 모아 주는 결제 서비스. 부르는 쪽은 이 인터페이스만 안다 — 실제 서비스
 * (RevenueCat)는 각 앱의 진입점(`server.ts`, `main.ts`)이 조립하고 테스트는 가짜를 끼운다.
 *
 * `userId` 는 우리 계정의 ID다. 결제 서비스의 사용자 ID로 그대로 쓴다.
 * 읽지 못하면 던진다. 던지는 오류의 메시지에 키나 응답 본문을 넣지 않는다 — 부르는 쪽이
 * 로그로 남길 수 있다.
 */
export interface BillingProvider {
  getEntitlement(userId: string): Promise<EntitlementSnapshot>
}
