import type { Content, ResurfacingFeed, ResurfacingSettings } from '@rebomi/api-contract'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider } from '@/auth/session'
import type { Locale } from '@/lib/locale'
import { HomeScreen } from '@/library/home-screen'
import { LibraryProvider } from '@/library/library-provider'
import { SearchProvider } from '@/search/search-provider'
import { AppShell } from '@/shell/app-shell'
import { LocaleProvider } from '@/shell/locale-context'
import {
  errorBody,
  fakeApi,
  holdRequests,
  refreshed,
  type FakeRequest,
  type FakeResponse,
} from '@/test/fake-api'
import { ToastProvider } from '@/ui/toast'
import { ResurfacingProvider } from './resurfacing-provider'
import { MAIL_ASK_STORAGE_KEY } from './use-mail-ask'

/*
 * 홈에서 회차를 처음 볼 때 한 번 권하는 메일 수신 (resurfacing.md §5 이메일, RES-8).
 */

vi.mock('next/navigation', () => ({
  usePathname: () => '/app',
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}))

const NOW = new Date('2026-11-13T06:00:30.000Z')

const CONTENT: Content = {
  id: '00000000-0000-4000-8000-000000000001',
  url: 'https://example.com/1',
  title: '쉬는 법',
  description: null,
  domain: 'example.com',
  imageUrl: null,
  savedAt: '2026-11-01T06:00:00.000Z',
  source: 'web',
  archiveState: 'saved',
  linkState: 'ok',
  extractionLevel: 'full',
  summaryStatus: 'done',
  summary: '쉬는 법의 요약이다.',
  summaryPoints: [],
  metadataStatus: 'done',
  resurfacingIncluded: true,
  note: null,
}

const WITH_ROUND: ResurfacingFeed = {
  round: {
    id: '11111111-1111-4111-8111-111111111111',
    date: '2026-11-13',
    createdAt: '2026-11-12T23:00:00.000Z',
    total: 1,
  },
  cards: [{ content: CONTENT, openedAt: null }],
}
const NO_ROUND: ResurfacingFeed = { round: null, cards: [] }

type Options = {
  locale?: Locale
  feed?: ResurfacingFeed
  settings?: Partial<ResurfacingSettings>
  /** 설정을 받지 못한다. */
  settingsBroken?: boolean
  put?: () => FakeResponse | undefined
}

/** 설정을 기억하는 가짜 서버와 그 위의 홈. `open` 을 다시 부르면 새로 들어온 것이다. */
function server(options: Options = {}) {
  let saved: ResurfacingSettings = {
    frequency: 'thrice_weekly',
    includedFolders: [],
    timezone: null,
    emailEnabled: false,
    ...options.settings,
  }

  const fake = fakeApi((request) => {
    if (request.path === '/auth/refresh') return refreshed
    if (request.path === '/resurfacing/feed') {
      return { status: 200, body: options.feed ?? WITH_ROUND }
    }
    if (request.path === '/contents' && request.method === 'GET') {
      return { status: 200, body: { items: [CONTENT], nextCursor: null } }
    }
    if (request.path === '/resurfacing/settings' && request.method === 'GET') {
      return options.settingsBroken
        ? { status: 500, body: errorBody('INTERNAL') }
        : { status: 200, body: saved }
    }
    if (request.path === '/resurfacing/settings' && request.method === 'PUT') {
      const replaced = options.put?.()
      if (replaced) return replaced
      saved = { ...saved, ...(request.body as Partial<ResurfacingSettings>) }
      return { status: 200, body: saved }
    }
    return { status: 404, body: errorBody('NOT_FOUND') }
  })

  /** `/app` 의 틀. `page` 가 그 안의 화면이다 — 화면을 바꿔도 틀의 상태는 남는다. */
  const frame = (page: ReactNode) => (
    <LocaleProvider locale={options.locale ?? 'ko'}>
      <SessionProvider client={fake.api} tokens={fake.tokens}>
        <ToastProvider>
          <LibraryProvider client={fake.api} pollMs={10_000}>
            <ResurfacingProvider client={fake.api}>
              <SearchProvider client={fake.api}>
                <AppShell>{page}</AppShell>
              </SearchProvider>
            </ResurfacingProvider>
          </LibraryProvider>
        </ToastProvider>
      </SessionProvider>
    </LocaleProvider>
  )
  const homePage = <HomeScreen now={() => NOW} />

  const open = async () => {
    await fake.tokens.set({ accessToken: 'access-1', refreshToken: null })
    const view = render(frame(homePage))
    return {
      ...view,
      /** 다른 화면으로 갔다가(틀은 그대로) 홈으로 돌아온다. */
      leave: () => view.rerender(frame(<p>다른 화면</p>)),
      comeBack: () => view.rerender(frame(homePage)),
    }
  }

  /** 다른 화면(재노출 설정)에서 바꾼 것. */
  const change = (patch: Partial<ResurfacingSettings>) => {
    saved = { ...saved, ...patch }
  }
  return { ...fake, open, change, saved: () => saved }
}

