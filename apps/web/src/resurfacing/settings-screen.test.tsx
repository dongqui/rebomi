import type { ImportedFolder, ResurfacingSettings } from '@rebomi/api-contract'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RequireSession } from '@/auth/require-session'
import { SessionProvider } from '@/auth/session'
import type { Locale } from '@/lib/locale'
import { LocaleProvider } from '@/shell/locale-context'
import {
  errorBody,
  fakeApi,
  holdRequests,
  refreshRejected,
  refreshed,
  type FakeRequest,
  type FakeResponse,
} from '@/test/fake-api'
import { ResurfacingSettingsScreen } from './settings-screen'

const replace = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }))

beforeEach(() => {
  replace.mockReset()
})

const DEFAULTS: ResurfacingSettings = {
  frequency: 'thrice_weekly',
  includedFolders: [],
  timezone: null,
  emailEnabled: false,
}

const FOLDERS: ImportedFolder[] = [
  { path: '개발 / 프론트엔드', count: 1212 },
  { path: '읽을거리', count: 128 },
]

type Options = {
  locale?: Locale
  signedOut?: boolean
  settings?: Partial<ResurfacingSettings>
  folders?: ImportedFolder[]
  /** `PUT /resurfacing/settings` 를 바꿔치기한다. 주지 않으면 서버처럼 저장한다. */
  put?: (request: FakeRequest) => FakeResponse | undefined
  /** `GET /resurfacing/settings` 를 바꿔치기한다. */
  get?: () => FakeResponse | undefined
  /** 계정 정보를 받지 못한다. */
  noAccount?: boolean
}

/** 설정을 기억하는 가짜 서버. 화면을 다시 열면 저장된 값이 온다. */
function server(options: Options = {}) {
  let saved: ResurfacingSettings = { ...DEFAULTS, ...options.settings }

  const fake = fakeApi((request) => {
    if (request.path === '/auth/refresh') return options.signedOut ? refreshRejected : refreshed
    if (request.path === '/me') {
      return options.noAccount
        ? { status: 500, body: errorBody('INTERNAL') }
        : {
            status: 200,
            body: {
              id: '2f1c1c5e-6f0b-4c0e-9d57-0b5a1b1f8a11',
              email: 'mina.park@example.com',
              name: '박민아',
              plan: 'trial',
              locale: 'ko',
              loginProviders: ['google'],
            },
          }
    }
    if (request.path === '/contents/folders') {
      return { status: 200, body: { folders: options.folders ?? [] } }
    }
    if (request.path === '/resurfacing/settings' && request.method === 'GET') {
      return options.get?.() ?? { status: 200, body: saved }
    }
    if (request.path === '/resurfacing/settings' && request.method === 'PUT') {
      const replaced = options.put?.(request)
      if (replaced) return replaced
      const patch = request.body as Partial<ResurfacingSettings>
      saved = {
        ...saved,
        ...patch,
        includedFolders: patch.includedFolders
          ? [...patch.includedFolders].sort()
          : saved.includedFolders,
      }
      return { status: 200, body: saved }
    }
    return { status: 404, body: errorBody('NOT_FOUND') }
  })

  const open = () =>
    render(
      <LocaleProvider locale={options.locale ?? 'ko'}>
        <SessionProvider client={fake.api} tokens={fake.tokens}>
          <RequireSession>
            <ResurfacingSettingsScreen client={fake.api} />
          </RequireSession>
        </SessionProvider>
      </LocaleProvider>,
    )

  return { ...fake, open, saved: () => saved }
}

const puts = (requests: FakeRequest[]) =>
  requests
    .filter((r) => r.path === '/resurfacing/settings' && r.method === 'PUT')
    .map((r) => r.body)

const radio = (name: string) => screen.findByRole<HTMLInputElement>('radio', { name })
const radioNow = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name })
const mailSwitch = (name = '메일로도 받기') =>
  screen.findByRole<HTMLInputElement>('switch', { name })
