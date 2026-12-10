import type { Content } from '@rebomi/api-contract'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider } from '@/auth/session'
import type { Locale } from '@/lib/locale'
import { ResurfacingProvider } from '@/resurfacing/resurfacing-provider'
import { AppShell } from '@/shell/app-shell'
import { LocaleProvider } from '@/shell/locale-context'
import { SearchProvider } from '@/search/search-provider'
import {
  errorBody,
  fakeApi,
  holdRequests,
  refreshed,
  type FakeRequest,
  type FakeResponse,
} from '@/test/fake-api'
import { ToastProvider } from '@/ui/toast'
import { HomeScreen } from './home-screen'
import { LibraryProvider } from './library-provider'

vi.mock('next/navigation', () => ({
  usePathname: () => '/app',
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}))

/** 화면이 "지금"으로 삼는 시각. 아래 `content()` 의 저장 시각에서 30초 뒤다. */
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
    extractionLevel: 'metadata_only',
    summaryStatus: 'pending',
    summary: null,
    summaryPoints: [],
    metadataStatus: 'done',
    resurfacingIncluded: true,
    note: null,
    ...overrides,
  }
}

type Routes = {
  list?: (request: FakeRequest) => FakeResponse
  save?: (request: FakeRequest) => FakeResponse
  one?: (id: string, request: FakeRequest) => FakeResponse
}

const page = (items: Content[], nextCursor: string | null = null): FakeResponse => ({
  status: 200,
  body: { items, nextCursor },
})

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * 로그인된 상태의 앱 틀 + 홈. 폴링 간격은 테스트가 기다릴 수 있게 짧다.
 * `narrow` 면 좁은 화면(860px 이하)이다. `hold` 에 맞는 경로의 요청은 `release` 를 부를 때까지
 * 답이 오지 않는다.
 */