const ASK = '메일로도 받아 보시겠어요?'
const ask = () => screen.findByRole('group', { name: ASK })
const noAsk = () => expect(screen.queryByRole('group', { name: ASK })).toBeNull()
const settingsCalls = (requests: FakeRequest[], method: string) =>
  requests.filter((r) => r.path === '/resurfacing/settings' && r.method === method)
/** 홈이 다 뜰 때까지 기다린다. */
const home = () => screen.findByRole('heading', { name: '오늘의 재발견' })
const cardShown = () => screen.findByRole('heading', { name: '쉬는 법', level: 2 })

afterEach(() => {
  window.localStorage.clear()
})

describe('홈의 메일 수신 권유 (RES-8)', () => {
  it('회차가 있고 메일 수신이 꺼져 있으면 카드 위에 한 번 권한다', async () => {
    const { open } = server()
    await open()

    const box = within(await ask())
    expect(
      box.getByText(
        '다시 보여드리는 날 아침에 계정 이메일로도 보내 드려요. 재노출 설정에서 언제든 끌 수 있어요.',
      ),
    ).toBeDefined()
    expect(box.getByRole('button', { name: '메일로 받기' })).toBeDefined()
    expect(box.getByRole('button', { name: '괜찮아요' })).toBeDefined()
    // 카드는 그대로 볼 수 있다.
    expect(await cardShown()).toBeDefined()
  })

  it('권할지 정해지기 전에는 카드를 보이지 않는다 — 권유가 나중에 끼어 카드를 밀지 않는다', async () => {
    const { open } = server()
    const release = holdRequests((path) => path === '/resurfacing/settings')
    await open()

    expect(await home()).toBeDefined()
    expect(await screen.findByTestId('resurfacing-skeleton-deck')).toBeDefined()
    expect(screen.queryByRole('heading', { name: '쉬는 법', level: 2 })).toBeNull()
    noAsk()

    release()

    expect(await ask()).toBeDefined()
    expect(await cardShown()).toBeDefined()
  })

  it('이 브라우저에서 이미 답했으면 설정을 기다리지 않고 카드를 보인다', async () => {
    window.localStorage.setItem(MAIL_ASK_STORAGE_KEY, 'done')
    const { open, requests } = server()
    holdRequests((path) => path === '/resurfacing/settings')
    await open()

    expect(await cardShown()).toBeDefined()
    expect(settingsCalls(requests, 'GET')).toHaveLength(0)
  })

  it('받겠다고 하면 이메일 수신이 켜지고, 다시 들어와도 묻지 않는다', async () => {
    const { requests, open, saved } = server()
    const first = await open()

    await userEvent.click(within(await ask()).getByRole('button', { name: '메일로 받기' }))

    await waitFor(() => noAsk())
    expect(settingsCalls(requests, 'PUT').map((r) => r.body)).toEqual([{ emailEnabled: true }])
    expect(saved().emailEnabled).toBe(true)
    expect(await screen.findByText('이제 메일로도 보내 드려요')).toBeDefined()

    first.unmount()
    cleanup()
    await open()
    await cardShown()
    noAsk()
  })

  it('괜찮다고 하면 켜지 않고, 이 브라우저에서 다시 묻지 않는다', async () => {
    const { requests, open, saved } = server()
    const first = await open()

    await userEvent.click(within(await ask()).getByRole('button', { name: '괜찮아요' }))

    noAsk()
    expect(settingsCalls(requests, 'PUT')).toHaveLength(0)
    expect(saved().emailEnabled).toBe(false)
    expect(window.localStorage.getItem(MAIL_ASK_STORAGE_KEY)).not.toBeNull()

    first.unmount()
    cleanup()
    const before = settingsCalls(requests, 'GET').length
    await open()
    await cardShown()
    noAsk()
    // 답한 브라우저는 설정을 물어보지도 않는다.
    expect(settingsCalls(requests, 'GET')).toHaveLength(before)
  })

  it('답하지 않고 나갔다 들어오면 아직 권한다', async () => {
    const { open } = server()
    const first = await open()
    await ask()

    first.unmount()
    cleanup()
    await open()
    expect(await ask()).toBeDefined()
  })

  it('켜지 못하면 알리고 권유를 그대로 둔다. 다시 누르면 켜진다', async () => {
    let broken = true
    const { open, saved } = server({
      put: () => (broken ? { status: 500, body: errorBody('INTERNAL') } : undefined),
    })
    await open()

    await userEvent.click(within(await ask()).getByRole('button', { name: '메일로 받기' }))

    expect(await screen.findByText('저장하지 못했어요. 다시 시도해 주세요.')).toBeDefined()
    expect(await ask()).toBeDefined()
    expect(window.localStorage.getItem(MAIL_ASK_STORAGE_KEY)).toBeNull()

    broken = false
    await userEvent.click(within(await ask()).getByRole('button', { name: '메일로 받기' }))
    await waitFor(() => noAsk())
    expect(saved().emailEnabled).toBe(true)
  })

  it('권하는 중에 설정 화면에서 수신을 켜고 홈으로 돌아오면 권유가 없다', async () => {
    const { open, change, requests } = server()
    const view = await open()
    await ask()

    view.leave()
    change({ emailEnabled: true })
    view.comeBack()

    await cardShown()
    await waitFor(() => noAsk())
    expect(settingsCalls(requests, 'PUT')).toHaveLength(0)
    expect(window.localStorage.getItem(MAIL_ASK_STORAGE_KEY)).not.toBeNull()
  })

  it('아직 회차가 없으면 권하지 않는다', async () => {
    const { requests, open } = server({ feed: NO_ROUND })
    await open()

    await home()
    expect(await screen.findByText('아직 다시 만나볼 콘텐츠가 없어요')).toBeDefined()
    noAsk()
    expect(settingsCalls(requests, 'GET')).toHaveLength(0)
  })

  it('이미 메일로 받고 있으면 권하지 않는다', async () => {
    const { requests, open } = server({ settings: { emailEnabled: true } })
    await open()

    await cardShown()
    await waitFor(() => expect(settingsCalls(requests, 'GET')).toHaveLength(1))
    noAsk()
  })

  it('재노출을 꺼 둔 사용자에게는 권하지 않는다', async () => {
    const { requests, open } = server({ settings: { frequency: 'off' } })
    await open()

    await cardShown()
    await waitFor(() => expect(settingsCalls(requests, 'GET')).toHaveLength(1))
    noAsk()
  })

  it('설정을 받지 못하면 권하지 않고 홈은 그대로 보인다', async () => {
    const { requests, open } = server({ settingsBroken: true })
    await open()

    await cardShown()
    await waitFor(() => expect(settingsCalls(requests, 'GET')).toHaveLength(1))
    noAsk()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('영어 문구로도 권한다', async () => {
    const { open } = server({ locale: 'en' })
    await open()

    const box = within(await screen.findByRole('group', { name: 'Get these by email too?' }))
    expect(box.getByRole('button', { name: 'Email me' })).toBeDefined()
    expect(box.getByRole('button', { name: 'No thanks' })).toBeDefined()
  })
})

describe('홈에서 재노출 설정으로', () => {
  it('"오늘의 재발견" 머리에 재노출 설정으로 가는 링크가 있다', async () => {
    const { open } = server({ feed: NO_ROUND })
    await open()

    await home()
    expect(screen.getByRole('link', { name: '재노출 설정' }).getAttribute('href')).toBe(
      '/app/resurfacing',
    )
  })
})
