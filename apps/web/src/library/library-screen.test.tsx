import type { Content } from '@rebomi/api-contract'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { SessionProvider } from '@/auth/session'
import type { Locale } from '@/lib/locale'
import { ResurfacingProvider } from '@/resurfacing/resurfacing-provider'
import { SearchProvider } from '@/search/search-provider'
import { AppShell } from '@/shell/app-shell'
import { LocaleProvider } from '@/shell/locale-context'
import { errorBody, fakeApi, refreshed, type FakeRequest, type FakeResponse } from '@/test/fake-api'
import { ToastProvider } from '@/ui/toast'
import { LibraryProvider } from './library-provider'
import { LibraryScreen } from './library-screen'

// 주소는 jsdom의 것을 그대로 쓴다. 화면이 주소를 어떻게 바꾸는지까지 테스트가 본다.
vi.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname,
  useRouter: () => ({
    replace: vi.fn(),
    push: (href: string) => window.history.pushState(null, '', href),
  }),
}))

const NOW = new Date('2026-11-13T06:00:30.000Z')

let nextId = 0

function content(overrides: Partial<Content> = {}): Content {
  nextId += 1
  return {
    id: `00000000-0000-4000-8000-${String(nextId).padStart(12, '0')}`,
    url: `https://example.com/post-${nextId}`,
    title: `글 ${nextId}`,
    description: null,
    domain: 'example.com',
    imageUrl: null,
    savedAt: '2026-11-13T06:00:00.000Z',
    source: 'web',
    archiveState: 'saved',
    linkState: 'ok',
    extractionLevel: 'full',
    summaryStatus: 'pending',
    summary: null,
    summaryPoints: [],
    metadataStatus: 'done',
    resurfacingIncluded: true,
    note: null,
    ...overrides,
  }
}

/** 서버가 가진 콘텐츠 하나. 가져온 폴더는 계약의 콘텐츠에 실리지 않는다. */
type Stored = { content: Content; folder?: string }

type Options = {
  at?: string
  locale?: Locale
  narrow?: boolean
  /** 한 페이지의 크기. 정하지 않으면 한 번에 다 준다. */
  pageSize?: number
  /** 이 요청은 받지 못한 것으로 한다. */
  fail?: (request: FakeRequest) => boolean
}

/**
 * 로그인된 상태의 앱 틀 + 보관함 화면, 그리고 콘텐츠를 기억하는 가짜 서버.
 * 서버는 보관 상태·정렬·폴더로 걸러 주고 삭제·복구·완전 삭제를 반영한다.
 */
