import { PUSH_MAX_BATCH, PushSendError, type PushSender, type PushTicket } from './sender.js'

export const EXPO_PUSH_SEND_URL = 'https://exp.host/--/api/v2/push/send'

/** Expo가 답하지 않을 때 요청을 붙잡아 두는 최대 시간. */
const DEFAULT_TIMEOUT_MS = 10_000

export type ExpoPushSenderOptions = {
  /**
   * Expo 접근 토큰. Expo 프로젝트에서 "enhanced push security"를 켰을 때만 필요하다 — 켜지
   * 않았으면 없어도 보내진다.
   */
  accessToken?: string
  /** 테스트가 끼운다. 없으면 전역 fetch. */
  fetch?: typeof fetch
  timeoutMs?: number
}

function ticketOf(value: unknown): PushTicket | null {
  if (typeof value !== 'object' || value === null) return null
  const ticket = value as { status?: unknown; details?: unknown }
  if (ticket.status === 'ok') return { status: 'ok' }
  if (ticket.status !== 'error') return null
  // `message` 는 읽지 않는다 — 토큰이 들어 있다.
  const details = ticket.details as { error?: unknown } | null | undefined
  return { status: 'error', code: typeof details?.error === 'string' ? details.error : 'Unknown' }
}

/**
 * Expo 푸시 서비스의 HTTP API로 푸시를 보낸다 (`POST /--/api/v2/push/send`). SDK 없이 fetch로
 * 부른다. 요청 하나에 푸시를 100개까지 싣고, 응답의 `data` 가 같은 순서의 답(ticket)이다.
 *
 * 묶음을 통째로 보내지 못하면 `PushSendError` 를 던진다. 4xx(429 포함)는 Expo가 요청을 받지
 * 않은 것이라 `rejected`, 그 밖(연결 실패, 시간 초과, 5xx, 읽을 수 없는 응답)은 갔는지 알 수
 * 없어 `unknown` 이다. 오류에는 상태 코드뿐이다 — 응답 본문에는 토큰이 섞일 수 있어 싣지 않는다.
 *
 * 기기에 실제로 닿았는지 알려 주는 receipt(`/push/getReceipts`)는 읽지 않는다.
 */
export function createExpoPushSender(options: ExpoPushSenderOptions = {}): PushSender {
  const doFetch = options.fetch ?? fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

  return {
    async send(messages) {
      if (messages.length === 0) return []
      if (messages.length > PUSH_MAX_BATCH) {
        throw new PushSendError('rejected', `한 번에 ${PUSH_MAX_BATCH}개까지만 보낸다`)
      }

      let response: Response
      try {
        response = await doFetch(EXPO_PUSH_SEND_URL, {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            ...(options.accessToken ? { authorization: `Bearer ${options.accessToken}` } : {}),
          },
          body: JSON.stringify(messages),
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (error) {
        // 오류의 메시지에 요청이 섞이지 않게 이름만 남긴다.
        throw new PushSendError(
          'unknown',
          `expo push request failed (${error instanceof Error ? error.name : 'error'})`,
        )
      }

      if (!response.ok) {
        throw new PushSendError(
          response.status >= 400 && response.status < 500 ? 'rejected' : 'unknown',
          `expo push responded ${response.status}`,
        )
      }

      let data: unknown
      try {
        data = ((await response.json()) as { data?: unknown } | null)?.data
      } catch {
        data = undefined
      }
      const tickets = Array.isArray(data) ? data.map(ticketOf) : []
      if (tickets.length !== messages.length || tickets.some((ticket) => ticket === null)) {
        throw new PushSendError('unknown', 'expo push responded with unreadable tickets')
      }
      return tickets as PushTicket[]
    },
  }
}
