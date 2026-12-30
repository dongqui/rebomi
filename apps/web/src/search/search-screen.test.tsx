import type { Content, SearchMatch, SearchResult } from '@rebomi/api-contract'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider } from '@/auth/session'
import type { Locale } from '@/lib/locale'
import { HomeScreen } from '@/library/home-screen'
import { LibraryProvider } from '@/library/library-provider'
import { ResurfacingProvider } from '@/resurfacing/resurfacing-provider'
import { AppShell } from '@/shell/app-shell'
import { LocaleProvider } from '@/shell/locale-context'
import { errorBody, fakeApi, refreshed, type FakeRequest, type FakeResponse } from '@/test/fake-api'
import { ToastProvider } from '@/ui/toast'
import { SearchProvider } from './search-provider'
import { SearchScreen } from './search-screen'

// 주소는 jsdom의 것을 그대로 쓴다. 화면이 주소를 어떻게 바꾸는지까지 테스트가 본다.
vi.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname,
  useRouter: () => ({
    replace: vi.fn(),
    push: (href: string) => window.history.pushState(null, '', href),
  }),
}))

const NOW = new Date('2026-11-13T06:00:30.000Z')
const PLACEHOLDER = '어떤 내용을 찾고 있나요?'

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

/** `text` 안의 `word` 한 곳이 일치한 근거. */
function match(field: SearchMatch['field'], text: string, word: string): SearchMatch {
  const start = text.indexOf(word)
  return { field, text, ranges: [{ start, end: start + word.length }] }
}

function result(overrides: Partial<Content> = {}, matches?: SearchMatch[]): SearchResult {
  const item = content(overrides)
  return {
    content: item,
    matches: matches ?? [
      match('title', item.title ?? item.url, (item.title ?? item.url).slice(0, 1)),
    ],
  }
}

const found = (items: SearchResult[], nextCursor: string | null = null): FakeResponse => ({
  status: 200,
  body: { items, nextCursor },
})

type Routes = {
  search?: (request: FakeRequest) => FakeResponse
  action?: (id: string, action: string) => FakeResponse
  list?: () => FakeResponse
  /** `GET /me`. 없으면 404라서 화면은 요금제를 모른다. */
  me?: () => FakeResponse
  /** `POST /contents/:id/link-check`. 없으면 404다. */
  linkCheck?: (id: string) => FakeResponse
}

const account = (plan: 'read_only' | 'trial' | 'paid'): FakeResponse => ({
  status: 200,
  body: {
    id: '00000000-0000-4000-8000-00000000aaaa',
    email: 'me@example.com',
    name: null,
    plan,
    locale: null,
    loginProviders: ['google'],
  },
})

type Options = { at?: string; locale?: Locale; narrow?: boolean; withHome?: boolean }