async function setup(initial: Stored[], options: Options = {}) {
  window.history.replaceState(null, '', options.at ?? '/app/library')
  const store = [...initial]
  const find = (id: string) => store.find((item) => item.content.id === id)

  const list = (request: FakeRequest): FakeResponse => {
    const query = new URLSearchParams(request.search)
    const state = query.get('archiveState') ?? 'saved'
    const folder = query.get('folder')
    const items = store
      .filter((item) => item.content.archiveState === state)
      .filter((item) => folder === null || item.folder === folder)
      .map((item) => item.content)
      .sort((a, b) =>
        query.get('sort') === 'oldest'
          ? a.savedAt.localeCompare(b.savedAt)
          : b.savedAt.localeCompare(a.savedAt),
      )
    const size = options.pageSize ?? items.length
    const start = Number(query.get('cursor') ?? 0)
    const end = start + size
    return {
      status: 200,
      body: { items: items.slice(start, end), nextCursor: end < items.length ? String(end) : null },
    }
  }

  const fake = fakeApi((request) => {
    if (request.path === '/auth/refresh') return refreshed
    if (options.fail?.(request)) return 'offline'
    if (request.path === '/resurfacing/feed') {
      return { status: 200, body: { round: null, cards: [] } }
    }
    if (request.path === '/contents' && request.method === 'GET') return list(request)
    if (request.path === '/contents' && request.method === 'POST') {
      const { url } = request.body as { url: string }
      const created = content({ url, title: url, savedAt: '2026-11-13T06:00:20.000Z' })
      store.push({ content: created })
      return { status: 201, body: { status: 'created', content: created } }
    }
    if (request.path === '/contents/folders') {
      const counts = new Map<string, number>()
      for (const item of store) {
        if (item.folder === undefined || item.content.archiveState !== 'saved') continue
        counts.set(item.folder, (counts.get(item.folder) ?? 0) + 1)
      }
      return {
        status: 200,
        body: { folders: [...counts].sort().map(([path, count]) => ({ path, count })) },
      }
    }
    if (request.path === '/contents/trash' && request.method === 'DELETE') {
      const before = store.length
      for (let index = store.length - 1; index >= 0; index -= 1) {
        if (store[index]!.content.archiveState === 'trashed') store.splice(index, 1)
      }
      return { status: 200, body: { deleted: before - store.length } }
    }
    const action = /^\/contents\/([^/]+)\/(trash|restore)$/.exec(request.path)
    if (action && request.method === 'POST') {
      const item = find(action[1]!)
      if (!item) return { status: 404, body: errorBody('NOT_FOUND') }
      item.content = {
        ...item.content,
        archiveState: action[2] === 'trash' ? 'trashed' : 'saved',
      }
      return { status: 200, body: item.content }
    }
    const one = /^\/contents\/([^/]+)$/.exec(request.path)
    if (one && request.method === 'DELETE') {
      const index = store.findIndex((item) => item.content.id === one[1])
      if (index < 0) return { status: 404, body: errorBody('NOT_FOUND') }
      store.splice(index, 1)
      return { status: 204 }
    }
    return { status: 404, body: errorBody('NOT_FOUND') }
  })
  await fake.tokens.set({ accessToken: 'access-1', refreshToken: null })

  if (options.narrow) {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
  }

  render(
    <LocaleProvider locale={options.locale ?? 'ko'}>
      <SessionProvider client={fake.api} tokens={fake.tokens}>
        <ToastProvider>
          <LibraryProvider client={fake.api} pollMs={20}>
            <ResurfacingProvider client={fake.api}>
              <SearchProvider client={fake.api}>
                <AppShell>
                  <LibraryScreen client={fake.api} now={() => NOW} />
                </AppShell>
              </SearchProvider>
            </ResurfacingProvider>
          </LibraryProvider>
        </ToastProvider>
      </SessionProvider>
    </LocaleProvider>,
  )
  return { ...fake, store }
}

const saved = (overrides: Partial<Content> = {}, folder?: string): Stored => ({
  content: content(overrides),
  ...(folder === undefined ? {} : { folder }),
})
const trashed = (overrides: Partial<Content> = {}): Stored =>
  saved({ archiveState: 'trashed', ...overrides })

const main = () => within(screen.getByRole('main'))
const rows = () => main().queryAllByRole('listitem')
const titles = () => rows().map((row) => within(row).getByRole('heading').textContent)
const rowOf = async (title: string) =>
  within((await main().findByRole('heading', { name: title })).closest('li')!)
const chip = (name: string) => main().getByRole('button', { name })
const dialog = () => within(screen.getByRole('alertdialog'))
const toast = () =>
  screen
    .getAllByRole('status')
    .map((node) => node.textContent)
    .join('\n')

