import type { Content, ResurfacingFeed } from '@rebomi/api-contract'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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

vi.mock('next/navigation', () => ({
  usePathname: () => '/app',
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}))

const NOW = new Date('2026-11-13T06:00:30.000Z')

let nextId = 0

function content(overrides: Partial<Content> = {}): Content {
  nextId += 1
  const id = `00000000-0000-4000-8000-${String(nextId).padStart(12, '0')}`
  return {
    id,
    url: `https://example.com/${nextId}`,
    title: `글 ${nextId}`,
    description: null,
    domain: 'example.com',
    imageUrl: null,
    savedAt: '2026-11-01T06:00:00.000Z',
    source: 'web',
    archiveState: 'saved',
    linkState: 'ok',
    extractionLevel: 'full',
    summaryStatus: 'done',
    summary: `글 ${nextId}의 요약이다.`,
    summaryPoints: [],
    metadataStatus: 'done',
    resurfacingIncluded: true,
    note: null,
    ...overrides,
  }
}

const ROUND = {
  id: '11111111-1111-4111-8111-111111111111',
  date: '2026-11-13',
  createdAt: '2026-11-12T23:00:00.000Z',
  total: 5,
}

const feedOf = (contents: Content[], openedAt: string | null = null): ResurfacingFeed => ({
  round: ROUND,
  cards: contents.map((item) => ({ content: item, openedAt })),
})

type Routes = {
  feed: () => FakeResponse
  /** 카드 액션. 주지 않으면 그 콘텐츠를 그대로 돌려준다. */
  act?: (id: string, action: string) => FakeResponse
  /** 최근 저장의 목록. 주지 않으면 피드의 콘텐츠다. */
  list?: Content[]
}

