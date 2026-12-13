import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RequireSession } from '@/auth/require-session'
import { SessionProvider } from '@/auth/session'
import type { Locale } from '@/lib/locale'
import { LocaleProvider } from '@/shell/locale-context'
import {
  errorBody,
  fakeApi,
  refreshRejected,
  refreshed,
  type FakeRequest,
  type FakeResponse,
} from '@/test/fake-api'
import { ContactScreen } from './contact-screen'

const replace = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }))

beforeEach(() => {
  replace.mockReset()
})

const ID = '7d3c5a0e-1b62-4d0b-8a52-6f6f0a2f4c11'
const CREATED: FakeResponse = { status: 201, body: { id: ID } }

function validationFailed(code: 'too_small' | 'too_big'): FakeResponse {
  return {
    status: 400,
    body: {
      error: {
        code: 'VALIDATION_FAILED',
        message: 'VALIDATION_FAILED',
        details: [{ code, path: ['message'], message: code }],
      },
    },
  }
}

type Options = {
  locale?: Locale
  signedOut?: boolean
  /** 웹의 버전. `null` 이면 모르는 것이다. */
  appVersion?: string | null
  /** `POST /inquiries` 를 바꿔치기한다. */
  inquiry?: (request: FakeRequest) => FakeResponse
  /** 계정 이메일. 주면 `GET /me` 가 답하고, 없으면 실패한다(주소를 모르는 화면). */
  email?: string
}

function server(options: Options = {}) {
  const appVersion = options.appVersion === null ? undefined : (options.appVersion ?? '0.1.0')
  const fake = fakeApi((request) => {
    if (request.path === '/auth/refresh') return options.signedOut ? refreshRejected : refreshed
    if (request.path === '/me' && request.method === 'GET' && options.email) {
      return {
        status: 200,
        body: {
          id: '2f1c1c5e-6f0b-4c0e-9d57-0b5a1b1f8a11',
          email: options.email,
          name: null,
          plan: 'read_only',
          locale: null,
          loginProviders: ['google'],
        },
      }
    }
    if (request.path === '/inquiries' && request.method === 'POST') {
      return options.inquiry ? options.inquiry(request) : CREATED
    }
    return { status: 404, body: errorBody('NOT_FOUND') }
  })

  const open = () =>
    render(
      <LocaleProvider locale={options.locale ?? 'ko'}>
        <SessionProvider client={fake.api} tokens={fake.tokens}>
          <RequireSession>
            <ContactScreen client={fake.api} appVersion={appVersion} />
          </RequireSession>
        </SessionProvider>
      </LocaleProvider>,
    )

  return { ...fake, open }
}

const inquiries = (requests: FakeRequest[]) =>
  requests.filter((request) => request.path === '/inquiries')

async function write(text: string, label = '문의 내용') {
  const field = await screen.findByLabelText<HTMLTextAreaElement>(label)
  await userEvent.clear(field)
  if (text) {
    // 한 글자씩 치면 느리다. 붙여 넣는다.
    field.focus()
    await userEvent.paste(text)
  }
  return field
}

const sendButton = (name = '보내기') => screen.getByRole<HTMLButtonElement>('button', { name })