describe('보관함 (LIB-1, LIB-3)', () => {
  it('휴지통에 있지 않은 콘텐츠가 나오고, 줄마다 출처·저장일·추출 수준이 보인다', async () => {
    await setup([
      saved({ title: '읽을 글', extractionLevel: 'partial' }),
      trashed({ title: '버린 글' }),
    ])

    const row = await rowOf('읽을 글')
    expect(row.getByText('example.com')).toBeDefined()
    expect(row.getByText('방금')).toBeDefined()
    expect(row.getByText('본문 일부')).toBeDefined()
    expect(main().queryByText('버린 글')).toBeNull()
    expect(main().getByRole('heading', { level: 1, name: '보관함' })).toBeDefined()
    expect(main().getByText('1개')).toBeDefined()
  })

  it('요약이 있으면 요약이 보이고, 없으면 그 자리를 두지 않는다', async () => {
    await setup([
      saved({ title: '요약 있는 글', summaryStatus: 'done', summary: '한 줄 요약이다.' }),
      saved({ title: '요약 없는 글', summaryStatus: 'pending' }),
    ])

    expect((await rowOf('요약 있는 글')).getByText('한 줄 요약이다.')).toBeDefined()
    expect((await rowOf('요약 없는 글')).queryByText('요약을 준비하고 있어요')).toBeNull()
  })

  it('원문이 새 탭으로 열린다. 원문이 사라진 콘텐츠에는 여는 링크 대신 안내가 있다', async () => {
    await setup([
      saved({ title: '읽을 글', url: 'https://example.com/read' }),
      saved({ title: '사라진 글', linkState: 'dead' }),
    ])

    const link = (await rowOf('읽을 글')).getByRole<HTMLAnchorElement>('link', {
      name: '원문 열기: 읽을 글',
    })
    expect(link.href).toBe('https://example.com/read')
    expect(link.target).toBe('_blank')

    const dead = await rowOf('사라진 글')
    expect(dead.queryByRole('link')).toBeNull()
    expect(dead.getByText(/원문 페이지가 사라졌어요/)).toBeDefined()
  })

  it('새로 저장한 콘텐츠가 보관함에 나타난다', async () => {
    await setup([saved({ title: '먼저 있던 글' })])
    await rowOf('먼저 있던 글')

    await userEvent.click(screen.getByRole('button', { name: '링크 저장' }))
    await userEvent.type(screen.getByLabelText('링크 주소'), 'https://example.com/new')
    await userEvent.click(screen.getByRole('button', { name: '저장' }))

    await waitFor(() => expect(titles()).toEqual(['https://example.com/new', '먼저 있던 글']))
  })

  it('저장한 것이 없으면 비어 있다고 알린다', async () => {
    await setup([])

    expect(await main().findByText('저장한 콘텐츠가 아직 없어요')).toBeDefined()
    expect(rows()).toHaveLength(0)
  })

  it('받지 못하면 빈 목록이 아니라 오류를 보이고, 다시 시도하면 불러온다', async () => {
    let online = false
    await setup([saved({ title: '돌아온 글' })], {
      fail: (request) => !online && request.path === '/contents',
    })

    expect((await main().findByRole('alert')).textContent).toContain('서버에 연결할 수 없어요')
    expect(main().queryByText('저장한 콘텐츠가 아직 없어요')).toBeNull()

    online = true
    await userEvent.click(main().getByRole('button', { name: '다시 시도하기' }))

    expect(await main().findByText('돌아온 글')).toBeDefined()
    expect(main().queryByRole('alert')).toBeNull()
  })

  it('다음 페이지가 있으면 더 보기로 이어서 받는다. 다 받기 전에는 개수를 적지 않는다', async () => {
    await setup(
      [
        saved({ title: '첫째', savedAt: '2026-11-13T05:00:00.000Z' }),
        saved({ title: '둘째', savedAt: '2026-11-12T05:00:00.000Z' }),
      ],
      { pageSize: 1 },
    )

    await rowOf('첫째')
    expect(main().queryByText('1개')).toBeNull()

    await userEvent.click(main().getByRole('button', { name: '더 보기' }))

    await waitFor(() => expect(titles()).toEqual(['첫째', '둘째']))
    expect(main().queryByRole('button', { name: '더 보기' })).toBeNull()
    expect(main().getByText('2개')).toBeDefined()
  })

  it('영어 화면에서는 영어로 보인다', async () => {
    await setup([saved({ title: 'A post' })], { locale: 'en' })

    await rowOf('A post')
    expect(main().getByRole('heading', { level: 1, name: 'Library' })).toBeDefined()
    expect(chip('Trash')).toBeDefined()
    expect(main().getByLabelText('Sort')).toBeDefined()
  })
})