async function setup(
  routes: Routes,
  /** `hold` 에 맞는 경로의 요청은 `release` 를 부를 때까지 답이 오지 않는다. */
  options: { locale?: Locale; hold?: (path: string) => boolean } = {},
) {
  const known = new Map<string, Content>()
  const remember = (response: FakeResponse) => {
    if (response !== 'offline' && response.status === 200) {
      for (const card of (response.body as ResurfacingFeed).cards) {
        known.set(card.content.id, card.content)
      }
    }
    return response
  }

  const fake = fakeApi((request) => {
    if (request.path === '/auth/refresh') return refreshed
    if (request.path === '/resurfacing/feed') return remember(routes.feed())
    if (request.path === '/contents' && request.method === 'GET') {
      return { status: 200, body: { items: routes.list ?? [...known.values()], nextCursor: null } }
    }
    const card = /^\/resurfacing\/cards\/([^/]+)\/([a-z]+)$/.exec(request.path)
    if (card && request.method === 'POST') {
      return routes.act
        ? routes.act(card[1]!, card[2]!)
        : { status: 200, body: known.get(card[1]!) }
    }
    const restore = /^\/contents\/([^/]+)\/restore$/.exec(request.path)
    if (restore && request.method === 'POST') {
      return { status: 200, body: known.get(restore[1]!) }
    }
    return { status: 404, body: errorBody('NOT_FOUND') }
  })
  // 최근 저장이 피드보다 먼저 와도 피드의 콘텐츠가 목록에 있게 한다.
  remember(routes.feed())
  await fake.tokens.set({ accessToken: 'access-1', refreshToken: null })
  const release = options.hold ? holdRequests(options.hold) : () => {}

  render(
    <LocaleProvider locale={options.locale ?? 'ko'}>
      <SessionProvider client={fake.api} tokens={fake.tokens}>
        <ToastProvider>
          <LibraryProvider client={fake.api} pollMs={10_000}>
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

const CARD = '지금 콘텐츠. 왼쪽으로 밀면 삭제하고 오른쪽으로 밀면 나중에 다시 봐요'
const CARD_EN = 'Current item. Swipe left to delete, right to see it again later'
const DONE = '오늘의 재발견을 마쳤어요'

const card = () => screen.findByRole('group', { name: CARD })
const cardNow = () => screen.getByRole('group', { name: CARD })
const acts = (requests: FakeRequest[]) =>
  requests.filter((r) => r.path.startsWith('/resurfacing/cards/')).map((r) => r.path)
const button = (name: string) => screen.getByRole('button', { name })
const confirmDelete = () =>
  within(screen.getByRole('alertdialog', { name: '이 콘텐츠를 삭제할까요?' }))

/** 카드를 옆으로 끈다. */
function dragBy(element: HTMLElement, dx: number, dy = 0) {
  const at = (type: string, clientX: number, clientY: number) =>
    fireEvent(element, new MouseEvent(type, { bubbles: true, button: 0, clientX, clientY }))
  at('pointerdown', 200, 200)
  at('pointermove', 200 + dx / 2, 200 + dy / 2)
  at('pointermove', 200 + dx, 200 + dy)
  at('pointerup', 200 + dx, 200 + dy)
}

afterEach(() => {
  window.localStorage.clear()
})

describe('홈의 재노출 카드 (RES-4)', () => {
  it('가장 최근 회차의 카드를 한 장씩 보인다. 제목·출처·요약이 함께 있고, 최근 저장도 그 아래에 있다', async () => {
    const [first, second] = [content({ title: '쉬는 법' }), content({ title: '걷는 법' })]
    await setup({ feed: () => ({ status: 200, body: feedOf([first!, second!]) }) })

    const top = within(await card())
    expect(screen.getByRole('heading', { name: '오늘의 재발견' })).toBeDefined()
    expect(screen.getByLabelText('2개 중 1번째').textContent).toBe('1 / 2')
    expect(top.getByRole('heading', { name: '쉬는 법' })).toBeDefined()
    expect(top.getByText('example.com')).toBeDefined()
    // 저장일은 얼마나 전에 저장했는지로 적는다 (디자인 RbCard).
    expect(top.getByText('12일 전 저장')).toBeDefined()
    expect(top.getByText('AI 요약')).toBeDefined()
    expect(top.getByText(first!.summary!)).toBeDefined()
    expect(top.getByRole('link', { name: '원문 보기: 쉬는 법' }).getAttribute('href')).toBe(
      first!.url,
    )
    expect(await screen.findByRole('heading', { name: '최근 저장' })).toBeDefined()
  })

  it('회차가 없으면 빈 화면이 아니라 안내와 최근 저장이 보인다', async () => {
    const saved = content({ title: '어제 저장한 글' })
    await setup({
      feed: () => ({ status: 200, body: { round: null, cards: [] } }),
      list: [saved],
    })

    expect(await screen.findByText('아직 다시 만나볼 콘텐츠가 없어요')).toBeDefined()
    // 가져온 폴더를 고르는 곳(재노출 설정)으로 이끈다.
    expect(screen.getByRole('link', { name: '가져온 폴더 고르기' }).getAttribute('href')).toBe(
      '/app/resurfacing',
    )
    expect(await screen.findByText('어제 저장한 글')).toBeDefined()
    expect(screen.queryByRole('group', { name: CARD })).toBeNull()
  })

  it('회차의 카드를 모두 처리했으면 마쳤다는 화면을 보인다', async () => {
    await setup({ feed: () => ({ status: 200, body: feedOf([]) }), list: [content()] })

    expect(await screen.findByRole('heading', { name: DONE })).toBeDefined()
    expect(screen.getByText('다음에 또 골라 둘게요.')).toBeDefined()
    expect(screen.queryByRole('button', { name: '넘긴 콘텐츠 다시 보기' })).toBeNull()
    expect(screen.getByRole('link', { name: '보관함 보기' }).getAttribute('href')).toBe(
      '/app/library',
    )
  })

  it('피드를 받지 못하면 회차가 없는 것처럼 보이지 않고, 다시 시도할 수 있다', async () => {
    let fail = true
    const item = content({ title: '쉬는 법' })
    await setup({
      feed: () =>
        fail ? { status: 500, body: errorBody('INTERNAL') } : { status: 200, body: feedOf([item]) },
      list: [item],
    })

    const alert = await screen.findByText('오늘의 재발견을 불러오지 못했어요.')
    expect(alert.getAttribute('role')).toBe('alert')
    expect(screen.queryByText('아직 다시 만나볼 콘텐츠가 없어요')).toBeNull()

    fail = false
    await userEvent.click(
      within(alert.parentElement!).getByRole('button', { name: '다시 시도하기' }),
    )

    expect(within(await card()).getByRole('heading', { name: '쉬는 법' })).toBeDefined()
  })

  it('영어 화면에서는 영어로 보인다', async () => {
    await setup(
      { feed: () => ({ status: 200, body: feedOf([content({ title: 'Rest' })]) }) },
      { locale: 'en' },
    )

    expect(await screen.findByRole('heading', { name: 'Today’s finds' })).toBeDefined()
    expect(await screen.findByRole('button', { name: 'See it again later' })).toBeDefined()
    expect(
      within(screen.getByRole('group', { name: CARD_EN })).getByText('Saved 12 days ago'),
    ).toBeDefined()
    expect(screen.getByRole('link', { name: 'Resurfacing settings' }).getAttribute('href')).toBe(
      '/app/resurfacing',
    )
  })
})

describe('카드의 요약 자리와 상태', () => {
  const topOf = async (overrides: Partial<Content>, openedAt: string | null = null) => {
    await setup({
      feed: () => ({ status: 200, body: feedOf([content(overrides)], openedAt) }),
    })
    return within(await card())
  }

  it('요약을 만드는 중이면 준비하고 있다고 알린다', async () => {
    const top = await topOf({ summaryStatus: 'pending', summary: null })

    expect(top.getByText('요약을 준비하고 있어요. 제목과 출처는 먼저 볼 수 있어요.')).toBeDefined()
  })

  it('요약을 만들지 못했으면 그렇게 알린다', async () => {
    const top = await topOf({ summaryStatus: 'failed', summary: null })

    expect(top.getByText('요약을 만들지 못했어요.')).toBeDefined()
  })

  it('본문이 없고 페이지 설명이 있으면 설명을 이름표와 함께 보인다', async () => {
    const top = await topOf({
      summaryStatus: 'no_content',
      summary: null,
      extractionLevel: 'metadata_only',
      description: '페이지가 밝힌 설명',
    })

    expect(top.getByText('페이지 설명')).toBeDefined()
    expect(top.getByText('페이지가 밝힌 설명')).toBeDefined()
  })

  it('본문 일부만 읽은 요약은 그렇게 적는다', async () => {
    const top = await topOf({ extractionLevel: 'partial' })

    expect(top.getByText('AI 요약 · 본문 일부만 읽었어요')).toBeDefined()
  })

  it('메모와 대표 이미지가 있으면 함께 보인다', async () => {
    const top = await topOf({ note: '주말에 읽기', imageUrl: 'https://example.com/cover.png' })

    expect(top.getByText('내 메모')).toBeDefined()
    expect(top.getByText('주말에 읽기')).toBeDefined()
    expect((await card()).querySelector('img')?.getAttribute('src')).toBe(
      'https://example.com/cover.png',
    )
  })

  it('원문이 사라진 카드는 원문 보기 대신 사라졌다고 알린다', async () => {
    const top = await topOf({ linkState: 'dead' })

    expect(top.queryByRole('link')).toBeNull()
    expect(
      top.getByText('원문 페이지가 사라져서 열 수 없어요. 저장해 둔 요약과 메모는 남아 있어요.'),
    ).toBeDefined()
    expect(top.getByText('저장해 둔 AI 요약 · 원문은 사라졌어요')).toBeDefined()
  })

  it('이전에 원문을 연 카드는 열어 봤다고 적는다', async () => {
    const top = await topOf({}, '2026-11-13T01:00:00.000Z')

    expect(top.getByText('열어 봄')).toBeDefined()
  })
})

describe('넘기기', () => {
  it('넘기면 다음 카드가 오고 서버에는 아무것도 보내지 않는다. 이전으로 돌아갈 수 있다', async () => {
    const fake = await setup({
      feed: () => ({
        status: 200,
        body: feedOf([content({ title: '쉬는 법' }), content({ title: '걷는 법' })]),
      }),
    })
    await card()
    expect(button('이전 콘텐츠로 돌아가기').getAttribute('aria-disabled')).toBe('true')

    await userEvent.click(button('넘기기'))

    expect(within(cardNow()).getByRole('heading', { name: '걷는 법' })).toBeDefined()
    expect(screen.getByLabelText('2개 중 2번째')).toBeDefined()
    expect(acts(fake.requests)).toEqual([])

    await userEvent.click(button('이전 콘텐츠로 돌아가기'))

    expect(within(cardNow()).getByRole('heading', { name: '쉬는 법' })).toBeDefined()
  })

  it('끝까지 넘기면 마쳤다는 화면이 나오고, 넘긴 콘텐츠를 다시 볼 수 있다', async () => {
    await setup({
      feed: () => ({ status: 200, body: feedOf([content({ title: '쉬는 법' })]) }),
    })
    await card()

    await userEvent.click(button('넘기기'))

    expect(screen.getByRole('heading', { name: DONE })).toBeDefined()
    expect(screen.getByText('넘긴 콘텐츠는 그대로 있어요. 다음에 또 골라 둘게요.')).toBeDefined()
    // 넘긴 것은 세지 않는다.
    expect(screen.queryByText('나중에 다시 볼 콘텐츠')).toBeNull()
    expect(screen.getByRole('link', { name: '보관함 보기' }).getAttribute('href')).toBe(
      '/app/library',
    )

    await userEvent.click(button('넘긴 콘텐츠 다시 보기'))

    expect(within(cardNow()).getByRole('heading', { name: '쉬는 법' })).toBeDefined()
  })
})

describe('나중에 다시 보기 (RES-5)', () => {
  const two = () => feedOf([content({ title: '쉬는 법' }), content({ title: '걷는 법' })])

  it('버튼을 누르면 서버에 알리고 카드가 빠진다', async () => {
    const feed = two()
    const fake = await setup({ feed: () => ({ status: 200, body: feed }) })
    await card()

    await userEvent.click(button('나중에 다시 보기'))

    await waitFor(() =>
      expect(acts(fake.requests)).toEqual([
        `/resurfacing/cards/${feed.cards[0]!.content.id}/snooze`,
      ]),
    )
    expect(within(cardNow()).getByRole('heading', { name: '걷는 법' })).toBeDefined()
    expect(screen.getByLabelText('1개 중 1번째')).toBeDefined()
    expect(await screen.findByText('다음에 다시 보여드릴게요')).toBeDefined()
  })

  it('오른쪽 화살표 키와 오른쪽으로 밀기도 같은 동작이다', async () => {
    const feed = two()
    const fake = await setup({ feed: () => ({ status: 200, body: feed }) })

    fireEvent.keyDown(await card(), { key: 'ArrowRight' })
    await waitFor(() => expect(acts(fake.requests)).toHaveLength(1))

    dragBy(cardNow(), 160)
    await waitFor(() =>
      expect(acts(fake.requests)).toEqual(
        feed.cards.map((item) => `/resurfacing/cards/${item.content.id}/snooze`),
      ),
    )
    expect(await screen.findByRole('heading', { name: DONE })).toBeDefined()
    expect(screen.getByText('나중에 다시 볼 콘텐츠').nextElementSibling?.textContent).toBe('2개')
  })

  it('조금만 끌거나 위아래로 끌면 아무 일도 없다', async () => {
    const fake = await setup({ feed: () => ({ status: 200, body: two() }) })

    dragBy(await card(), 60)
    dragBy(cardNow(), 40, 200)

    expect(within(cardNow()).getByRole('heading', { name: '쉬는 법' })).toBeDefined()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(acts(fake.requests)).toEqual([])
  })

  it('서버가 받지 못하면 카드가 제자리로 돌아오고 알린다', async () => {
    await setup({
      feed: () => ({ status: 200, body: two() }),
      act: () => ({ status: 500, body: errorBody('INTERNAL') }),
    })
    await card()

    await userEvent.click(button('나중에 다시 보기'))

    expect(await screen.findByText('처리하지 못했어요. 다시 시도해 주세요.')).toBeDefined()
    expect(within(cardNow()).getByRole('heading', { name: '쉬는 법' })).toBeDefined()
    expect(screen.getByLabelText('2개 중 1번째')).toBeDefined()
  })
})

describe('삭제하기 (RES-5)', () => {
  const one = (overrides: Partial<Content> = {}) =>
    feedOf([content({ title: '쉬는 법', ...overrides })])

  it('확인을 거쳐 휴지통으로 보내고, 최근 저장에서도 빠진다', async () => {
    const feed = one()
    const { id } = feed.cards[0]!.content
    // 저장한 것이 하나 더 있다 — 하나뿐인 것을 지우면 첫 사용 안내로 바뀐다.
    const fake = await setup({
      feed: () => ({ status: 200, body: feed }),
      list: [feed.cards[0]!.content, content({ title: '남는 글' })],
    })
    await card()
    expect(await screen.findAllByRole('listitem')).toHaveLength(2)

    await userEvent.click(button('삭제하기'))
    // 확인하기 전에는 보내지 않는다.
    expect(acts(fake.requests)).toEqual([])
    await userEvent.click(confirmDelete().getByRole('button', { name: '삭제하기' }))

    await waitFor(() => expect(acts(fake.requests)).toEqual([`/resurfacing/cards/${id}/trash`]))
    expect(await screen.findByText('휴지통으로 옮겼어요')).toBeDefined()
    expect(screen.getByRole('heading', { name: DONE })).toBeDefined()
    expect(screen.getByText('휴지통으로 옮긴 콘텐츠').nextElementSibling?.textContent).toBe('1개')
    expect(screen.queryAllByRole('listitem')).toHaveLength(1)
    expect(screen.queryByText('쉬는 법')).toBeNull()
  })

  it('취소하면 카드가 그대로다', async () => {
    const fake = await setup({ feed: () => ({ status: 200, body: one() }) })
    await card()

    await userEvent.click(button('삭제하기'))
    await userEvent.click(confirmDelete().getByRole('button', { name: '취소' }))

    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(within(cardNow()).getByRole('heading', { name: '쉬는 법' })).toBeDefined()
    expect(acts(fake.requests)).toEqual([])
  })

  it('왼쪽 화살표 키와 왼쪽으로 밀기도 확인을 거친다', async () => {
    const fake = await setup({ feed: () => ({ status: 200, body: one() }) })

    fireEvent.keyDown(await card(), { key: 'ArrowLeft' })
    await userEvent.click(confirmDelete().getByRole('button', { name: '취소' }))

    dragBy(cardNow(), -160)
    expect(confirmDelete().getByRole('button', { name: '삭제하기' })).toBeDefined()
    expect(acts(fake.requests)).toEqual([])
  })

  it('되돌리면 휴지통에서 되살리고 최근 저장을 다시 받는다', async () => {
    const feed = one()
    const { id } = feed.cards[0]!.content
    const fake = await setup({ feed: () => ({ status: 200, body: feed }) })
    await card()

    await userEvent.click(button('삭제하기'))
    await userEvent.click(confirmDelete().getByRole('button', { name: '삭제하기' }))
    await userEvent.click(await screen.findByRole('button', { name: '되돌리기' }))

    await waitFor(() =>
      expect(fake.requests.some((r) => r.path === `/contents/${id}/restore`)).toBe(true),
    )
    expect(
      await screen.findByText('휴지통에서 되살렸어요. 최근 저장에서 볼 수 있어요.'),
    ).toBeDefined()
    expect(await screen.findAllByRole('listitem')).toHaveLength(1)
  })

  it('서버가 받지 못하면 카드가 돌아오고 삭제하지 못했다고 알린다', async () => {
    const feed = one()
    await setup({
      feed: () => ({ status: 200, body: feed }),
      act: () => ({ status: 500, body: errorBody('INTERNAL') }),
    })
    await card()

    await userEvent.click(button('삭제하기'))
    await userEvent.click(confirmDelete().getByRole('button', { name: '삭제하기' }))

    expect(await screen.findByText('삭제하지 못했어요. 다시 시도해 주세요.')).toBeDefined()
    expect(within(cardNow()).getByRole('heading', { name: '쉬는 법' })).toBeDefined()
    expect(screen.queryAllByRole('listitem')).toHaveLength(1)
  })
})

describe('재노출 중단 (RES-5)', () => {
  it('더 보기 메뉴에서 고르면 서버에 알리고 카드가 빠진다', async () => {
    const feed = feedOf([content({ title: '쉬는 법' })])
    const fake = await setup({ feed: () => ({ status: 200, body: feed }) })
    await card()

    const deck = screen.getByRole('region', { name: '오늘의 재발견' })
    await userEvent.click(within(deck).getByRole('button', { name: '더 보기' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '재노출 중단' }))

    await waitFor(() =>
      expect(acts(fake.requests)).toEqual([`/resurfacing/cards/${feed.cards[0]!.content.id}/stop`]),
    )
    expect(await screen.findByText('홈에 다시 보여드리지 않을게요')).toBeDefined()
    expect(screen.getByText('다시 보여드리지 않을 콘텐츠').nextElementSibling?.textContent).toBe(
      '1개',
    )
    // 재노출만 멈춘 것이다. 저장한 것은 그대로 있다.
    expect(screen.queryAllByRole('listitem')).toHaveLength(1)
  })
})

describe('원문 열기와 자세히 보기 (RES-5)', () => {
  it('원문을 열면 서버에 알리고 카드는 남는다', async () => {
    const feed = feedOf([content({ title: '쉬는 법' })])
    const fake = await setup({ feed: () => ({ status: 200, body: feed }) })
    const top = within(await card())

    await userEvent.click(top.getByRole('link', { name: '원문 보기: 쉬는 법' }))

    await waitFor(() =>
      expect(acts(fake.requests)).toEqual([`/resurfacing/cards/${feed.cards[0]!.content.id}/open`]),
    )
    expect(within(cardNow()).getByText('방금 열어 봄')).toBeDefined()

    await userEvent.click(button('넘기기'))
    expect(screen.getByText('원문을 열어 본 콘텐츠').nextElementSibling?.textContent).toBe('1개')
  })

  it('자세히 보기는 핵심 내용과 저장한 날·출처·본문 상태를 보이고 서버에 알린다', async () => {
    const feed = feedOf([
      content({
        title: '쉬는 법',
        summaryPoints: ['잘 자는 것이 먼저다', '걷기가 도움이 된다', '화면을 멀리한다'],
        note: '주말에 읽기',
      }),
    ])
    const item = feed.cards[0]!.content
    const fake = await setup({ feed: () => ({ status: 200, body: feed }) })

    await userEvent.click(within(await card()).getByRole('button', { name: '자세히 보기' }))

    const panel = within(screen.getByRole('dialog', { name: '자세히' }))
    expect(panel.getByRole('heading', { name: '쉬는 법' })).toBeDefined()
    expect(panel.getByText('핵심 내용')).toBeDefined()
    expect(panel.getAllByRole('listitem').map((point) => point.textContent)).toEqual(
      item.summaryPoints,
    )
    expect(panel.getByText('AI가 본문에서 뽑았어요. 원문과 다를 수 있어요.')).toBeDefined()
    expect(panel.getByText('주말에 읽기')).toBeDefined()
    expect(panel.getByText('2026년 11월 1일')).toBeDefined()
    // 출처는 주소에서 `https://` 를 뗀 것이다.
    expect(panel.getByText('example.com/50')).toBeDefined()
    expect(panel.queryByText(item.url)).toBeNull()
    expect(panel.getByText('본문 전체를 읽고 요약했어요')).toBeDefined()
    expect(acts(fake.requests)).toEqual([`/resurfacing/cards/${item.id}/view`])

    await userEvent.click(panel.getByRole('button', { name: '닫기' }))
    expect(screen.queryByRole('dialog', { name: '자세히' })).toBeNull()
  })

  it('자세히 보기에서 원문을 열면 서버에 알리고 패널이 닫힌다', async () => {
    const feed = feedOf([content({ title: '쉬는 법' })])
    const item = feed.cards[0]!.content
    const fake = await setup({ feed: () => ({ status: 200, body: feed }) })

    await userEvent.click(within(await card()).getByRole('button', { name: '자세히 보기' }))
    const panel = within(screen.getByRole('dialog', { name: '자세히' }))
    await userEvent.click(panel.getByRole('link', { name: '원문 보기: 쉬는 법' }))

    expect(screen.queryByRole('dialog', { name: '자세히' })).toBeNull()
    await waitFor(() =>
      expect(acts(fake.requests)).toEqual([
        `/resurfacing/cards/${item.id}/view`,
        `/resurfacing/cards/${item.id}/open`,
      ]),
    )
    // 카드는 남고, 방금 열어 봤다고 적힌다.
    expect(within(cardNow()).getByText('방금 열어 봄')).toBeDefined()
  })

  it('자세히 보기의 날짜는 영어 화면에서 "Nov 1, 2026"처럼 적는다', async () => {
    await setup(
      { feed: () => ({ status: 200, body: feedOf([content({ title: 'Rest' })]) }) },
      { locale: 'en' },
    )

    const top = await screen.findByRole('group', { name: CARD_EN })
    await userEvent.click(within(top).getByRole('button', { name: 'See details' }))

    const panel = within(screen.getByRole('dialog', { name: 'Details' }))
    expect(panel.getByText('Nov 1, 2026')).toBeDefined()
  })

  it('핵심 내용이 없으면 그 자리를 보이지 않고, Esc로 닫힌다', async () => {
    await setup({ feed: () => ({ status: 200, body: feedOf([content()]) }) })

    await userEvent.click(within(await card()).getByRole('button', { name: '자세히 보기' }))
    expect(
      within(screen.getByRole('dialog', { name: '자세히' })).queryByText('핵심 내용'),
    ).toBeNull()

    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: '자세히' })).toBeNull()
  })
})

