import { describe, expect, it, vi } from 'vitest'
import { createResendSender } from './resend.js'

const MESSAGE = {
  to: 'operator@example.com',
  subject: '[Rebomi 문의] web',
  text: '저장이 안 돼요',
  replyTo: 'user@example.com',
}

function stubFetch(response: () => Response) {
  return vi.fn<typeof fetch>(() => Promise.resolve(response()))
}

describe('createResendSender()', () => {
  it('Resend의 /emails 로 키와 함께 POST한다', async () => {
    const fetchStub = stubFetch(() => Response.json({ id: 'email-id' }))
    const sender = createResendSender({
      apiKey: 're_test_key',
      from: 'Rebomi <no-reply@example.com>',
      fetch: fetchStub,
    })

    await sender.send(MESSAGE)

    expect(fetchStub).toHaveBeenCalledTimes(1)
    const [url, init] = fetchStub.mock.calls[0]!
    expect(url).toBe('https://api.resend.com/emails')
    expect(init?.method).toBe('POST')
    const headers = new Headers(init?.headers)
    expect(headers.get('authorization')).toBe('Bearer re_test_key')
    expect(headers.get('content-type')).toBe('application/json')
    expect(JSON.parse(String(init?.body))).toEqual({
      from: 'Rebomi <no-reply@example.com>',
      to: ['operator@example.com'],
      subject: '[Rebomi 문의] web',
      text: '저장이 안 돼요',
      reply_to: 'user@example.com',
    })
    expect(init?.signal).toBeInstanceOf(AbortSignal)
  })

  it('답장 주소가 없으면 reply_to 를 보내지 않는다', async () => {
    const fetchStub = stubFetch(() => Response.json({ id: 'email-id' }))
    const sender = createResendSender({ apiKey: 'k', from: 'a@example.com', fetch: fetchStub })

    await sender.send({ to: MESSAGE.to, subject: MESSAGE.subject, text: MESSAGE.text })

    expect(JSON.parse(String(fetchStub.mock.calls[0]![1]?.body))).not.toHaveProperty('reply_to')
  })

  it('HTML 본문·헤더·중복 방지 키를 싣는다', async () => {
    const fetchStub = stubFetch(() => Response.json({ id: 'email-id' }))
    const sender = createResendSender({ apiKey: 'k', from: 'a@example.com', fetch: fetchStub })

    await sender.send({
      to: MESSAGE.to,
      subject: 's',
      text: 't',
      html: '<p>t</p>',
      headers: { 'List-Unsubscribe': '<https://api.example.com/u>' },
      idempotencyKey: 'round/1',
    })

    const init = fetchStub.mock.calls[0]![1]
    expect(new Headers(init?.headers).get('idempotency-key')).toBe('round/1')
    expect(JSON.parse(String(init?.body))).toMatchObject({
      html: '<p>t</p>',
      headers: { 'List-Unsubscribe': '<https://api.example.com/u>' },
    })
  })

  it('중복 방지 키가 없으면 그 헤더를 보내지 않는다', async () => {
    const fetchStub = stubFetch(() => Response.json({ id: 'email-id' }))
    const sender = createResendSender({ apiKey: 'k', from: 'a@example.com', fetch: fetchStub })

    await sender.send(MESSAGE)

    const init = fetchStub.mock.calls[0]![1]
    expect(new Headers(init?.headers).has('idempotency-key')).toBe(false)
    expect(JSON.parse(String(init?.body))).not.toHaveProperty('headers')
  })

  it('2xx가 아니면 상태 코드만 든 오류를 던진다 — 응답 본문과 주소는 넣지 않는다', async () => {
    const fetchStub = stubFetch(() =>
      Response.json(
        { name: 'validation_error', message: 'Invalid `to`: operator@example.com' },
        { status: 422 },
      ),
    )
    const sender = createResendSender({ apiKey: 'k', from: 'a@example.com', fetch: fetchStub })

    const error = await sender.send(MESSAGE).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe('resend responded 422')
  })

  it('요청이 닿지 못하면 던진다', async () => {
    const sender = createResendSender({
      apiKey: 'k',
      from: 'a@example.com',
      fetch: () => Promise.reject(new TypeError('fetch failed')),
    })

    await expect(sender.send(MESSAGE)).rejects.toThrow('fetch failed')
  })
})
