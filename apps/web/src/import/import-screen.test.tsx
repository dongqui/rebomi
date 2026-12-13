import type { Account, Import, PlanName } from '@rebomi/api-contract'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RequireSession } from '@/auth/require-session'
import { SessionProvider } from '@/auth/session'
import type { Locale } from '@/lib/locale'
import { LocaleProvider } from '@/shell/locale-context'
import {
  errorBody,
  fakeApi,
  holdRequests,
  refreshed,
  type FakeRequest,
  type FakeResponse,
} from '@/test/fake-api'
import { IMPORT_STORAGE_KEY, ImportScreen } from './import-screen'

const replace = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }))

beforeEach(() => {
  replace.mockReset()
})

afterEach(() => {
  window.localStorage.clear()
})

const ID = '0b8f3f0e-4a3e-4c58-9a0b-0a8f8f1f2d11'
const BOOKMARKS = '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="https://a.test/">a</A></DL>'

function anImport(overrides: Partial<Import> = {}): Import {
  return {
    id: ID,
    createdAt: '2026-12-04T00:00:00.000Z',
    total: 1320,
    registered: 1284,
    duplicates: 36,
    skipped: 0,
    processed: 0,
    ...overrides,
  }
}

function account(plan: PlanName): Account {
  return {
    id: '2f1c1c5e-6f0b-4c0e-9d57-0b5a1b1f8a11',
    email: 'mina.park@example.com',
    name: '박민아',
    plan,
    locale: 'ko',
    loginProviders: ['google'],
  }
}

type Options = {
  locale?: Locale
  plan?: PlanName
  /** `GET /me` 를 바꿔치기한다. */
  me?: (request: FakeRequest) => FakeResponse
  /** `POST /imports` 의 응답. 부를 때마다 다음 것을 쓰고, 마지막 것은 되풀이한다. */
  uploads?: FakeResponse[]
  /** `GET /imports/:id` 의 응답. 부를 때마다 다음 것을 쓰고, 마지막 것은 되풀이한다. */
  polls?: FakeResponse[]
}

const ok = (body: Import, status = 200): FakeResponse => ({ status, body })

function server(options: Options = {}) {
  const uploads = [...(options.uploads ?? [ok(anImport(), 201)])]
  const polls = [...(options.polls ?? [ok(anImport())])]
  const next = (queue: FakeResponse[]) => (queue.length > 1 ? queue.shift()! : queue[0]!)

  const fake = fakeApi((request) => {
    if (request.path === '/auth/refresh') return refreshed
    if (request.path === '/me' && request.method === 'GET') {
      return options.me
        ? options.me(request)
        : { status: 200, body: account(options.plan ?? 'paid') }
    }
    if (request.path === '/imports' && request.method === 'POST') return next(uploads)
    if (request.path === `/imports/${ID}` && request.method === 'GET') return next(polls)
    return { status: 404, body: errorBody('NOT_FOUND') }
  })

  const open = () =>
    render(
      <LocaleProvider locale={options.locale ?? 'ko'}>
        <SessionProvider client={fake.api} tokens={fake.tokens}>
          <RequireSession>
            <ImportScreen client={fake.api} pollMs={10} />
          </RequireSession>
        </SessionProvider>
      </LocaleProvider>,
    )

  const uploadsSent = () => fake.requests.filter((request) => request.path === '/imports')
  const pollsSent = () => fake.requests.filter((request) => request.path === `/imports/${ID}`)

  return { ...fake, open, uploadsSent, pollsSent }
}

const file = (content = BOOKMARKS, name = 'bookmarks.html') =>
  new File([content], name, { type: 'text/html' })