describe('문의 폼', () => {
  it('제목, 안내, 입력란, 글자 수, 보내기 버튼이 보인다', async () => {
    server().open()

    expect(await screen.findByRole('heading', { level: 1, name: '문의하기' })).toBeDefined()
    expect(
      screen.getByText('불편한 점이나 바라는 점을 알려 주세요. 메일로 답해 드려요.'),
    ).toBeDefined()
    // 계정 이메일을 받지 못하면 주소 없이 적는다.
    expect(screen.getByText('답은 계정 이메일로 드려요.')).toBeDefined()
    const field = screen.getByLabelText<HTMLTextAreaElement>('문의 내용')
    expect(field.tagName).toBe('TEXTAREA')
    expect(field.placeholder).toBe('무엇을 도와드릴까요?')
    const hint = screen.getByText('안 되는 것이 있으면 링크나 화면을 함께 적어 주세요.')
    expect(hint.className).toContain('text-muted')
    expect(screen.getByTestId('contact-count').textContent).toBe('0 / 2,000')
    expect(sendButton().disabled).toBe(true)
    expect(screen.getByRole('link', { name: '마이페이지로' }).getAttribute('href')).toBe(
      '/app/account',
    )
  })

  it('로그인하지 않았으면 화면을 보이지 않고 로그인 화면으로 보낸다', async () => {
    const { open } = server({ signedOut: true })
    open()

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'))
    expect(screen.queryByRole('heading', { name: '문의하기' })).toBeNull()
  })

  it('답이 갈 계정 이메일을 폼과 보낸 뒤의 확인에 적는다', async () => {
    const { open } = server({ email: 'mina.park@example.com' })
    open()

    expect(await screen.findByText('mina.park@example.com 주소로 답해 드려요.')).toBeDefined()
    expect(screen.queryByText('답은 계정 이메일로 드려요.')).toBeNull()

    await write('안녕하세요')
    await userEvent.click(sendButton())

    const confirmation = await screen.findByRole('status')
    expect(confirmation.textContent).toContain('mina.park@example.com 주소로 답해 드릴게요.')
  })

  it('영어 화면에서도 답이 갈 계정 이메일을 적는다', async () => {
    const { open } = server({ locale: 'en', email: 'mina.park@example.com' })
    open()

    expect(await screen.findByText('We’ll reply to mina.park@example.com.')).toBeDefined()

    await write('Hello', 'Your message')
    await userEvent.click(sendButton('Send'))

    const confirmation = await screen.findByRole('status')
    expect(confirmation.textContent).toContain('We’ll reply to mina.park@example.com.')
  })

  it('문의를 보내면 보냈다는 확인이 보이고 입력란이 비워진다', async () => {
    const { requests, open } = server({ appVersion: '1.2.3' })
    open()

    await write('  저장이 안 돼요.\n두 번 눌렀어요.  ')
    expect(screen.getByTestId('contact-count').textContent).toBe('19 / 2,000')
    await userEvent.click(sendButton())

    const confirmation = await screen.findByRole('status')
    expect(confirmation.textContent).toContain('문의를 보냈어요')
    expect(confirmation.textContent).toContain('계정 이메일로 답해 드릴게요.')
    // 앞뒤 공백을 떼고, 클라이언트 종류와 버전을 함께 보낸다.
    expect(inquiries(requests).map((request) => request.body)).toEqual([
      { message: '저장이 안 돼요.\n두 번 눌렀어요.', client: 'web', appVersion: '1.2.3' },
    ])
    expect(inquiries(requests)[0]?.authorization).toBe('Bearer access-2')

    // 확인이 폼을 대신한다.
    expect(screen.queryByLabelText('문의 내용')).toBeNull()
    expect(screen.getByRole('link', { name: '마이페이지로' }).getAttribute('href')).toBe(
      '/app/account',
    )

    // 다시 쓰면 빈 폼이다.
    await userEvent.click(screen.getByRole('button', { name: '다른 문의 쓰기' }))
    const field = screen.getByLabelText<HTMLTextAreaElement>('문의 내용')
    expect(field.value).toBe('')
    expect(screen.getByTestId('contact-count').textContent).toBe('0 / 2,000')
    expect(screen.queryByRole('status')).toBeNull()
    expect(sendButton().disabled).toBe(true)
  })

  it('버전을 모르면 버전 없이 보낸다', async () => {
    const { requests, open } = server({ appVersion: null })
    open()

    await write('안녕하세요')
    await userEvent.click(sendButton())

    await screen.findByRole('status')
    expect(inquiries(requests)[0]?.body).toEqual({ message: '안녕하세요', client: 'web' })
  })

  it('빈 문의는 보내지지 않는다', async () => {
    const { requests, open } = server()
    open()

    const field = await write('   \n  ')
    expect(sendButton().disabled).toBe(true)

    // 버튼이 꺼져 있어도 폼 제출은 다른 길로 올 수 있다.
    field.closest('form')?.requestSubmit()
    await userEvent.click(sendButton())

    expect(inquiries(requests)).toHaveLength(0)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('2000자까지는 보내지고, 2000자를 넘으면 보내지지 않고 이유가 붉게 보인다', async () => {
    const { requests, open } = server()
    open()

    // 입력을 자르지 않는다.
    const field = await write('가'.repeat(2001))
    expect(field.value).toHaveLength(2001)
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByTestId('contact-count').textContent).toBe('2,001 / 2,000')
    expect(screen.getByTestId('contact-count').className).toContain('text-danger')
    // 안내가 줄이라는 말로 바뀌어 붉게 보인다.
    expect(screen.getByRole('alert').textContent).toBe('2,000자 안으로 줄여 주세요.')
    expect(screen.getByRole('alert').className).toContain('text-danger')
    expect(screen.queryByText('안 되는 것이 있으면 링크나 화면을 함께 적어 주세요.')).toBeNull()
    expect(sendButton().disabled).toBe(true)

    field.closest('form')?.requestSubmit()
    expect(inquiries(requests)).toHaveLength(0)

    // 한 글자 지우면 2000자다.
    await userEvent.type(field, '{Backspace}')
    expect(field.getAttribute('aria-invalid')).toBe('false')
    expect(screen.getByText('안 되는 것이 있으면 링크나 화면을 함께 적어 주세요.')).toBeDefined()
    expect(screen.getByTestId('contact-count').className).not.toContain('text-danger')
    await userEvent.click(sendButton())

    await screen.findByRole('status')
    expect(inquiries(requests)).toHaveLength(1)
    expect((inquiries(requests)[0]?.body as { message: string }).message).toHaveLength(2000)
  })

  it('앞뒤 공백은 길이에 세지 않는다', async () => {
    const { requests, open } = server()
    open()

    await write(`  ${'가'.repeat(2000)}  `)
    expect(screen.getByTestId('contact-count').textContent).toBe('2,000 / 2,000')
    await userEvent.click(sendButton())

    await screen.findByRole('status')
    expect(inquiries(requests)).toHaveLength(1)
  })

  it('보내기에 실패하면 알리고 쓴 내용은 남아 있다. 서버에 닿지 못한 것은 다르게 알린다', async () => {
    let response: FakeResponse = { status: 500, body: errorBody('INTERNAL') }
    const { requests, open } = server({ inquiry: () => response })
    open()

    const field = await write('저장이 안 돼요.')
    await userEvent.click(sendButton())

    expect((await screen.findByRole('alert')).textContent).toBe(
      '문의를 보내지 못했어요. 다시 시도해 주세요.',
    )
    expect(field.value).toBe('저장이 안 돼요.')
    expect(screen.queryByRole('status')).toBeNull()
    expect(sendButton().disabled).toBe(false)

    response = 'offline'
    await userEvent.click(sendButton())
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        '서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.',
      ),
    )
    expect(field.value).toBe('저장이 안 돼요.')

    // 다시 보내면 간다.
    response = CREATED
    await userEvent.click(sendButton())
    await screen.findByRole('status')
    expect(inquiries(requests)).toHaveLength(3)
  })

  it('너무 자주 보내면 잠시 뒤에 다시 보내라고 알리고 쓴 내용은 남아 있다', async () => {
    const { open } = server({
      inquiry: () => ({ status: 429, body: errorBody('RATE_LIMITED') }),
    })
    open()

    const field = await write('또 문의드려요.')
    await userEvent.click(sendButton())

    expect((await screen.findByRole('alert')).textContent).toBe('잠시 뒤에 다시 보내 주세요.')
    expect(field.value).toBe('또 문의드려요.')
  })

  it.each([
    ['too_small', '문의 내용을 입력해 주세요.'],
    ['too_big', '2,000자 안으로 줄여 주세요.'],
  ] as const)('서버가 %s 로 거부하면 이유를 알리고 쓴 내용을 남긴다', async (code, message) => {
    const { open } = server({ inquiry: () => validationFailed(code) })
    open()

    const field = await write('안녕하세요')
    await userEvent.click(sendButton())

    expect((await screen.findByRole('alert')).textContent).toBe(message)
    expect(field.value).toBe('안녕하세요')
  })

  it('내용을 고치면 실패 안내가 사라진다', async () => {
    const { open } = server({ inquiry: () => ({ status: 500, body: errorBody('INTERNAL') }) })
    open()

    const field = await write('안녕하세요')
    await userEvent.click(sendButton())
    await screen.findByRole('alert')

    await userEvent.type(field, '!')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(field.value).toBe('안녕하세요!')
  })

  it('보내는 동안에는 버튼이 꺼지고, 두 번 제출해도 한 번만 보낸다', async () => {
    server().open()
    const field = await write('안녕하세요')

    // 문의 요청만 붙잡아 두고, 놓아줄 때 답한다.
    let release = () => {}
    const requests: string[] = []
    const fakeFetch = globalThis.fetch
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
      if (new URL(input).pathname !== '/inquiries') return fakeFetch(input, init)
      requests.push(String(init?.body))
      return new Promise<Response>((resolve) => {
        release = () => resolve(new Response(JSON.stringify({ id: ID }), { status: 201 }))
      })
    })

    const form = field.closest('form')
    form?.requestSubmit()
    form?.requestSubmit()

    const busy = await screen.findByRole<HTMLButtonElement>('button', { name: '보내는 중이에요' })
    expect(busy.disabled).toBe(true)
    expect(busy.getAttribute('aria-busy')).toBe('true')
    form?.requestSubmit()
    await waitFor(() => expect(requests).toHaveLength(1))

    release()
    await screen.findByRole('status')
    expect(requests).toHaveLength(1)
  })

  it('브라우저 언어가 영어면 영어로 보인다', async () => {
    let response: FakeResponse = { status: 429, body: errorBody('RATE_LIMITED') }
    const { open } = server({ locale: 'en', inquiry: () => response })
    open()

    expect(await screen.findByRole('heading', { level: 1, name: 'Contact us' })).toBeDefined()
    expect(
      screen.getByText('Tell us what went wrong or what you’d like to see. We’ll reply by email.'),
    ).toBeDefined()
    expect(screen.getByText('We’ll reply to your account email.')).toBeDefined()
    expect(screen.getByText('Include the link or screen if something isn’t working.')).toBeDefined()
    expect(screen.getByLabelText<HTMLTextAreaElement>('Your message').placeholder).toBe(
      'What can we help with?',
    )
    expect(screen.getByRole('link', { name: 'Back to account' })).toBeDefined()

    await write('Hello', 'Your message')
    expect(screen.getByTestId('contact-count').textContent).toBe('5 / 2,000')
    await userEvent.click(sendButton('Send'))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Please try again in a little while.',
    )

    response = { status: 500, body: errorBody('INTERNAL') }
    await userEvent.click(sendButton('Send'))
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'We couldn’t send your message. Please try again.',
      ),
    )

    response = CREATED
    await userEvent.click(sendButton('Send'))
    const confirmation = await screen.findByRole('status')
    expect(confirmation.textContent).toContain('Message sent')
    expect(confirmation.textContent).toContain('We’ll reply to your account email.')
    expect(screen.getByRole('button', { name: 'Write another' })).toBeDefined()
  })

  it('보낸 문의의 목록이나 답은 없다', async () => {
    const { requests, open } = server()
    open()

    await write('안녕하세요')
    await userEvent.click(sendButton())
    await screen.findByRole('status')

    // 문의에 관해 서버에 보내는 것은 접수 하나뿐이다.
    expect(inquiries(requests).map((request) => request.method)).toEqual(['POST'])
    expect(screen.queryByRole('list')).toBeNull()
  })
})
