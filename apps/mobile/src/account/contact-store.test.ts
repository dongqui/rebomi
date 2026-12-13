import { INQUIRY_MESSAGE_MAX_LENGTH } from '@rebomi/api-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stringsFor } from '../strings'
import { errorBody, fakeApp, loggedIn, type FakeRequest, type FakeResponse } from '../test/fake-api'
import {
  contactCounter,
  contactFailureText,
  contactHint,
  createContactStore,
  inquiryClientOf,
  inquiryProblem,
  type ContactStore,
} from './contact-store'

afterEach(() => {
  vi.unstubAllGlobals()
})

const created: FakeResponse = {
  status: 201,
  body: { id: '7b0c9f0e-3c0f-4d4f-8a57-2f5a1b1f8a22' },
}

/** 서버가 문의를 거부할 때의 응답 (`POST /inquiries`). */
const rejected = (code: 'too_small' | 'too_big'): FakeResponse => ({
  status: 400,
  body: { error: { code: 'VALIDATION_FAILED', message: 'invalid', details: [{ code }] } },
})

/** 로그인한 앱과 그 위의 문의 폼 상태. `handler` 는 `/inquiries` 의 응답만 정한다. */
async function setup(
  handler: (request: FakeRequest) => FakeResponse = () => created,
  options: { client?: 'ios' | 'android'; appVersion?: string | null } = {},
): Promise<{ store: ContactStore; sent: () => FakeRequest[]; requests: () => FakeRequest[] }> {
  const app = fakeApp((request) => (request.path === '/auth/login' ? loggedIn : handler(request)))
  await app.session.signIn('google', 'provider-id-token')
  const store = createContactStore({
    client: app.api,
    inquiryClient: options.client ?? 'android',
    appVersion: options.appVersion === undefined ? '0.1.0' : options.appVersion,
  })
  return {
    store,
    sent: () => app.requests.filter((request) => request.path === '/inquiries'),
    requests: () => app.requests,
  }
}

describe('문의 내용의 규칙', () => {
  it('앞뒤 공백을 떼고 1~2000자다', () => {
    const max = '가'.repeat(INQUIRY_MESSAGE_MAX_LENGTH)
    expect(INQUIRY_MESSAGE_MAX_LENGTH).toBe(2000)
    expect(inquiryProblem('저장이 안 돼요')).toBeNull()
    expect(inquiryProblem(max)).toBeNull()
    expect(inquiryProblem(`  ${max}\n\n`)).toBeNull()
    expect(inquiryProblem('')).toBe('empty')
    expect(inquiryProblem('  \n ')).toBe('empty')
    expect(inquiryProblem(`${max}가`)).toBe('too_long')
  })
})

describe('보낸 클라이언트', () => {
  it('기기의 종류가 iOS면 ios, 아니면 android다', () => {
    expect(inquiryClientOf('ios')).toBe('ios')
    expect(inquiryClientOf('android')).toBe('android')
  })
})