describe('정렬 (LIB-1)', () => {
  const two = () => [
    saved({ title: '새 글', savedAt: '2026-11-13T05:00:00.000Z' }),
    saved({ title: '옛 글', savedAt: '2026-11-01T05:00:00.000Z' }),
  ]

  it('처음에는 최근순이고, 오래된 순을 고르면 순서가 바뀌고 주소에 남는다', async () => {
    await setup(two())

    await waitFor(() => expect(titles()).toEqual(['새 글', '옛 글']))

    await userEvent.selectOptions(main().getByLabelText('정렬'), '오래된 순')

    await waitFor(() => expect(titles()).toEqual(['옛 글', '새 글']))
    expect(window.location.search).toBe('?sort=oldest')

    await userEvent.selectOptions(main().getByLabelText('정렬'), '최근순')

    await waitFor(() => expect(titles()).toEqual(['새 글', '옛 글']))
    expect(window.location.search).toBe('')
  })

  it('주소에 정렬이 있으면 그 순서로 연다', async () => {
    await setup(two(), { at: '/app/library?sort=oldest' })

    await waitFor(() => expect(titles()).toEqual(['옛 글', '새 글']))
    expect(main().getByLabelText<HTMLSelectElement>('정렬').value).toBe('oldest')
  })
})

describe('가져온 폴더 (LIB-6)', () => {
  it('가져온 폴더가 없으면 폴더를 고르는 자리가 없다', async () => {
    await setup([saved({ title: '직접 저장한 글' })])

    await rowOf('직접 저장한 글')
    expect(main().queryByLabelText('가져온 폴더')).toBeNull()
  })

  it('폴더를 고르면 그 폴더의 콘텐츠만 나오고 주소에 남는다. 모든 폴더로 돌아갈 수 있다', async () => {
    await setup([
      saved({ title: '직접 저장한 글' }),
      saved({ title: '디자인 글' }, '북마크 / 디자인'),
      saved({ title: '개발 글' }, '개발'),
    ])

    const select = await main().findByLabelText('가져온 폴더')
    await waitFor(() => expect(rows()).toHaveLength(3))

    await userEvent.selectOptions(select, '북마크 / 디자인')

    await waitFor(() => expect(titles()).toEqual(['디자인 글']))
    expect(new URLSearchParams(window.location.search).get('folder')).toBe('북마크 / 디자인')

    await userEvent.selectOptions(select, '모든 폴더')

    await waitFor(() => expect(rows()).toHaveLength(3))
    expect(window.location.search).toBe('')
  })

  it('주소에 폴더가 있으면 그 폴더로 연다', async () => {
    await setup([saved({ title: '직접 저장한 글' }), saved({ title: '개발 글' }, '개발')], {
      at: `/app/library?${new URLSearchParams({ folder: '개발' })}`,
    })

    await waitFor(() => expect(titles()).toEqual(['개발 글']))
    await waitFor(() =>
      expect(main().getByLabelText<HTMLSelectElement>('가져온 폴더').value).toBe('개발'),
    )
  })
})

describe('삭제와 복구 (LIB-4)', () => {
  it('삭제는 확인을 거쳐 휴지통으로 보낸다. 취소하면 그대로다', async () => {
    const { requests } = await setup([saved({ title: '지울 글' })])

    await userEvent.click((await rowOf('지울 글')).getByRole('button', { name: '삭제: 지울 글' }))
    expect(dialog().getByText('이 콘텐츠를 삭제할까요?')).toBeDefined()
    await userEvent.click(dialog().getByRole('button', { name: '취소' }))

    expect(titles()).toEqual(['지울 글'])
    expect(requests.some((request) => request.path.endsWith('/trash'))).toBe(false)

    await userEvent.click((await rowOf('지울 글')).getByRole('button', { name: '삭제: 지울 글' }))
    await userEvent.click(dialog().getByRole('button', { name: '삭제' }))

    await waitFor(() => expect(rows()).toHaveLength(0))
    expect(toast()).toContain('휴지통으로 옮겼어요')

    await userEvent.click(chip('휴지통'))

    expect(await rowOf('지울 글')).toBeDefined()
  })

  it('삭제를 되돌리면 제자리로 돌아온다', async () => {
    await setup([
      saved({ title: '첫째', savedAt: '2026-11-13T05:00:00.000Z' }),
      saved({ title: '둘째', savedAt: '2026-11-12T05:00:00.000Z' }),
      saved({ title: '셋째', savedAt: '2026-11-11T05:00:00.000Z' }),
    ])

    await userEvent.click((await rowOf('둘째')).getByRole('button', { name: '삭제: 둘째' }))
    await userEvent.click(dialog().getByRole('button', { name: '삭제' }))
    await waitFor(() => expect(titles()).toEqual(['첫째', '셋째']))

    await userEvent.click(screen.getByRole('button', { name: '되돌리기' }))

    await waitFor(() => expect(titles()).toEqual(['첫째', '둘째', '셋째']))
  })

  it('삭제하지 못하면 알리고 목록은 그대로다', async () => {
    await setup([saved({ title: '지울 글' })], {
      fail: (request) => request.path.endsWith('/trash'),
    })

    await userEvent.click((await rowOf('지울 글')).getByRole('button', { name: '삭제: 지울 글' }))
    await userEvent.click(dialog().getByRole('button', { name: '삭제' }))

    await waitFor(() => expect(toast()).toContain('삭제하지 못했어요'))
    expect(titles()).toEqual(['지울 글'])
  })

  it('복구한 콘텐츠는 휴지통에서 사라지고 보관함에 나타난다', async () => {
    await setup([saved({ title: '남은 글' }), trashed({ title: '버린 글' })], {
      at: '/app/library?view=trash',
    })

    await userEvent.click((await rowOf('버린 글')).getByRole('button', { name: '복구: 버린 글' }))

    await waitFor(() => expect(rows()).toHaveLength(0))
    expect(main().getByText('휴지통이 비어 있어요')).toBeDefined()

    await userEvent.click(chip('전체'))

    await waitFor(() => expect(titles().sort()).toEqual(['남은 글', '버린 글']))
  })
})