async function setup(
  routes: Routes,
  options: { locale?: Locale; narrow?: boolean; hold?: (path: string) => boolean } = {},
) {
  const fake = fakeApi((request) => {
    if (request.path === '/auth/refresh') return refreshed
    // 재노출은 이 파일이 보는 것이 아니다. 회차가 없는 것으로 둔다.
    if (request.path === '/resurfacing/feed') {
      return { status: 200, body: { round: null, cards: [] } }
    }
    if (request.path === '/contents' && request.method === 'GET') {
      return routes.list ? routes.list(request) : page([])
    }
    if (request.path === '/contents' && request.method === 'POST') {
      return routes.save ? routes.save(request) : { status: 500, body: errorBody('INTERNAL') }
    }
    if (request.path.startsWith('/contents/')) {
      const id = request.path.slice('/contents/'.length)
      return routes.one ? routes.one(id, request) : { status: 404, body: errorBody('NOT_FOUND') }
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

  render(
    <LocaleProvider locale={options.locale ?? 'ko'}>
      <SessionProvider client={fake.api} tokens={fake.tokens}>
        <ToastProvider>
          <LibraryProvider client={fake.api} pollMs={20}>
            <ResurfacingProvider client={fake.api}>
              <SearchProvider client={fake.api}>
                <AppShell>
                  <HomeScreen now={() => NOW} />
                </AppShell>
              </SearchProvider>
            </ResurfacingProvider>
          </LibraryProvider>
        </ToastProvider>
      </SessionProvider>
    </LocaleProvider>,
  )
  return { ...fake, release }
}

const FIRST_USE = '저장한 콘텐츠가 아직 없어요'

const rows = () => screen.queryAllByRole('listitem')
const saves = (requests: FakeRequest[]) =>
  requests.filter((request) => request.path === '/contents' && request.method === 'POST')
const lists = (requests: FakeRequest[]) =>
  requests.filter((request) => request.path === '/contents' && request.method === 'GET')
const polls = (requests: FakeRequest[]) =>
  requests.filter((request) => request.path.startsWith('/contents/'))

const addressInput = () => screen.getByLabelText<HTMLInputElement>('링크 주소')

/** 링크 저장 대화상자를 열고(이미 열려 있으면 그대로) 주소를 넣어 저장한다. */
async function save(url: string) {
  if (screen.queryByRole('dialog') === null) {
    await userEvent.click(screen.getByRole('button', { name: '링크 저장' }))
  }
  await userEvent.clear(addressInput())
  if (url) await userEvent.type(addressInput(), url)
  await userEvent.click(screen.getByRole('button', { name: '저장' }))
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
}

afterEach(() => {
  setHidden(false)
  delete document.documentElement.dataset.theme
  window.localStorage.clear()
})

describe('목록', () => {
  it('항목마다 제목, 출처, 저장일, 추출 수준을 보여준다', async () => {
    await setup({
      list: () => page([content({ title: '읽을 글', extractionLevel: 'full' })]),
    })

    const row = within(await screen.findByRole('listitem'))
    expect(row.getByText('읽을 글')).toBeDefined()
    expect(row.getByText('example.com')).toBeDefined()
    expect(row.getByText('방금')).toBeDefined()
    expect(row.getByText('본문 확보')).toBeDefined()
    // 처리가 끝난 항목에는 처리 상태를 따로 보이지 않는다.
    expect(row.queryByText('처리 중')).toBeNull()
  })

  it('추출 수준과 처리 상태를 값마다 다른 말로 보여준다', async () => {
    await setup({
      list: () =>
        page([
          content({ extractionLevel: 'partial', metadataStatus: 'pending' }),
          content({ extractionLevel: 'metadata_only', metadataStatus: 'failed' }),
        ]),
    })

    const [first, second] = await screen.findAllByRole('listitem')
    expect(within(first!).getByText('본문 일부')).toBeDefined()
    expect(within(first!).getByText('처리 중')).toBeDefined()
    expect(within(second!).getByText('메타데이터만')).toBeDefined()
    expect(within(second!).getByText('페이지 정보를 가져오지 못했어요')).toBeDefined()
  })

  it('제목이 아직 없으면 주소를 대신 보여준다', async () => {
    await setup({
      list: () => page([content({ title: null, url: 'https://example.com/untitled' })]),
    })

    const row = within(await screen.findByRole('listitem'))
    expect(row.getByText('https://example.com/untitled')).toBeDefined()
  })

  it('원문이 새 탭으로 열린다', async () => {
    await setup({
      list: () => page([content({ title: '읽을 글', url: 'https://example.com/read' })]),
    })

    const link = await screen.findByRole<HTMLAnchorElement>('link', { name: '원문 보기: 읽을 글' })
    expect(link.href).toBe('https://example.com/read')
    expect(link.target).toBe('_blank')
  })

  it('저장한 것이 없으면 빈 목록이 아니라 첫 사용 안내를 보이고, 거기서 링크 저장을 연다', async () => {
    await setup({ list: () => page([]) })

    // 안내는 "오늘의 재발견" 머리 아래의 카드다 (디자인 RebomiWeb의 첫 사용 상태).
    expect(await screen.findByRole('heading', { level: 2, name: FIRST_USE })).toBeDefined()
    expect(screen.getByRole('heading', { level: 1, name: '오늘의 재발견' })).toBeDefined()
    expect(screen.getByRole('link', { name: '재노출 설정' }).getAttribute('href')).toBe(
      '/app/resurfacing',
    )
    expect(screen.queryByRole('heading', { name: '최근 저장' })).toBeNull()
    expect(screen.getByRole('link', { name: '북마크 가져오기' }).getAttribute('href')).toBe(
      '/app/import',
    )

    await userEvent.click(screen.getByRole('button', { name: '링크 저장하기' }))

    expect(screen.getByRole('dialog', { name: '링크 저장하기' })).toBeDefined()
    expect(document.activeElement).toBe(addressInput())
  })

  it('API에 닿지 못하면 빈 목록이 아니라 오류를 보여주고, 다시 시도하면 불러온다', async () => {
    let online = false
    await setup({ list: () => (online ? page([content({ title: '돌아온 글' })]) : 'offline') })

    expect((await screen.findByRole('alert')).textContent).toContain('서버에 연결할 수 없어요')
    expect(screen.queryByText(FIRST_USE)).toBeNull()

    online = true
    await userEvent.click(screen.getByRole('button', { name: '다시 시도하기' }))

    expect(await screen.findByText('돌아온 글')).toBeDefined()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('최근 저장은 처음 다섯 줄만 보이고, 전부는 "전체 보기"로 보관함에서 본다', async () => {
    const { requests } = await setup({
      list: () =>
        page(
          Array.from({ length: 7 }, (_, index) => content({ title: `저장 ${index + 1}` })),
          'next-1',
        ),
    })

    await waitFor(() => expect(rows()).toHaveLength(5))
    expect(rows()[0]!.textContent).toContain('저장 1')
    expect(rows()[4]!.textContent).toContain('저장 5')
    expect(screen.queryByText('저장 6')).toBeNull()

    expect(screen.getByRole('link', { name: '전체 보기' }).getAttribute('href')).toBe(
      '/app/library',
    )
    // 홈에서는 다음 쪽을 받지 않는다.
    expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull()
    expect(lists(requests)).toHaveLength(1)
  })

  it('영어 화면의 전체 보기와 첫 사용 안내', async () => {
    await setup({ list: () => page([]) }, { locale: 'en' })

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Nothing saved yet' }),
    ).toBeDefined()
    expect(screen.getByRole('link', { name: 'Import bookmarks' }).getAttribute('href')).toBe(
      '/app/import',
    )
  })
})

describe('대표 이미지 (summary §6)', () => {
  const rowOf = async (overrides: Partial<Content>) => {
    await setup({ list: () => page([content({ title: '읽을 글', ...overrides })]) })
    return await screen.findByRole('listitem')
  }

  it('대표 이미지가 있으면 제목 옆에 보인다. 리퍼러는 보내지 않는다', async () => {
    const row = await rowOf({ imageUrl: 'https://example.com/cover.png' })

    const image = row.querySelector('img')
    expect(image?.getAttribute('src')).toBe('https://example.com/cover.png')
    expect(image?.getAttribute('referrerpolicy')).toBe('no-referrer')
    // 꾸밈이다. 읽어 주는 이름이 없다.
    expect(image?.getAttribute('alt')).toBe('')
  })

  it('대표 이미지가 없으면 이미지를 그리지 않는다', async () => {
    const row = await rowOf({ imageUrl: null })

    expect(row.querySelector('img')).toBeNull()
  })

  it('http(s) 주소가 아니면 그리지 않는다', async () => {
    const row = await rowOf({ imageUrl: 'data:image/png;base64,AAAA' })

    expect(row.querySelector('img')).toBeNull()
  })

  it('받지 못한 이미지는 치운다', async () => {
    const row = await rowOf({ imageUrl: 'https://example.com/gone.png' })

    fireEvent.error(row.querySelector('img')!)

    expect(row.querySelector('img')).toBeNull()
  })
})

describe('요약 자리 (SUM-3~5)', () => {
  const summaryOf = async (overrides: Partial<Content>) => {
    await setup({ list: () => page([content({ title: '읽을 글', ...overrides })]) })
    return within(await screen.findByRole('listitem'))
  }

  it('요약이 있으면 제목·출처와 함께 요약이 보인다', async () => {
    const row = await summaryOf({
      summaryStatus: 'done',
      summary: '도파민 단식의 효과를 정리한 글이다.',
      extractionLevel: 'full',
    })

    expect(row.getByText('도파민 단식의 효과를 정리한 글이다.')).toBeDefined()
    expect(row.getByText('읽을 글')).toBeDefined()
    expect(row.getByText('example.com')).toBeDefined()
  })

  it('만드는 중이면 준비하고 있다고 알린다', async () => {
    const row = await summaryOf({ summaryStatus: 'pending' })

    expect(row.getByText('요약을 준비하고 있어요')).toBeDefined()
  })

  it('실패했으면 만들지 못했다고 알린다', async () => {
    const row = await summaryOf({ summaryStatus: 'failed' })

    expect(row.getByText('요약을 만들지 못했어요. 주소로는 찾을 수 있어요.')).toBeDefined()
  })

  it('본문이 없고 페이지 설명이 있으면 설명을 이름표와 함께 요약 자리에 보인다', async () => {
    const row = await summaryOf({
      summaryStatus: 'no_content',
      description: '일주일 식재료를 소분하는 방법',
    })

    expect(row.getByText('페이지 설명')).toBeDefined()
    expect(row.getByText('일주일 식재료를 소분하는 방법')).toBeDefined()
  })

  it('본문도 설명도 없으면 본문을 읽지 못했다고 알린다', async () => {
    const row = await summaryOf({ summaryStatus: 'no_content' })

    expect(row.getByText('본문을 읽지 못했어요. 제목과 주소만 저장돼 있어요.')).toBeDefined()
  })

  it('무료 사용자의 콘텐츠는 유료 기능이라고 알린다', async () => {
    const row = await summaryOf({ summaryStatus: 'plan_required', description: '설명' })

    expect(row.getByText('요약은 유료 기능이에요')).toBeDefined()
    expect(row.queryByText('페이지 설명')).toBeNull()
  })

  it('AI 한도를 넘은 콘텐츠는 기다리고 있다고 알린다', async () => {
    const row = await summaryOf({ summaryStatus: 'limit_waiting' })

    expect(row.getByText('AI 한도를 넘어서 요약을 기다리고 있어요')).toBeDefined()
  })

  it('무료가 되기 전에 만든 요약은 상태가 바뀌어도 그대로 보인다', async () => {
    const row = await summaryOf({ summaryStatus: 'plan_required', summary: '전에 만든 요약' })

    expect(row.getByText('전에 만든 요약')).toBeDefined()
    expect(row.queryByText('요약은 유료 기능이에요')).toBeNull()
  })

  it('브라우저 언어가 영어면 상태도 영어로 보인다', async () => {
    await setup(
      { list: () => page([content({ summaryStatus: 'limit_waiting' })]) },
      { locale: 'en' },
    )

    const row = within(await screen.findByRole('listitem'))
    expect(row.getByText('Over the AI limit. The summary is waiting.')).toBeDefined()
  })
})

describe('저장', () => {
  it('저장하면 새로고침 없이 목록 맨 위에 나타나고 대화상자가 닫힌다', async () => {
    const saved = content({
      title: null,
      url: 'https://example.com/new',
      metadataStatus: 'pending',
    })
    const { requests } = await setup({
      list: () => page([content({ title: '예전 글' })]),
      save: () => ({ status: 201, body: { status: 'created', content: saved } }),
      one: () => ({ status: 200, body: saved }),
    })
    await screen.findByText('예전 글')

    await save('https://example.com/new')

    await waitFor(() => expect(rows()).toHaveLength(2))
    expect(rows()[0]!.textContent).toContain('https://example.com/new')
    expect(rows()[1]!.textContent).toContain('예전 글')
    expect(screen.getByRole('status').textContent).toContain('저장했어요')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(saves(requests)[0]!.body).toEqual({ url: 'https://example.com/new', source: 'web' })
    // 목록을 다시 받아서 보여준 것이 아니다.
    expect(lists(requests)).toHaveLength(1)
  })

  it('중복이면 중복이라고 알리고 기존 항목을 맨 위로 올리며 목록은 늘지 않는다', async () => {
    const existing = content({ title: '이미 있는 글', extractionLevel: 'full' })
    await setup({
      list: () => page([content({ title: '다른 글' }), existing]),
      save: () => ({
        status: 200,
        body: { status: 'duplicate', content: { ...existing, savedAt: NOW.toISOString() } },
      }),
    })
    await screen.findByText('다른 글')

    await save('https://example.com/dup?utm_source=x')

    const notice = within(await within(screen.getByRole('dialog')).findByRole('status'))
    expect(notice.getByText('이미 저장한 링크예요. 맨 위로 올렸어요.')).toBeDefined()
    expect(notice.getByText('이미 있는 글')).toBeDefined()
    expect(rows()).toHaveLength(2)
    // 다시 저장하면 저장일이 지금이 되어 맨 위로 온다 (capture.md §5).
    expect(rows()[0]!.textContent).toContain('이미 있는 글')
    expect(rows()[1]!.textContent).toContain('다른 글')
  })

  it('휴지통에 있던 링크면 되살렸다고 알리고 목록 맨 위에 넣는다', async () => {
    const revived = content({ title: '지웠던 글', extractionLevel: 'full' })
    await setup({
      list: () => page([content({ title: '다른 글' })]),
      save: () => ({ status: 200, body: { status: 'restored', content: revived } }),
    })
    await screen.findByText('다른 글')

    await save('https://example.com/revived')

    const notice = within(await within(screen.getByRole('dialog')).findByRole('status'))
    expect(notice.getByText('휴지통에 있던 링크를 되살렸어요.')).toBeDefined()
    expect(notice.queryByText(/이미 저장한/)).toBeNull()
    expect(notice.getByText('지웠던 글')).toBeDefined()
    expect(rows()).toHaveLength(2)
    expect(rows()[0]!.textContent).toContain('지웠던 글')
  })

  it('빈 입력은 이유를 알리고 서버에 보내지 않는다', async () => {
    const { requests } = await setup({ list: () => page([]) })
    await screen.findByText(FIRST_USE)

    await save('')

    expect((await screen.findByRole('alert')).textContent).toContain('주소를 입력해 주세요')
    expect(saves(requests)).toHaveLength(0)
  })

  it('앞뒤 공백은 떼고 보낸다', async () => {
    const saved = content()
    const { requests } = await setup({
      save: () => ({ status: 201, body: { status: 'created', content: saved } }),
    })
    await screen.findByText(FIRST_USE)

    await save('  https://example.com/a  ')

    await waitFor(() => expect(saves(requests)).toHaveLength(1))
    expect(saves(requests)[0]!.body).toEqual({ url: 'https://example.com/a', source: 'web' })
  })

  it('서버가 유효하지 않다고 한 주소는 이유를 알리고 저장되지 않는다', async () => {
    await setup({
      list: () => page([content({ title: '있던 글' })]),
      save: () => ({ status: 400, body: errorBody('VALIDATION_FAILED') }),
    })
    await screen.findByText('있던 글')

    await save('ftp://example.com/file')

    expect((await screen.findByRole('alert')).textContent).toContain(
      'http 또는 https 주소만 저장할 수 있어요',
    )
    expect(rows()).toHaveLength(1)
    // 고쳐 쓸 수 있게 입력은 남긴다.
    expect(addressInput().value).toBe('ftp://example.com/file')
  })

  it('저장 요청이 서버에 닿지 못하면 오류를 알리고 목록은 그대로다', async () => {
    await setup({ list: () => page([content({ title: '있던 글' })]), save: () => 'offline' })
    await screen.findByText('있던 글')

    await save('https://example.com/a')

    expect((await screen.findByRole('alert')).textContent).toContain('서버에 연결할 수 없어요')
    expect(rows()).toHaveLength(1)
  })

  it('그 밖의 서버 오류도 성공처럼 보이지 않는다', async () => {
    await setup({ save: () => ({ status: 500, body: errorBody('INTERNAL') }) })
    await screen.findByText(FIRST_USE)

    await save('https://example.com/a')

    expect((await screen.findByRole('alert')).textContent).toContain('저장하지 못했어요')
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('처리 상태 갱신', () => {
  it('처리가 끝나면 사용자 조작 없이 제목과 추출 수준이 바뀌고, 그 뒤로는 묻지 않는다', async () => {
    const pending = content({ title: null, metadataStatus: 'pending' })
    let processed = false
    const { requests } = await setup({
      list: () => page([pending]),
      one: () => ({
        status: 200,
        body: processed
          ? { ...pending, title: '가져온 제목', extractionLevel: 'full', metadataStatus: 'done' }
          : pending,
      }),
    })
    await screen.findByText('처리 중')
    await waitFor(() => expect(polls(requests).length).toBeGreaterThan(0))

    processed = true

    expect(await screen.findByText('가져온 제목')).toBeDefined()
    const row = within(screen.getByRole('listitem'))
    expect(row.getByText('본문 확보')).toBeDefined()
    expect(row.queryByText('처리 중')).toBeNull()
    expect(polls(requests)[0]!.path).toBe(`/contents/${pending.id}`)

    const settled = polls(requests).length
    await wait(100)
    expect(polls(requests)).toHaveLength(settled)
  })

  it('처리 중인 항목이 없으면 묻지 않는다', async () => {
    const { requests } = await setup({ list: () => page([content(), content()]) })
    await screen.findAllByRole('listitem')

    await wait(100)

    expect(polls(requests)).toHaveLength(0)
  })

  it('처리 중인 항목만 묻는다', async () => {
    const pending = content({ metadataStatus: 'pending' })
    const { requests } = await setup({
      list: () => page([content(), pending]),
      one: () => ({ status: 200, body: pending }),
    })

    await waitFor(() => expect(polls(requests).length).toBeGreaterThan(1))

    expect(new Set(polls(requests).map((request) => request.path))).toEqual(
      new Set([`/contents/${pending.id}`]),
    )
  })

  it('방금 저장한 항목도 처리가 끝나면 갱신된다', async () => {
    const saved = content({ title: null, metadataStatus: 'pending' })
    await setup({
      save: () => ({ status: 201, body: { status: 'created', content: saved } }),
      one: () => ({ status: 200, body: { ...saved, title: '새 글 제목', metadataStatus: 'done' } }),
    })
    await screen.findByText(FIRST_USE)

    await save(saved.url)

    expect(await screen.findByText('새 글 제목')).toBeDefined()
  })

  it('확인에 실패해도 항목을 그대로 두고 다음에 다시 묻는다', async () => {
    const pending = content({ title: '기다리는 글', metadataStatus: 'pending' })
    let online = false
    await setup({
      list: () => page([pending]),
      one: () =>
        online ? { status: 200, body: { ...pending, metadataStatus: 'done' } } : 'offline',
    })
    await screen.findByText('처리 중')
    await wait(60)
    expect(screen.getByText('기다리는 글')).toBeDefined()

    online = true

    await waitFor(() => expect(screen.queryByText('처리 중')).toBeNull())
    expect(screen.getByText('기다리는 글')).toBeDefined()
  })

  it('그 사이 사라진 항목은 목록에서 뺀다', async () => {
    const pending = content({ title: '지워진 글', metadataStatus: 'pending' })
    await setup({
      list: () => page([pending, content({ title: '남는 글' })]),
      one: () => ({ status: 404, body: errorBody('NOT_FOUND') }),
    })
    await screen.findByText('남는 글')

    await waitFor(() => expect(screen.queryByText('지워진 글')).toBeNull())
    expect(screen.getByText('남는 글')).toBeDefined()
  })

  it('탭이 숨겨져 있는 동안에는 묻지 않는다', async () => {
    setHidden(true)
    const pending = content({ metadataStatus: 'pending' })
    const { requests } = await setup({
      list: () => page([pending]),
      one: () => ({ status: 200, body: pending }),
    })
    await screen.findByText('처리 중')

    await wait(100)
    expect(polls(requests)).toHaveLength(0)

    setHidden(false)
    await waitFor(() => expect(polls(requests).length).toBeGreaterThan(0))
  })
})

describe('링크 저장 대화상자', () => {
  it('Esc나 닫기로 닫히고, 열기 전에 있던 버튼으로 초점이 돌아간다', async () => {
    await setup({ list: () => page([content()]) })
    await screen.findByRole('listitem')
    const opener = screen.getByRole('button', { name: '링크 저장' })

    await userEvent.click(opener)
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)

    await userEvent.click(opener)
    await userEvent.click(screen.getByRole('button', { name: '닫기' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('앱 틀', () => {
  it('넓은 화면에서는 사이드바에 내비게이션과 마이페이지로 가는 링크가 있다', async () => {
    await setup({ list: () => page([content()]) })

    const nav = within(screen.getByRole('navigation', { name: '주요 메뉴' }))
    expect(nav.getByRole('link', { name: '홈' }).getAttribute('aria-current')).toBe('page')
    const account = nav.getByRole('link', { name: '마이페이지' })
    expect(account.getAttribute('href')).toBe('/app/account')
    expect(account.getAttribute('aria-current')).toBeNull()
  })

  it('좁은 화면에서는 상단 바에 내비게이션이 있고 마이페이지는 그 밖의 아이콘이다', async () => {
    await setup({ list: () => page([content()]) }, { narrow: true })

    const nav = within(screen.getByRole('navigation', { name: '주요 메뉴' }))
    expect(nav.getByRole('link', { name: '홈' })).toBeDefined()
    expect(nav.queryByRole('link', { name: '마이페이지' })).toBeNull()
    expect(screen.getByRole('link', { name: '마이페이지' }).getAttribute('href')).toBe(
      '/app/account',
    )
    expect(screen.getByRole('button', { name: '링크 저장' })).toBeDefined()
  })

  it('브라우저 언어가 영어면 영어로 보인다', async () => {
    await setup(
      { list: () => page([content({ title: 'A post', extractionLevel: 'full' })]) },
      { locale: 'en' },
    )

    const row = within(await screen.findByRole('listitem'))
    expect(screen.getByRole('heading', { name: 'Recently saved' })).toBeDefined()
    expect(row.getByText('Just now')).toBeDefined()
    expect(row.getByText('Full text')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Save link' })).toBeDefined()
  })
})

describe('불러오는 동안 (Issue #197)', () => {
  it('최근 저장을 받는 동안에는 줄의 자리를 잡아 둔 뼈대를 보이고, 받으면 뼈대가 없다', async () => {
    const { release } = await setup(
      { list: () => page([content({ title: '읽을 글' })]) },
      { hold: (path) => path === '/contents' },
    )

    const loading = await screen.findByRole('status')
    expect(loading.textContent).toContain('불러오는 중이에요')
    expect(loading.querySelector('[aria-hidden="true"] .bg-fill')).not.toBeNull()
    expect(rows()).toHaveLength(0)

    release()
    expect(await screen.findByText('읽을 글')).toBeDefined()
    expect(screen.queryByRole('status')).toBeNull()
  })
})