describe('보내기', () => {
  it('처음에는 빈 입력란이다', async () => {
    const { store } = await setup()
    expect(store.getState()).toEqual({
      draft: '',
      sending: false,
      failure: null,
      sent: false,
      email: null,
    })
  })

  it('보내면 앞뒤 공백을 뗀 내용과 클라이언트 종류·앱 버전이 서버에 간다', async () => {
    const { store, sent } = await setup(() => created, { client: 'android', appVersion: '1.4.0' })
    store.setDraft('  저장이 안 돼요\n ')
    const done = store.send()
    expect(store.getState()).toMatchObject({ sending: true })
    await done

    expect(sent()).toEqual([
      {
        path: '/inquiries',
        query: {},
        method: 'POST',
        body: { message: '저장이 안 돼요', client: 'android', appVersion: '1.4.0' },
        authorization: 'Bearer access-1',
      },
    ])
  })

  it('iOS에서는 ios로 보낸다', async () => {
    const { store, sent } = await setup(() => created, { client: 'ios' })
    store.setDraft('안녕하세요')
    await store.send()
    expect(sent()[0]?.body).toEqual({ message: '안녕하세요', client: 'ios', appVersion: '0.1.0' })
  })

  it('앱 버전을 모르면 버전 없이 보낸다', async () => {
    const { store, sent } = await setup(() => created, { appVersion: null })
    store.setDraft('안녕하세요')
    await store.send()
    expect(sent()[0]?.body).toEqual({ message: '안녕하세요', client: 'android' })
  })

  it('보내면 보냈다는 확인 상태가 되고 입력란이 비워진다', async () => {
    const { store } = await setup()
    store.setDraft('저장이 안 돼요')
    await store.send()
    expect(store.getState()).toEqual({
      draft: '',
      sending: false,
      failure: null,
      sent: true,
      email: null,
    })
  })

  it('다른 문의 쓰기를 누르면 빈 입력란으로 돌아간다', async () => {
    const { store, sent } = await setup()
    store.setDraft('첫 문의')
    await store.send()
    store.writeAnother()
    expect(store.getState()).toEqual({
      draft: '',
      sending: false,
      failure: null,
      sent: false,
      email: null,
    })

    store.setDraft('둘째 문의')
    await store.send()
    expect(sent().map((request) => (request.body as { message: string }).message)).toEqual([
      '첫 문의',
      '둘째 문의',
    ])
  })

  it('다시 연 화면은 빈 입력란에서 시작한다 — 화면을 열 때마다 상태를 새로 만든다', async () => {
    const app = fakeApp((request) => (request.path === '/auth/login' ? loggedIn : 'offline'))
    await app.session.signIn('google', 'provider-id-token')
    const options = { client: app.api, inquiryClient: 'android', appVersion: '0.1.0' } as const

    const first = createContactStore(options)
    first.setDraft('보내지 못한 글')
    await first.send()
    expect(first.getState().draft).toBe('보내지 못한 글')

    expect(createContactStore(options).getState().draft).toBe('')
  })

  it('빈 문의는 서버에 보내지 않는다', async () => {
    const { store, sent } = await setup()
    await store.send()
    store.setDraft('  \n  ')
    await store.send()

    expect(sent()).toEqual([])
    expect(store.getState()).toMatchObject({ draft: '  \n  ', sending: false, sent: false })
  })

  it('2000자를 넘는 문의는 서버에 보내지 않고 이유가 보인다', async () => {
    const { store, sent } = await setup()
    const long = '가'.repeat(INQUIRY_MESSAGE_MAX_LENGTH + 1)
    store.setDraft(long)
    await store.send()

    expect(sent()).toEqual([])
    expect(store.getState()).toMatchObject({ draft: long, sending: false, sent: false })
    expect(contactHint(long, stringsFor('ko'))).toEqual({
      text: '2,000자 안으로 줄여 주세요.',
      bad: true,
    })
    expect(contactHint(long, stringsFor('en'))).toEqual({
      text: 'Keep it within 2,000 characters.',
      bad: true,
    })
  })

  it('꼭 2000자인 문의는 보내진다', async () => {
    const { store, sent } = await setup()
    store.setDraft('가'.repeat(INQUIRY_MESSAGE_MAX_LENGTH))
    await store.send()
    expect(sent()).toHaveLength(1)
    expect(store.getState().sent).toBe(true)
  })

  it('보내는 중에 다시 눌러도 한 번만 보낸다', async () => {
    const { store, sent } = await setup()
    store.setDraft('저장이 안 돼요')
    await Promise.all([store.send(), store.send()])
    expect(sent()).toHaveLength(1)
  })

  it('보내는 중에는 내용을 바꿀 수 없다 — 보낸 것과 지워지는 것이 같다', async () => {
    const { store, sent } = await setup()
    store.setDraft('보낼 글')
    const done = store.send()
    store.setDraft('보내는 사이에 쓴 글')
    expect(store.getState().draft).toBe('보낼 글')
    await done
    expect((sent()[0]?.body as { message: string }).message).toBe('보낼 글')
  })

  it('상태가 바뀌면 듣는 쪽에 알린다', async () => {
    const { store } = await setup()
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)
    store.setDraft('가')
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
    store.setDraft('가나')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('보내지 못했을 때', () => {
  const failing = async (response: FakeResponse) => {
    const context = await setup(() => response)
    context.store.setDraft('저장이 안 돼요')
    await context.store.send()
    return context
  }
  const text = (store: ContactStore, language: 'ko' | 'en' = 'ko') =>
    contactFailureText(store.getState().failure, stringsFor(language))

  it('서버에 닿지 못하면 그 이유를 알리고 쓴 내용은 남는다', async () => {
    const { store } = await failing('offline')
    expect(store.getState()).toEqual({
      draft: '저장이 안 돼요',
      sending: false,
      failure: 'unreachable',
      sent: false,
      email: null,
    })
    expect(text(store)).toBe(stringsFor('ko').unreachable)
  })

  it('너무 자주 보냈으면 잠시 뒤에 보내라고 알리고 쓴 내용은 남는다', async () => {
    const { store } = await failing({ status: 429, body: errorBody('RATE_LIMITED') })
    expect(store.getState()).toMatchObject({
      draft: '저장이 안 돼요',
      failure: 'rate_limited',
      sent: false,
    })
    expect(text(store)).toBe('잠시 뒤에 다시 보내 주세요.')
    expect(text(store, 'en')).toBe('Please try again in a little while.')
  })

  it('서버가 내용을 거부하면 그 이유를 알리고 쓴 내용은 남는다', async () => {
    const long = await failing(rejected('too_big'))
    expect(long.store.getState()).toMatchObject({ draft: '저장이 안 돼요', failure: 'too_long' })
    expect(text(long.store)).toBe('2,000자 안으로 줄여 주세요.')
    expect(text(long.store, 'en')).toBe('Keep it within 2,000 characters.')

    const empty = await failing(rejected('too_small'))
    expect(empty.store.getState()).toMatchObject({ draft: '저장이 안 돼요', failure: 'empty' })
    expect(text(empty.store)).toBe('문의 내용을 입력해 주세요.')
    expect(text(empty.store, 'en')).toBe('Enter your message.')
  })

  it('그 밖의 실패는 보내지 못했다고 알리고 쓴 내용은 남는다', async () => {
    const { store } = await failing({ status: 500, body: errorBody('INTERNAL') })
    expect(store.getState()).toMatchObject({ draft: '저장이 안 돼요', failure: 'failed' })
    expect(text(store)).toBe('문의를 보내지 못했어요. 다시 시도해 주세요.')
    expect(text(store, 'en')).toBe('We couldn’t send your message. Please try again.')
  })

  it('실패가 없으면 알릴 말도 없다', () => {
    expect(contactFailureText(null, stringsFor('ko'))).toBeNull()
  })

  it('내용을 고치면 실패 안내가 사라지고, 다시 보내면 보내진다', async () => {
    let online = false
    const { store, sent } = await setup(() => (online ? created : 'offline'))
    store.setDraft('저장이 안 돼요')
    await store.send()
    expect(store.getState().failure).toBe('unreachable')

    store.setDraft('저장이 안 돼요!')
    expect(store.getState()).toMatchObject({ draft: '저장이 안 돼요!', failure: null })

    online = true
    await store.send()
    expect(sent()).toHaveLength(2)
    expect(store.getState()).toEqual({
      draft: '',
      sending: false,
      failure: null,
      sent: true,
      email: null,
    })
  })
})

describe('입력 아래의 안내와 글자 수', () => {
  it('규칙 안에서는 무엇을 적으면 좋은지를 보통 색으로 알린다 — 빈 입력란도 붉지 않다', () => {
    const hint = { text: '안 되는 것이 있으면 링크나 화면을 함께 적어 주세요.', bad: false }
    expect(contactHint('', stringsFor('ko'))).toEqual(hint)
    expect(contactHint('안녕하세요', stringsFor('ko'))).toEqual(hint)
    expect(contactHint('hello', stringsFor('en'))).toEqual({
      text: 'Include the link or screen if something isn’t working.',
      bad: false,
    })
  })

  it('글자 수는 앞뒤 공백을 뗀 길이이고 천 단위로 끊는다', () => {
    expect(contactCounter('')).toEqual({ text: '0 / 2,000', over: false })
    expect(contactCounter('  안녕  ')).toEqual({ text: '2 / 2,000', over: false })
    expect(contactCounter('가'.repeat(1234))).toEqual({ text: '1,234 / 2,000', over: false })
    expect(contactCounter('가'.repeat(2000))).toEqual({ text: '2,000 / 2,000', over: false })
    expect(contactCounter('가'.repeat(2001))).toEqual({ text: '2,001 / 2,000', over: true })
  })
})

describe('답을 받을 계정 이메일', () => {
  const me: FakeResponse = {
    status: 200,
    body: {
      id: '7b0c9f0e-3c0f-4d4f-8a57-2f5a1b1f8a23',
      email: 'mina.park@example.com',
      name: '박민아',
      plan: 'read_only',
      locale: 'ko',
      loginProviders: ['google'],
    },
  }
  const withAccount = (account: FakeResponse) =>
    setup((request) => (request.path === '/me' ? account : created))
  const emailOf = (store: ContactStore) => store.getState().email

  it('화면을 열 때 한 번 받아 안내에 그 주소를 적는다', async () => {
    const { store, requests } = await withAccount(me)
    expect(emailOf(store)).toBeNull()

    store.start()
    store.start()
    await vi.waitFor(() => expect(emailOf(store)).toBe('mina.park@example.com'))

    expect(requests().filter((request) => request.path === '/me')).toHaveLength(1)
    const ko = stringsFor('ko').contact
    const en = stringsFor('en').contact
    expect(ko.replyTo(emailOf(store))).toBe('mina.park@example.com 주소로 답해 드려요.')
    expect(ko.sentDesc(emailOf(store))).toBe('mina.park@example.com 주소로 답해 드릴게요.')
    expect(en.replyTo(emailOf(store))).toBe('We’ll reply to mina.park@example.com.')
    expect(en.sentDesc(emailOf(store))).toBe('We’ll reply to mina.park@example.com.')
  })

  it('받지 못하면 주소 없이 적고, 문의는 그대로 보낼 수 있다', async () => {
    const { store, sent } = await withAccount({ status: 500, body: errorBody('INTERNAL') })
    store.start()
    store.setDraft('저장이 안 돼요')
    await store.send()

    expect(sent()).toHaveLength(1)
    expect(store.getState()).toMatchObject({ sent: true, failure: null, email: null })
    expect(stringsFor('ko').contact.replyTo(null)).toBe('답은 계정 이메일로 드려요.')
    expect(stringsFor('ko').contact.sentDesc(null)).toBe('계정 이메일로 답해 드릴게요.')
    expect(stringsFor('en').contact.replyTo(null)).toBe('We’ll reply to your account email.')
  })

  it('보낸 뒤에도, 다른 문의를 쓸 때도 주소는 남는다', async () => {
    const { store } = await withAccount(me)
    store.start()
    await vi.waitFor(() => expect(emailOf(store)).not.toBeNull())

    store.setDraft('저장이 안 돼요')
    await store.send()
    expect(store.getState()).toMatchObject({ sent: true, email: 'mina.park@example.com' })

    store.writeAnother()
    expect(store.getState()).toMatchObject({ sent: false, email: 'mina.park@example.com' })
  })
})
