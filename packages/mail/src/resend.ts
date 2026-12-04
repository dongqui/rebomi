import type { MailSender } from './sender.js'

const RESEND_EMAILS_URL = 'https://api.resend.com/emails'

/** 메일 서비스가 답하지 않을 때 요청을 붙잡아 두는 최대 시간. */
const DEFAULT_TIMEOUT_MS = 10_000

export type ResendSenderOptions = {
  apiKey: string
  /** 보내는 주소. Resend에서 인증한 도메인의 주소여야 한다. `이름 <주소>` 꼴도 된다. */
  from: string
  /** 테스트가 끼운다. 없으면 전역 fetch. */
  fetch?: typeof fetch
  timeoutMs?: number
}

/**
 * Resend의 REST API로 메일을 보낸다 (`POST /emails`). SDK 없이 fetch로 부른다.
 *
 * 2xx가 아니면 상태 코드만 든 오류를 던진다 — 응답 본문에는 주소가 섞일 수 있어 읽지 않는다.
 */
export function createResendSender(options: ResendSenderOptions): MailSender {
  const doFetch = options.fetch ?? fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

  return {
    async send(message) {
      const response = await doFetch(RESEND_EMAILS_URL, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          'content-type': 'application/json',
          // 같은 키의 두 번째 요청은 Resend가 보내지 않는다 (24시간 동안).
          ...(message.idempotencyKey ? { 'idempotency-key': message.idempotencyKey } : {}),
        },
        body: JSON.stringify({
          from: options.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          ...(message.html ? { html: message.html } : {}),
          ...(message.replyTo ? { reply_to: message.replyTo } : {}),
          ...(message.headers ? { headers: message.headers } : {}),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      })

      if (!response.ok) {
        throw new Error(`resend responded ${response.status}`)
      }
    },
  }
}