describe('불러오는 동안 (Issue #197)', () => {
  it('피드를 받는 동안에는 카드의 자리를 잡아 둔 뼈대를 보이고, 받으면 뼈대가 없다', async () => {
    const { release } = await setup(
      { feed: () => ({ status: 200, body: feedOf([content({ title: '쉬는 법' })]) }) },
      { hold: (path) => path === '/resurfacing/feed' },
    )

    const loading = await screen.findByRole('status')
    expect(loading.textContent).toContain('불러오는 중이에요')
    expect(loading.querySelector('[aria-hidden="true"] .bg-fill')).not.toBeNull()
    expect(screen.queryByRole('group', { name: CARD })).toBeNull()

    release()
    expect(within(await card()).getByText('쉬는 법')).toBeDefined()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('뼈대는 지난번에 본 모양을 따른다 — 처음에는 작은 카드, 카드 덱을 본 뒤로는 덱', async () => {
    const first = await setup(
      { feed: () => ({ status: 200, body: feedOf([content({ title: '쉬는 법' })]) }) },
      { hold: (path) => path === '/resurfacing/feed' },
    )
    await screen.findByRole('status')
    expect(screen.queryByTestId('resurfacing-skeleton-card')).not.toBeNull()

    first.release()
    await card()
    await waitFor(() =>
      expect(window.localStorage.getItem('rebomi.resurfacing.shape')).toBe('deck'),
    )
    cleanup()

    await setup(
      { feed: () => ({ status: 200, body: feedOf([content({ title: '쉬는 법' })]) }) },
      { hold: (path) => path === '/resurfacing/feed' },
    )
    await screen.findByRole('status')
    expect(screen.queryByTestId('resurfacing-skeleton-card')).toBeNull()
  })
})

describe('읽기 전용 계정 (billing BILL-7, Issue #221)', () => {
  const two = () => feedOf([content({ title: '쉬는 법' }), content({ title: '걷는 법' })])

  it('읽기 전용 계정이라 거부되면(403) 카드가 제자리로 돌아오고 그 이유를 알린다 (BILL-7)', async () => {
    await setup({
      feed: () => ({ status: 200, body: two() }),
      act: () => ({ status: 403, body: errorBody('PAID_PLAN_REQUIRED') }),
    })
    await card()

    await userEvent.click(button('나중에 다시 보기'))

    expect(await screen.findByText('체험이나 구독이 끝나서 바꿀 수 없어요.')).toBeDefined()
    expect(screen.queryByText('처리하지 못했어요. 다시 시도해 주세요.')).toBeNull()
    expect(within(cardNow()).getByRole('heading', { name: '쉬는 법' })).toBeDefined()
  })
})
