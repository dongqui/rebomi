import type { Content, ResurfacingCard } from '@rebomi/api-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorBody, fakeApp, loggedIn, type FakeRequest, type FakeResponse } from '../test/fake-api'
import { stringsFor } from '../strings'
import { createResurfacingStore, noticeText, type ResurfacingStore } from './resurfacing-store'

afterEach(() => {
  vi.unstubAllGlobals()
})

let serial = 0
function card(patch: Partial<Content> = {}): ResurfacingCard {
  serial += 1
  return {
    content: {
      id: `9d2f3f0e-4a3e-4c58-9a0b-${String(serial).padStart(12, '0')}`,
      url: `https://example.com/${serial}`,
      title: `다시 볼 글 ${serial}`,
      description: null,
      domain: 'example.com',
      imageUrl: null,
      savedAt: '2026-11-01T09:00:00.000Z',
      source: 'web',
      archiveState: 'saved',
      linkState: 'ok',
      extractionLevel: 'full',
      summaryStatus: 'done',
      summary: '요약',
      summaryPoints: [],
      metadataStatus: 'done',
      resurfacingIncluded: true,
      note: null,
      ...patch,
    },
    openedAt: null,
  }
}

const ROUND = {
  id: '11111111-1111-4111-8111-111111111111',
  date: '2026-12-03',
  createdAt: '2026-12-02T23:00:00.000Z',
  total: 3,
}
const NEXT_ROUND = { ...ROUND, id: '22222222-2222-4222-8222-222222222222', date: '2026-12-04' }

const feed = (cards: ResurfacingCard[], round: typeof ROUND | null = ROUND): FakeResponse => ({
  status: 200,
  body: { round, cards },
})

const ok = (item: ResurfacingCard): FakeResponse => ({ status: 200, body: item.content })

async function setup(handler: (request: FakeRequest) => FakeResponse): Promise<{
  store: ResurfacingStore
  all: FakeRequest[]
  trashedIds: string[]
  restores: { count: number }
}> {
  const app = fakeApp((request) => (request.path === '/auth/login' ? loggedIn : handler(request)))
  await app.session.signIn('google', 'provider-id-token')
  const trashedIds: string[] = []
  const restores = { count: 0 }
  const store = createResurfacingStore({
    client: app.api,
    onTrashed: (id) => trashedIds.push(id),
    onRestored: () => {
      restores.count += 1
    },
  })
  return { store, all: app.requests, trashedIds, restores }
}

const isFeed = (request: FakeRequest) => request.path === '/resurfacing/feed'
const actionPath = (item: ResurfacingCard, action: string) =>
  `/resurfacing/cards/${item.content.id}/${action}`
const actions = (all: FakeRequest[]) =>
  all.filter((request) => request.path.startsWith('/resurfacing/cards/'))

const settled = (store: ResurfacingStore) =>
  vi.waitFor(() => {
    if (store.getState().load.kind === 'loading') throw new Error('아직 받는 중')
  })

async function ready(handler: (request: FakeRequest) => FakeResponse) {
  const context = await setup(handler)
  context.store.start()
  await settled(context.store)
  return context
}

const ids = (store: ResurfacingStore) => store.getState().cards.map((item) => item.content.id)