describe('휴지통 (LIB-4, LIB-9)', () => {
  it('전체와 휴지통을 오가면 주소가 바뀌고, 뒤로 가면 돌아온다', async () => {
    await setup([saved({ title: '남은 글' }), trashed({ title: '버린 글' })])

    await rowOf('남은 글')
    expect(chip('전체').getAttribute('aria-pressed')).toBe('true')

    await userEvent.click(chip('휴지통'))

    await rowOf('버린 글')
    expect(window.location.search).toBe('?view=trash')
    expect(chip('휴지통').getAttribute('aria-pressed')).toBe('true')
    expect(main().queryByText('남은 글')).toBeNull()
    // 휴지통에는 정렬과 원문 열기, 삭제가 없다.
    expect(main().queryByLabelText('정렬')).toBeNull()
    expect(main().queryByRole('link')).toBeNull()
    expect(main().getByText(/완전히 지우기 전까지 여기 남아 있어요/)).toBeDefined()

    await act(async () => {
      window.history.back()
      await new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
    })

    await rowOf('남은 글')
    expect(window.location.search).toBe('')
  })

  it('주소가 휴지통이면 휴지통으로 연다', async () => {
    await setup([saved({ title: '남은 글' }), trashed({ title: '버린 글' })], {
      at: '/app/library?view=trash',
    })

    await waitFor(() => expect(titles()).toEqual(['버린 글']))
  })

  it('하나를 완전히 지우려면 확인을 거친다. 취소하면 남고, 확인하면 지워져 복구할 수 없다', async () => {
    const { store, requests } = await setup(
      [trashed({ title: '버린 글' }), trashed({ title: '또 버린 글' })],
      { at: '/app/library?view=trash' },
    )
    const target = store[0]!.content.id

    const purge = async () =>
      userEvent.click(
        (await rowOf('버린 글')).getByRole('button', { name: '완전히 지우기: 버린 글' }),
      )

    await purge()
    expect(dialog().getByText('완전히 지울까요?')).toBeDefined()
    expect(dialog().getByText(/되돌릴 수 없어요/)).toBeDefined()
    await userEvent.click(dialog().getByRole('button', { name: '취소' }))

    expect(requests.some((request) => request.method === 'DELETE')).toBe(false)
    expect(rows()).toHaveLength(2)

    await purge()
    await userEvent.click(dialog().getByRole('button', { name: '완전히 지우기' }))

    await waitFor(() => expect(titles()).toEqual(['또 버린 글']))
    expect(requests.filter((request) => request.method === 'DELETE').map((r) => r.path)).toEqual([
      `/contents/${target}`,
    ])
    // 되돌리는 길이 없다: 되돌리기 알림이 없고, 보관함에도 없다.
    expect(screen.queryByRole('button', { name: '되돌리기' })).toBeNull()
    await userEvent.click(chip('전체'))
    expect(await main().findByText('저장한 콘텐츠가 아직 없어요')).toBeDefined()
  })

  it('휴지통 비우기는 확인을 거쳐 전부 지운다', async () => {
    const { requests } = await setup(
      [
        saved({ title: '남은 글' }),
        trashed({ title: '버린 글' }),
        trashed({ title: '또 버린 글' }),
      ],
      { at: '/app/library?view=trash' },
    )
    await waitFor(() => expect(rows()).toHaveLength(2))

    await userEvent.click(main().getByRole('button', { name: '휴지통 비우기' }))
    expect(dialog().getByText('휴지통을 비울까요?')).toBeDefined()
    expect(dialog().getByText(/2개의 콘텐츠와 요약, 메모가 모두 영구히 삭제돼요/)).toBeDefined()
    await userEvent.click(dialog().getByRole('button', { name: '취소' }))

    expect(requests.some((request) => request.method === 'DELETE')).toBe(false)
    expect(rows()).toHaveLength(2)

    await userEvent.click(main().getByRole('button', { name: '휴지통 비우기' }))
    await userEvent.click(dialog().getByRole('button', { name: '휴지통 비우기' }))

    expect(await main().findByText('휴지통이 비어 있어요')).toBeDefined()
    expect(rows()).toHaveLength(0)
    expect(
      requests.filter((request) => request.method === 'DELETE').map((request) => request.path),
    ).toEqual(['/contents/trash'])

    // 보관함의 것은 그대로다.
    await userEvent.click(chip('전체'))
    await waitFor(() => expect(titles()).toEqual(['남은 글']))
  })

  it('휴지통이 비어 있으면 비우기를 누를 수 없다', async () => {
    await setup([saved()], { at: '/app/library?view=trash' })

    expect(await main().findByText('휴지통이 비어 있어요')).toBeDefined()
    expect(main().getByRole<HTMLButtonElement>('button', { name: '휴지통 비우기' }).disabled).toBe(
      true,
    )
  })

  it('완전히 지우지 못하면 알리고 목록은 그대로다', async () => {
    await setup([trashed({ title: '버린 글' })], {
      at: '/app/library?view=trash',
      fail: (request) => request.method === 'DELETE',
    })

    await userEvent.click(
      (await rowOf('버린 글')).getByRole('button', { name: '완전히 지우기: 버린 글' }),
    )
    await userEvent.click(dialog().getByRole('button', { name: '완전히 지우기' }))

    await waitFor(() => expect(toast()).toContain('완전히 지우지 못했어요'))
    expect(titles()).toEqual(['버린 글'])
  })

  it('휴지통을 받지 못하면 오류를 보이고 다시 시도할 수 있다', async () => {
    let online = false
    await setup([trashed({ title: '버린 글' })], {
      at: '/app/library?view=trash',
      fail: (request) => !online && request.search.includes('archiveState=trashed'),
    })

    expect((await main().findByRole('alert')).textContent).toContain('서버에 연결할 수 없어요')
    expect(main().queryByText('휴지통이 비어 있어요')).toBeNull()

    online = true
    await userEvent.click(main().getByRole('button', { name: '다시 시도하기' }))

    expect(await main().findByText('버린 글')).toBeDefined()
  })
})

describe('내비게이션', () => {
  it('넓은 화면의 사이드바에 보관함이 있고, 이 화면에서는 지금 위치로 표시된다', async () => {
    await setup([])

    const nav = within(screen.getByRole('navigation', { name: '주요 메뉴' }))
    const link = nav.getByRole<HTMLAnchorElement>('link', { name: '보관함' })
    expect(link.getAttribute('href')).toBe('/app/library')
    expect(link.getAttribute('aria-current')).toBe('page')
    expect(nav.getByRole('link', { name: '홈' }).getAttribute('aria-current')).toBeNull()
  })

  it('좁은 화면의 상단 바에도 보관함이 있다', async () => {
    await setup([], { narrow: true, at: '/app/library?view=trash' })

    const nav = within(screen.getByRole('navigation', { name: '주요 메뉴' }))
    expect(nav.getByRole('link', { name: '보관함' }).getAttribute('aria-current')).toBe('page')
  })
})