const folderBox = (name: string) => screen.findByRole<HTMLInputElement>('checkbox', { name })

describe('재노출 설정 화면', () => {
  it('제목, 빈도 네 선택지, 알림 묶음이 보인다. 정한 적 없으면 주 3회이고 메일 수신은 꺼져 있다', async () => {
    server().open()

    expect(await screen.findByRole('heading', { level: 1, name: '재노출 설정' })).toBeDefined()
    expect(screen.getByText('저장한 것을 얼마나 자주 다시 보여드릴지 정해 주세요.')).toBeDefined()
    expect(screen.getByRole('link', { name: '마이페이지로' }).getAttribute('href')).toBe(
      '/app/account',
    )

    const group = await screen.findByRole('radiogroup', { name: '얼마나 자주' })
    expect(within(group).getAllByRole('radio')).toHaveLength(4)
    expect((await radio('주 3회')).checked).toBe(true)
    expect(radioNow('끄기').checked).toBe(false)
    expect(radioNow('주 1회').checked).toBe(false)
    expect(radioNow('매일').checked).toBe(false)
    expect(screen.getByText('월 · 수 · 금요일')).toBeDefined()
    expect(screen.getByText('한 번에 5개까지, 오전 8시에 골라 드려요.')).toBeDefined()

    const mail = await mailSwitch()
    expect(mail.checked).toBe(false)
    expect(mail.disabled).toBe(false)
    expect(
      await screen.findByText('같은 날 mina.park@example.com 주소로 보내 드려요.'),
    ).toBeDefined()
    // 푸시는 앱에만 있다.
    expect(screen.queryByRole('switch', { name: '푸시 알림' })).toBeNull()
  })

  it('로그인하지 않았으면 화면을 보이지 않고 로그인 화면으로 보낸다', async () => {
    const { open, requests } = server({ signedOut: true })
    open()

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'))
    expect(screen.queryByRole('heading', { name: '재노출 설정' })).toBeNull()
    expect(requests.some((request) => request.path === '/resurfacing/settings')).toBe(false)
  })

  it('영어 문구로도 보인다', async () => {
    server({ locale: 'en', folders: FOLDERS }).open()

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Resurfacing settings' }),
    ).toBeDefined()
    expect((await radio('3 times a week')).checked).toBe(true)
    expect(screen.getByText('1,212 items')).toBeDefined()
    expect((await mailSwitch('Get them by email too')).checked).toBe(false)
    expect(screen.getByRole('link', { name: 'Back to account' })).toBeDefined()
  })

  it('계정 이메일을 받지 못하면 주소 없이 안내한다', async () => {
    server({ noAccount: true }).open()

    await mailSwitch()
    expect(await screen.findByText('같은 날 계정 이메일로 보내 드려요.')).toBeDefined()
  })

  it('설정을 받지 못하면 이유와 다시 시도 버튼을 보이고, 다시 시도하면 받는다', async () => {
    let fail = true
    server({
      get: () => (fail ? { status: 500, body: errorBody('INTERNAL') } : undefined),
    }).open()

    expect((await screen.findByRole('alert')).textContent).toBe(
      '재노출 설정을 불러오지 못했어요. 다시 시도해 주세요.',
    )
    expect(screen.queryByRole('radiogroup')).toBeNull()

    fail = false
    await userEvent.click(screen.getByRole('button', { name: '다시 시도하기' }))
    expect((await radio('주 3회')).checked).toBe(true)
  })
})

