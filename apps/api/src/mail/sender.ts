/** 보낼 메일 한 통. 보내는 주소는 발송기가 갖고 있다. */
export type MailMessage = {
  to: string
  subject: string
  /** 본문은 글자뿐이다(HTML 없음). */
  text: string
  /** 받은 사람이 "답장"을 누르면 갈 주소. */
  replyTo?: string
}

/**
 * 메일을 보내는 수단. 경로는 이 인터페이스만 안다 — 실제 서비스(Resend)는 `server.ts` 가
 * 조립하고 테스트는 가짜 발송기를 끼운다.
 *
 * 보내지 못하면 던진다. 던지는 오류의 메시지에 주소나 본문을 넣지 않는다 — 부르는 쪽이
 * 로그로 남길 수 있다.
 */
export interface MailSender {
  send(message: MailMessage): Promise<void>
}
