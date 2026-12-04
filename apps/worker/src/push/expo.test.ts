import { describe, expect, it } from 'vitest'
import { EXPO_PUSH_SEND_URL, createExpoPushSender } from './expo.js'
import { PUSH_MAX_BATCH, PushSendError, type PushMessage } from './sender.js'

/* Expo로는 아무것도 나가지 않는다 — fetch를 갈아끼운다. */

const TOKEN = 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]'
const message = (to = TOKEN): PushMessage => ({ to, title: '제목', body: '본문' })

type Call = { url: string; init: RequestInit }

function fakeFetch(respond: () => Response | Promise<Response>) {
  const calls: Call[] = []
  const doFetch = ((url: string, init: RequestInit) => {
    calls.push({ url, init })
    return Promise.resolve().then(respond)
  }) as unknown as typeof fetch
  return { calls, doFetch }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

async function failure(run: Promise<unknown>): Promise<PushSendError> {
  try {
    await run
  } catch (error) {
    expect(error).toBeInstanceOf(PushSendError)
    return error as PushSendError
  }
  throw new Error('던지지 않았다')
}

describe('Expo 푸시 발송기', () => {
  it('푸시를 배열로 한 요청에 싣고, 답을 보낸 순서대로 돌려준다', async () => {
    const { calls, doFetch } = fakeFetch(() =>
      json({
        data: [
          { status: 'ok', id: 'ticket-1' },
          {
            status: 'error',
            message: `"${TOKEN}" is not a registered push notification recipient`,
            details: { error: 'DeviceNotRegistered' },
          },
        ],
      }),
    )
    const sender = createExpoPushSender({ fetch: doFetch })

    const tickets = await sender.send([
      { ...message(), data: { type: 'resurfacing_round' }, sound: 'default', channelId: 'default' },
      message('ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]'),
    ])

    expect(tickets).toEqual([{ status: 'ok' }, { status: 'error', code: 'DeviceNotRegistered' }])
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe(EXPO_PUSH_SEND_URL)
    expect(calls[0]!.init.method).toBe('POST')
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers['content-type']).toBe('application/json')
    expect(headers.authorization).toBeUndefined()
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual([
      {
        to: TOKEN,
        title: '제목',
        body: '본문',
        data: { type: 'resurfacing_round' },
        sound: 'default',
        channelId: 'default',
      },
      { to: 'ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]', title: '제목', body: '본문' },
    ])
  })

  it('접근 토큰이 있으면 Authorization 헤더에 싣는다', async () => {
    const { calls, doFetch } = fakeFetch(() => json({ data: [{ status: 'ok', id: 't' }] }))

    await createExpoPushSender({ fetch: doFetch, accessToken: 'expo-access' }).send([message()])

    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(
      'Bearer expo-access',
    )
  })

  it('보낼 것이 없으면 요청하지 않는다', async () => {
    const { calls, doFetch } = fakeFetch(() => json({ data: [] }))

    expect(await createExpoPushSender({ fetch: doFetch }).send([])).toEqual([])
    expect(calls).toHaveLength(0)
  })

  it('오류 답에 종류가 없으면 Unknown이다', async () => {
    const { doFetch } = fakeFetch(() => json({ data: [{ status: 'error', message: 'boom' }] }))

    expect(await createExpoPushSender({ fetch: doFetch }).send([message()])).toEqual([
      { status: 'error', code: 'Unknown' },
    ])
  })

  it('4xx는 받지 않은 것이다(rejected) — 오류에는 상태 코드뿐이고 토큰이 없다', async () => {
    for (const status of [400, 401, 429]) {
      const { doFetch } = fakeFetch(() =>
        json({ errors: [{ code: 'TOO_MANY_REQUESTS', message: `about ${TOKEN}` }] }, status),
      )

      const error = await failure(createExpoPushSender({ fetch: doFetch }).send([message()]))

      expect(error.outcome).toBe('rejected')
      expect(error.message).toBe(`expo push responded ${status}`)
    }
  })

  it('5xx, 연결 실패, 읽을 수 없는 응답은 갔는지 알 수 없다(unknown) — 오류에 토큰이 없다', async () => {
    const cases = [
      fakeFetch(() => json({}, 503)),
      fakeFetch(() => {
        throw new TypeError(`fetch failed for ${TOKEN}`)
      }),
      fakeFetch(() => new Response('<html>', { status: 200 })),
      // 답의 수가 보낸 수와 다르다.
      fakeFetch(() => json({ data: [] })),
      fakeFetch(() => json({ data: [{ status: 'weird' }] })),
    ]

    for (const { doFetch } of cases) {
      const error = await failure(createExpoPushSender({ fetch: doFetch }).send([message()]))
      expect(error.outcome).toBe('unknown')
      expect(error.message).not.toContain('ExponentPushToken')
    }
  })

  it('한 번에 보낼 수 있는 수를 넘으면 요청하지 않고 던진다', async () => {
    const { calls, doFetch } = fakeFetch(() => json({ data: [] }))
    const many = Array.from({ length: PUSH_MAX_BATCH + 1 }, () => message())

    const error = await failure(createExpoPushSender({ fetch: doFetch }).send(many))

    expect(error.outcome).toBe('rejected')
    expect(calls).toHaveLength(0)
  })
})
