import type { MailMessage, MailSender } from './sender.js'

export type FakeMailSender = MailSender & {
  /** 지금까지 보낸 메일. 실패한 시도는 들어가지 않는다. */
  readonly sent: MailMessage[]
  /** 이후의 발송을 실패하게(또는 다시 성공하게) 한다. */
  failWith(error: Error | null): void
}

/** 아무 데도 보내지 않고 기억만 하는 발송기. 테스트용이다. */
export function createFakeMailSender(): FakeMailSender {
  const sent: MailMessage[] = []
  let failure: Error | null = null

  return {
    sent,
    failWith: (error) => {
      failure = error
    },
    send: (message) => {
      if (failure) return Promise.reject(failure)
      sent.push(message)
      return Promise.resolve()
    },
  }
}
