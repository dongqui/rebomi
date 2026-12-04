import type { PushMessage, PushSender, PushTicket } from './sender.js'

export type FakePushSender = PushSender & {
  /** 발송 서비스가 받은 푸시. 거절한 것과 실패한 묶음은 들어가지 않는다. */
  readonly sent: PushMessage[]
  /** 지금까지 받은 묶음의 크기. 실패한 묶음도 센다. */
  readonly batches: number[]
  /** 이후의 묶음을 통째로 실패하게(또는 다시 성공하게) 한다. */
  failWith(error: Error | null): void
  /** 이 토큰으로 가는 푸시에는 이 오류로 답한다. null이면 다시 받는다. */
  rejectToken(token: string, code: string | null): void
}

/** 아무 데도 보내지 않고 기억만 하는 발송기. 테스트용이다. */
export function createFakePushSender(): FakePushSender {
  const sent: PushMessage[] = []
  const batches: number[] = []
  const rejected = new Map<string, string>()
  let failure: Error | null = null

  return {
    sent,
    batches,
    failWith: (error) => {
      failure = error
    },
    rejectToken: (token, code) => {
      if (code === null) rejected.delete(token)
      else rejected.set(token, code)
    },
    send: (messages) => {
      batches.push(messages.length)
      if (failure) return Promise.reject(failure)
      return Promise.resolve(
        messages.map((message): PushTicket => {
          const code = rejected.get(message.to)
          if (code !== undefined) return { status: 'error', code }
          sent.push(message)
          return { status: 'ok' }
        }),
      )
    },
  }
}
