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
  /** 카드 처리 되돌리기. 주지 않으면 그 카드를 처리 전 모양으로 돌려준다. */
  undo?: (id: string) => FakeResponse
  /** 휴지통에서 복구. 주지 않으면 그 콘텐츠를 그대로 돌려준다. */
  restore?: (id: string) => FakeResponse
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
    const undo = /^\/resurfacing\/cards\/([^/]+)\/action$/.exec(request.path)
    if (undo && request.method === 'DELETE') {
      return routes.undo
        ? routes.undo(undo[1]!)
        : { status: 200, body: { content: known.get(undo[1]!), openedAt: null } }
    }
    const restore = /^\/contents\/([^/]+)\/restore$/.exec(request.path)
    if (restore && request.method === 'POST') {
      return routes.restore
        ? routes.restore(restore[1]!)
        : { status: 200, body: known.get(restore[1]!) }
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
  requests
    .filter((r) => r.path.startsWith('/resurfacing/cards/') && r.method === 'POST')
    .map((r) => r.path)
/** 카드 처리를 되돌린 요청과 휴지통에서 복구한 요청을 보낸 순서대로. */
const undone = (requests: FakeRequest[]) =>
  requests
    .filter(
      (r) =>
        (r.method === 'DELETE' && r.path.startsWith('/resurfacing/cards/')) ||
        r.path.endsWith('/restore'),
    )
    .map((r) => `${r.method} ${r.path}`)
/** 마친 화면에서 그 줄의 개수. 줄이 없으면 `undefined` 다. */
const doneCount = (label: string) => screen.queryByText(label)?.nextElementSibling?.textContent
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
    expect(panel.getByText(item.url.replace('https://', ''))).toBeDefined()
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

describe('처리한 카드 되돌리기 (RES-5, Issue #207)', () => {
  const three = () =>
    feedOf([
      content({ title: '쉬는 법' }),
      content({ title: '걷는 법' }),
      content({ title: '자는 법' }),
    ])
  const UNDO = '되돌리기'
  const pressUndo = async (name = UNDO) =>
    userEvent.click(await screen.findByRole('button', { name }))
  const stopCard = async () => {
    const deck = screen.getByRole('region', { name: '오늘의 재발견' })
    await userEvent.click(within(deck).getByRole('button', { name: '더 보기' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '재노출 중단' }))
  }
  const deleteCard = async () => {
    await userEvent.click(button('삭제하기'))
    await userEvent.click(confirmDelete().getByRole('button', { name: '삭제하기' }))
  }

  it('"나중에"를 되돌리면 서버에 알리고 카드가 넘기던 자리에 다시 보인다', async () => {
    const feed = three()
    const fake = await setup({ feed: () => ({ status: 200, body: feed }) })
    await card()

    await userEvent.click(button('넘기기'))
    await userEvent.click(button('나중에 다시 보기'))
    expect(await screen.findByText('다음에 다시 보여드릴게요')).toBeDefined()
    expect(within(cardNow()).getByRole('heading', { name: '자는 법' })).toBeDefined()
    expect(screen.getByLabelText('2개 중 2번째')).toBeDefined()

    await pressUndo()

    await waitFor(() =>
      expect(within(cardNow()).getByRole('heading', { name: '걷는 법' })).toBeDefined(),
    )
    expect(undone(fake.requests)).toEqual([
      `DELETE /resurfacing/cards/${feed.cards[1]!.content.id}/action`,
    ])
    expect(screen.getByLabelText('3개 중 2번째')).toBeDefined()
    // 알림은 닫히고, 실패했다는 말도 없다.
    expect(screen.queryByText('다음에 다시 보여드릴게요')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('그 사이 다른 카드로 넘어갔어도 되돌린 카드는 회차의 제자리에 놓이고 그 카드가 보인다', async () => {
    await setup({ feed: () => ({ status: 200, body: three() }) })
    await card()

    await userEvent.click(button('나중에 다시 보기'))
    await screen.findByRole('button', { name: UNDO })
    await userEvent.click(button('넘기기'))
    expect(within(cardNow()).getByRole('heading', { name: '자는 법' })).toBeDefined()

    await pressUndo()

    await waitFor(() =>
      expect(within(cardNow()).getByRole('heading', { name: '쉬는 법' })).toBeDefined(),
    )
    expect(screen.getByLabelText('3개 중 1번째')).toBeDefined()
    await userEvent.click(button('넘기기'))
    expect(within(cardNow()).getByRole('heading', { name: '걷는 법' })).toBeDefined()
  })

  it('"나중에"를 되돌리면 마친 화면의 개수가 그만큼 줄어든다', async () => {
    await setup({
      feed: () => ({
        status: 200,
        body: feedOf([content({ title: '쉬는 법' }), content({ title: '걷는 법' })]),
      }),
    })
    await card()

    await userEvent.click(button('나중에 다시 보기'))
    await waitFor(() =>
      expect(within(cardNow()).getByRole('heading', { name: '걷는 법' })).toBeDefined(),
    )
    await userEvent.click(button('나중에 다시 보기'))
    expect(await screen.findByRole('heading', { name: DONE })).toBeDefined()
    await waitFor(() => expect(doneCount('나중에 다시 볼 콘텐츠')).toBe('2개'))

    // 마친 화면이 떠 있었으면 카드로 돌아온다.
    await pressUndo()
    await waitFor(() =>
      expect(within(cardNow()).getByRole('heading', { name: '걷는 법' })).toBeDefined(),
    )
    expect(screen.queryByRole('heading', { name: DONE })).toBeNull()
    expect(screen.getByLabelText('1개 중 1번째')).toBeDefined()

    await userEvent.click(button('넘기기'))
    expect(await screen.findByRole('heading', { name: DONE })).toBeDefined()
    expect(doneCount('나중에 다시 볼 콘텐츠')).toBe('1개')
  })

  it('"재노출 중단"을 되돌리면 카드가 다시 보이고 마친 화면에서 그 줄이 빠진다', async () => {
    const feed = feedOf([content({ title: '쉬는 법' })])
    const fake = await setup({ feed: () => ({ status: 200, body: feed }) })
    await card()

    await stopCard()
    expect(await screen.findByText('홈에 다시 보여드리지 않을게요')).toBeDefined()
    expect(doneCount('다시 보여드리지 않을 콘텐츠')).toBe('1개')

    await pressUndo()

    await waitFor(() =>
      expect(within(cardNow()).getByRole('heading', { name: '쉬는 법' })).toBeDefined(),
    )
    expect(undone(fake.requests)).toEqual([
      `DELETE /resurfacing/cards/${feed.cards[0]!.content.id}/action`,
    ])
    await userEvent.click(button('넘기기'))
    expect(await screen.findByRole('heading', { name: DONE })).toBeDefined()
    expect(doneCount('다시 보여드리지 않을 콘텐츠')).toBeUndefined()
  })

  it('삭제를 되돌리면 휴지통에서 복구한 다음 카드를 되돌린다. 카드와 최근 저장에 다시 보인다', async () => {
    const feed = feedOf([content({ title: '쉬는 법' })])
    const { id } = feed.cards[0]!.content
    // 저장한 것이 하나 더 있다 — 하나뿐인 것을 지우면 첫 사용 안내로 바뀐다.
    const fake = await setup({
      feed: () => ({ status: 200, body: feed }),
      list: [feed.cards[0]!.content, content({ title: '남는 글' })],
    })
    await card()

    await deleteCard()
    expect(await screen.findByRole('heading', { name: DONE })).toBeDefined()
    await waitFor(() => expect(screen.queryAllByRole('listitem')).toHaveLength(1))
    await pressUndo()

    await waitFor(() =>
      expect(within(cardNow()).getByRole('heading', { name: '쉬는 법' })).toBeDefined(),
    )
    expect(undone(fake.requests)).toEqual([
      `POST /contents/${id}/restore`,
      `DELETE /resurfacing/cards/${id}/action`,
    ])
    await waitFor(() => expect(screen.queryAllByRole('listitem')).toHaveLength(2))
    // 카드가 돌아오므로 최근 저장에서 보라는 안내는 없다.
    expect(screen.queryByText(/최근 저장에서 볼 수 있어요/)).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()

    await userEvent.click(button('넘기기'))
    expect(await screen.findByRole('heading', { name: DONE })).toBeDefined()
    expect(doneCount('휴지통으로 옮긴 콘텐츠')).toBeUndefined()
  })

  it('지나간 회차의 카드라 되돌리지 못하면 그 이유를 알리고 카드는 처리된 채로 남는다', async () => {
    await setup({
      feed: () => ({ status: 200, body: feedOf([content({ title: '쉬는 법' })]) }),
      undo: () => ({ status: 409, body: errorBody('RESURFACING_ROUND_PASSED') }),
    })
    await card()

    await userEvent.click(button('나중에 다시 보기'))
    await pressUndo()

    expect(await screen.findByText('지난 재발견의 카드라서 되돌릴 수 없어요.')).toBeDefined()
    expect(screen.queryByRole('group', { name: CARD })).toBeNull()
    expect(screen.getByRole('heading', { name: DONE })).toBeDefined()
    expect(doneCount('나중에 다시 볼 콘텐츠')).toBe('1개')
    // 되돌릴 수 없는 것이라 다시 누를 "되돌리기"는 없다.
    expect(screen.queryByRole('button', { name: UNDO })).toBeNull()
  })

  it('그 밖의 이유로 되돌리지 못하면 되돌리지 못했다고 알리고 카드는 처리된 채로 남는다', async () => {
    await setup({
      feed: () => ({ status: 200, body: feedOf([content({ title: '쉬는 법' })]) }),
      undo: () => ({ status: 500, body: errorBody('INTERNAL') }),
    })
    await card()

    await stopCard()
    await pressUndo()

    expect(await screen.findByText('되돌리지 못했어요. 다시 시도해 주세요.')).toBeDefined()
    expect(screen.queryByRole('group', { name: CARD })).toBeNull()
    expect(doneCount('다시 보여드리지 않을 콘텐츠')).toBe('1개')
  })

  it('삭제를 되돌릴 때 복구는 됐는데 카드를 되돌리지 못하면, 콘텐츠는 복구된 채로 두고 알린다', async () => {
    const feed = feedOf([content({ title: '쉬는 법' })])
    const fake = await setup({
      feed: () => ({ status: 200, body: feed }),
      list: [feed.cards[0]!.content, content({ title: '남는 글' })],
      undo: () => ({ status: 500, body: errorBody('INTERNAL') }),
    })
    await card()

    await deleteCard()
    await waitFor(() => expect(screen.queryAllByRole('listitem')).toHaveLength(1))
    await pressUndo()

    expect(await screen.findByText('휴지통에서 되살렸지만 카드는 되돌리지 못했어요.')).toBeDefined()
    expect(undone(fake.requests)).toHaveLength(2)
    // 콘텐츠는 최근 저장에 돌아왔고, 카드는 돌아오지 않았다.
    await waitFor(() => expect(screen.queryAllByRole('listitem')).toHaveLength(2))
    expect(screen.queryByRole('group', { name: CARD })).toBeNull()
    expect(screen.getByRole('heading', { name: DONE })).toBeDefined()
    // 휴지통에 있지 않으므로 삭제한 것으로 세지 않는다.
    expect(doneCount('휴지통으로 옮긴 콘텐츠')).toBeUndefined()
  })

  it('삭제를 되돌릴 때 복구부터 실패하면 카드를 되돌리지 않는다', async () => {
    const feed = feedOf([content({ title: '쉬는 법' })])
    const { id } = feed.cards[0]!.content
    const fake = await setup({
      feed: () => ({ status: 200, body: feed }),
      list: [feed.cards[0]!.content, content({ title: '남는 글' })],
      restore: () => ({ status: 500, body: errorBody('INTERNAL') }),
    })
    await card()

    await deleteCard()
    await pressUndo()

    expect(await screen.findByText('되돌리지 못했어요. 다시 시도해 주세요.')).toBeDefined()
    expect(undone(fake.requests)).toEqual([`POST /contents/${id}/restore`])
    expect(screen.queryByRole('group', { name: CARD })).toBeNull()
    expect(doneCount('휴지통으로 옮긴 콘텐츠')).toBe('1개')
  })

  it('키보드로 "되돌리기"에 닿아 누를 수 있고, 되돌린 카드로 초점이 간다', async () => {
    const fake = await setup({ feed: () => ({ status: 200, body: three() }) })

    // 카드에 초점을 두고 → 키로 "나중에"를 한다.
    ;(await card()).focus()
    await userEvent.keyboard('{ArrowRight}')
    const undoButton = await screen.findByRole('button', { name: UNDO })
    // 알림의 글은 화면 읽기 프로그램이 읽어 준다.
    expect(screen.getByRole('status').textContent).toBe('다음에 다시 보여드릴게요')

    for (let presses = 0; presses < 80 && document.activeElement !== undoButton; presses += 1) {
      await userEvent.tab()
    }
    expect(document.activeElement).toBe(undoButton)
    await userEvent.keyboard('{Enter}')

    await waitFor(() =>
      expect(within(cardNow()).getByRole('heading', { name: '쉬는 법' })).toBeDefined(),
    )
    expect(undone(fake.requests)).toHaveLength(1)
    expect(document.activeElement).toBe(cardNow())
  })

  it('새로 고쳐도 되돌린 카드가 피드에 있다 — 서버가 준 피드를 그대로 보인다', async () => {
    const feed = feedOf([content({ title: '쉬는 법' }), content({ title: '걷는 법' })])
    // 서버가 아는 것: 처리한 카드는 피드에서 빠지고, 되돌리면 제자리로 돌아온다.
    const handled = new Set<string>()
    const routes: Routes = {
      feed: () => ({
        status: 200,
        body: { ...feed, cards: feed.cards.filter((item) => !handled.has(item.content.id)) },
      }),
      act: (id) => {
        handled.add(id)
        return { status: 200, body: feed.cards.find((item) => item.content.id === id)!.content }
      },
      undo: (id) => {
        handled.delete(id)
        return { status: 200, body: feed.cards.find((item) => item.content.id === id) }
      },
    }
    await setup(routes)
    await card()

    await userEvent.click(button('나중에 다시 보기'))
    await pressUndo()
    await waitFor(() =>
      expect(within(cardNow()).getByRole('heading', { name: '쉬는 법' })).toBeDefined(),
    )

    cleanup()
    await setup(routes)

    expect(within(await card()).getByRole('heading', { name: '쉬는 법' })).toBeDefined()
    expect(screen.getByLabelText('2개 중 1번째')).toBeDefined()
  })

  it('영어 화면의 알림과 실패 문구', async () => {
    let fail: string | null = null
    await setup(
      {
        feed: () => ({
          status: 200,
          body: feedOf([content({ title: 'Rest' }), content({ title: 'Walk' })]),
        }),
        undo: (id) =>
          fail === null
            ? { status: 200, body: { content: content({ id, title: 'Rest' }), openedAt: null } }
            : { status: fail === 'INTERNAL' ? 500 : 409, body: errorBody(fail) },
      },
      { locale: 'en' },
    )
    const enCard = () => screen.getByRole('group', { name: CARD_EN })
    await screen.findByRole('group', { name: CARD_EN })

    await userEvent.click(button('See it again later'))
    expect(await screen.findByText('We’ll show it again later')).toBeDefined()
    await pressUndo('Undo')
    await waitFor(() =>
      expect(within(enCard()).getByRole('heading', { name: 'Rest' })).toBeDefined(),
    )

    fail = 'RESURFACING_ROUND_PASSED'
    await userEvent.click(button('See it again later'))
    await pressUndo('Undo')
    expect(
      await screen.findByText(
        'That card is from an earlier set of finds, so we can’t bring it back.',
      ),
    ).toBeDefined()

    fail = 'INTERNAL'
    await userEvent.click(
      within(screen.getByRole('region', { name: 'Today’s finds' })).getByRole('button', {
        name: 'More',
      }),
    )
    await userEvent.click(screen.getByRole('menuitem'))
    expect(await screen.findByText('We won’t show it on home again')).toBeDefined()
    await pressUndo('Undo')
    expect(await screen.findByText('We couldn’t undo that. Please try again.')).toBeDefined()
  })

  it('영어 화면에서 삭제를 되돌리다 카드만 되돌리지 못했을 때의 문구', async () => {
    const feed = feedOf([content({ title: 'Rest' })])
    await setup(
      {
        feed: () => ({ status: 200, body: feed }),
        list: [feed.cards[0]!.content, content({ title: 'Stays' })],
        undo: () => ({ status: 409, body: errorBody('RESURFACING_ROUND_PASSED') }),
      },
      { locale: 'en' },
    )

    fireEvent.keyDown(await screen.findByRole('group', { name: CARD_EN }), { key: 'ArrowLeft' })
    await userEvent.click(
      within(screen.getByRole('alertdialog', { name: 'Delete this item?' })).getByRole('button', {
        name: 'Delete',
      }),
    )
    // 알림의 글 "Moved to trash"는 마친 화면의 줄 이름과 같아 여기서 찾지 않는다.
    await pressUndo('Undo')

    expect(
      await screen.findByText('Restored from the trash, but we couldn’t bring the card back.'),
    ).toBeDefined()
  })
})

describe('목록으로 보기 (RES-10, Issue #209)', () => {
  const VIEW_KEY = 'rebomi.resurfacing.view'
  const LIST = '목록으로 보기'
  const ONE = '하나씩 보기'
  const three = () =>
    feedOf([
      content({ title: '쉬는 법' }),
      content({ title: '걷는 법' }),
      content({ title: '자는 법' }),
    ])
  const row = (title: string) => screen.getByRole('article', { name: title })
  const rowTitles = () =>
    screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent)
  const toList = async () => userEvent.click(await screen.findByRole('button', { name: LIST }))

  it('카드가 있을 때만 전환 버튼이 보인다 — 받는 중, 회차 없음, 모두 처리한 회차에는 없다', async () => {
    const fake = await setup(
      { feed: () => ({ status: 200, body: three() }) },
      { hold: (path) => path === '/resurfacing/feed' },
    )
    expect(screen.queryByRole('button', { name: LIST })).toBeNull()
    fake.release()
    expect(await screen.findByRole('button', { name: LIST })).toBeDefined()
    // 이름이 누르면 바뀔 보기라서 눌린 상태를 따로 두지 않는다.
    expect(button(LIST).getAttribute('aria-pressed')).toBeNull()
    cleanup()

    await setup({
      feed: () => ({ status: 200, body: { round: null, cards: [] } }),
      list: [content()],
    })
    await screen.findByText('아직 다시 만나볼 콘텐츠가 없어요')
    expect(screen.queryByRole('button', { name: LIST })).toBeNull()
    cleanup()

    await setup({ feed: () => ({ status: 200, body: feedOf([]) }), list: [content()] })
    await screen.findByRole('heading', { name: DONE })
    expect(screen.queryByRole('button', { name: LIST })).toBeNull()
    expect(screen.queryByRole('button', { name: ONE })).toBeNull()
  })

  it('누르면 이번 회차의 카드가 모두 줄로 보이고, 다시 누르면 하나씩 보기로 돌아온다', async () => {
    const feed = three()
    await setup({ feed: () => ({ status: 200, body: feed }) })
    await card()
    expect(screen.queryByText('저장해 두고 잊고 있던 콘텐츠예요.')).toBeNull()

    await toList()

    expect(rowTitles()).toEqual(['쉬는 법', '걷는 법', '자는 법'])
    expect(screen.queryByRole('group', { name: CARD })).toBeNull()
    // 몇 번째인지는 하나씩 볼 때만 있고, 목록에는 머리 아래에 한 줄이 붙는다.
    expect(screen.queryByLabelText('3개 중 1번째')).toBeNull()
    expect(screen.getByText('저장해 두고 잊고 있던 콘텐츠예요.')).toBeDefined()
    expect(screen.queryByRole('button', { name: '넘기기' })).toBeNull()

    const first = within(row('쉬는 법'))
    expect(first.getByText('example.com')).toBeDefined()
    expect(first.getByText('12일 전 저장')).toBeDefined()
    expect(first.getByText('본문 확보')).toBeDefined()
    expect(first.getByText(feed.cards[0]!.content.summary!)).toBeDefined()
    expect(first.getByRole('link', { name: '원문 보기: 쉬는 법' }).getAttribute('href')).toBe(
      feed.cards[0]!.content.url,
    )
    expect(first.getByRole('button', { name: '나중에 다시 보기' }).textContent).toBe('나중에')
    expect(first.getByRole('button', { name: '삭제하기' }).textContent).toBe('삭제')
    expect(first.getByRole('button', { name: '더 보기' })).toBeDefined()

    await userEvent.click(button(ONE))

    expect(within(cardNow()).getByRole('heading', { name: '쉬는 법' })).toBeDefined()
    expect(screen.queryByRole('article')).toBeNull()
    expect(button(LIST)).toBeDefined()
  })

  it('넘긴 카드도 목록에 있다 — 끝까지 넘긴 뒤의 마친 화면에서도 목록으로 볼 수 있다', async () => {
    await setup({
      feed: () => ({
        status: 200,
        body: feedOf([content({ title: '쉬는 법' }), content({ title: '걷는 법' })]),
      }),
    })
    await card()
    await userEvent.click(button('넘기기'))
    await userEvent.click(button('넘기기'))
    expect(await screen.findByRole('heading', { name: DONE })).toBeDefined()

    await userEvent.click(button(LIST))

    expect(rowTitles()).toEqual(['쉬는 법', '걷는 법'])
    expect(screen.queryByRole('heading', { name: DONE })).toBeNull()
  })

  it('줄에서 원문을 열면 서버에 알리고 줄은 남는다. 하나씩 보기의 카드에도 열어 봤다고 남는다', async () => {
    const feed = three()
    const fake = await setup({ feed: () => ({ status: 200, body: feed }) })
    await toList()

    await userEvent.click(within(row('쉬는 법')).getByRole('link', { name: '원문 보기: 쉬는 법' }))

    await waitFor(() =>
      expect(acts(fake.requests)).toEqual([`/resurfacing/cards/${feed.cards[0]!.content.id}/open`]),
    )
    expect(within(row('쉬는 법')).getByText('방금 열어 봄')).toBeDefined()
    expect(within(row('걷는 법')).queryByText('방금 열어 봄')).toBeNull()

    await userEvent.click(button(ONE))
    expect(within(cardNow()).getByText('방금 열어 봄')).toBeDefined()
  })

  it('줄의 더 보기에서 자세히 보기를 열면 패널이 뜨고 서버에 알린다', async () => {
    const feed = feedOf([content({ title: '쉬는 법', summaryPoints: ['잘 자는 것이 먼저다'] })])
    const fake = await setup({ feed: () => ({ status: 200, body: feed }) })
    await toList()

    await userEvent.click(within(row('쉬는 법')).getByRole('button', { name: '더 보기' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '자세히 보기' }))

    const panel = within(screen.getByRole('dialog', { name: '자세히' }))
    expect(panel.getByText('잘 자는 것이 먼저다')).toBeDefined()
    await waitFor(() =>
      expect(acts(fake.requests)).toEqual([`/resurfacing/cards/${feed.cards[0]!.content.id}/view`]),
    )
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(row('쉬는 법')).toBeDefined()
  })

  it('줄에서 "나중에"를 누르면 서버에 알리고 그 줄이 빠진다. 하나씩 보기로 돌아가도 그대로다', async () => {
    const feed = three()
    const fake = await setup({ feed: () => ({ status: 200, body: feed }) })
    await toList()

    await userEvent.click(within(row('걷는 법')).getByRole('button', { name: '나중에 다시 보기' }))

    await waitFor(() =>
      expect(acts(fake.requests)).toEqual([
        `/resurfacing/cards/${feed.cards[1]!.content.id}/snooze`,
      ]),
    )
    expect(rowTitles()).toEqual(['쉬는 법', '자는 법'])
    expect(await screen.findByText('다음에 다시 보여드릴게요')).toBeDefined()

    await userEvent.click(button(ONE))

    expect(within(cardNow()).getByRole('heading', { name: '쉬는 법' })).toBeDefined()
    expect(screen.getByLabelText('2개 중 1번째')).toBeDefined()
    await userEvent.click(button('넘기기'))
    expect(within(cardNow()).getByRole('heading', { name: '자는 법' })).toBeDefined()
    // 목록에서 한 일도 마친 화면의 개수에 들어간다.
    await userEvent.click(button('넘기기'))
    expect(doneCount('나중에 다시 볼 콘텐츠')).toBe('1개')
  })

  it('보던 카드보다 앞의 줄을 처리해도, 하나씩 보기로 돌아가면 보던 카드가 그대로 있다', async () => {
    await setup({ feed: () => ({ status: 200, body: three() }) })
    await card()
    await userEvent.click(button('넘기기'))
    expect(within(cardNow()).getByRole('heading', { name: '걷는 법' })).toBeDefined()

    await userEvent.click(button(LIST))
    await userEvent.click(within(row('쉬는 법')).getByRole('button', { name: '나중에 다시 보기' }))
    await waitFor(() => expect(rowTitles()).toEqual(['걷는 법', '자는 법']))
    await userEvent.click(button(ONE))

    expect(within(cardNow()).getByRole('heading', { name: '걷는 법' })).toBeDefined()
    expect(screen.getByLabelText('2개 중 1번째')).toBeDefined()
  })

  it('줄의 더 보기에서 재노출 중단을 고르면 서버에 알리고 그 줄이 빠진다', async () => {
    const feed = three()
    const fake = await setup({ feed: () => ({ status: 200, body: feed }) })
    await toList()

    await userEvent.click(within(row('쉬는 법')).getByRole('button', { name: '더 보기' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '재노출 중단' }))

    await waitFor(() =>
      expect(acts(fake.requests)).toEqual([`/resurfacing/cards/${feed.cards[0]!.content.id}/stop`]),
    )
    expect(rowTitles()).toEqual(['걷는 법', '자는 법'])
    expect(await screen.findByText('홈에 다시 보여드리지 않을게요')).toBeDefined()

    await userEvent.click(button(ONE))
    expect(within(cardNow()).getByRole('heading', { name: '걷는 법' })).toBeDefined()
    expect(screen.getByLabelText('2개 중 1번째')).toBeDefined()
  })

  it('줄의 삭제는 확인을 거쳐 휴지통으로 보내고, 최근 저장에서도 빠진다. 취소하면 그대로다', async () => {
    const feed = three()
    const fake = await setup({ feed: () => ({ status: 200, body: feed }) })
    await toList()
    const recent = () => within(screen.getByRole('region', { name: '최근 저장' }))
    expect(await recent().findByText('쉬는 법')).toBeDefined()

    await userEvent.click(within(row('쉬는 법')).getByRole('button', { name: '삭제하기' }))
    await userEvent.click(confirmDelete().getByRole('button', { name: '취소' }))
    expect(acts(fake.requests)).toEqual([])
    expect(rowTitles()).toEqual(['쉬는 법', '걷는 법', '자는 법'])

    await userEvent.click(within(row('쉬는 법')).getByRole('button', { name: '삭제하기' }))
    await userEvent.click(confirmDelete().getByRole('button', { name: '삭제하기' }))

    await waitFor(() =>
      expect(acts(fake.requests)).toEqual([
        `/resurfacing/cards/${feed.cards[0]!.content.id}/trash`,
      ]),
    )
    expect(rowTitles()).toEqual(['걷는 법', '자는 법'])
    expect(await screen.findByText('휴지통으로 옮겼어요')).toBeDefined()
    await waitFor(() => expect(recent().queryByText('쉬는 법')).toBeNull())

    await userEvent.click(button(ONE))
    expect(within(cardNow()).getByRole('heading', { name: '걷는 법' })).toBeDefined()
  })

  it('서버가 받지 못하면 줄이 제자리로 돌아오고 알린다. 하나씩 보기의 자리도 그대로다', async () => {
    await setup({
      feed: () => ({ status: 200, body: three() }),
      act: () => ({ status: 500, body: errorBody('INTERNAL') }),
    })
    await card()
    await userEvent.click(button('넘기기'))
    await userEvent.click(button(LIST))

    await userEvent.click(within(row('쉬는 법')).getByRole('button', { name: '나중에 다시 보기' }))

    expect(await screen.findByText('처리하지 못했어요. 다시 시도해 주세요.')).toBeDefined()
    expect(rowTitles()).toEqual(['쉬는 법', '걷는 법', '자는 법'])
    await userEvent.click(button(ONE))
    expect(within(cardNow()).getByRole('heading', { name: '걷는 법' })).toBeDefined()
    expect(screen.getByLabelText('3개 중 2번째')).toBeDefined()
  })

  it('목록에서 한 "나중에"를 되돌리면 서버에 알리고 그 줄이 제자리에 다시 보인다. 초점도 그 줄로 간다', async () => {
    const feed = three()
    const fake = await setup({ feed: () => ({ status: 200, body: feed }) })
    await toList()

    await userEvent.click(within(row('걷는 법')).getByRole('button', { name: '나중에 다시 보기' }))
    await userEvent.click(await screen.findByRole('button', { name: '되돌리기' }))

    await waitFor(() => expect(rowTitles()).toEqual(['쉬는 법', '걷는 법', '자는 법']))
    expect(undone(fake.requests)).toEqual([
      `DELETE /resurfacing/cards/${feed.cards[1]!.content.id}/action`,
    ])
    expect(screen.queryByText('다음에 다시 보여드릴게요')).toBeNull()
    expect(document.activeElement).toBe(row('걷는 법'))

    // 하나씩 보기로 돌아가면 되돌린 카드가 보인다. 초점은 누른 버튼에 남는다.
    await userEvent.click(button(ONE))
    expect(within(cardNow()).getByRole('heading', { name: '걷는 법' })).toBeDefined()
    expect(document.activeElement).toBe(button(LIST))
  })

  it('목록에서 한 삭제를 되돌리면 휴지통에서 복구한 다음 줄을 되돌린다', async () => {
    const feed = three()
    const fake = await setup({ feed: () => ({ status: 200, body: feed }) })
    await toList()
    const { id } = feed.cards[0]!.content

    await userEvent.click(within(row('쉬는 법')).getByRole('button', { name: '삭제하기' }))
    await userEvent.click(confirmDelete().getByRole('button', { name: '삭제하기' }))
    await userEvent.click(await screen.findByRole('button', { name: '되돌리기' }))

    await waitFor(() => expect(rowTitles()).toEqual(['쉬는 법', '걷는 법', '자는 법']))
    expect(undone(fake.requests)).toEqual([
      `POST /contents/${id}/restore`,
      `DELETE /resurfacing/cards/${id}/action`,
    ])
  })

  it('목록에서 모두 처리하면 하나씩 보기와 같은 마친 화면이 나오고, 되돌리면 목록으로 돌아온다', async () => {
    await setup({
      feed: () => ({
        status: 200,
        body: feedOf([content({ title: '쉬는 법' }), content({ title: '걷는 법' })]),
      }),
    })
    await toList()

    await userEvent.click(within(row('쉬는 법')).getByRole('button', { name: '나중에 다시 보기' }))
    await userEvent.click(within(row('걷는 법')).getByRole('button', { name: '더 보기' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '재노출 중단' }))

    expect(await screen.findByRole('heading', { name: DONE })).toBeDefined()
    expect(screen.getByText('다음에 또 골라 둘게요.')).toBeDefined()
    await waitFor(() => expect(doneCount('다시 보여드리지 않을 콘텐츠')).toBe('1개'))
    expect(doneCount('나중에 다시 볼 콘텐츠')).toBe('1개')
    expect(screen.getByRole('link', { name: '보관함 보기' })).toBeDefined()
    expect(screen.queryByRole('button', { name: '넘긴 콘텐츠 다시 보기' })).toBeNull()
    expect(screen.queryByRole('article')).toBeNull()
    // 카드가 없으면 전환 버튼도 없다.
    expect(screen.queryByRole('button', { name: ONE })).toBeNull()

    await userEvent.click(await screen.findByRole('button', { name: '되돌리기' }))

    await waitFor(() => expect(rowTitles()).toEqual(['걷는 법']))
    expect(screen.queryByRole('heading', { name: DONE })).toBeNull()
    expect(button(ONE)).toBeDefined()
  })

  it('고른 보기는 이 브라우저에 남아, 다시 들어와도 목록으로 보인다. 하나씩 보기로 돌리면 지운다', async () => {
    const feed = three()
    await setup({ feed: () => ({ status: 200, body: feed }) })
    await toList()
    expect(window.localStorage.getItem(VIEW_KEY)).toBe('list')
    cleanup()

    await setup({ feed: () => ({ status: 200, body: feed }) })
    await waitFor(() => expect(rowTitles()).toEqual(['쉬는 법', '걷는 법', '자는 법']))
    expect(screen.queryByRole('group', { name: CARD })).toBeNull()

    await userEvent.click(button(ONE))
    expect(window.localStorage.getItem(VIEW_KEY)).toBeNull()
    cleanup()

    await setup({ feed: () => ({ status: 200, body: feed }) })
    expect(within(await card()).getByRole('heading', { name: '쉬는 법' })).toBeDefined()
    expect(screen.queryByRole('article')).toBeNull()
  })

  it('목록으로 보는 브라우저에서는 불러오는 동안의 뼈대도 목록 모양이다', async () => {
    window.localStorage.setItem(VIEW_KEY, 'list')
    window.localStorage.setItem('rebomi.resurfacing.shape', 'deck')
    const fake = await setup(
      { feed: () => ({ status: 200, body: three() }) },
      { hold: (path) => path === '/resurfacing/feed' },
    )

    expect(await screen.findByTestId('resurfacing-skeleton-list')).toBeDefined()
    expect(screen.queryByTestId('resurfacing-skeleton-deck')).toBeNull()
    fake.release()
    await waitFor(() => expect(rowTitles()).toHaveLength(3))
    expect(screen.queryByTestId('resurfacing-skeleton-list')).toBeNull()
  })

  it('원문이 사라진 줄에는 원문 보기와 나중에가 없고, 삭제와 더 보기가 있다', async () => {
    await setup({
      feed: () => ({
        status: 200,
        body: feedOf([content({ title: '사라진 글', linkState: 'dead' })]),
      }),
    })
    await toList()

    const gone = within(row('사라진 글'))
    expect(gone.getByText('저장해 둔 AI 요약 · 원문은 사라졌어요')).toBeDefined()
    expect(gone.queryByRole('link')).toBeNull()
    expect(gone.queryByRole('button', { name: '나중에 다시 보기' })).toBeNull()
    expect(gone.getByRole('button', { name: '삭제하기' })).toBeDefined()
    expect(gone.getByRole('button', { name: '더 보기' })).toBeDefined()
  })

  it('키보드만으로 보기를 바꾸고 줄을 처리할 수 있다. 처리한 뒤 초점은 다음 줄로 간다', async () => {
    await setup({ feed: () => ({ status: 200, body: three() }) })
    const toggle = await screen.findByRole('button', { name: LIST })

    toggle.focus()
    await userEvent.keyboard('{Enter}')
    expect(rowTitles()).toHaveLength(3)
    // 같은 버튼이 이름만 바뀐다 — 초점이 그대로 있다.
    expect(document.activeElement).toBe(button(ONE))

    const later = within(row('쉬는 법')).getByRole('button', { name: '나중에 다시 보기' })
    for (let presses = 0; presses < 80 && document.activeElement !== later; presses += 1) {
      await userEvent.tab()
    }
    expect(document.activeElement).toBe(later)
    await userEvent.keyboard('{Enter}')

    await waitFor(() => expect(rowTitles()).toEqual(['걷는 법', '자는 법']))
    expect(document.activeElement).toBe(row('걷는 법'))

    // 더 보기 메뉴는 Esc로 닫히고 초점이 버튼으로 돌아온다.
    const more = within(row('걷는 법')).getByRole('button', { name: '더 보기' })
    more.focus()
    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('menu', { name: '더 보기' })).toBeDefined()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(more)
  })

  it('영어 화면의 문구', async () => {
    await setup(
      { feed: () => ({ status: 200, body: feedOf([content({ title: 'Rest' })]) }) },
      { locale: 'en' },
    )

    await userEvent.click(await screen.findByRole('button', { name: 'List view' }))

    expect(screen.getByRole('button', { name: 'One at a time' })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'List view' })).toBeNull()
    expect(screen.getByText('Things you saved and forgot about.')).toBeDefined()
    const rest = within(screen.getByRole('article', { name: 'Rest' }))
    expect(rest.getByText('Saved 12 days ago')).toBeDefined()
    expect(rest.getByRole('link', { name: 'Open original: Rest' }).textContent).toBe(
      'Open original',
    )
    expect(rest.getByRole('button', { name: 'See it again later' }).textContent).toBe('Later')
    expect(rest.getByRole('button', { name: 'Delete' })).toBeDefined()
    await userEvent.click(rest.getByRole('button', { name: 'More' }))
    expect(screen.getByRole('menuitem', { name: 'See details' })).toBeDefined()
    expect(screen.getByRole('menuitem', { name: 'Stop resurfacing' })).toBeDefined()
  })
})