describe('피드 받기', () => {
  it('받기 전에는 불러오는 중이고, 받으면 회차와 카드가 회차의 순서대로 있다', async () => {
    const cards = [card(), card()]
    const { store, all } = await setup(() => feed(cards))
    expect(store.getState().load).toEqual({ kind: 'loading' })

    store.start()
    store.start()
    await settled(store)

    expect(store.getState()).toMatchObject({
      load: { kind: 'ready' },
      round: ROUND,
      cards,
      index: 0,
    })
    expect(all.filter(isFeed)).toEqual([
      expect.objectContaining({ method: 'GET', authorization: 'Bearer access-1' }),
    ])
  })

  it('회차가 만들어진 적이 없으면 회차가 없다 — 실패와 구분된다', async () => {
    const { store } = await ready(() => feed([], null))

    expect(store.getState()).toMatchObject({ load: { kind: 'ready' }, round: null, cards: [] })
  })

  it('회차가 있고 카드가 없으면 모두 처리한 것이다', async () => {
    const { store } = await ready(() => feed([]))

    expect(store.getState()).toMatchObject({ load: { kind: 'ready' }, round: ROUND, cards: [] })
  })

  it('받지 못하면 회차 없음이 아니라 실패이고, 다시 시도하면 받는다', async () => {
    let online = false
    const cards = [card()]
    const { store } = await ready(() => (online ? feed(cards) : 'offline'))
    expect(store.getState().load).toEqual({ kind: 'failed', reason: 'unreachable' })

    online = true
    store.retry()
    expect(store.getState().load).toEqual({ kind: 'loading' })
    await settled(store)

    expect(store.getState()).toMatchObject({ load: { kind: 'ready' }, cards })
  })

  it('서버가 오류를 내면 그 밖의 실패다', async () => {
    const { store } = await ready(() => ({ status: 500, body: errorBody('INTERNAL') }))

    expect(store.getState().load).toEqual({ kind: 'failed', reason: 'failed' })
  })
})

describe('넘기기', () => {
  it('넘기면 다음 카드로 가고 서버에는 알리지 않는다. 끝을 넘지 않는다', async () => {
    const { store, all } = await ready(() => feed([card(), card()]))

    store.skip()
    expect(store.getState().index).toBe(1)
    store.skip()
    store.skip()
    expect(store.getState().index).toBe(2)
    expect(store.getState().cards).toHaveLength(2)
    expect(actions(all)).toHaveLength(0)
  })

  it('이전으로 돌아가고, 처음보다 앞으로는 가지 않는다. 처음부터 다시 볼 수 있다', async () => {
    const { store } = await ready(() => feed([card(), card()]))
    store.skip()
    store.skip()

    store.back()
    expect(store.getState().index).toBe(1)
    store.restart()
    expect(store.getState().index).toBe(0)
    store.back()
    expect(store.getState().index).toBe(0)
  })
})

describe('원문 열기와 자세히 보기', () => {
  it('원문을 열면 기록하고 카드는 남는다. 같은 카드를 또 열어도 한 번만 센다', async () => {
    const a = card()
    const { store, all } = await ready((request) => (isFeed(request) ? feed([a]) : ok(a)))

    store.open(a)
    store.open(a)
    await vi.waitFor(() => expect(actions(all)).toHaveLength(2))

    expect(actions(all)[0]).toMatchObject({ path: actionPath(a, 'open'), method: 'POST' })
    expect(store.getState().cards).toEqual([a])
    expect(store.getState().tally.opened).toBe(1)
    expect(store.getState().opened.has(a.content.id)).toBe(true)
  })

  it('자세히 보기를 열면 기록한다', async () => {
    const a = card()
    const { store, all } = await ready((request) => (isFeed(request) ? feed([a]) : ok(a)))

    store.view(a)
    await vi.waitFor(() => expect(actions(all)).toHaveLength(1))

    expect(actions(all)[0]).toMatchObject({ path: actionPath(a, 'view') })
    expect(store.getState().tally).toEqual({ opened: 0, later: 0, stopped: 0, deleted: 0 })
  })

  it('기록하지 못해도 조용하다', async () => {
    const a = card()
    const { store } = await ready((request) => (isFeed(request) ? feed([a]) : 'offline'))

    store.open(a)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(store.getState().notice).toBeNull()
    expect(store.getState().cards).toEqual([a])
  })
})