describe('빈도 (RES-6)', () => {
  it('빈도를 바꾸면 바로 저장되고, 화면을 다시 열어도 남아 있다', async () => {
    const { requests, open } = server()
    const first = open()

    await userEvent.click(await radio('매일'))
    expect(radioNow('매일').checked).toBe(true)
    await waitFor(() => expect(puts(requests)).toEqual([{ frequency: 'daily' }]))

    first.unmount()
    cleanup()
    open()
    expect((await radio('매일')).checked).toBe(true)
    expect(radioNow('주 3회').checked).toBe(false)
  })

  it('끄면 저장되고 알림 스위치가 잠긴다. 다시 열어도 꺼져 있다', async () => {
    const { requests, open, saved } = server({ settings: { emailEnabled: true } })
    const first = open()

    expect((await mailSwitch()).checked).toBe(true)
    await userEvent.click(await radio('끄기'))

    await waitFor(() => expect(puts(requests)).toEqual([{ frequency: 'off' }]))
    const mail = await mailSwitch()
    expect(mail.disabled).toBe(true)
    expect(mail.checked).toBe(false)
    expect(screen.getByText('재노출을 켜면 알림을 받을 수 있어요.')).toBeDefined()
    // 수신 동의는 지우지 않는다 — 재노출을 다시 켜면 돌아온다.
    expect(saved().emailEnabled).toBe(true)

    first.unmount()
    cleanup()
    open()
    expect((await radio('끄기')).checked).toBe(true)

    await userEvent.click(radioNow('주 1회'))
    await waitFor(() => expect(saved().frequency).toBe('weekly'))
    expect((await mailSwitch()).disabled).toBe(false)
    expect((await mailSwitch()).checked).toBe(true)
    expect(screen.queryByText('재노출을 켜면 알림을 받을 수 있어요.')).toBeNull()
  })

  it('읽기 전용 계정이라 거부되면(403) 되돌리고 그 이유를 보인다 (BILL-7)', async () => {
    const { open } = server({
      put: () => ({ status: 403, body: errorBody('PAID_PLAN_REQUIRED') }),
    })
    open()

    await userEvent.click(await radio('매일'))

    expect((await screen.findByRole('alert')).textContent).toBe(
      '체험이나 구독이 끝나서 바꿀 수 없어요.',
    )
    expect(radioNow('주 3회').checked).toBe(true)
    expect(radioNow('매일').checked).toBe(false)
  })

  it('저장하지 못하면 고르기 전으로 되돌리고 이유를 보인다', async () => {
    const { open } = server({ put: () => ({ status: 500, body: errorBody('INTERNAL') }) })
    open()

    await userEvent.click(await radio('매일'))

    expect((await screen.findByRole('alert')).textContent).toBe(
      '저장하지 못했어요. 다시 시도해 주세요.',
    )
    expect(radioNow('주 3회').checked).toBe(true)
    expect(radioNow('매일').checked).toBe(false)
  })

  it('서버에 닿지 못하면 되돌리고 연결 문제라고 알린다. 다시 바꿔 성공하면 안내가 사라진다', async () => {
    let offline = true
    const { open } = server({ put: () => (offline ? 'offline' : undefined) })
    open()

    await userEvent.click(await radio('주 1회'))
    expect((await screen.findByRole('alert')).textContent).toBe(
      '서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.',
    )
    expect(radioNow('주 3회').checked).toBe(true)

    offline = false
    await userEvent.click(radioNow('주 1회'))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(radioNow('주 1회').checked).toBe(true)
  })
})

