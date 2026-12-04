/** 보낼 푸시 하나. 한 기기(토큰)에 간다. */
export type PushMessage = {
  /** Expo 푸시 토큰. 로그에 남기지 않는다. */
  to: string
  title: string
  body: string
  /** 앱이 받는 값. 알림에는 보이지 않는다. */
  data?: Record<string, string>
  /** iOS에서 소리를 낸다. 없으면 소리가 없다. */
  sound?: 'default'
  /** Android 알림 채널. 앱이 만들어 둔 채널이어야 한다. */
  channelId?: string
}

/**
 * 푸시 하나에 대한 발송 서비스의 답.
 *
 * - `ok`: 발송 서비스가 받았다. 기기에 닿았다는 뜻은 아니다.
 * - `error`: 발송 서비스가 받지 않았다 — 그 푸시는 가지 않는다. `code` 가
 *   `DeviceNotRegistered` 면 그 토큰은 더 쓸 수 없다.
 */
export type PushTicket = { status: 'ok' } | { status: 'error'; code: string }

/** 더 쓸 수 없는 토큰이라는 답. 이 답을 받은 기기 등록은 지운다. */
export const PUSH_DEVICE_NOT_REGISTERED = 'DeviceNotRegistered'

/** 한 번에 보낼 수 있는 푸시의 수 (Expo: 요청 하나에 100개). */
export const PUSH_MAX_BATCH = 100

/**
 * 한 묶음을 통째로 보내지 못했다.
 *
 * - `rejected`: 발송 서비스가 요청을 거절했다(4xx, 너무 많은 요청). 아무것도 가지 않았다 —
 *   다시 보내도 두 번 가지 않는다.
 * - `unknown`: 갔는지 알 수 없다(시간 초과, 연결 끊김, 5xx, 읽을 수 없는 응답).
 *
 * 메시지에 토큰이나 문구를 넣지 않는다 — 부르는 쪽이 로그로 남긴다.
 */
export class PushSendError extends Error {
  readonly outcome: 'rejected' | 'unknown'

  constructor(outcome: 'rejected' | 'unknown', message: string) {
    super(message)
    this.name = 'PushSendError'
    this.outcome = outcome
  }
}

/**
 * 푸시를 보내는 수단. 부르는 쪽은 이 인터페이스만 안다 — 실제 서비스(Expo)는 진입점
 * (`main.ts`)이 조립하고 테스트는 가짜 발송기를 끼운다.
 *
 * `PUSH_MAX_BATCH` 개까지 한 번에 받고, 받은 순서대로 푸시마다 답을 하나씩 돌려준다.
 * 묶음을 통째로 보내지 못하면 `PushSendError` 를 던진다.
 */
export interface PushSender {
  send(messages: readonly PushMessage[]): Promise<PushTicket[]>
}