async function setup(routes: Routes, options: Options = {}) {
  window.history.replaceState(null, '', options.at ?? '/app/search')

  const fake = fakeApi((request) => {
    if (request.path === '/auth/refresh') return refreshed
    if (request.path === '/resurfacing/feed') {
      return { status: 200, body: { round: null, cards: [] } }
    }
    if (request.path === '/search') {
      return routes.search ? routes.search(request) : found([])
    }
    if (request.path === '/contents' && request.method === 'GET') {
      return routes.list ? routes.list() : { status: 200, body: { items: [], nextCursor: null } }
    }
    if (request.path === '/me' && request.method === 'GET' && routes.me) return routes.me()
    const recheck = /^\/contents\/([^/]+)\/link-check$/.exec(request.path)
    if (recheck && request.method === 'POST' && routes.linkCheck) {
      return routes.linkCheck(recheck[1]!)
    }
    const action = /^\/contents\/([^/]+)\/(trash|restore)$/.exec(request.path)
    if (action && request.method === 'POST') {
      return routes.action
        ? routes.action(action[1]!, action[2]!)
        : { status: 500, body: errorBody('INTERNAL') }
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
                  {options.withHome && <HomeScreen now={() => NOW} />}
                  <SearchScreen now={() => NOW} />
                </AppShell>
              </SearchProvider>
            </ResurfacingProvider>
          </LibraryProvider>
        </ToastProvider>
      </SessionProvider>
    </LocaleProvider>,
  )
  return fake
}

const searches = (requests: FakeRequest[]) => requests.filter((r) => r.path === '/search')
const actions = (requests: FakeRequest[]) =>
  requests.filter((r) => /\/(trash|restore)$/.test(r.path)).map((r) => r.path)

const box = () => screen.getByRole<HTMLInputElement>('searchbox', { name: PLACEHOLDER })
const articles = () => screen.queryAllByRole('article')

async function search(query: string) {
  await userEvent.clear(box())
  await userEvent.type(box(), `${query}{Enter}`)
}

/** 결과 하나의 더 보기 메뉴에서 삭제를 고른다. 확인 대화상자가 뜬다. */
async function chooseDelete(article: HTMLElement) {
  await userEvent.click(within(article).getByRole('button', { name: '더 보기' }))
  await userEvent.click(screen.getByRole('menuitem', { name: '삭제하기' }))
  return within(screen.getByRole('alertdialog', { name: '이 콘텐츠를 삭제할까요?' }))
}

afterEach(() => {
  window.history.replaceState(null, '', '/')
})

describe('검색창', () => {
  it('다른 화면에서도 단어를 넣고 Enter를 누르면 검색 화면에서 결과가 나온다', async () => {
    const { requests } = await setup(
      { search: () => found([result({ title: '커피 내리는 법' })]) },
      { at: '/app' },
    )

    await search('커피')

    expect(await screen.findByRole('heading', { name: '커피 내리는 법' })).toBeDefined()
    expect(searches(requests)).toHaveLength(1)
    expect(searches(requests)[0]!.body).toEqual({ query: '커피' })
    expect(window.location.pathname).toBe('/app/search')
  })

  it('검색어는 서버로 가지 않는 주소의 # 뒤에 남긴다', async () => {
    await setup({}, { at: '/app' })

    await search('커피 원두')

    expect(window.location.search).toBe('')
    expect(new URLSearchParams(window.location.hash.slice(1)).get('q')).toBe('커피 원두')
  })

  it('입력하는 동안에는 찾지 않는다', async () => {
    const { requests } = await setup({})

    await userEvent.type(box(), '커피')

    expect(searches(requests)).toHaveLength(0)
  })

  it('앞뒤 공백은 떼고, 빈 검색어는 서버에 보내지 않는다', async () => {
    const { requests } = await setup({})

    await search('   ')
    expect(searches(requests)).toHaveLength(0)

    await search('  커피  ')
    await waitFor(() => expect(searches(requests)).toHaveLength(1))
    expect(searches(requests)[0]!.body).toEqual({ query: '커피' })
  })

  it('지우기를 누르면 입력이 비고 초점이 입력에 남는다', async () => {
    await setup({})
    await userEvent.type(box(), '커피')

    await userEvent.click(screen.getByRole('button', { name: '검색어 지우기' }))

    expect(box().value).toBe('')
    expect(document.activeElement).toBe(box())
  })

  it('주소에 검색어가 있으면 열자마자 찾고 검색창에도 채운다', async () => {
    const { requests } = await setup(
      { search: () => found([result({ title: '돌아온 결과' })]) },
      { at: '/app/search#q=%EC%BB%A4%ED%94%BC' },
    )

    expect(await screen.findByRole('heading', { name: '돌아온 결과' })).toBeDefined()
    expect(searches(requests)[0]!.body).toEqual({ query: '커피' })
    expect(box().value).toBe('커피')
  })

  it('뒤로 가면 이전 검색어의 결과로 돌아간다', async () => {
    await setup({
      search: (request) => {
        const { query } = request.body as { query: string }
        return found([result({ title: `${query}의 결과` })])
      },
    })
    await search('커피')
    await screen.findByRole('heading', { name: '커피의 결과' })
    await search('원두')
    await screen.findByRole('heading', { name: '원두의 결과' })

    act(() => {
      window.history.replaceState(null, '', '/app/search#q=%EC%BB%A4%ED%94%BC')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })

    expect(await screen.findByRole('heading', { name: '커피의 결과' })).toBeDefined()
    expect(box().value).toBe('커피')
  })

  it('좁은 화면에도 검색창이 있다', async () => {
    await setup({}, { narrow: true })

    expect(box()).toBeDefined()
  })

  it('넓은 화면의 내비게이션에 검색이 있고, 검색 화면에서는 그 항목이 현재 위치다', async () => {
    await setup({})

    const nav = within(screen.getByRole('navigation', { name: '주요 메뉴' }))
    expect(nav.getByRole('link', { name: '검색' }).getAttribute('aria-current')).toBe('page')
    expect(nav.getByRole('link', { name: '홈' }).getAttribute('aria-current')).toBeNull()
  })
})

describe('화면의 상태', () => {
  it('입력 전에는 무엇으로 찾는지 안내하고 서버에 묻지 않는다', async () => {
    const { requests } = await setup({})

    expect(screen.getByRole('heading', { name: PLACEHOLDER })).toBeDefined()
    expect(screen.getByText('제목이나 주소, 본문에 있던 단어로 찾아요.')).toBeDefined()
    expect(searches(requests)).toHaveLength(0)
  })

  describe('입력 전 안내는 요금제를 따른다', () => {
    const KEYWORD = '제목이나 주소, 본문에 있던 단어로 찾아요.'
    const SEMANTIC = '제목이 기억나지 않아도 괜찮아요. 떠오르는 내용을 문장으로 적어 보세요.'
    const EXAMPLE = 'Next.js에서 여러 서비스를 독립적으로 배포하는 방법에 관한 글'
    const section = () => within(screen.getByRole('region', { name: '검색 결과' }))
    const mes = (requests: FakeRequest[]) => requests.filter((r) => r.path === '/me')

    it.each(['trial', 'paid'] as const)(
      '%s: 문장으로 적어 보라고 하고 예시 검색어를 보인다',
      async (plan) => {
        await setup({ me: () => account(plan) })

        expect(await screen.findByText(SEMANTIC)).toBeDefined()
        expect(section().getByRole('button', { name: EXAMPLE })).toBeDefined()
        expect(screen.queryByText(KEYWORD)).toBeNull()
      },
    )

    it('읽기 전용: 단어로 찾는다는 안내만 있고 예시 검색어가 없다', async () => {
      const { requests } = await setup({ me: () => account('read_only') })

      await waitFor(() => expect(mes(requests)).toHaveLength(1))
      // 응답이 화면에 닿을 틈을 준다.
      await act(async () => {})
      expect(screen.getByText(KEYWORD)).toBeDefined()
      expect(screen.queryByText(SEMANTIC)).toBeNull()
      expect(section().queryByRole('button')).toBeNull()
    })

    it('요금제를 받기 전에는 단어로 찾는다는 안내를 보인다', async () => {
      await setup({ me: () => account('paid') })

      // 아직 응답이 오지 않은 첫 화면.
      expect(screen.getByText(KEYWORD)).toBeDefined()
      expect(section().queryByRole('button')).toBeNull()
      expect(await screen.findByText(SEMANTIC)).toBeDefined()
    })

    it('요금제를 받지 못하면 단어로 찾는다는 안내를 보인다', async () => {
      const { requests } = await setup({
        me: () => ({ status: 500, body: errorBody('INTERNAL') }),
      })

      await waitFor(() => expect(mes(requests).length).toBeGreaterThan(0))
      await act(async () => {})
      expect(screen.getByText(KEYWORD)).toBeDefined()
      expect(screen.queryByText(SEMANTIC)).toBeNull()
      expect(section().queryByRole('button')).toBeNull()
    })

    it('예시 검색어를 누르면 그 문장이 검색창에 들어가고 찾는다', async () => {
      const { requests } = await setup({
        me: () => account('trial'),
        search: () => found([result({ title: '모노레포 배포' })]),
      })

      await userEvent.click(await screen.findByRole('button', { name: EXAMPLE }))

      expect(await screen.findByRole('heading', { name: '모노레포 배포' })).toBeDefined()
      expect(searches(requests)).toHaveLength(1)
      expect(searches(requests)[0]!.body).toEqual({ query: EXAMPLE })
      expect(box().value).toBe(EXAMPLE)
      expect(new URLSearchParams(window.location.hash.slice(1)).get('q')).toBe(EXAMPLE)
    })

    it('영어 화면에서는 영어 설명과 예시다', async () => {
      const example = 'that article about deploying several services independently with Next.js'
      const { requests } = await setup({ me: () => account('paid') }, { locale: 'en' })

      expect(
        await screen.findByText(
          'You don’t need the title. Describe what you remember in a sentence.',
        ),
      ).toBeDefined()
      await userEvent.click(screen.getByRole('button', { name: example }))
      await waitFor(() => expect(searches(requests)).toHaveLength(1))
      expect(searches(requests)[0]!.body).toEqual({ query: example })
    })

    it('영어 화면의 읽기 전용: 단어로 찾는다는 안내만 있다', async () => {
      await setup({ me: () => account('read_only') }, { locale: 'en' })

      await act(async () => {})
      expect(await screen.findByText('Search by words from the title, URL, or text.')).toBeDefined()
      await act(async () => {})
      expect(
        screen.queryByText('You don’t need the title. Describe what you remember in a sentence.'),
      ).toBeNull()
    })

    it('요금제는 화면에 들어설 때 한 번 묻고, 입력하는 동안에는 묻지 않는다', async () => {
      const { requests } = await setup({ me: () => account('trial') })
      await screen.findByText(SEMANTIC)

      await userEvent.type(box(), '커피 내리는 법')

      expect(mes(requests)).toHaveLength(1)
    })

    it('검색 화면도 홈도 아닌 곳에서는 요금제를 묻지 않는다', async () => {
      // 홈(`/app`)에서는 읽기 전용 안내를 정하려고 `LibraryProvider` 가 한 번 묻는다.
      const { requests } = await setup({ me: () => account('trial') }, { at: '/app/library' })

      await act(async () => {})
      expect(mes(requests)).toHaveLength(0)
    })
  })

  it('찾는 동안에는 찾는 중이라고 알린다', async () => {
    await setup({ search: () => found([]) })

    // 응답이 오기 전의 화면을 보려고 한 번에 제출한다.
    fireEvent.change(box(), { target: { value: '커피' } })
    fireEvent.submit(box().form!)

    expect(screen.getByRole('status').textContent).toContain('찾고 있어요')
    await screen.findByRole('heading', { name: '맞는 콘텐츠를 찾지 못했어요' })
  })

  it('결과가 없으면 빈 화면이 아니라 안내가 나온다', async () => {
    await setup({ search: () => found([]) })

    await search('없는말')

    expect(
      await screen.findByRole('heading', { name: '맞는 콘텐츠를 찾지 못했어요' }),
    ).toBeDefined()
    expect(screen.getByText(/제목이나 주소의 일부만 입력해도 돼요/)).toBeDefined()
    expect(articles()).toHaveLength(0)
  })

  it('서버에 닿지 못하면 실패를 보여주고, 다시 시도하면 결과가 나온다', async () => {
    let online = false
    await setup({ search: () => (online ? found([result({ title: '돌아온 글' })]) : 'offline') })

    await search('커피')

    expect(await screen.findByRole('heading', { name: '검색하지 못했어요' })).toBeDefined()
    expect(screen.queryByText('맞는 콘텐츠를 찾지 못했어요')).toBeNull()

    online = true
    await userEvent.click(screen.getByRole('button', { name: '다시 시도하기' }))

    expect(await screen.findByRole('heading', { name: '돌아온 글' })).toBeDefined()
    expect(screen.queryByRole('heading', { name: '검색하지 못했어요' })).toBeNull()
  })

  it('서버가 검색어를 받지 않으면 이유를 알린다', async () => {
    await setup({ search: () => ({ status: 400, body: errorBody('VALIDATION_FAILED') }) })

    await search('하나 둘 셋 넷 다섯 여섯 일곱 여덟 아홉 열 열하나')

    expect(await screen.findByText(/단어를 10개까지 줄여서 다시 찾아보세요/)).toBeDefined()
    expect(screen.queryByRole('button', { name: '다시 시도하기' })).toBeNull()
  })

  it('브라우저 언어가 영어면 영어로 보인다', async () => {
    await setup(
      { search: () => found([result({ title: 'Coffee guide' })]) },
      { locale: 'en', at: '/app/search#q=coffee' },
    )

    expect(await screen.findByRole('heading', { name: '1 found' })).toBeDefined()
    expect(screen.getByRole('searchbox', { name: 'What are you looking for?' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Open original: Coffee guide' })).toBeDefined()
  })
})

describe('결과', () => {
  it('결과마다 출처, 저장일, 추출 수준, 제목이 보이고 원문이 새 탭으로 열린다', async () => {
    await setup({
      search: () => found([result({ title: '커피 내리는 법', url: 'https://example.com/coffee' })]),
    })

    await search('커피')

    const article = within(await screen.findByRole('article'))
    expect(article.getByRole('heading', { name: '커피 내리는 법' })).toBeDefined()
    expect(article.getByText('example.com')).toBeDefined()
    expect(article.getByText('방금')).toBeDefined()
    expect(article.getByText('본문 확보')).toBeDefined()

    const link = article.getByRole<HTMLAnchorElement>('link', { name: '원문 보기: 커피 내리는 법' })
    expect(link.href).toBe('https://example.com/coffee')
    expect(link.target).toBe('_blank')
    expect(screen.getByRole('heading', { name: '1개를 찾았어요' })).toBeDefined()
  })

  it('본문에서 일치하면 그 문장을 보여주고 일치한 글자를 강조한다', async () => {
    const sentence = '물 온도가 높으면 커피가 쓰다.'
    await setup({
      search: () =>
        found([
          result({ title: '커피 내리는 법' }, [
            match('title', '커피 내리는 법', '커피'),
            match('body', sentence, '커피'),
          ]),
        ]),
    })

    await search('커피')

    const article = await screen.findByRole('article')
    expect(within(article).getByText('관련 문장')).toBeDefined()
    expect(article.textContent).toContain(sentence)
    const marks = [...article.querySelectorAll('mark')].map((mark) => mark.textContent)
    expect(marks).toEqual(['커피'])
  })

  it('뜻이 가까워 찾은 구절은 "뜻이 비슷한 문장"이라고 적는다', async () => {
    const passage = '잠을 줄이면 다음 날 집중이 흐려진다.'
    await setup({
      search: () =>
        found([
          result({ title: '쉬는 법' }, [
            { field: 'body', text: passage, ranges: [], kind: 'semantic' },
          ]),
        ]),
    })

    await search('피곤할 때')

    const article = await screen.findByRole('article')
    expect(within(article).getByText('뜻이 비슷한 문장')).toBeDefined()
    expect(within(article).queryByText('관련 문장')).toBeNull()
    expect(article.textContent).toContain(passage)
    expect(article.querySelectorAll('mark')).toHaveLength(0)
  })

  it('영어 화면에서는 "Sentence with a similar meaning"이다', async () => {
    await setup(
      {
        search: () =>
          found([
            result({ title: 'Rest' }, [
              { field: 'description', text: 'Sleep comes first.', ranges: [], kind: 'semantic' },
            ]),
          ]),
      },
      { locale: 'en' },
    )

    const field = screen.getByRole('searchbox', { name: 'What are you looking for?' })
    await userEvent.type(field, 'tired{Enter}')

    const article = await screen.findByRole('article')
    expect(within(article).getByText('Sentence with a similar meaning')).toBeDefined()
  })

  it('요약을 준비 중인 결과가 있을 때만 제목과 주소로 찾았다고 알린다', async () => {
    const NOTE = '요약을 준비 중인 콘텐츠는 제목과 주소로 찾았어요.'
    let items = [
      result({ title: '커피 하나', summaryStatus: 'done', summary: '요약이 있다.' }),
      result({ title: '커피 둘', summaryStatus: 'pending', summary: null }),
    ]
    await setup({ search: () => found(items) })

    await search('커피')
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(2))
    expect(screen.getByText(NOTE)).toBeDefined()

    // 다 준비된 결과뿐이면 말하지 않는다.
    items = [result({ title: '차 하나', summaryStatus: 'done', summary: '요약이 있다.' })]
    await search('차')
    await screen.findByText('차 하나')
    expect(screen.queryByText(NOTE)).toBeNull()
  })

  it('본문에 없고 설명에서 일치하면 설명을 보여준다', async () => {
    await setup({
      search: () =>
        found([
          result({ title: '원두 고르기' }, [match('description', '집에서 커피를 맛있게', '커피')]),
        ]),
    })

    await search('커피')

    const article = await screen.findByRole('article')
    expect(within(article).getByText('관련 문장')).toBeDefined()
    expect(article.textContent).toContain('집에서 커피를 맛있게')
  })

  it('제목에서만 일치하면 어떤 단어가 제목에 있는지 알린다', async () => {
    await setup({
      search: () =>
        found([result({ title: '커피 내리는 법' }, [match('title', '커피 내리는 법', '커피')])]),
    })

    await search('커피')

    const article = within(await screen.findByRole('article'))
    expect(article.getByText('제목이 일치해요')).toBeDefined()
    expect(article.getByText('‘커피’ 단어가 제목에 있어요')).toBeDefined()
  })

  it('주소에서만 일치하면 주소를 보여주고 일치한 글자를 강조한다', async () => {
    await setup({
      search: () =>
        found([
          result({ title: '블로그 글', url: 'https://example.com/coffee' }, [
            match('url', 'https://example.com/coffee', 'coffee'),
          ]),
        ]),
    })

    await search('coffee')

    const article = await screen.findByRole('article')
    expect(within(article).getByText('주소가 일치해요')).toBeDefined()
    expect(article.querySelector('mark')?.textContent).toBe('coffee')
  })

  it('방금 저장해 처리가 끝나지 않은 콘텐츠는 주소를 제목 자리에 보이고 처리 중이라고 알린다', async () => {
    await setup({
      search: () =>
        found([
          result({ title: null, url: 'https://example.com/new', metadataStatus: 'pending' }, [
            match('url', 'https://example.com/new', 'new'),
          ]),
        ]),
    })

    await search('new')

    const article = within(await screen.findByRole('article'))
    expect(article.getByRole('heading', { name: 'https://example.com/new' })).toBeDefined()
    expect(article.getByText('처리 중')).toBeDefined()
  })

  it('더 남았으면 더 보기로 같은 검색어의 다음 쪽을 이어 받는다', async () => {
    const { requests } = await setup({
      search: (request) =>
        (request.body as { cursor?: string }).cursor === 'next-1'
          ? found([result({ title: '둘째 쪽' })])
          : found([result({ title: '첫째 쪽' })], 'next-1'),
    })

    await search('쪽')
    await screen.findByRole('heading', { name: '첫째 쪽' })
    // 전체 개수를 모른다.
    expect(screen.getByRole('heading', { name: '검색 결과' })).toBeDefined()

    await userEvent.click(screen.getByRole('button', { name: '결과 더 보기' }))

    await waitFor(() => expect(articles()).toHaveLength(2))
    expect(searches(requests)[1]!.body).toEqual({ query: '쪽', cursor: 'next-1' })
    expect(screen.queryByRole('button', { name: '결과 더 보기' })).toBeNull()
    expect(screen.getByRole('heading', { name: '2개를 찾았어요' })).toBeDefined()
  })

  it('다음 쪽을 받지 못하면 알리고 받은 결과는 남긴다', async () => {
    await setup({
      search: (request) =>
        (request.body as { cursor?: string }).cursor
          ? 'offline'
          : found([result({ title: '첫째 쪽' })], 'n'),
    })

    await search('쪽')
    await userEvent.click(await screen.findByRole('button', { name: '결과 더 보기' }))

    expect((await screen.findByRole('alert')).textContent).toContain('서버에 연결할 수 없어요')
    expect(articles()).toHaveLength(1)
  })
})

describe('요약 (SUM-5, SRCH-1)', () => {
  it('결과에 요약이 보이고, 요약에서 일치하면 그 안에서 강조하고 근거 상자에 또 싣지 않는다', async () => {
    const summary = '도파민 단식의 효과를 정리한 글이다.'
    await setup({
      search: () =>
        found([
          result({ title: '쉬는 법', summaryStatus: 'done', summary }, [
            match('summary', summary, '도파민'),
          ]),
        ]),
    })

    await search('도파민')

    const article = await screen.findByRole('article')
    expect(article.textContent).toContain(summary)
    expect(article.querySelector('mark')?.textContent).toBe('도파민')
    expect(within(article).queryByText('AI 요약이 일치해요')).toBeNull()
  })

  it('핵심 포인트에서 일치했으면 그 포인트를 근거로 보인다', async () => {
    await setup({
      search: () =>
        found([
          result(
            {
              title: '쉬는 법',
              summaryStatus: 'done',
              summary: '쉬는 방법을 정리한 글이다.',
              summaryPoints: ['주말 하루는 화면 없이 보낸다'],
            },
            [match('summary', '주말 하루는 화면 없이 보낸다', '주말')],
          ),
        ]),
    })

    await search('주말')

    const article = await screen.findByRole('article')
    expect(within(article).getByText('AI 요약이 일치해요')).toBeDefined()
    expect(within(article).getByText('쉬는 방법을 정리한 글이다.')).toBeDefined()
    expect(article.querySelector('mark')?.textContent).toBe('주말')
  })

  it('요약을 만드는 중인 결과는 준비하고 있다고 알린다', async () => {
    await setup({ search: () => found([result({ title: '쉬는 법', summaryStatus: 'pending' })]) })

    await search('쉬')

    const article = await screen.findByRole('article')
    expect(within(article).getByText('요약을 준비하고 있어요')).toBeDefined()
  })

  it('대표 이미지가 있는 결과는 이미지가 함께 보이고, 없는 결과에는 없다', async () => {
    await setup({
      search: () =>
        found([
          result({ title: '쉬는 법', imageUrl: 'https://example.com/cover.png' }),
          result({ title: '쉬는 날', imageUrl: null }),
        ]),
    })

    await search('쉬')

    const [withImage, without] = await screen.findAllByRole('article')
    expect(withImage!.querySelector('img')?.getAttribute('src')).toBe(
      'https://example.com/cover.png',
    )
    expect(without!.querySelector('img')).toBeNull()
  })
})

describe('메모 근거 (LIB-5)', () => {
  it('메모에서 일치했으면 본문보다 메모를 근거로 보이고 일치한 글자를 강조한다', async () => {
    await setup({
      search: () =>
        found([
          result({ title: '이력서 쓰는 법', note: '이직 준비할 때 다시 보기' }, [
            match('note', '이직 준비할 때 다시 보기', '이직'),
            match('body', '이직을 준비한다면 이력서부터 고친다.', '이직'),
          ]),
        ]),
    })

    await search('이직')

    const article = await screen.findByRole('article')
    expect(within(article).getByText('메모가 일치해요')).toBeDefined()
    expect(article.textContent).toContain('이직 준비할 때 다시 보기')
    expect(within(article).queryByText('관련 문장')).toBeNull()
    expect([...article.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual(['이직'])
  })
})

describe('계측 — 결과에서 원문 열기', () => {
  const events = (requests: FakeRequest[]) =>
    requests.filter((r) => r.path === '/events').map((r) => r.body)

  it('원문을 열면 그 콘텐츠와 순위를 알린다', async () => {
    const items = [result({ title: '첫째' }), result({ title: '둘째' })]
    const fake = await setup({ search: () => found(items) })
    await search('글')
    await screen.findAllByRole('article')

    // jsdom은 새 탭을 열지 않는다. 링크의 기본 동작은 그대로 둔다.
    fireEvent.click(screen.getByRole('link', { name: /둘째/ }))

    await waitFor(() =>
      expect(events(fake.requests)).toEqual([
        { type: 'search_result_opened', contentId: items[1]!.content.id, position: 2 },
      ]),
    )
  })

  it('알리지 못해도 화면은 그대로다', async () => {
    const fake = await setup({ search: () => found([result({ title: '첫째' })]) })
    await search('글')
    await screen.findAllByRole('article')

    // `/events` 는 이 테스트의 가짜 서버에 없어 404가 온다.
    fireEvent.click(screen.getByRole('link', { name: /첫째/ }))

    await waitFor(() => expect(events(fake.requests)).toHaveLength(1))
    expect(articles()).toHaveLength(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('링크 소멸인 결과 (import §5)', () => {
  const rechecks = (requests: FakeRequest[]) =>
    requests.filter((r) => r.path.endsWith('/link-check')).map((r) => `${r.method} ${r.path}`)
  const events = (requests: FakeRequest[]) => requests.filter((r) => r.path === '/events')

  it('원문 보기가 그대로 있고, 열면 생존을 다시 확인해 달라고 청한다', async () => {
    const dead = result({ title: '사라진 글', linkState: 'dead' })
    const fake = await setup({
      search: () => found([dead]),
      linkCheck: () => ({ status: 200, body: dead.content }),
    })
    await search('글')

    const link = await screen.findByRole('link', { name: '원문 보기: 사라진 글' })
    expect(link.getAttribute('href')).toBe(dead.content.url)
    fireEvent.click(link)

    await waitFor(() =>
      expect(rechecks(fake.requests)).toEqual([`POST /contents/${dead.content.id}/link-check`]),
    )
    // 원문을 열었다는 기록도 그대로 남긴다.
    expect(events(fake.requests)).toHaveLength(1)
  })

  it('가운데 클릭으로 열어도 청한다', async () => {
    const dead = result({ title: '사라진 글', linkState: 'dead' })
    const fake = await setup({
      search: () => found([dead]),
      linkCheck: () => ({ status: 200, body: dead.content }),
    })
    await search('글')

    fireEvent(
      await screen.findByRole('link', { name: /사라진 글/ }),
      new MouseEvent('auxclick', { bubbles: true, button: 1 }),
    )

    await waitFor(() => expect(rechecks(fake.requests)).toHaveLength(1))
  })

  it('살아 있는 링크는 청하지 않는다', async () => {
    const fake = await setup({ search: () => found([result({ title: '멀쩡한 글' })]) })
    await search('글')

    fireEvent.click(await screen.findByRole('link', { name: /멀쩡한 글/ }))

    await waitFor(() => expect(events(fake.requests)).toHaveLength(1))
    expect(rechecks(fake.requests)).toEqual([])
  })

  it('청하지 못해도 화면에는 아무것도 알리지 않는다', async () => {
    const fake = await setup({
      search: () => found([result({ title: '사라진 글', linkState: 'dead' })]),
      linkCheck: () => ({ status: 500, body: errorBody('INTERNAL') }),
    })
    await search('글')

    fireEvent.click(await screen.findByRole('link', { name: /사라진 글/ }))

    await waitFor(() => expect(rechecks(fake.requests)).toHaveLength(1))
    await act(async () => {})
    expect(articles()).toHaveLength(1)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('보관하기는 없다', () => {
  it('결과에는 원문 보기와 더 보기(삭제)만 있고 보관 버튼이 없다', async () => {
    const { requests } = await setup({ search: () => found([result({ title: '찾은 글' })]) })

    await search('글')

    const article = within(await screen.findByRole('article'))
    expect(article.queryByRole('button', { name: /보관/ })).toBeNull()
    expect(article.getByRole('link', { name: /원문/ })).toBeDefined()
    expect(article.getByRole('button', { name: '더 보기' })).toBeDefined()
    expect(actions(requests)).toEqual([])
  })

  it('영어 화면에도 Archive 버튼이 없다', async () => {
    await setup(
      { search: () => found([result({ title: 'Found' })]) },
      { locale: 'en', at: '/app/search#q=Found' },
    )

    const article = within(await screen.findByRole('article'))
    expect(article.queryByRole('button', { name: /archive/i })).toBeNull()
  })
})

describe('삭제', () => {
  it('확인을 거친다. 취소하면 아무것도 바뀌지 않는다', async () => {
    const { requests } = await setup({ search: () => found([result({ title: '지울 글' })]) })
    await search('글')

    const dialog = await chooseDelete(await screen.findByRole('article'))
    expect(dialog.getByText('휴지통으로 옮겨요. 휴지통에서 복구할 수 있어요.')).toBeDefined()
    await userEvent.click(dialog.getByRole('button', { name: '취소' }))

    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(actions(requests)).toEqual([])
    expect(articles()).toHaveLength(1)
  })

  it('확인하면 휴지통으로 가고 결과에서 사라진다', async () => {
    const [first, second] = [result({ title: '지울 글' }), result({ title: '남는 글' })]
    const { requests } = await setup({
      search: () => found([first!, second!]),
      action: () => ({ status: 200, body: { ...first!.content, archiveState: 'trashed' } }),
    })
    await search('글')
    await screen.findByRole('heading', { name: '지울 글' })

    const dialog = await chooseDelete(articles()[0]!)
    await userEvent.click(dialog.getByRole('button', { name: '삭제하기' }))

    await waitFor(() => expect(articles()).toHaveLength(1))
    expect(screen.queryByText('지울 글')).toBeNull()
    expect(screen.getByText('휴지통으로 옮겼어요')).toBeDefined()
    expect(actions(requests)).toEqual([`/contents/${first!.content.id}/trash`])
    expect(screen.getByRole('heading', { name: '1개를 찾았어요' })).toBeDefined()
  })

  it('되돌리면 복구하고 결과의 제자리로 돌아온다', async () => {
    const [first, second] = [result({ title: '지울 글' }), result({ title: '남는 글' })]
    const { requests } = await setup({
      search: () => found([first!, second!]),
      action: (_id, action) => ({
        status: 200,
        body: { ...first!.content, archiveState: action === 'trash' ? 'trashed' : 'saved' },
      }),
    })
    await search('글')
    await screen.findByRole('heading', { name: '지울 글' })
    const dialog = await chooseDelete(articles()[0]!)
    await userEvent.click(dialog.getByRole('button', { name: '삭제하기' }))

    await userEvent.click(await screen.findByRole('button', { name: '되돌리기' }))

    await waitFor(() => expect(articles()).toHaveLength(2))
    expect(articles()[0]!.textContent).toContain('지울 글')
    expect(actions(requests)).toEqual([
      `/contents/${first!.content.id}/trash`,
      `/contents/${first!.content.id}/restore`,
    ])
    expect(screen.queryByRole('button', { name: '되돌리기' })).toBeNull()
  })

  it('삭제하지 못하면 알리고 결과는 남는다', async () => {
    await setup({ search: () => found([result({ title: '지울 글' })]), action: () => 'offline' })
    await search('글')

    const dialog = await chooseDelete(await screen.findByRole('article'))
    await userEvent.click(dialog.getByRole('button', { name: '삭제하기' }))

    expect(await screen.findByText(/삭제하지 못했어요/)).toBeDefined()
    expect(articles()).toHaveLength(1)
    expect(screen.queryByRole('button', { name: '되돌리기' })).toBeNull()
  })

  it('마지막 결과를 지우면 결과 없음 안내가 아니라 빈 결과로 남는다', async () => {
    const item = result({ title: '지울 글' })
    await setup({
      search: () => found([item]),
      action: () => ({ status: 200, body: { ...item.content, archiveState: 'trashed' } }),
    })
    await search('글')

    const dialog = await chooseDelete(await screen.findByRole('article'))
    await userEvent.click(dialog.getByRole('button', { name: '삭제하기' }))

    await waitFor(() => expect(articles()).toHaveLength(0))
    // 되돌릴 수 있는 동안에 "찾지 못했어요"라고 하지 않는다.
    expect(screen.queryByText('맞는 콘텐츠를 찾지 못했어요')).toBeNull()
    expect(screen.getByRole('button', { name: '되돌리기' })).toBeDefined()
  })

  it('삭제한 콘텐츠는 홈의 최근 저장에서도 빠지고, 되돌리면 다시 나온다', async () => {
    const item = result({ title: '지울 글' })
    let trashed = false
    await setup(
      {
        search: () => found([item]),
        list: () => ({
          status: 200,
          body: {
            items: trashed ? [] : [item.content, content({ title: '다른 글' })],
            nextCursor: null,
          },
        }),
        action: (_id, action) => {
          trashed = action === 'trash'
          return {
            status: 200,
            body: { ...item.content, archiveState: trashed ? 'trashed' : 'saved' },
          }
        },
      },
      { withHome: true },
    )
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2))
    await search('글')

    const dialog = await chooseDelete(await screen.findByRole('article'))
    await userEvent.click(dialog.getByRole('button', { name: '삭제하기' }))
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1))

    await userEvent.click(screen.getByRole('button', { name: '되돌리기' }))
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2))
  })

  it('Esc로 확인 대화상자를 닫으면 삭제하지 않는다', async () => {
    const { requests } = await setup({ search: () => found([result()]) })
    await search('글')
    await chooseDelete(await screen.findByRole('article'))

    await userEvent.keyboard('{Escape}')

    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(actions(requests)).toEqual([])
  })
})

describe('자세히 보기 (summary.md SUM-7)', () => {
  it('결과의 자세히 보기는 패널에서 요약과 핵심 내용을 보이고, 거기서 원문을 열면 순위를 알린다', async () => {
    const items = [
      result({ title: '첫째' }),
      result({
        title: '둘째',
        summaryStatus: 'done',
        summary: '둘째 글의 요약이에요.',
        summaryPoints: ['둘째의 포인트'],
      }),
    ]
    const fake = await setup({ search: () => found(items) })
    await search('글')
    await screen.findAllByRole('article')

    await userEvent.click(screen.getByRole('button', { name: '자세히 보기: 둘째' }))
    const panel = within(screen.getByRole('dialog', { name: '자세히' }))
    expect(panel.getByText('둘째 글의 요약이에요.')).toBeDefined()
    expect(panel.getByText('둘째의 포인트')).toBeDefined()

    fireEvent.click(panel.getByRole('link', { name: /둘째/ }))

    expect(screen.queryByRole('dialog', { name: '자세히' })).toBeNull()
    await waitFor(() =>
      expect(fake.requests.filter((r) => r.path === '/events').map((r) => r.body)).toEqual([
        { type: 'search_result_opened', contentId: items[1]!.content.id, position: 2 },
      ]),
    )
  })
})