async function choose(chosen: File = file(), label = '파일 고르기') {
  // 화면은 세션과 계정 정보를 받은 뒤에 뜬다. 느린 CI에서 기본 1초를 넘긴 적이 있다.
  const input = await screen.findByLabelText<HTMLInputElement>(label, {}, { timeout: 5000 })
  await userEvent.upload(input, chosen)
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('북마크 가져오기 화면', () => {
  it('내보내는 방법과 파일을 올리는 자리를 보인다', async () => {
    server().open()

    expect(await screen.findByRole('button', { name: '파일 고르기' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1, name: '북마크 가져오기' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '먼저 Chrome에서 내보내 주세요' })).toBeTruthy()
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    expect(screen.getByText('Chrome에서 내보낸 HTML 파일')).toBeTruthy()
    expect(screen.getByRole('link', { name: '마이페이지로' }).getAttribute('href')).toBe(
      '/app/account',
    )
  })

  it('영어로도 보인다', async () => {
    server({ locale: 'en' }).open()

    expect(await screen.findByRole('button', { name: 'Choose file' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1, name: 'Import bookmarks' })).toBeTruthy()
  })

  describe('올리기와 진행 상태 (IMP-1, IMP-4)', () => {
    it('파일 내용을 올리면 등록된 수와 진행 상태가 보이고, 처리되는 대로 갱신된다', async () => {
      const { open, uploadsSent } = server({
        polls: [
          ok(anImport({ processed: 412 })),
          ok(anImport({ processed: 900 })),
          ok(anImport({ processed: 1284 })),
        ],
      })
      open()
      await choose()

      expect(await screen.findByText('북마크 1,284개를 가져왔어요')).toBeTruthy()
      expect(uploadsSent()).toHaveLength(1)
      expect(uploadsSent()[0]?.body).toEqual({ html: BOOKMARKS })
      expect(screen.getByText('이미 저장한 36개는 건너뛰었어요.')).toBeTruthy()

      // 진행 상태가 서버가 알려 주는 대로 오른다.
      const seen = new Set<string>()
      await waitFor(() => {
        const bar = screen.queryByRole('progressbar')
        if (bar) seen.add(bar.getAttribute('aria-valuenow') ?? '')
        expect(screen.getByText('1,284개를 모두 읽었어요')).toBeTruthy()
      })
      expect(seen.has('0') || seen.has('32') || seen.has('70')).toBe(true)
    })

    it('읽는 동안 전체 대비 끝난 수와 보관함으로 가는 길을 보인다', async () => {
      const { open } = server({ polls: [ok(anImport({ processed: 412 }))] })
      open()
      await choose()

      expect(await screen.findByText('412 / 1,284')).toBeTruthy()
      expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('32')
      expect(screen.getByText('페이지를 읽는 중이에요')).toBeTruthy()
      expect(screen.getByText(/이 화면을 떠나도 계속돼요/)).toBeTruthy()
      // 가져온 것의 요약은 시간을 두고 만들어진다 (BILL-6).
      expect(screen.getByText('요약은 시간을 두고 만들어져요. 하루쯤 걸릴 수 있어요.')).toBeTruthy()
      expect(screen.getByRole('link', { name: '보관함 열기' }).getAttribute('href')).toBe(
        '/app/library',
      )
    })

    it('마치면 수와 함께 정리 화면과 보관함으로 이끈다 (import.md §4)', async () => {
      const { open } = server({
        uploads: [ok(anImport({ skipped: 3, total: 1323 }), 201)],
        polls: [ok(anImport({ skipped: 3, total: 1323, processed: 1284 }))],
      })
      open()
      await choose()

      expect(await screen.findByText('1,284개를 모두 읽었어요')).toBeTruthy()
      // 요약까지 준비됐다고 하지 않는다 — 요약은 시간을 두고 만들어진다 (BILL-6).
      expect(
        screen.getByText(
          '읽을 수 있는 페이지는 제목과 본문이 준비됐어요. 요약은 시간을 두고 만들어져요. 하루쯤 걸릴 수 있어요.',
        ),
      ).toBeTruthy()
      expect(screen.getByText('이미 저장한 36개는 건너뛰었어요.')).toBeTruthy()
      expect(screen.getByText('웹 주소가 아닌 3개는 가져오지 않았어요.')).toBeTruthy()
      expect(screen.queryByRole('progressbar')).toBeNull()

      // "이어서 할 일"은 세 줄이고, 첫 줄이 다시 보여줄 폴더를 고르는 재노출 설정이다.
      const next = within(screen.getByRole('navigation', { name: '이어서 할 일' }))
      expect(next.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
        '/app/resurfacing',
        '/app/library?view=tidy',
        '/app/library',
      ])
      const folders = next.getByRole('link', { name: /다시 보여줄 폴더 고르기/ })
      expect(folders.textContent).toContain(
        '가져온 북마크는 폴더를 고르기 전까지 다시 보여드리지 않아요.',
      )
      const tidy = screen.getByRole('link', { name: /정리하기/ })
      expect(tidy.getAttribute('href')).toBe('/app/library?view=tidy')
      const library = screen.getByRole('link', { name: /보관함 열기/ })
      expect(library.getAttribute('href')).toBe('/app/library')
    })

    it('새로 등록된 것이 없으면 그렇게 알리고 진행 상태를 묻지 않는다', async () => {
      const { open, pollsSent } = server({
        uploads: [ok(anImport({ total: 5, registered: 0, duplicates: 5 }), 201)],
      })
      open()
      await choose()

      expect(await screen.findByText('새로 가져온 북마크가 없어요')).toBeTruthy()
      expect(screen.getByText('이미 저장한 5개는 건너뛰었어요.')).toBeTruthy()
      await pause(40)
      expect(pollsSent()).toHaveLength(0)
    })

    it('마친 뒤에는 진행 상태를 더 묻지 않는다', async () => {
      const { open, pollsSent } = server({
        polls: [ok(anImport({ processed: 600 })), ok(anImport({ processed: 1284 }))],
      })
      open()
      await choose()
      await screen.findByText('1,284개를 모두 읽었어요')

      const count = pollsSent().length
      await pause(60)
      expect(pollsSent()).toHaveLength(count)
    })

    it('화면을 떠나면 진행 상태를 더 묻지 않는다', async () => {
      const { open, pollsSent } = server({ polls: [ok(anImport({ processed: 412 }))] })
      const view = open()
      await choose()
      await screen.findByText('412 / 1,284')

      view.unmount()
      await pause(15)
      const count = pollsSent().length
      await pause(60)
      expect(pollsSent()).toHaveLength(count)
    })

    it('진행 상태를 받지 못해도 화면에 남아 다시 묻는다', async () => {
      const { open } = server({
        polls: [
          'offline',
          { status: 500, body: errorBody('INTERNAL') },
          ok(anImport({ processed: 412 })),
        ],
      })
      open()
      await choose()

      expect(await screen.findByText('412 / 1,284')).toBeTruthy()
      expect(screen.getByText('북마크 1,284개를 가져왔어요')).toBeTruthy()
    })

    it('끌어다 놓은 파일도 올린다', async () => {
      const { open, uploadsSent } = server()
      open()
      const zone = await screen.findByTestId('import-drop')

      fireEvent.drop(zone, { dataTransfer: { files: [file()] } })

      expect(await screen.findByText('북마크 1,284개를 가져왔어요')).toBeTruthy()
      expect(uploadsSent()[0]?.body).toEqual({ html: BOOKMARKS })
    })

    it('"다른 파일 가져오기"는 파일 고르기로 돌아간다', async () => {
      const { open } = server({ polls: [ok(anImport({ processed: 1284 }))] })
      open()
      await choose()

      await userEvent.click(await screen.findByRole('button', { name: '다른 파일 가져오기' }))

      expect(await screen.findByRole('button', { name: '파일 고르기' })).toBeTruthy()
    })
  })

  describe('돌아왔을 때', () => {
    it('읽는 중이던 가져오기를 이어서 보인다', async () => {
      const first = server({ polls: [ok(anImport({ processed: 412 }))] })
      const view = first.open()
      await choose()
      await screen.findByText('412 / 1,284')
      expect(window.localStorage.getItem(IMPORT_STORAGE_KEY)).toBe(ID)
      view.unmount()

      const second = server({ polls: [ok(anImport({ processed: 900 }))] })
      second.open()

      expect(await screen.findByText('900 / 1,284')).toBeTruthy()
      expect(second.uploadsSent()).toHaveLength(0)
    })

    it('그사이 마쳤으면 결과를 한 번 보이고 잊는다', async () => {
      window.localStorage.setItem(IMPORT_STORAGE_KEY, ID)
      server({ polls: [ok(anImport({ processed: 1284 }))] }).open()

      expect(await screen.findByText('1,284개를 모두 읽었어요')).toBeTruthy()
      // 잊는 것은 그린 뒤의 이펙트다.
      await waitFor(() => expect(window.localStorage.getItem(IMPORT_STORAGE_KEY)).toBeNull())
    })

    it('찾을 수 없는 가져오기는 잊고 파일 고르기를 보인다', async () => {
      window.localStorage.setItem(IMPORT_STORAGE_KEY, ID)
      server({ polls: [{ status: 404, body: errorBody('NOT_FOUND') }] }).open()

      expect(await screen.findByRole('button', { name: '파일 고르기' })).toBeTruthy()
      expect(window.localStorage.getItem(IMPORT_STORAGE_KEY)).toBeNull()
    })
  })

  describe('거부 (import.md §6)', () => {
    it('북마크 형식이 아닌 파일은 서버가 거부한 이유를 보인다', async () => {
      const { open, uploadsSent } = server({
        uploads: [{ status: 400, body: errorBody('NOT_BOOKMARKS_FILE') }],
      })
      open()
      await choose(file('<html><body>hello</body></html>', 'page.html'))

      const alert = await screen.findByRole('alert')
      expect(alert.textContent).toBe(
        'Chrome 북마크 파일이 아니에요. Chrome에서 내보낸 HTML 파일을 올려 주세요.',
      )
      expect(uploadsSent()).toHaveLength(1)
      expect(screen.getByTestId('import-drop').dataset.bad).toBe('true')
      // 다른 파일을 고를 수 있다.
      expect(screen.getByRole<HTMLButtonElement>('button', { name: '파일 고르기' }).disabled).toBe(
        false,
      )
    })

    it('가져올 주소가 없는 파일은 그 이유를 보인다', async () => {
      server({ uploads: [{ status: 400, body: errorBody('NO_BOOKMARKS_FOUND') }] }).open()
      await choose()

      expect((await screen.findByRole('alert')).textContent).toBe(
        '이 파일에는 가져올 수 있는 북마크가 없어요.',
      )
    })

    it('빈 파일은 올리지 않고 북마크 파일이 아니라고 알린다', async () => {
      const { open, uploadsSent } = server()
      open()
      await choose(file(''))

      expect((await screen.findByRole('alert')).textContent).toMatch(
        /Chrome 북마크 파일이 아니에요/,
      )
      expect(uploadsSent()).toHaveLength(0)
    })

    it('너무 큰 파일은 올리지 않고 이유를 보인다', async () => {
      const { open, uploadsSent } = server()
      open()
      const big = file()
      Object.defineProperty(big, 'size', { value: 50_000_000 })
      await choose(big)

      expect((await screen.findByRole('alert')).textContent).toBe(
        '파일이 너무 커요. 북마크를 나눠서 내보낸 뒤 다시 올려 주세요.',
      )
      expect(uploadsSent()).toHaveLength(0)
    })

    it('서버가 크기 때문에 거부해도 같은 이유를 보인다', async () => {
      server({ uploads: [{ status: 413, body: errorBody('VALIDATION_FAILED') }] }).open()
      await choose()

      expect((await screen.findByRole('alert')).textContent).toMatch(/파일이 너무 커요/)
    })
  })

  describe('실패와 다시 시도', () => {
    it('서버에 닿지 못하면 화면에 남고, 다시 시도하면 같은 파일을 올린다', async () => {
      const { open, uploadsSent } = server({ uploads: ['offline', ok(anImport(), 201)] })
      open()
      await choose()

      const alert = await screen.findByRole('alert')
      expect(alert.textContent).toMatch(/연결/)
      await userEvent.click(screen.getByRole('button', { name: '다시 시도' }))

      expect(await screen.findByText('북마크 1,284개를 가져왔어요')).toBeTruthy()
      expect(uploadsSent()).toHaveLength(2)
      expect(uploadsSent()[1]?.body).toEqual({ html: BOOKMARKS })
    })

    it('서버 오류도 화면에 남고 다시 시도할 수 있다', async () => {
      const { open } = server({
        uploads: [{ status: 500, body: errorBody('INTERNAL') }, ok(anImport(), 201)],
      })
      open()
      await choose()

      expect((await screen.findByRole('alert')).textContent).toBe(
        '가져오지 못했어요. 다시 시도해 주세요.',
      )
      await userEvent.click(screen.getByRole('button', { name: '다시 시도' }))
      expect(await screen.findByText('북마크 1,284개를 가져왔어요')).toBeTruthy()
    })
  })

  describe('읽기 전용 안내 (billing BILL-2·BILL-7, #97 → #221)', () => {
    it('읽기 전용 사용자에게는 파일을 받지 않고 이유와 "구독하기"를 보인다', async () => {
      const { open, uploadsSent } = server({ plan: 'read_only' })
      open()

      const notice = await screen.findByTestId('import-read-only-notice')
      expect(within(notice).getByText('지금은 북마크를 가져올 수 없어요')).toBeTruthy()
      expect(
        within(notice).getByText(
          '체험이나 구독이 끝났어요. 구독하면 Chrome 북마크를 개수 제한 없이 가져올 수 있어요.',
        ),
      ).toBeTruthy()
      expect(screen.queryByRole('button', { name: '파일 고르기' })).toBeNull()
      expect(screen.queryByLabelText('파일 고르기')).toBeNull()
      // 요금제 화면으로 이끈다.
      expect(within(notice).getByRole('link', { name: '구독하기' }).getAttribute('href')).toBe(
        '/app/plan',
      )
      expect(uploadsSent()).toHaveLength(0)
      expect(document.body.textContent).not.toMatch(/무료|유료 기능/)
    })

    it('체험 사용자는 파일을 올릴 수 있다', async () => {
      const { open, uploadsSent } = server({ plan: 'trial' })
      open()

      expect(await screen.findByRole('button', { name: '파일 고르기' })).toBeTruthy()
      expect(screen.queryByTestId('import-read-only-notice')).toBeNull()

      await choose()

      expect(await screen.findByText('북마크 1,284개를 가져왔어요')).toBeTruthy()
      expect(uploadsSent()).toHaveLength(1)
    })

    it('화면이 유료로 알고 있어도 서버가 거부하면 읽기 전용이라고 안내한다', async () => {
      const { open, uploadsSent } = server({
        plan: 'paid',
        uploads: [{ status: 403, body: errorBody('PAID_PLAN_REQUIRED') }],
      })
      open()
      await choose()

      expect(await screen.findByTestId('import-read-only-notice')).toBeTruthy()
      expect(uploadsSent()).toHaveLength(1)
      expect(screen.queryByRole('button', { name: '파일 고르기' })).toBeNull()
    })

    it('요금제를 알 수 없으면 파일을 받고, 판정은 서버가 한다', async () => {
      const { open } = server({
        me: () => ({ status: 500, body: errorBody('INTERNAL') }),
        uploads: [{ status: 403, body: errorBody('PAID_PLAN_REQUIRED') }],
      })
      open()
      await choose()

      expect(await screen.findByTestId('import-read-only-notice')).toBeTruthy()
    })

    it('영어 안내', async () => {
      server({ plan: 'read_only', locale: 'en' }).open()

      expect(await screen.findByText('You can’t import bookmarks right now')).toBeTruthy()
      expect(
        screen.getByText(
          'Your trial or subscription has ended. Subscribe to bring in your Chrome bookmarks, as many as you have.',
        ),
      ).toBeTruthy()
      expect(screen.getByRole('link', { name: 'Subscribe' }).getAttribute('href')).toBe('/app/plan')
    })
  })
})

describe('불러오는 동안 (Issue #197)', () => {
  it('요금제를 받는 동안에는 파일 올리기 자리를 잡아 둔 뼈대를 보이고, 받으면 뼈대가 없다', async () => {
    const { open } = server()
    const release = holdRequests((path) => path === '/me')
    open()

    const loading = await screen.findByRole('status')
    expect(loading.textContent).toContain('불러오는 중이에요')
    expect(loading.querySelector('[aria-hidden="true"] .bg-fill')).not.toBeNull()
    expect(screen.queryByTestId('import-drop')).toBeNull()

    release()
    expect(await screen.findByTestId('import-drop')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  })
})
