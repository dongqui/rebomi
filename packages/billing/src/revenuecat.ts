import type { SubscriptionStore } from '@rebomi/core'
import { z } from 'zod'
import type { BillingProvider, PaidEntitlement } from './provider.js'

const REVENUECAT_API_URL = 'https://api.revenuecat.com'

/** RevenueCat이 답하지 않을 때 요청을 붙잡아 두는 최대 시간. */
const DEFAULT_TIMEOUT_MS = 10_000

/** 유료 권한(entitlement)의 식별자. RevenueCat 대시보드에서 같은 이름으로 만든다. */
export const DEFAULT_ENTITLEMENT_ID = 'paid'

export type RevenueCatProviderOptions = {
  /** 비밀 API 키(`sk_…`). 서버에서만 쓴다. */
  apiKey: string
  /** 유료를 뜻하는 권한의 식별자. 기본 `paid`. */
  entitlementId?: string
  /**
   * 샌드박스(테스트) 결제로 얻은 권한도 유료로 볼지. 기본은 보지 않는다 — 운영에서 테스트
   * 결제로 유료가 되지 않게 한다. 개발·스테이징에서만 켠다.
   */
  allowSandbox?: boolean
  /** 테스트가 끼운다. 없으면 전역 fetch. */
  fetch?: typeof fetch
  timeoutMs?: number
  /** API의 주소. 테스트를 위한 것이다. */
  baseUrl?: string
}

/*
 * `GET /v1/subscribers/{app_user_id}` 응답에서 읽는 부분
 * (https://www.revenuecat.com/docs/api-v1, 2026-12-07 확인). 문서에 없는 필드가 더 올 수
 * 있어 모르는 키는 버리고, 읽는 값은 없어도 되게 받는다.
 */
const isoDate = z.string().nullish()

const subscriberResponseSchema = z.object({
  request_date_ms: z.number().nullish(),
  subscriber: z.object({
    management_url: z.string().nullish(),
    entitlements: z
      .record(
        z.string(),
        z.object({
          expires_date: isoDate,
          product_identifier: z.string(),
        }),
      )
      .nullish(),
    subscriptions: z
      .record(
        z.string(),
        z.object({
          store: z.string().nullish(),
          is_sandbox: z.boolean().nullish(),
          unsubscribe_detected_at: isoDate,
          billing_issues_detected_at: isoDate,
          refunded_at: isoDate,
        }),
      )
      .nullish(),
  }),
})

/** RevenueCat의 스토어 이름을 우리 것으로. 우리가 팔지 않는 곳은 `other` 다. */
function storeOf(store: string | null | undefined): SubscriptionStore {
  switch (store) {
    case 'app_store':
    case 'mac_app_store':
      return 'app_store'
    case 'play_store':
      return 'play_store'
    case 'paddle':
      return 'paddle'
    default:
      return 'other'
  }
}

function dateOf(value: string | null | undefined): Date | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new Error('revenuecat responded with an invalid date')
  return date
}

/**
 * RevenueCat의 REST API v1로 한 계정의 권한을 읽는다. SDK 없이 fetch로 부른다.
 *
 * - 권한의 `expires_date` 를 그대로 끝나는 시각으로 쓴다. 유예 기간(`grace_period_expires_date`)
 *   은 따로 더하지 않는다 — RevenueCat이 권한의 끝으로 알려 준 값만 믿는다.
 * - 자동 갱신은 그 권한을 준 구독의 `unsubscribe_detected_at` 과 `refunded_at` 이 비어 있을
 *   때다. 구독 없이 받은 권한(프로모션)은 갱신되지 않는다.
 * - 그 계정이 RevenueCat에 없으면 RevenueCat이 빈 고객을 만들어 답한다 — 권한이 없는 답이다.
 *
 * 2xx가 아니면 상태 코드만 든 오류를 던진다. 응답 본문은 오류에 싣지 않는다.
 */
export function createRevenueCatProvider(options: RevenueCatProviderOptions): BillingProvider {
  const doFetch = options.fetch ?? fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const entitlementId = options.entitlementId ?? DEFAULT_ENTITLEMENT_ID
  const baseUrl = options.baseUrl ?? REVENUECAT_API_URL

  return {
    async getEntitlement(userId) {
      const response = await doFetch(`${baseUrl}/v1/subscribers/${encodeURIComponent(userId)}`, {
        method: 'GET',
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          accept: 'application/json',
        },
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!response.ok) throw new Error(`revenuecat responded ${response.status}`)

      const parsed = subscriberResponseSchema.safeParse(await response.json())
      if (!parsed.success) throw new Error('revenuecat responded with an unexpected body')
      const { subscriber, request_date_ms: requestDateMs } = parsed.data
      const asOf = typeof requestDateMs === 'number' ? new Date(requestDateMs) : new Date()

      const granted = subscriber.entitlements?.[entitlementId]
      if (!granted) return { asOf, entitlement: null }

      const subscription = subscriber.subscriptions?.[granted.product_identifier]
      if (subscription?.is_sandbox && !options.allowSandbox) return { asOf, entitlement: null }

      const expiresAt = dateOf(granted.expires_date)
      const entitlement: PaidEntitlement = {
        store: storeOf(subscription?.store),
        productId: granted.product_identifier,
        expiresAt,
        willRenew:
          expiresAt !== null &&
          subscription != null &&
          !subscription.unsubscribe_detected_at &&
          !subscription.refunded_at,
        billingIssueAt: dateOf(subscription?.billing_issues_detected_at),
        managementUrl: subscriber.management_url ?? null,
      }
      return { asOf, entitlement }
    },
  }
}
