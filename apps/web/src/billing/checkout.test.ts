import { PADDLE_APP_USER_ID_KEY } from '@rebomi/api-contract'
import type { PaddleEventData } from '@paddle/paddle-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPaddleCheckout, type CheckoutRequest, type CheckoutSignal } from './checkout'

/*
 * Paddle.js 자체(CDN의 스크립트)는 테스트에서 받지 않는다. 공식 래퍼의 `initializePaddle` 을
 * 가짜로 바꿔, 우리가 Paddle에 무엇을 넘기는지만 본다. 넘기는 모양은 Paddle 문서
 * (Paddle.Initialize, Paddle.Checkout.open — 2026-12-07 확인)의 것이다.
 */
const paddleJs = vi.hoisted(() => ({
  initializePaddle: vi.fn(),
  open: vi.fn(),
}))

vi.mock('@paddle/paddle-js', async (original) => ({
  ...((await original()) as Record<string, unknown>),
  initializePaddle: paddleJs.initializePaddle,
}))

type InitOptions = {
  environment?: string
  token: string
  eventCallback: (event: PaddleEventData) => void
}

const initOptions = (call = 0) => paddleJs.initializePaddle.mock.calls[call]?.[0] as InitOptions

function request(overrides: Partial<CheckoutRequest> = {}): CheckoutRequest {
  return {
    paddle: { environment: 'sandbox', clientToken: 'test_token', priceId: 'pri_01' },
    userId: '2f1c1c5e-6f0b-4c0e-9d57-0b5a1b1f8a11',
    locale: 'ko',
    theme: 'light',
    onSignal: () => {},
    ...overrides,
  }
}

beforeEach(() => {
  paddleJs.initializePaddle.mockReset()
  paddleJs.open.mockReset()
  paddleJs.initializePaddle.mockResolvedValue({ Checkout: { open: paddleJs.open } })
})

describe('Paddle 결제 화면', () => {
  it('client-side token으로 초기화하고, sandbox면 환경을 정한다', async () => {
    await createPaddleCheckout().open(request())

    expect(initOptions()).toMatchObject({ environment: 'sandbox', token: 'test_token' })
  })

  it('운영이면 환경을 정하지 않는다', async () => {
    await createPaddleCheckout().open(
      request({
        paddle: { environment: 'production', clientToken: 'live_token', priceId: 'pri_02' },
      }),
    )

    expect(initOptions().token).toBe('live_token')
    expect('environment' in initOptions()).toBe(false)
  })

  it('오버레이로 열고 가격 하나와 내 계정 ID를 custom data로 넘긴다', async () => {
    await createPaddleCheckout().open(request({ locale: 'en', theme: 'dark' }))

    expect(paddleJs.open).toHaveBeenCalledTimes(1)
    expect(paddleJs.open).toHaveBeenCalledWith({
      settings: { displayMode: 'overlay', locale: 'en', theme: 'dark' },
      items: [{ priceId: 'pri_01', quantity: 1 }],
      customData: { [PADDLE_APP_USER_ID_KEY]: '2f1c1c5e-6f0b-4c0e-9d57-0b5a1b1f8a11' },
    })
    // 계약의 키 이름이 바뀌면 RevenueCat의 설정도 함께 바꿔야 한다.
    expect(PADDLE_APP_USER_ID_KEY).toBe('rebomi_user_id')
  })

  it('Paddle의 이벤트를 신호로 옮기고, 쓰지 않는 이벤트는 흘려보낸다', async () => {
    const signals: CheckoutSignal[] = []
    await createPaddleCheckout().open(request({ onSignal: (signal) => signals.push(signal) }))
    const emit = (name: string) => initOptions().eventCallback({ name } as PaddleEventData)

    emit('checkout.loaded')
    emit('checkout.payment.failed')
    emit('checkout.completed')
    emit('checkout.customer.created')
    emit('checkout.closed')

    expect(signals).toEqual(['payment_failed', 'completed', 'closed'])
  })

  it('두 번 열어도 한 번만 초기화하고, 이벤트는 나중에 연 쪽이 받는다', async () => {
    const checkout = createPaddleCheckout()
    const first: CheckoutSignal[] = []
    const second: CheckoutSignal[] = []

    await checkout.open(request({ onSignal: (signal) => first.push(signal) }))
    await checkout.open(request({ onSignal: (signal) => second.push(signal) }))
    initOptions().eventCallback({ name: 'checkout.closed' } as PaddleEventData)

    expect(paddleJs.initializePaddle).toHaveBeenCalledTimes(1)
    expect(paddleJs.open).toHaveBeenCalledTimes(2)
    expect(first).toEqual([])
    expect(second).toEqual(['closed'])
  })

  it('Paddle.js를 받지 못하면 던지고, 다음에 다시 시도한다', async () => {
    const checkout = createPaddleCheckout()
    paddleJs.initializePaddle.mockRejectedValueOnce(new Error('Failed to load Paddle.js'))

    await expect(checkout.open(request())).rejects.toThrow()
    expect(paddleJs.open).not.toHaveBeenCalled()

    await checkout.open(request())
    expect(paddleJs.initializePaddle).toHaveBeenCalledTimes(2)
    expect(paddleJs.open).toHaveBeenCalledTimes(1)
  })

  it('래퍼가 Paddle을 주지 않으면(브라우저 밖) 던진다', async () => {
    paddleJs.initializePaddle.mockResolvedValueOnce(undefined)

    await expect(createPaddleCheckout().open(request())).rejects.toThrow()
  })
})