describe('카드 처리', () => {
  it('나중에 다시 보기: 카드가 빠지고 다음 카드가 그 자리에 온다', async () => {
    const a = card()
    const b = card()
    const { store, all } = await ready((request) => (isFeed(request) ? feed([a, b]) : ok(a)))

    await store.later(a)

    expect(ids(store)).toEqual([b.content.id])
    expect(store.getState()).toMatchObject({ index: 0, notice: { kind: 'later' } })
    expect(store.getState().tally.later).toBe(1)
    expect(actions(all)).toEqual([
      expect.objectContaining({ path: actionPath(a, 'snooze'), method: 'POST' }),
    ])
  })

  it('재노출 중단: 카드가 빠지고 그렇게 알린다', async () => {
    const a = card()
    const { store, all } = await ready((request) => (isFeed(request) ? feed([a]) : ok(a)))

    await store.stop(a)

    expect(ids(store)).toEqual([])
    expect(store.getState().notice).toEqual({ kind: 'stopped' })
    expect(store.getState().tally.stopped).toBe(1)
    expect(actions(all)[0]).toMatchObject({ path: actionPath(a, 'stop') })
  })

  it('삭제하기: 카드가 빠지고 다른 목록에도 알린다', async () => {
    const a = card()
    const b = card()
    const { store, all, trashedIds } = await ready((request) =>
      isFeed(request) ? feed([a, b]) : ok(a),
    )

    await store.trash(a)

    expect(ids(store)).toEqual([b.content.id])
    expect(store.getState().notice).toEqual({ kind: 'trashed' })
    expect(store.getState().tally.deleted).toBe(1)
    expect(trashedIds).toEqual([a.content.id])
    expect(actions(all)[0]).toMatchObject({ path: actionPath(a, 'trash') })
  })

  it('마지막 카드를 처리하면 끝까지 본 것이 된다', async () => {
    const a = card()
    const b = card()
    const { store } = await ready((request) => (isFeed(request) ? feed([a, b]) : ok(b)))
    store.skip()

    await store.later(b)

    expect(store.getState()).toMatchObject({ index: 1 })
    expect(ids(store)).toEqual([a.content.id])
  })

  it('서버가 받지 못하면 카드가 제자리로 돌아오고 실패를 알린다', async () => {
    const a = card()
    const b = card()
    const c = card()
    const { store, trashedIds } = await ready((request) =>
      isFeed(request) ? feed([a, b, c]) : 'offline',
    )

    await store.later(b)
    expect(ids(store)).toEqual([a.content.id, b.content.id, c.content.id])
    expect(store.getState().notice).toEqual({ kind: 'actionFailed' })
    expect(store.getState().tally.later).toBe(0)

    await store.trash(b)
    expect(ids(store)).toEqual([a.content.id, b.content.id, c.content.id])
    expect(store.getState().notice).toEqual({ kind: 'deleteFailed' })
    expect(trashedIds).toEqual([])

    store.dismissNotice()
    expect(store.getState().notice).toBeNull()
  })

  it('읽기 전용 계정이라 거부되면(403 PAID_PLAN_REQUIRED) 카드가 돌아오고 이유를 알린다', async () => {
    const ko = stringsFor('ko')
    const en = stringsFor('en')
    const a = card()
    const b = card()
    const { store } = await ready((request) =>
      isFeed(request) ? feed([a, b]) : { status: 403, body: errorBody('PAID_PLAN_REQUIRED') },
    )

    await store.later(a)
    expect(ids(store)).toEqual([a.content.id, b.content.id])
    expect(store.getState().notice).toEqual({ kind: 'refused' })
    expect(store.getState().tally.later).toBe(0)

    await store.stop(b)
    expect(ids(store)).toEqual([a.content.id, b.content.id])
    expect(store.getState().notice).toEqual({ kind: 'refused' })

    // "다시 시도해 주세요" 대신 이유다.
    expect(noticeText({ kind: 'refused' }, ko)).toBe('체험이나 구독이 끝나서 바꿀 수 없어요.')
    expect(noticeText({ kind: 'refused' }, en)).toBe(
      'Your trial or subscription has ended, so you can’t change this.',
    )
    expect(noticeText({ kind: 'actionFailed' }, ko)).toBe('처리하지 못했어요. 다시 시도해 주세요.')
  })

  it('알림마다 보이는 말', () => {
    const ko = stringsFor('ko')
    expect(
      (['later', 'stopped', 'trashed', 'restored', 'deleteFailed', 'undoFailed'] as const).map(
        (kind) => noticeText({ kind }, ko),
      ),
    ).toEqual([
      ko.resurfacing.msgLater,
      ko.resurfacing.msgStop,
      ko.search.trashed,
      ko.resurfacing.restored,
      ko.search.deleteFailed,
      ko.search.undoFailed,
    ])
  })

  it('이미 빠진 카드를 또 처리해도 아무것도 보내지 않는다', async () => {
    const a = card()
    const { store, all } = await ready((request) => (isFeed(request) ? feed([a]) : ok(a)))
    await store.later(a)

    await store.later(a)

    expect(actions(all)).toHaveLength(1)
  })
})

