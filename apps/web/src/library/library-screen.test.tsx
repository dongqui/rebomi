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
import {
  errorBody,
  fakeApi,
  holdRequests,
  refreshed,
  type FakeRequest,
  type FakeResponse,
} from '@/test/fake-api'
import { ToastProvider } from '@/ui/toast'
import { LibraryProvider } from './library-provider'
import { libraryHref } from './library-query'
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
  /** 이 요청은 읽기 전용 계정이라 거부한 것으로 한다 (403 `PAID_PLAN_REQUIRED`). */
  refuse?: (request: FakeRequest) => boolean
  /** 이 경로의 요청은 `release` 를 부를 때까지 답이 오지 않는다. */
  hold?: (path: string) => boolean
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
    const dead = query.get('linkState') === 'dead'
    const items = store
      .filter((item) => item.content.archiveState === state)
      .filter((item) => folder === null || item.folder === folder)
      .filter((item) => !dead || item.content.linkState === 'dead')
      .map((item) => item.content)
      .sort((a, b) =>
        query.get('sort') === 'oldest'
          ? a.savedAt.localeCompare(b.savedAt)
          : b.savedAt.localeCompare(a.savedAt),
      )
    const limit = query.get('limit')
    const size = options.pageSize ?? (limit === null ? items.length : Number(limit))
    const start = Number(query.get('cursor') ?? 0)
    const end = start + size
    return {
      status: 200,
      body: {
        items: items.slice(start, end),
        nextCursor: end < items.length ? String(end) : null,
        // 전체 개수는 링크 상태 조건을 준 목록에만 실린다 (계약).
        ...(dead ? { total: items.length } : {}),
      },
    }
  }

  const fake = fakeApi((request) => {
    if (request.path === '/auth/refresh') return refreshed
    if (options.fail?.(request)) return 'offline'
    if (options.refuse?.(request)) return { status: 403, body: errorBody('PAID_PLAN_REQUIRED') }
    if (request.path === '/resurfacing/feed') {
      return { status: 200, body: { round: null, cards: [] } }
    }
    if (request.path === '/contents' && request.method === 'GET') return list(request)
    if (request.path === '/events' && request.method === 'POST') return { status: 204 }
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
    if (request.path === '/contents/bulk-trash' && request.method === 'POST') {
      const { ids } = request.body as { ids: string[] }
      const done: string[] = []
      const notFound: string[] = []
      for (const id of ids) {
        const item = find(id)
        if (!item) {
          notFound.push(id)
          continue
        }
        item.content = { ...item.content, archiveState: 'trashed' }
        done.push(id)
      }
      return { status: 200, body: { trashed: done, notFound } }
    }
    const note = /^\/contents\/([^/]+)\/note$/.exec(request.path)
    if (note && (request.method === 'PUT' || request.method === 'DELETE')) {
      const item = find(note[1]!)
      if (!item || item.content.archiveState === 'trashed') {
        return { status: 404, body: errorBody('NOT_FOUND') }
      }
      const text = request.method === 'PUT' ? (request.body as { note: string }).note.trim() : null
      item.content = { ...item.content, note: text }
      return { status: 200, body: item.content }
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
  const release = options.hold ? holdRequests(options.hold) : () => {}

  if (options.narrow) {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
  }

  const tree = (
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
    </LocaleProvider>
  )
  let rendered = render(tree)
  /** 화면을 내렸다가 다시 올린다 (새로 고침). 서버가 기억하는 것만 남는다. */
  const remount = () => {
    rendered.unmount()
    rendered = render(tree)
  }
  return { ...fake, store, remount, release }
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

  it('요약이 없으면 그 까닭을 요약 자리에 알린다 — 홈의 최근 저장과 같은 문구다', async () => {
    await setup([
      saved({
        title: '본문 없는 글',
        summaryStatus: 'no_content',
        extractionLevel: 'metadata_only',
      }),
      saved({
        title: '설명 있는 글',
        summaryStatus: 'no_content',
        description: '페이지가 밝힌 설명',
      }),
      saved({ title: '실패한 글', summaryStatus: 'failed' }),
      saved({ title: '유료 글', summaryStatus: 'plan_required' }),
      saved({ title: '기다리는 글', summaryStatus: 'limit_waiting' }),
    ])

    expect(
      (await rowOf('본문 없는 글')).getByText('본문을 읽지 못했어요. 제목과 주소만 저장돼 있어요.'),
    ).toBeDefined()
    const described = await rowOf('설명 있는 글')
    expect(described.getByText('페이지 설명')).toBeDefined()
    expect(described.getByText('페이지가 밝힌 설명')).toBeDefined()
    expect(
      (await rowOf('실패한 글')).getByText('요약을 만들지 못했어요. 주소로는 찾을 수 있어요.'),
    ).toBeDefined()
    expect((await rowOf('유료 글')).getByText('요약은 유료 기능이에요')).toBeDefined()
    expect(
      (await rowOf('기다리는 글')).getByText('AI 한도를 넘어서 요약을 기다리고 있어요'),
    ).toBeDefined()
  })

  it('원문이 사라졌고 요약도 없는 줄은 사라졌다는 안내만 보인다', async () => {
    await setup([saved({ title: '사라진 글', summaryStatus: 'no_content', linkState: 'dead' })])

    const row = await rowOf('사라진 글')
    expect(row.queryByText('본문을 읽지 못했어요. 제목과 주소만 저장돼 있어요.')).toBeNull()
  })

  it('요약이 있으면 요약이 이름표와 함께 보이고, 만드는 중이면 준비하고 있다고 알린다', async () => {
    await setup([
      saved({ title: '요약 있는 글', summaryStatus: 'done', summary: '한 줄 요약이다.' }),
      saved({ title: '요약 없는 글', summaryStatus: 'pending' }),
    ])

    expect((await rowOf('요약 있는 글')).getByText('한 줄 요약이다.')).toBeDefined()
    expect((await rowOf('요약 있는 글')).getByText('AI 요약')).toBeDefined()
    expect((await rowOf('요약 없는 글')).getByText('요약을 준비하고 있어요')).toBeDefined()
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

describe('메모 (LIB-5)', () => {
  const noteRequests = (requests: FakeRequest[]) =>
    requests
      .filter((request) => request.path.endsWith('/note'))
      .map((request) => [request.method, request.body])
  const act1 = async (title: string, name: string) =>
    userEvent.click((await rowOf(title)).getByRole('button', { name: `${name}: ${title}` }))
  const field = async (title: string) =>
    (await rowOf(title)).getByLabelText<HTMLInputElement>('메모')

  it('메모가 있는 줄에는 메모가 보인다. 없는 줄에는 그 자리가 없다', async () => {
    await setup([saved({ title: '메모 있는 글', note: '초안에 쓸 것' }), saved({ title: '빈 글' })])

    const withNote = await rowOf('메모 있는 글')
    expect(withNote.getByText('초안에 쓸 것')).toBeDefined()
    expect(withNote.getByRole('button', { name: '메모 고치기: 메모 있는 글' })).toBeDefined()

    const without = await rowOf('빈 글')
    expect(without.queryByText('메모')).toBeNull()
    expect(without.getByRole('button', { name: '메모 쓰기: 빈 글' })).toBeDefined()
  })

  it('메모를 쓰면 줄에 보이고, 새로 고쳐도 남아 있다', async () => {
    const { requests, remount } = await setup([saved({ title: '읽을 글' })])

    await act1('읽을 글', '메모 쓰기')
    const input = await field('읽을 글')
    expect(document.activeElement).toBe(input)
    expect(input.maxLength).toBe(200)
    expect((await rowOf('읽을 글')).getByText('한 줄, 200자까지 쓸 수 있어요.')).toBeDefined()

    await userEvent.type(input, '  뉴스레터에 쓸 것 ')
    await userEvent.click((await rowOf('읽을 글')).getByRole('button', { name: '저장' }))

    expect(await (await rowOf('읽을 글')).findByText('뉴스레터에 쓸 것')).toBeDefined()
    expect((await rowOf('읽을 글')).queryByLabelText('메모')).toBeNull()
    expect(noteRequests(requests)).toEqual([['PUT', { note: '뉴스레터에 쓸 것' }]])

    remount()

    expect(await (await rowOf('읽을 글')).findByText('뉴스레터에 쓸 것')).toBeDefined()
  })

  it('메모를 고치면 바뀐 메모가 보이고, 다시 받아도 그대로다', async () => {
    await setup([saved({ title: '읽을 글', note: '예전 메모' })])

    await act1('읽을 글', '메모 고치기')
    const input = await field('읽을 글')
    expect(input.value).toBe('예전 메모')
    // 고치는 동안에는 메모 상자 대신 입력란만 있다.
    expect((await rowOf('읽을 글')).queryByText('예전 메모')).toBeNull()

    await userEvent.clear(input)
    await userEvent.type(input, '새 메모{Enter}')

    expect(await (await rowOf('읽을 글')).findByText('새 메모')).toBeDefined()

    await userEvent.click(chip('휴지통'))
    await main().findByText('휴지통이 비어 있어요')
    await userEvent.click(chip('전체'))

    expect(await (await rowOf('읽을 글')).findByText('새 메모')).toBeDefined()
    expect(main().queryByText('예전 메모')).toBeNull()
  })

  it('메모를 비우고 저장하면 메모가 지워진다', async () => {
    const { requests, remount } = await setup([saved({ title: '읽을 글', note: '지울 메모' })])

    await act1('읽을 글', '메모 고치기')
    await userEvent.clear(await field('읽을 글'))
    await userEvent.click((await rowOf('읽을 글')).getByRole('button', { name: '저장' }))

    await waitFor(() => expect(main().queryByText('지울 메모')).toBeNull())
    expect(noteRequests(requests)).toEqual([['DELETE', undefined]])
    expect(
      (await rowOf('읽을 글')).getByRole('button', { name: '메모 쓰기: 읽을 글' }),
    ).toBeDefined()

    remount()

    await rowOf('읽을 글')
    expect(main().queryByText('지울 메모')).toBeNull()
  })

  it('Escape나 취소는 고치던 것을 버린다. 서버에 묻지 않는다', async () => {
    const { requests } = await setup([saved({ title: '읽을 글', note: '그대로 둘 메모' })])

    await act1('읽을 글', '메모 고치기')
    await userEvent.type(await field('읽을 글'), ' 덧붙임{Escape}')

    expect((await rowOf('읽을 글')).queryByLabelText('메모')).toBeNull()
    expect((await rowOf('읽을 글')).getByText('그대로 둘 메모')).toBeDefined()

    await act1('읽을 글', '메모 고치기')
    // 버린 것은 다시 열어도 없다.
    expect((await field('읽을 글')).value).toBe('그대로 둘 메모')
    await userEvent.type(await field('읽을 글'), ' 덧붙임')
    await userEvent.click((await rowOf('읽을 글')).getByRole('button', { name: '취소' }))

    expect((await rowOf('읽을 글')).getByText('그대로 둘 메모')).toBeDefined()
    expect(noteRequests(requests)).toEqual([])
  })

  it('바꾼 것이 없으면 저장해도 서버에 묻지 않고 닫는다', async () => {
    const { requests } = await setup([saved({ title: '읽을 글' })])

    await act1('읽을 글', '메모 쓰기')
    await userEvent.type(await field('읽을 글'), '   {Enter}')

    expect((await rowOf('읽을 글')).queryByLabelText('메모')).toBeNull()
    expect(noteRequests(requests)).toEqual([])
  })

  it('저장하지 못하면 이유를 보이고 쓰던 것은 그대로 둔다. 다시 저장할 수 있다', async () => {
    let online = false
    await setup([saved({ title: '읽을 글', note: '예전 메모' })], {
      fail: (request) => !online && request.path.endsWith('/note'),
    })

    await act1('읽을 글', '메모 고치기')
    await userEvent.clear(await field('읽을 글'))
    await userEvent.type(await field('읽을 글'), '새 메모{Enter}')

    expect((await (await rowOf('읽을 글')).findByRole('alert')).textContent).toContain(
      '서버에 연결할 수 없어요',
    )
    expect((await field('읽을 글')).value).toBe('새 메모')

    online = true
    await userEvent.click((await rowOf('읽을 글')).getByRole('button', { name: '저장' }))

    expect(await (await rowOf('읽을 글')).findByText('새 메모')).toBeDefined()
    expect((await rowOf('읽을 글')).queryByRole('alert')).toBeNull()
  })

  it('읽기 전용 계정이라 거부되면(403) 다시 시도하라는 말 대신 이유를 알린다 (BILL-7)', async () => {
    await setup([saved({ title: '읽을 글' })], {
      refuse: (request) => request.path.endsWith('/note'),
    })

    await act1('읽을 글', '메모 쓰기')
    await userEvent.type(await field('읽을 글'), '쓰던 메모{Enter}')

    const alert = await (await rowOf('읽을 글')).findByRole('alert')
    expect(alert.textContent).toBe('체험이나 구독이 끝나서 바꿀 수 없어요.')
    expect((await field('읽을 글')).value).toBe('쓰던 메모')
  })

  it('서버가 받지 않으면 저장하지 못했다고 알리고 쓰던 것은 그대로 둔다', async () => {
    const { store } = await setup([saved({ title: '읽을 글' })])

    await act1('읽을 글', '메모 쓰기')
    // 그 사이 다른 기기에서 지워졌다.
    store.splice(0, 1)
    await userEvent.type(await field('읽을 글'), '쓰던 메모{Enter}')

    expect((await (await rowOf('읽을 글')).findByRole('alert')).textContent).toContain(
      '메모를 저장하지 못했어요',
    )
    expect((await field('읽을 글')).value).toBe('쓰던 메모')
  })

  it('휴지통에서는 메모가 보이기만 하고 고칠 수 없다', async () => {
    await setup([trashed({ title: '버린 글', note: '남아 있는 메모' })], {
      at: '/app/library?view=trash',
    })

    const row = await rowOf('버린 글')
    expect(row.getByText('남아 있는 메모')).toBeDefined()
    expect(row.queryByRole('button', { name: /메모/ })).toBeNull()
  })

  it('영어 화면에서는 영어로 보인다', async () => {
    await setup([saved({ title: 'A post', note: 'For the draft' })], { locale: 'en' })

    const row = await rowOf('A post')
    expect(row.getByText('Note')).toBeDefined()
    await userEvent.click(row.getByRole('button', { name: 'Edit note: A post' }))

    expect((await rowOf('A post')).getByLabelText('Note')).toBeDefined()
    expect((await rowOf('A post')).getByText('One line, up to 200 characters.')).toBeDefined()
    expect((await rowOf('A post')).getByRole('button', { name: 'Save' })).toBeDefined()
  })
})

describe('여러 개 골라 삭제 (LIB-8)', () => {
  const three = () => [
    saved({ title: '첫째', savedAt: '2026-11-13T05:00:00.000Z' }),
    saved({ title: '둘째', savedAt: '2026-11-12T05:00:00.000Z' }),
    saved({ title: '셋째', savedAt: '2026-11-11T05:00:00.000Z' }),
  ]
  const bar = (name: string) => main().getByRole<HTMLButtonElement>('button', { name })
  const pick = async (title: string) =>
    userEvent.click(main().getByRole('checkbox', { name: `‘${title}’ 고르기` }))
  const bulk = (requests: FakeRequest[]) =>
    requests.filter((request) => request.path === '/contents/bulk-trash')

  it('고르기를 누르면 줄마다 고르는 칸이 생기고 줄의 동작과 정렬이 사라진다. 취소하면 돌아온다', async () => {
    await setup(three())
    await waitFor(() => expect(rows()).toHaveLength(3))
    expect(main().queryByRole('checkbox')).toBeNull()

    await userEvent.click(bar('고르기'))

    expect(main().getAllByRole('checkbox')).toHaveLength(3)
    expect(main().getByText('0개 골랐어요')).toBeDefined()
    expect(bar('삭제').disabled).toBe(true)
    expect(main().queryByRole('link')).toBeNull()
    expect(main().queryByRole('button', { name: /^삭제: / })).toBeNull()
    expect(main().queryByRole('button', { name: /^메모/ })).toBeNull()
    expect(main().queryByLabelText('정렬')).toBeNull()

    await pick('첫째')
    await pick('셋째')
    expect(main().getByText('2개 골랐어요')).toBeDefined()
    await pick('셋째')
    expect(main().getByText('1개 골랐어요')).toBeDefined()

    await userEvent.click(bar('취소'))

    expect(main().queryByRole('checkbox')).toBeNull()
    expect(main().getByLabelText('정렬')).toBeDefined()
    expect(main().getByRole('button', { name: '삭제: 첫째' })).toBeDefined()

    // 다시 고르기 시작하면 아까 고른 것은 남아 있지 않다.
    await userEvent.click(bar('고르기'))
    expect(main().getByText('0개 골랐어요')).toBeDefined()
  })

  it('고른 것들을 확인을 거쳐 한 번에 휴지통으로 보낸다. 취소하면 그대로다', async () => {
    const { requests, store } = await setup(three())
    await waitFor(() => expect(rows()).toHaveLength(3))
    const ids = [store[0]!.content.id, store[2]!.content.id]

    await userEvent.click(bar('고르기'))
    await pick('첫째')
    await pick('셋째')
    await userEvent.click(bar('삭제'))

    expect(dialog().getByText('2개를 삭제할까요?')).toBeDefined()
    expect(dialog().getByText('휴지통으로 옮겨요. 휴지통에서 복구할 수 있어요.')).toBeDefined()
    await userEvent.click(dialog().getByRole('button', { name: '취소' }))

    expect(bulk(requests)).toEqual([])
    expect(titles()).toEqual(['첫째', '둘째', '셋째'])
    // 고르던 것은 그대로다.
    expect(main().getByText('2개 골랐어요')).toBeDefined()

    await userEvent.click(bar('삭제'))
    await userEvent.click(dialog().getByRole('button', { name: '삭제' }))

    await waitFor(() => expect(titles()).toEqual(['둘째']))
    expect(bulk(requests).map((request) => request.body)).toEqual([{ ids }])
    expect(toast()).toContain('2개를 휴지통으로 옮겼어요')
    // 고르기가 끝난다.
    expect(main().queryByRole('checkbox')).toBeNull()
    expect(main().getByRole('button', { name: '삭제: 둘째' })).toBeDefined()

    await userEvent.click(chip('휴지통'))
    await waitFor(() => expect(titles().sort()).toEqual(['셋째', '첫째']))
  })

  it('되돌리면 고른 것들이 하나씩 복구되어 제자리로 돌아온다', async () => {
    const { requests, store } = await setup(three())
    await waitFor(() => expect(rows()).toHaveLength(3))

    await userEvent.click(bar('고르기'))
    await pick('셋째')
    await pick('첫째')
    await userEvent.click(bar('삭제'))
    await userEvent.click(dialog().getByRole('button', { name: '삭제' }))
    await waitFor(() => expect(titles()).toEqual(['둘째']))

    await userEvent.click(screen.getByRole('button', { name: '되돌리기' }))

    await waitFor(() => expect(titles()).toEqual(['첫째', '둘째', '셋째']))
    expect(
      requests
        .filter((request) => request.path.endsWith('/restore'))
        .map((request) => request.path)
        .sort(),
    ).toEqual(
      [store[0]!.content.id, store[2]!.content.id].map((id) => `/contents/${id}/restore`).sort(),
    )
    expect(store.every((item) => item.content.archiveState === 'saved')).toBe(true)
  })

  it('그 사이 없어진 것은 목록에서 빠지고, 삭제된 것만 센다', async () => {
    const { store } = await setup(three())
    await waitFor(() => expect(rows()).toHaveLength(3))

    await userEvent.click(bar('고르기'))
    await pick('첫째')
    await pick('둘째')
    // 다른 기기에서 완전히 지웠다.
    store.splice(0, 1)
    await userEvent.click(bar('삭제'))
    await userEvent.click(dialog().getByRole('button', { name: '삭제' }))

    await waitFor(() => expect(titles()).toEqual(['셋째']))
    expect(toast()).toContain('1개를 휴지통으로 옮겼어요')

    // 되돌려도 없어진 것은 돌아오지 않는다.
    await userEvent.click(screen.getByRole('button', { name: '되돌리기' }))
    await waitFor(() => expect(titles()).toEqual(['둘째', '셋째']))
  })

  it('삭제하지 못하면 알리고, 목록과 고른 것은 그대로다', async () => {
    await setup(three(), { fail: (request) => request.path === '/contents/bulk-trash' })
    await waitFor(() => expect(rows()).toHaveLength(3))

    await userEvent.click(bar('고르기'))
    await pick('첫째')
    await userEvent.click(bar('삭제'))
    await userEvent.click(dialog().getByRole('button', { name: '삭제' }))

    await waitFor(() => expect(toast()).toContain('삭제하지 못했어요'))
    expect(titles()).toEqual(['첫째', '둘째', '셋째'])
    expect(main().getByText('1개 골랐어요')).toBeDefined()
  })

  it('휴지통으로 가면 고르기가 끝난다. 돌아와도 고르는 중이 아니다', async () => {
    await setup([...three(), trashed({ title: '버린 글' })])
    await waitFor(() => expect(rows()).toHaveLength(3))

    await userEvent.click(bar('고르기'))
    await pick('첫째')
    await userEvent.click(chip('휴지통'))

    await rowOf('버린 글')
    expect(main().queryByRole('checkbox')).toBeNull()
    expect(main().getByRole('button', { name: '복구: 버린 글' })).toBeDefined()

    await userEvent.click(chip('전체'))

    await waitFor(() => expect(rows()).toHaveLength(3))
    expect(main().queryByRole('checkbox')).toBeNull()
    expect(main().getByRole('button', { name: '고르기' })).toBeDefined()
  })

  it('정렬이 바뀌면(뒤로 가기) 고르기가 끝난다', async () => {
    await setup(three())
    await waitFor(() => expect(rows()).toHaveLength(3))
    await userEvent.selectOptions(main().getByLabelText('정렬'), '오래된 순')
    await waitFor(() => expect(titles()).toEqual(['셋째', '둘째', '첫째']))

    await userEvent.click(bar('고르기'))
    await pick('첫째')

    await act(async () => {
      window.history.back()
      await new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
    })

    await waitFor(() => expect(titles()).toEqual(['첫째', '둘째', '셋째']))
    expect(main().queryByRole('checkbox')).toBeNull()
  })

  it('메모를 고치다가 고르기를 시작하면 고치던 것을 닫는다', async () => {
    await setup([saved({ title: '읽을 글' })])

    await userEvent.click(
      (await rowOf('읽을 글')).getByRole('button', { name: '메모 쓰기: 읽을 글' }),
    )
    await userEvent.click(bar('고르기'))

    expect(main().queryByLabelText('메모')).toBeNull()

    await userEvent.click(bar('취소'))
    expect(main().queryByLabelText('메모')).toBeNull()
  })

  it('휴지통과 빈 보관함에서는 고를 수 없다', async () => {
    await setup([trashed({ title: '버린 글' })])

    expect(await main().findByText('저장한 콘텐츠가 아직 없어요')).toBeDefined()
    expect(bar('고르기').disabled).toBe(true)

    await userEvent.click(chip('휴지통'))
    await rowOf('버린 글')
    expect(main().queryByRole('button', { name: '고르기' })).toBeNull()
  })

  it('영어 화면에서는 영어로 보인다', async () => {
    await setup([saved({ title: 'A post' }), saved({ title: 'B post' })], { locale: 'en' })
    await waitFor(() => expect(rows()).toHaveLength(2))

    await userEvent.click(bar('Select'))
    await userEvent.click(main().getByRole('checkbox', { name: 'Select “A post”' }))
    expect(main().getByText('1 selected')).toBeDefined()
    await userEvent.click(bar('Delete'))

    expect(dialog().getByText('Delete 1 item?')).toBeDefined()
    await userEvent.click(dialog().getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(toast()).toContain('Moved 1 item to trash'))
  })
})

describe('정리 (LIB-7)', () => {
  const gone = (overrides: Partial<Content> = {}): Stored =>
    saved({ linkState: 'dead', ...overrides })
  const mixed = () => [
    saved({ title: '살아 있는 글', savedAt: '2026-11-13T05:00:00.000Z' }),
    gone({ title: '사라진 첫째', savedAt: '2026-11-12T05:00:00.000Z', note: '적어 둔 메모' }),
    gone({ title: '사라진 둘째', savedAt: '2026-11-11T05:00:00.000Z' }),
    trashed({ title: '버린 사라진 글', linkState: 'dead' }),
  ]
  const bulk = (requests: FakeRequest[]) =>
    requests.filter((request) => request.path === '/contents/bulk-trash')
  const TIDY = '/app/library?view=tidy'

  it('정리 칩은 전체와 휴지통 사이에 있고, 누르면 주소가 바뀌며 원문이 사라진 콘텐츠만 모여 나온다', async () => {
    await setup(mixed())
    await rowOf('살아 있는 글')
    expect(
      within(main().getByRole('group', { name: '보기' }))
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['전체', '정리', '휴지통'])

    await userEvent.click(chip('정리'))

    await waitFor(() => expect(titles()).toEqual(['사라진 첫째', '사라진 둘째']))
    expect(window.location.search).toBe('?view=tidy')
    expect(chip('정리').getAttribute('aria-pressed')).toBe('true')
    expect(main().getByText('열리지 않는 링크가 2개 있어요')).toBeDefined()
    expect(
      main().getByText('삭제하면 휴지통으로 옮겨요. 휴지통에서 복구할 수 있어요.'),
    ).toBeDefined()

    const row = await rowOf('사라진 첫째')
    expect(row.getByText(/example\.com/)).toBeDefined()
    expect(row.getByText(/본문 확보/)).toBeDefined()
    expect(row.getByText(/원문 페이지가 사라졌어요/)).toBeDefined()
    expect(row.getByText('적어 둔 메모')).toBeDefined()
    expect(row.getByRole('button', { name: '삭제: 사라진 첫째' })).toBeDefined()
    // 정리에는 정렬·고르기·원문 열기·메모 고치기가 없다.
    expect(main().queryByLabelText('정렬')).toBeNull()
    expect(main().queryByRole('button', { name: '고르기' })).toBeNull()
    expect(main().queryByRole('link')).toBeNull()
    expect(main().queryByRole('button', { name: /^메모/ })).toBeNull()

    await act(async () => {
      window.history.back()
      await new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
    })

    await rowOf('살아 있는 글')
    expect(window.location.search).toBe('')
  })

  it('주소가 정리이면 정리로 열고, 서버에 링크 소멸 조건으로 묻는다. 들어온 것을 한 번 알린다', async () => {
    const { requests } = await setup(mixed(), { at: TIDY })

    await waitFor(() => expect(titles()).toEqual(['사라진 첫째', '사라진 둘째']))

    const lists = requests.filter(
      (request) =>
        request.path === '/contents' &&
        request.method === 'GET' &&
        new URLSearchParams(request.search).get('linkState') === 'dead',
    )
    expect(lists).toHaveLength(1)
    expect(new URLSearchParams(lists[0]!.search).get('archiveState')).toBeNull()
    await waitFor(() =>
      expect(
        requests.filter((request) => request.path === '/events').map((request) => request.body),
      ).toEqual([{ type: 'tidy_viewed' }]),
    )
  })

  it('보관함만 볼 때는 정리 화면에 들어온 것으로 알리지 않는다', async () => {
    const { requests } = await setup(mixed())
    await rowOf('살아 있는 글')

    expect(requests.some((request) => request.path === '/events')).toBe(false)
  })

  it('정리할 것이 없으면 비어 있다고 알리고 모두 삭제가 없다', async () => {
    await setup([saved({ title: '살아 있는 글' })], { at: TIDY })

    expect(await main().findByText('정리할 것이 없어요')).toBeDefined()
    expect(main().getByText('저장한 링크가 모두 잘 열려요.')).toBeDefined()
    expect(main().queryByRole('button', { name: '모두 삭제' })).toBeNull()
    expect(main().queryByText(/열리지 않는 링크가/)).toBeNull()
  })

  it('한 줄을 삭제하면 확인을 거쳐 휴지통으로 가고 개수가 준다. 되돌리면 돌아온다', async () => {
    await setup(mixed(), { at: TIDY })

    await userEvent.click(
      (await rowOf('사라진 첫째')).getByRole('button', { name: '삭제: 사라진 첫째' }),
    )
    await userEvent.click(dialog().getByRole('button', { name: '삭제' }))

    await waitFor(() => expect(titles()).toEqual(['사라진 둘째']))
    expect(main().getByText('열리지 않는 링크가 1개 있어요')).toBeDefined()

    await userEvent.click(screen.getByRole('button', { name: '되돌리기' }))

    await waitFor(() => expect(titles()).toEqual(['사라진 첫째', '사라진 둘째']))
    expect(main().getByText('열리지 않는 링크가 2개 있어요')).toBeDefined()
  })

  it('모두 삭제는 확인을 거친다. 취소하면 그대로다', async () => {
    const { requests } = await setup(mixed(), { at: TIDY })
    await waitFor(() => expect(rows()).toHaveLength(2))

    await userEvent.click(main().getByRole('button', { name: '모두 삭제' }))

    expect(dialog().getByText('2개를 삭제할까요?')).toBeDefined()
    expect(dialog().getByText('휴지통으로 옮겨요. 휴지통에서 복구할 수 있어요.')).toBeDefined()
    await userEvent.click(dialog().getByRole('button', { name: '취소' }))

    expect(bulk(requests)).toEqual([])
    expect(titles()).toEqual(['사라진 첫째', '사라진 둘째'])
  })

  it('모두 삭제는 아직 받지 않은 것까지 전부 휴지통으로 보낸다. 살아 있는 것은 건드리지 않는다', async () => {
    const many = Array.from({ length: 5 }, (_, index) =>
      gone({ title: `사라진 ${index}`, savedAt: `2026-11-0${9 - index}T05:00:00.000Z` }),
    )
    const { requests, store } = await setup([saved({ title: '살아 있는 글' }), ...many], {
      at: TIDY,
      pageSize: 2,
    })
    // 한 페이지만 받았지만 개수는 전부다.
    await waitFor(() => expect(rows()).toHaveLength(2))
    expect(main().getByText('열리지 않는 링크가 5개 있어요')).toBeDefined()

    await userEvent.click(main().getByRole('button', { name: '모두 삭제' }))
    expect(dialog().getByText('5개를 삭제할까요?')).toBeDefined()
    await userEvent.click(dialog().getByRole('button', { name: '모두 삭제' }))

    expect(await main().findByText('정리할 것이 없어요')).toBeDefined()
    expect(rows()).toHaveLength(0)
    expect(toast()).toContain('5개를 휴지통으로 옮겼어요')
    const sent = bulk(requests).flatMap((request) => (request.body as { ids: string[] }).ids)
    expect(sent.sort()).toEqual(many.map((item) => item.content.id).sort())
    expect(store.map((item) => item.content.archiveState)).toEqual([
      'saved',
      ...many.map(() => 'trashed'),
    ])
    expect(main().queryByRole('button', { name: '더 보기' })).toBeNull()

    // 휴지통에 있고, 거기서 복구할 수 있다.
    await userEvent.click(chip('휴지통'))
    await waitFor(() => expect(rows()).toHaveLength(2))
    await userEvent.click((await rowOf('사라진 0')).getByRole('button', { name: '복구: 사라진 0' }))
    await waitFor(() => expect(store[1]!.content.archiveState).toBe('saved'))

    await userEvent.click(chip('정리'))
    await waitFor(() => expect(titles()).toEqual(['사라진 0']))
  })

  it('모두 삭제를 되돌리면 전부 복구되어 정리에 다시 나온다', async () => {
    const many = Array.from({ length: 3 }, (_, index) =>
      gone({ title: `사라진 ${index}`, savedAt: `2026-11-0${9 - index}T05:00:00.000Z` }),
    )
    const { store } = await setup(many, { at: TIDY, pageSize: 2 })
    await waitFor(() => expect(rows()).toHaveLength(2))

    await userEvent.click(main().getByRole('button', { name: '모두 삭제' }))
    await userEvent.click(dialog().getByRole('button', { name: '모두 삭제' }))
    expect(await main().findByText('정리할 것이 없어요')).toBeDefined()

    await userEvent.click(screen.getByRole('button', { name: '되돌리기' }))

    await waitFor(() => expect(titles()).toEqual(['사라진 0', '사라진 1']))
    expect(store.every((item) => item.content.archiveState === 'saved')).toBe(true)
    expect(main().getByText('열리지 않는 링크가 3개 있어요')).toBeDefined()
  })

  it('서버가 한 번에 받는 것보다 많으면 나눠 보낸다', async () => {
    const many = Array.from({ length: 130 }, (_, index) => gone({ title: `사라진 ${index}` }))
    const { requests } = await setup(many, { at: TIDY })
    await waitFor(() => expect(main().getByText('열리지 않는 링크가 130개 있어요')).toBeDefined())

    await userEvent.click(main().getByRole('button', { name: '모두 삭제' }))
    await userEvent.click(dialog().getByRole('button', { name: '모두 삭제' }))

    expect(await main().findByText('정리할 것이 없어요')).toBeDefined()
    expect(bulk(requests).map((request) => (request.body as { ids: string[] }).ids.length)).toEqual(
      [100, 30],
    )
    expect(toast()).toContain('130개를 휴지통으로 옮겼어요')
  })

  it('삭제하지 못하면 알리고 목록은 그대로다', async () => {
    await setup(mixed(), {
      at: TIDY,
      fail: (request) => request.path === '/contents/bulk-trash',
    })
    await waitFor(() => expect(rows()).toHaveLength(2))

    await userEvent.click(main().getByRole('button', { name: '모두 삭제' }))
    await userEvent.click(dialog().getByRole('button', { name: '모두 삭제' }))

    await waitFor(() => expect(toast()).toContain('삭제하지 못했어요'))
    expect(titles()).toEqual(['사라진 첫째', '사라진 둘째'])
  })

  it('영어 화면에서는 영어로 보인다', async () => {
    await setup(mixed(), { at: TIDY, locale: 'en' })

    await waitFor(() => expect(rows()).toHaveLength(2))
    expect(chip('Tidy up').getAttribute('aria-pressed')).toBe('true')
    expect(main().getByText('2 links no longer open')).toBeDefined()
    await userEvent.click(main().getByRole('button', { name: 'Delete all' }))
    expect(dialog().getByText('Delete 2 items?')).toBeDefined()
  })
})

describe('libraryHref', () => {
  it('정리 화면의 주소를 만든다 — 가져오기가 끝난 뒤 여기로 이끈다 (import.md §4)', () => {
    expect(libraryHref({ view: 'tidy' })).toBe('/app/library?view=tidy')
    expect(libraryHref()).toBe('/app/library')
    expect(libraryHref({ view: 'trash' })).toBe('/app/library?view=trash')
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

describe('불러오는 동안 (Issue #197)', () => {
  it('목록을 받는 동안에는 줄의 자리를 잡아 둔 뼈대를 보이고, 받으면 뼈대가 없다', async () => {
    const { release } = await setup([saved({ title: '읽을 글' })], {
      hold: (path) => path === '/contents',
    })

    const loading = await main().findByRole('status')
    expect(loading.textContent).toContain('불러오는 중이에요')
    expect(loading.querySelector('[aria-hidden="true"] .bg-fill')).not.toBeNull()
    expect(rows()).toHaveLength(0)

    release()
    await rowOf('읽을 글')
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('자세히 보기 (summary.md SUM-7)', () => {
  it('줄의 자세히 보기를 누르면 패널에서 요약 전체와 핵심 내용을 보인다', async () => {
    await setup([
      saved({
        title: '긴 글',
        summaryStatus: 'done',
        summary: '목록에서는 두 줄로 잘리는 요약이에요.',
        summaryPoints: ['첫째 포인트', '둘째 포인트'],
      }),
    ])

    const row = await rowOf('긴 글')
    await userEvent.click(row.getByRole('button', { name: '자세히 보기: 긴 글' }))

    const panel = within(screen.getByRole('dialog', { name: '자세히' }))
    expect(panel.getByText('AI 요약')).toBeDefined()
    expect(panel.getByText('목록에서는 두 줄로 잘리는 요약이에요.')).toBeDefined()
    expect(panel.getByText('핵심 내용')).toBeDefined()
    expect(panel.getByText('둘째 포인트')).toBeDefined()
    expect(panel.getByRole('link', { name: '원문 보기: 긴 글' })).toBeDefined()

    await userEvent.click(panel.getByRole('button', { name: '닫기' }))
    expect(screen.queryByRole('dialog', { name: '자세히' })).toBeNull()
  })

  it('휴지통의 줄에는 자세히 보기가 없다', async () => {
    await setup([trashed({ title: '버린 글' })], { at: '/app/library?view=trash' })

    const row = await rowOf('버린 글')
    expect(row.queryByRole('button', { name: /자세히 보기/ })).toBeNull()
  })
})
