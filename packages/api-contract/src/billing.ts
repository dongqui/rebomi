import { z } from 'zod'
import { toResponseJsonSchema } from './json-schema.js'

/**
 * 구독을 결제한 곳 (billing.md BILL-4): App Store / Google Play / Paddle(웹). `other` 는 그
 * 밖에서 온 권한이다. 구독은 결제한 곳에서만 관리(해지, 결제 수단 변경)할 수 있다 — 화면은
 * 이 값으로 어디로 보낼지 정한다.
 */
export const subscriptionStoreSchema = z.enum(['app_store', 'play_store', 'paddle', 'other'])
export type SubscriptionStore = z.infer<typeof subscriptionStoreSchema>

/**
 * 내 구독 (`GET /me/plan` 의 `subscription`).
 *
 * - `status`: `expiresAt` 이 아직 오지 않았으면 `active`, 지났으면 `expired`.
 * - `expiresAt`: 자동 갱신 중(`willRenew: true`)이면 다음 갱신 시각이고, 해지를 예약했으면
 *   (`willRenew: false`) 이때 유료가 끝난다. 끝이 없는 권한이면 null이다.
 * - `billingIssue`: 스토어가 결제 실패를 알렸다. 결제 수단을 고치라고 안내한다.
 * - `managementUrl`: 구독을 관리하는 주소. Paddle은 고객 포털이고 앱 스토어는 스토어의 구독
 *   화면이다. 없으면 null이고, 그때는 `store` 로 안내한다.
 *
 * 요금제(`plan`)와는 다른 값이다. 유료인지는 `plan` 으로 판단한다 — 구독이 방금 끝났으면
 * `plan` 이 `paid` 인 채로 `status` 가 잠깐 `expired` 일 수 있다(서버가 곧 확인해 맞춘다).
 */
export const subscriptionSchema = z.object({
  store: subscriptionStoreSchema,
  status: z.enum(['active', 'expired']),
  expiresAt: z.iso.datetime().nullable(),
  willRenew: z.boolean(),
  billingIssue: z.boolean(),
  managementUrl: z.string().nullable(),
})
export type Subscription = z.infer<typeof subscriptionSchema>

/**
 * 웹의 Paddle 결제 화면에 넘기는 custom data의 키. 값은 내 계정 ID(`GET /me` 의 `id`)다.
 * RevenueCat이 이 키로 구매를 계정에 잇는다 — RevenueCat의 Paddle 설정 "Metadata field key"
 * 에 같은 이름이 들어 있어야 한다 (docs/workflow/billing-setup.md).
 */
export const PADDLE_APP_USER_ID_KEY = 'rebomi_user_id'

/**
 * 결제 화면에 필요한 공개 설정 (`GET /billing/config`). 로그인 없이 받는다 — 비밀값이 없다.
 *
 * - `enabled`: 서버가 결제를 받을 준비가 됐는가. false면 결제 화면을 열지 않는다
 *   (`POST /billing/sync` 가 503이다).
 * - `monthlyPriceLabel`: 화면에 보일 월 구독 가격의 글자("월 6,900원"). 정해지지 않았으면
 *   null이다. 앱은 스토어가 알려 주는 가격을 보인다 — 이 값은 웹과 안내 문구용이다.
 * - `paddle`: 웹 결제(Paddle.js)에 넣을 값. 웹 결제가 준비되지 않았으면 null이다.
 *   결제 화면을 열 때 custom data에 `{ [PADDLE_APP_USER_ID_KEY]: 내 계정 ID }` 를 넣는다.
 * - `revenueCat`: 앱 내 결제(RevenueCat SDK)에 넣을 플랫폼별 공개 SDK 키와 유료 권한의
 *   식별자. SDK의 사용자 ID는 내 계정 ID로 한다. 그 플랫폼이 준비되지 않았으면 키가 null이다.
 */
export const billingConfigSchema = z.object({
  enabled: z.boolean(),
  monthlyPriceLabel: z.string().nullable(),
  paddle: z
    .object({
      environment: z.enum(['sandbox', 'production']),
      clientToken: z.string(),
      priceId: z.string(),
    })
    .nullable(),
  revenueCat: z.object({
    entitlementId: z.string(),
    iosApiKey: z.string().nullable(),
    androidApiKey: z.string().nullable(),
  }),
})
export type BillingConfig = z.infer<typeof billingConfigSchema>

export const billingConfigJsonSchema = toResponseJsonSchema(billingConfigSchema)
