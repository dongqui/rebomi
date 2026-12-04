/** 보낼 메일 한 통. 보내는 주소는 발송기가 갖고 있다. */
export type MailMessage = {
  to: string
  subject: string
  /** 글자뿐인 본문. 항상 있다 — HTML을 보이지 않는 메일 프로그램이 이것을 보인다. */
  text: string
  /** HTML 본문. 없으면 글자 본문만 간다. */
  html?: string
  /** 받은 사람이 "답장"을 누르면 갈 주소. */
  replyTo?: string
  /** 메일 헤더 (`List-Unsubscribe` 등). */
  headers?: Record<string, string>
  /**
   * 같은 메일을 두 번 보내지 않게 하는 키. 같은 키로 다시 보내면 발송 서비스가 두 번째를
   * 보내지 않는다 (Resend: 24시간). 보냈는지 알 수 없는 실패(시간 초과) 뒤에 다시 시도할 때
   * 쓴다.
   */
  idempotencyKey?: string
}

/**
 * 메일을 보내는 수단. 부르는 쪽은 이 인터페이스만 안다 — 실제 서비스(Resend)는 각 앱의
 * 진입점(`server.ts`, `main.ts`)이 조립하고 테스트는 가짜 발송기를 끼운다.
 *
 * 보내지 못하면 던진다. 던지는 오류의 메시지에 주소나 본문을 넣지 않는다 — 부르는 쪽이
 * 로그로 남길 수 있다.
 */
export interface MailSender {
  send(message: MailMessage): Promise<void>
}
