import { PADDLE_APP_USER_ID_KEY, type BillingConfig } from '@rebomi/api-contract'
import { CheckoutEventNames, initializePaddle, type Paddle } from '@paddle/paddle-js'
import type { Locale } from '@/lib/locale'

/**
 * 결제 화면이 알려 주는 일.
 *
 * - `completed`: 결제가 끝났다. 결제 화면은 아직 떠 있을 수 있다.
 * - `payment_failed`: 결제 한 번이 실패했다. 결제 화면은 떠 있고 사용자가 다시 시도할 수 있다.
 * - `closed`: 결제 화면이 닫혔다. 결제를 마친 뒤에 닫아도 온다.
 */
export type CheckoutSignal = 'completed' | 'payment_failed' | 'closed'

export type CheckoutRequest = {
  paddle: NonNullable<BillingConfig['paddle']>
  /** 내 계정 ID(`GET /me` 의 `id`). 결제를 계정에 잇는 값이다. */
  userId: string
  locale: Locale
  theme: 'light' | 'dark'
  onSignal: (signal: CheckoutSignal) => void
}

/**
 * 웹 결제 화면. 요금제 화면은 이 인터페이스만 안다 — 테스트는 가짜로 바꾼다.
 *
 * `open` 은 결제 화면을 열라고 한 뒤에 끝난다. 결제 화면을 띄울 수 없으면(스크립트를 받지
 * 못했다) 던진다.
 */
export type CheckoutGateway = {
  open(request: CheckoutRequest): Promise<void>
}

/** Paddle 이벤트 이름을 우리가 쓰는 신호로 옮긴다. 나머지 이벤트는 쓰지 않는다. */
function signalOf(name: CheckoutEventNames | undefined): CheckoutSignal | null {
  switch (name) {
    case CheckoutEventNames.CHECKOUT_COMPLETED:
      return 'completed'
    case CheckoutEventNames.CHECKOUT_PAYMENT_FAILED:
      return 'payment_failed'
    case CheckoutEventNames.CHECKOUT_CLOSED:
      return 'closed'
    default:
      return null
  }
}

/**
 * Paddle.js의 오버레이 결제 화면 (billing.md BILL-4, docs/workflow/billing-setup.md §1).
 *
 * Paddle 문서(2026-12-07 확인)를 따른 것:
 * - Paddle.js는 Paddle의 CDN에서만 받는다. 공식 래퍼 `@paddle/paddle-js` 가 그 주소의
 *   스크립트를 문서에 넣고 타입을 준다.
 * - `Paddle.Initialize()` 는 한 페이지에서 한 번만 부를 수 있다. 그래서 처음 열 때 한 번
 *   초기화하고, 이벤트는 그때 건 콜백 하나가 지금 열린 결제의 `onSignal` 로 넘긴다.
 * - 환경은 sandbox일 때만 정한다. 정하지 않으면 운영이다.
 * - custom data의 `PADDLE_APP_USER_ID_KEY` 에 내 계정 ID를 넣는다. RevenueCat이 이 값으로
 *   구매를 계정에 잇는다 — 없으면 결제해도 유료가 되지 않는다.
 */
export function createPaddleCheckout(): CheckoutGateway {
  let ready: Promise<Paddle> | null = null
  let listener: ((signal: CheckoutSignal) => void) | null = null

  function load(config: CheckoutRequest['paddle']): Promise<Paddle> {
    ready ??= initializePaddle({
      ...(config.environment === 'sandbox' ? { environment: 'sandbox' as const } : {}),
      token: config.clientToken,
      eventCallback: (event) => {
        const signal = signalOf(event.name)
        if (signal) listener?.(signal)
      },
    }).then((paddle) => {
      if (!paddle) throw new Error('Paddle.js를 불러오지 못했습니다')
      return paddle
    })
    // 실패한 것을 쥐고 있지 않는다. 다음에 다시 시도한다.
    ready.catch(() => {
      ready = null
    })
    return ready
  }

  return {
    async open({ paddle: config, userId, locale, theme, onSignal }) {
      const paddle = await load(config)
      listener = onSignal
      paddle.Checkout.open({
        settings: { displayMode: 'overlay', locale, theme },
        items: [{ priceId: config.priceId, quantity: 1 }],
        customData: { [PADDLE_APP_USER_ID_KEY]: userId },
      })
    },
  }
}

/** 앱이 쓰는 결제 화면. 스크립트는 처음 결제를 열 때 받는다. */
export const paddleCheckout = createPaddleCheckout()