describe('가져온 폴더 (RES-3)', () => {
  it('가져온 폴더가 없으면 폴더 묶음이 없다', async () => {
    server().open()

    await radio('주 3회')
    expect(screen.queryByRole('heading', { name: '다시 보여줄 북마크 폴더' })).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('가져온 폴더가 있으면 폴더마다 개수와 함께 보이고, 고르기 전에는 모두 빠져 있다', async () => {
    server({ folders: FOLDERS }).open()

    expect(
      await screen.findByRole('heading', { level: 2, name: '다시 보여줄 북마크 폴더' }),
    ).toBeDefined()
    expect((await folderBox('개발 / 프론트엔드')).checked).toBe(false)
    expect((await folderBox('읽을거리')).checked).toBe(false)
    expect(screen.getByText('1,212개')).toBeDefined()
    expect(screen.getByText('128개')).toBeDefined()
    expect(
      screen.getByText(
        '체크한 폴더의 북마크만 다시 보여드려요. 고르지 않은 폴더는 나오지 않아요. 직접 저장한 것은 늘 포함돼요.',
      ),
    ).toBeDefined()
  })

  it('폴더를 고르면 바로 저장되고 다시 열어도 남아 있다. 빼는 것도 같다', async () => {
    const { requests, open } = server({ folders: FOLDERS })
    const first = open()

    await userEvent.click(await folderBox('읽을거리'))
    await waitFor(() => expect(puts(requests)).toEqual([{ includedFolders: ['읽을거리'] }]))

    first.unmount()
    cleanup()
    const second = open()
    expect((await folderBox('읽을거리')).checked).toBe(true)
    expect((await folderBox('개발 / 프론트엔드')).checked).toBe(false)

    await userEvent.click(await folderBox('개발 / 프론트엔드'))
    await userEvent.click(await folderBox('읽을거리'))
    await waitFor(() =>
      expect(puts(requests).at(-1)).toEqual({ includedFolders: ['개발 / 프론트엔드'] }),
    )

    second.unmount()
    cleanup()
    open()
    expect((await folderBox('개발 / 프론트엔드')).checked).toBe(true)
    expect((await folderBox('읽을거리')).checked).toBe(false)
  })

  it('저장하지 못하면 고르기 전으로 되돌리고 이유를 보인다', async () => {
    const { open } = server({
      folders: FOLDERS,
      settings: { includedFolders: ['읽을거리'] },
      put: () => ({ status: 500, body: errorBody('INTERNAL') }),
    })
    open()

    await userEvent.click(await folderBox('개발 / 프론트엔드'))

    expect((await screen.findByRole('alert')).textContent).toBe(
      '저장하지 못했어요. 다시 시도해 주세요.',
    )
    expect((await folderBox('개발 / 프론트엔드')).checked).toBe(false)
    expect((await folderBox('읽을거리')).checked).toBe(true)
  })
})

describe('이메일 수신 (RES-8)', () => {
  it('켜면 바로 저장되고 다시 열어도 켜져 있다. 끄는 것도 같다', async () => {
    const { requests, open } = server()
    const first = open()

    await userEvent.click(await mailSwitch())
    expect((await mailSwitch()).checked).toBe(true)
    await waitFor(() => expect(puts(requests)).toEqual([{ emailEnabled: true }]))

    first.unmount()
    cleanup()
    const second = open()
    expect((await mailSwitch()).checked).toBe(true)

    await userEvent.click(await mailSwitch())
    await waitFor(() => expect(puts(requests).at(-1)).toEqual({ emailEnabled: false }))

    second.unmount()
    cleanup()
    open()
    expect((await mailSwitch()).checked).toBe(false)
  })

  it('저장하지 못하면 꺼진 채로 되돌리고 이유를 보인다', async () => {
    const { open } = server({ put: () => ({ status: 500, body: errorBody('INTERNAL') }) })
    open()

    await userEvent.click(await mailSwitch())

    expect((await screen.findByRole('alert')).textContent).toBe(
      '저장하지 못했어요. 다시 시도해 주세요.',
    )
    expect((await mailSwitch()).checked).toBe(false)
  })
})

describe('불러오는 동안 (Issue #197)', () => {
  it('설정을 받는 동안에는 자리를 잡아 둔 뼈대를 보이고, 받으면 뼈대가 없다', async () => {
    const { open } = server()
    const release = holdRequests((path) => path === '/resurfacing/settings')
    open()

    const loading = await screen.findByRole('status')
    expect(loading.textContent).toContain('불러오는 중이에요')
    expect(loading.querySelector('[aria-hidden="true"] .bg-fill')).not.toBeNull()
    expect(screen.queryByRole('radiogroup')).toBeNull()

    release()
    expect((await radio('주 3회')).checked).toBe(true)
    expect(screen.queryByRole('status')).toBeNull()
  })
})