describe('삭제 되돌리기', () => {
  const restorePath = (item: ResurfacingCard) => `/contents/${item.content.id}/restore`

  it('되살리면 콘텐츠는 돌아오지만 카드는 돌아오지 않고, 그렇게 알린다', async () => {
    const a = card()
    const { store, all, restores } = await ready((request) => (isFeed(request) ? feed([a]) : ok(a)))
    await store.trash(a)

    await store.undo()

    expect(all.at(-1)).toMatchObject({ path: restorePath(a), method: 'POST' })
    expect(ids(store)).toEqual([])
    expect(store.getState().notice).toEqual({ kind: 'restored' })
    expect(restores.count).toBe(1)

    const sent = all.length
    await store.undo()
    expect(all).toHaveLength(sent)
  })

  it('되살리지 못하면 실패를 알리고 다시 되돌릴 수 있다', async () => {
    const a = card()
    let online = true
    const { store, restores } = await ready((request) => {
      if (isFeed(request)) return feed([a])
      if (request.path.endsWith('/restore')) return online ? ok(a) : 'offline'
      return ok(a)
    })
    await store.trash(a)

    online = false
    await store.undo()
    expect(store.getState().notice).toEqual({ kind: 'undoFailed' })
    expect(restores.count).toBe(0)

    online = true
    await store.undo()
    expect(store.getState().notice).toEqual({ kind: 'restored' })
  })
})

describe('다시 받기', () => {
  it('같은 회차면 어디까지 넘겼는지와 이번에 한 일을 지킨다', async () => {
    const a = card()
    const b = card()
    const c = card()
    let cards = [a, b, c]
    const { store } = await ready((request) => (isFeed(request) ? feed(cards) : ok(a)))
    store.skip()
    store.open(b)

    cards = [a, b]
    await store.refresh()

    expect(store.getState()).toMatchObject({ index: 1, cards: [a, b] })
    expect(store.getState().tally.opened).toBe(1)
  })

  it('새 회차가 생겼으면 처음부터 보이고 이번에 한 일을 새로 센다', async () => {
    const a = card()
    const b = card()
    let next = false
    const { store } = await ready((request) => {
      if (!isFeed(request)) return ok(a)
      return next ? feed([b], NEXT_ROUND) : feed([a, card()])
    })
    store.skip()
    store.open(a)

    next = true
    await store.refresh()

    expect(store.getState()).toMatchObject({ round: NEXT_ROUND, cards: [b], index: 0 })
    expect(store.getState().tally.opened).toBe(0)
    expect(store.getState().opened.size).toBe(0)
  })

  it('다시 받지 못해도 보던 것은 그대로다', async () => {
    const cards = [card()]
    let online = true
    const { store } = await ready(() => (online ? feed(cards) : 'offline'))

    online = false
    await store.refresh()

    expect(store.getState()).toMatchObject({ load: { kind: 'ready' }, cards })
  })

  it('처음에 받지 못했으면 다시 받기가 처음 받기다', async () => {
    let online = false
    const cards = [card()]
    const { store } = await ready(() => (online ? feed(cards) : 'offline'))

    online = true
    await store.refresh()

    expect(store.getState()).toMatchObject({ load: { kind: 'ready' }, cards })
  })
})

describe('다른 화면에서 지운 콘텐츠', () => {
  it('그 카드가 빠지고 서버에는 묻지 않는다', async () => {
    const a = card()
    const b = card()
    const { store, all } = await ready(() => feed([a, b]))
    const sent = all.length

    store.forget(a.content.id)
    store.forget('9d2f3f0e-4a3e-4c58-9a0b-999999999999')

    expect(ids(store)).toEqual([b.content.id])
    expect(all).toHaveLength(sent)
  })
})
