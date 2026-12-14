import type { Content, ResurfacingCard } from '@rebomi/api-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorBody, fakeApp, loggedIn, type FakeRequest, type FakeResponse } from '../test/fake-api'
import { stringsFor } from '../strings'
import {
  createResurfacingStore,
  isUndoable,
  noticeText,
  type ResurfacingStore,
} from './resurfacing-store'
import { sectionViewOf } from './section-view'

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
    expect(store.getState()).toMatchObject({ index: 0 })
    expect(store.getState().notice).toEqual({ kind: 'later', contentId: a.content.id })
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
    expect(store.getState().notice).toEqual({ kind: 'stopped', contentId: a.content.id })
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
    expect(store.getState().notice).toEqual({ kind: 'trashed', contentId: a.content.id })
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
    const contentId = card().content.id
    expect(
      (['later', 'stopped', 'trashed'] as const).map((kind) => noticeText({ kind, contentId }, ko)),
    ).toEqual([ko.resurfacing.msgLater, ko.resurfacing.msgStop, ko.search.trashed])
    expect(
      (['deleteFailed', 'undoFailed', 'undoRoundPassed', 'undoCardFailed'] as const).map((kind) =>
        noticeText({ kind }, ko),
      ),
    ).toEqual([
      ko.search.deleteFailed,
      ko.search.undoFailed,
      ko.resurfacing.undoRoundPassed,
      ko.resurfacing.undoCardFailed,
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

/**
 * 상태를 쥔 가짜 서버. 처리한 카드는 피드에서 빠지고, 되돌리면 회차의 제자리로 돌아온다.
 * 휴지통에 있는 콘텐츠의 카드는 되돌려 주지 않는다 (409 `RESURFACING_CARD_IN_TRASH`).
 */
function fakeServer(cards: ResurfacingCard[]) {
  const handled = new Set<string>()
  const trashed = new Set<string>()
  const server = {
    handled,
    trashed,
    /** 되돌리기(`DELETE …/action`)에 대신 줄 답. */
    undoFails: null as FakeResponse | null,
    /** 복구(`POST /contents/:id/restore`)에 대신 줄 답. */
    restoreFails: null as FakeResponse | null,
    handler(request: FakeRequest): FakeResponse {
      if (isFeed(request)) return feed(cards.filter((item) => !handled.has(item.content.id)))

      const restore = /^\/contents\/([^/]+)\/restore$/.exec(request.path)
      if (restore) {
        if (server.restoreFails) return server.restoreFails
        const item = cards.find((each) => each.content.id === restore[1])
        if (!item) return { status: 404, body: errorBody('NOT_FOUND') }
        trashed.delete(item.content.id)
        return ok(item)
      }

      const match = /^\/resurfacing\/cards\/([^/]+)\/([^/]+)$/.exec(request.path)
      const item = cards.find((each) => each.content.id === match?.[1])
      if (!match || !item) return { status: 404, body: errorBody('NOT_FOUND') }
      const { id } = item.content
      if (request.method === 'DELETE') {
        if (server.undoFails) return server.undoFails
        if (trashed.has(id)) return { status: 409, body: errorBody('RESURFACING_CARD_IN_TRASH') }
        handled.delete(id)
        return { status: 200, body: item }
      }
      if (match[2] === 'snooze' || match[2] === 'stop' || match[2] === 'trash') handled.add(id)
      if (match[2] === 'trash') trashed.add(id)
      return ok(item)
    },
  }
  return server
}

const undoPath = (item: ResurfacingCard) => `/resurfacing/cards/${item.content.id}/action`
const restorePath = (item: ResurfacingCard) => `/contents/${item.content.id}/restore`
const NO_TALLY = { opened: 0, later: 0, stopped: 0, deleted: 0 }

describe('"나중에"·"재노출 중단" 되돌리기 (Issue #208)', () => {
  it('나중에: 되돌리면 카드가 회차의 제자리로 돌아오고 화면도 그 카드로 간다', async () => {
    const [a, b, c] = [card(), card(), card()]
    const server = fakeServer([a, b, c])
    const { store, all } = await ready(server.handler)
    store.skip()
    await store.later(b)
    expect(ids(store)).toEqual([a.content.id, c.content.id])

    await store.undo()

    expect(all.at(-1)).toMatchObject({ path: undoPath(b), method: 'DELETE' })
    expect(ids(store)).toEqual([a.content.id, b.content.id, c.content.id])
    expect(store.getState()).toMatchObject({ index: 1, notice: null, tally: NO_TALLY })
    expect(server.handled.size).toBe(0)
  })

  it('재노출 중단: 되돌리면 카드가 돌아오고 중단한 수가 줄어든다', async () => {
    const [a, b] = [card(), card()]
    const server = fakeServer([a, b])
    const { store, all } = await ready(server.handler)
    await store.stop(a)
    expect(store.getState().tally.stopped).toBe(1)

    await store.undo()

    expect(all.at(-1)).toMatchObject({ path: undoPath(a), method: 'DELETE' })
    expect(ids(store)).toEqual([a.content.id, b.content.id])
    expect(store.getState()).toMatchObject({ index: 0, notice: null, tally: NO_TALLY })
  })

  it('처리한 뒤 다른 카드로 넘어갔어도 되돌린 카드로 돌아온다', async () => {
    const [a, b, c] = [card(), card(), card()]
    const { store } = await ready(fakeServer([a, b, c]).handler)
    await store.later(a)
    store.skip()
    expect(store.getState().index).toBe(1)

    await store.undo()

    expect(ids(store)).toEqual([a.content.id, b.content.id, c.content.id])
    expect(store.getState().index).toBe(0)
  })

  it('사이의 카드가 빠져 있어도 회차의 순서를 지킨다', async () => {
    const [a, b, c, d] = [card(), card(), card(), card()]
    const { store } = await ready(fakeServer([a, b, c, d]).handler)
    await store.later(c)
    await store.later(b)
    // 알림은 마지막에 처리한 b의 것이다.
    await store.undo()

    expect(ids(store)).toEqual([a.content.id, b.content.id, d.content.id])
    expect(store.getState().index).toBe(1)
    expect(store.getState().tally.later).toBe(1)
  })

  it('마친 화면이 떠 있었으면 카드로 돌아오고 개수가 줄어든다', async () => {
    const [a, b] = [card(), card()]
    const { store } = await ready(fakeServer([a, b]).handler)
    await store.later(a)
    await store.stop(b)
    // 남은 카드가 없다 — 마친 화면이다.
    expect(store.getState()).toMatchObject({ cards: [], index: 0 })
    expect(store.getState().tally).toMatchObject({ later: 1, stopped: 1 })

    await store.undo()

    expect(ids(store)).toEqual([b.content.id])
    expect(store.getState().index).toBe(0)
    expect(store.getState().tally).toMatchObject({ later: 1, stopped: 0 })
  })

  it('넘긴 카드만 남은 마친 화면에서도 되돌린 카드로 간다', async () => {
    const [a, b] = [card(), card()]
    const { store } = await ready(fakeServer([a, b]).handler)
    store.skip()
    await store.later(b)
    // 넘긴 a만 남았고 끝까지 봤다.
    expect(store.getState()).toMatchObject({ index: 1 })
    expect(ids(store)).toEqual([a.content.id])

    await store.undo()

    expect(ids(store)).toEqual([a.content.id, b.content.id])
    expect(store.getState().index).toBe(1)
  })

  it('두 번 눌러도 한 번만 되돌린다. 알림이 사라진 뒤에는 되돌리지 않는다', async () => {
    const [a, b] = [card(), card()]
    const { store, all } = await ready(fakeServer([a, b]).handler)
    await store.later(a)

    await Promise.all([store.undo(), store.undo()])
    expect(all.filter((request) => request.method === 'DELETE')).toHaveLength(1)
    expect(store.getState().tally.later).toBe(0)

    await store.later(b)
    store.dismissNotice()
    const sent = all.length
    await store.undo()
    expect(all).toHaveLength(sent)
    expect(ids(store)).toEqual([a.content.id])
  })

  it('지나간 회차의 카드면 그 이유를 알리고 카드는 처리된 채로 둔다', async () => {
    const [a, b] = [card(), card()]
    const server = fakeServer([a, b])
    const { store, all } = await ready(server.handler)
    await store.later(a)

    server.undoFails = { status: 409, body: errorBody('RESURFACING_ROUND_PASSED') }
    await store.undo()

    expect(store.getState().notice).toEqual({ kind: 'undoRoundPassed' })
    expect(ids(store)).toEqual([b.content.id])
    expect(store.getState().tally.later).toBe(1)

    // 실패 알림에는 다시 시도가 없다.
    const sent = all.length
    await store.undo()
    expect(all).toHaveLength(sent)
  })

  it.each<[string, FakeResponse]>([
    ['서버에 닿지 못함', 'offline'],
    ['서버 오류', { status: 500, body: errorBody('INTERNAL') }],
    ['카드가 없음', { status: 404, body: errorBody('NOT_FOUND') }],
  ])('그 밖의 실패(%s)는 되돌리지 못했다고 알리고 카드는 처리된 채로 둔다', async (_, response) => {
    const [a, b] = [card(), card()]
    const server = fakeServer([a, b])
    const { store } = await ready(server.handler)
    await store.stop(a)

    server.undoFails = response
    await store.undo()

    expect(store.getState().notice).toEqual({ kind: 'undoFailed' })
    expect(ids(store)).toEqual([b.content.id])
    expect(store.getState().tally.stopped).toBe(1)
  })

  it('앱을 다시 열어도 되돌린 카드가 피드에 있다', async () => {
    const [a, b, c] = [card(), card(), card()]
    const server = fakeServer([a, b, c])
    const first = await ready(server.handler)
    await first.store.later(b)
    await first.store.undo()

    // 같은 서버에서 피드를 처음부터 다시 받는다.
    const again = await ready(server.handler)

    expect(ids(again.store)).toEqual([a.content.id, b.content.id, c.content.id])
  })

  it('되돌리지 않았으면 다시 열었을 때 그 카드는 없다', async () => {
    const [a, b] = [card(), card()]
    const server = fakeServer([a, b])
    const first = await ready(server.handler)
    await first.store.later(a)

    const again = await ready(server.handler)

    expect(ids(again.store)).toEqual([b.content.id])
  })

  it('같은 회차를 다시 받은 뒤에도 되돌린 카드는 제자리로 간다', async () => {
    const [a, b, c] = [card(), card(), card()]
    const { store } = await ready(fakeServer([a, b, c]).handler)
    await store.later(b)
    await store.refresh()
    expect(ids(store)).toEqual([a.content.id, c.content.id])

    await store.undo()

    expect(ids(store)).toEqual([a.content.id, b.content.id, c.content.id])
    expect(store.getState().index).toBe(1)
  })
})

describe('삭제 되돌리기', () => {
  it('콘텐츠를 휴지통에서 되살린 다음에 카드를 되돌린다 — 카드가 제자리로 돌아온다', async () => {
    const [a, b] = [card(), card()]
    const server = fakeServer([a, b])
    const { store, all, restores } = await ready(server.handler)
    store.skip()
    await store.trash(b)
    const sent = all.length

    await store.undo()

    expect(all.slice(sent).map(({ method, path }) => ({ method, path }))).toEqual([
      { method: 'POST', path: restorePath(b) },
      { method: 'DELETE', path: undoPath(b) },
    ])
    expect(ids(store)).toEqual([a.content.id, b.content.id])
    // "최근 저장에서 볼 수 있어요" 같은 알림은 없다 — 카드가 돌아왔다.
    expect(store.getState()).toMatchObject({ index: 1, notice: null, tally: NO_TALLY })
    expect(restores.count).toBe(1)
    expect(server.trashed.size).toBe(0)

    await store.undo()
    expect(all).toHaveLength(sent + 2)
  })

  it('마친 화면에서 되돌려도 카드로 돌아오고, 다시 열어도 피드에 있다', async () => {
    const a = card()
    const server = fakeServer([a])
    const { store } = await ready(server.handler)
    await store.trash(a)
    expect(store.getState().cards).toEqual([])

    await store.undo()
    expect(ids(store)).toEqual([a.content.id])
    expect(store.getState().index).toBe(0)

    const again = await ready(server.handler)
    expect(ids(again.store)).toEqual([a.content.id])
  })

  it('되살렸지만 카드를 되돌리지 못하면 콘텐츠는 되살린 채로 두고 그렇게 알린다', async () => {
    const [a, b] = [card(), card()]
    const server = fakeServer([a, b])
    const { store, all, restores } = await ready(server.handler)
    await store.trash(a)

    // 지나간 회차여도 이때는 가리지 않는다.
    server.undoFails = { status: 409, body: errorBody('RESURFACING_ROUND_PASSED') }
    await store.undo()

    expect(store.getState().notice).toEqual({ kind: 'undoCardFailed' })
    expect(ids(store)).toEqual([b.content.id])
    expect(server.trashed.size).toBe(0)
    expect(restores.count).toBe(1)
    // 삭제한 것으로 세지 않는다.
    expect(store.getState().tally.deleted).toBe(0)

    const sent = all.length
    await store.undo()
    expect(all).toHaveLength(sent)
  })

  it('되살리지 못하면 카드 되돌리기는 부르지 않고 실패를 알린다. 다시 시도는 없다', async () => {
    const [a, b] = [card(), card()]
    const server = fakeServer([a, b])
    const { store, all, restores } = await ready(server.handler)
    await store.trash(a)

    server.restoreFails = 'offline'
    await store.undo()

    expect(store.getState().notice).toEqual({ kind: 'undoFailed' })
    expect(all.filter((request) => request.method === 'DELETE')).toHaveLength(0)
    expect(ids(store)).toEqual([b.content.id])
    expect(store.getState().tally.deleted).toBe(1)
    expect(restores.count).toBe(0)
    expect(server.trashed.has(a.content.id)).toBe(true)

    const sent = all.length
    await store.undo()
    expect(all).toHaveLength(sent)
  })
})

describe('되돌리기의 문구 — 디자인(공용 kit)·웹과 같다', () => {
  const ko = stringsFor('ko')
  const en = stringsFor('en')
  const contentId = card().content.id
  const both = (notice: Parameters<typeof noticeText>[0]) => [
    noticeText(notice, ko),
    noticeText(notice, en),
  ]

  it('되돌릴 수 있는 알림은 셋이고, 실패 알림에는 "되돌리기"가 붙지 않는다', () => {
    expect(
      (['later', 'stopped', 'trashed'] as const).map((kind) => isUndoable({ kind, contentId })),
    ).toEqual([true, true, true])
    expect(
      (
        [
          'actionFailed',
          'refused',
          'deleteFailed',
          'undoFailed',
          'undoRoundPassed',
          'undoCardFailed',
        ] as const
      ).map((kind) => isUndoable({ kind })),
    ).toEqual([false, false, false, false, false, false])
  })

  it('한국어와 영어', () => {
    expect([ko.search.undo, en.search.undo]).toEqual(['되돌리기', 'Undo'])
    expect(both({ kind: 'later', contentId })).toEqual([
      '다음에 다시 보여드릴게요',
      'We’ll show it again later',
    ])
    expect(both({ kind: 'stopped', contentId })).toEqual([
      '홈에 다시 보여드리지 않을게요',
      'We won’t show it on home again',
    ])
    expect(both({ kind: 'trashed', contentId })).toEqual(['휴지통으로 옮겼어요', 'Moved to trash'])
    expect(both({ kind: 'undoFailed' })).toEqual([
      '되돌리지 못했어요. 다시 시도해 주세요.',
      'We couldn’t undo that. Please try again.',
    ])
    expect(both({ kind: 'undoRoundPassed' })).toEqual([
      '지난 재발견의 카드라서 되돌릴 수 없어요.',
      'That card is from an earlier set of finds, so we can’t bring it back.',
    ])
    expect(both({ kind: 'undoCardFailed' })).toEqual([
      '휴지통에서 되살렸지만 카드는 되돌리지 못했어요.',
      'Restored from the trash, but we couldn’t bring the card back.',
    ])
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

describe('목록 보기에서의 처리 (RES-10, Issue #210)', () => {
  /** 화면이 그 보기에서 보이는 것. */
  const shows = (store: ResurfacingStore, view: 'deck' | 'list') =>
    sectionViewOf(store.getState(), view)
  const top = (store: ResurfacingStore) =>
    store.getState().cards[store.getState().index]?.content.id

  it('목록은 이번 회차의 남은 카드를 — 넘긴 것도 — 회차의 순서대로 모두 보인다', async () => {
    const [a, b, c] = [card(), card(), card()]
    const { store } = await ready(fakeServer([a, b, c]).handler)
    store.skip()
    store.skip()
    store.skip()

    // 하나씩 보기로는 끝까지 넘긴 마친 화면이지만 목록에는 셋이 다 있다.
    expect(shows(store, 'deck').body).toBe('done')
    expect(shows(store, 'list')).toMatchObject({ body: 'list', toggleTo: 'deck' })
    expect(ids(store)).toEqual([a.content.id, b.content.id, c.content.id])
  })

  it('목록에서 한 처리는 하나씩 보기로 돌아가도 그대로다 — 같은 상태·같은 알림·같은 개수', async () => {
    const [a, b, c, d] = [card(), card(), card(), card()]
    const server = fakeServer([a, b, c, d])
    const { store, all, trashedIds } = await ready(server.handler)

    // 목록에서는 맨 위가 아닌 줄도 처리한다.
    await store.later(c)
    expect(store.getState().notice).toEqual({ kind: 'later', contentId: c.content.id })
    await store.stop(d)
    expect(store.getState().notice).toEqual({ kind: 'stopped', contentId: d.content.id })
    await store.trash(b)
    expect(store.getState().notice).toEqual({ kind: 'trashed', contentId: b.content.id })
    store.open(a)

    await vi.waitFor(() =>
      expect(actions(all).map(({ path }) => path)).toEqual([
        actionPath(c, 'snooze'),
        actionPath(d, 'stop'),
        actionPath(b, 'trash'),
        actionPath(a, 'open'),
      ]),
    )
    expect(trashedIds).toEqual([b.content.id])
    // 하나씩 보기로 돌아가면 남은 카드 하나가 맨 위에 있고, 열어 본 표시도 남아 있다.
    expect(shows(store, 'deck')).toMatchObject({ body: 'deck', position: true })
    expect(ids(store)).toEqual([a.content.id])
    expect(store.getState().opened.has(a.content.id)).toBe(true)
    expect(store.getState().tally).toEqual({ opened: 1, later: 1, stopped: 1, deleted: 1 })
  })

  it('보던 카드보다 앞의 줄을 처리하면 자리를 하나 당긴다 — 돌아가도 보던 카드가 맨 위다', async () => {
    const [a, b, c, d] = [card(), card(), card(), card()]
    const { store } = await ready(fakeServer([a, b, c, d]).handler)
    store.skip()
    store.skip()
    expect(top(store)).toBe(c.content.id)

    await store.later(a)
    expect(store.getState().index).toBe(1)
    expect(top(store)).toBe(c.content.id)

    // 뒤의 줄을 처리하면 자리는 그대로다.
    await store.stop(d)
    expect(store.getState().index).toBe(1)
    expect(top(store)).toBe(c.content.id)

    // 보던 카드 자신을 처리하면 다음 카드가 그 자리에 온다 — 없으면 끝이다.
    await store.later(c)
    expect(store.getState().index).toBe(1)
    expect(ids(store)).toEqual([b.content.id])
    expect(shows(store, 'deck').body).toBe('done')
    expect(shows(store, 'list').body).toBe('list')
  })

  it('앞의 줄을 처리하지 못해 카드가 돌아오면 당겼던 자리를 다시 민다', async () => {
    const [a, b, c] = [card(), card(), card()]
    const { store } = await ready((request) => (isFeed(request) ? feed([a, b, c]) : 'offline'))
    store.skip()
    store.skip()

    await store.later(a)

    expect(ids(store)).toEqual([a.content.id, b.content.id, c.content.id])
    expect(store.getState()).toMatchObject({ index: 2, notice: { kind: 'actionFailed' } })
    expect(top(store)).toBe(c.content.id)
  })

  it('끝까지 넘긴 뒤 목록에서 앞의 줄을 처리해도 하나씩 보기는 마친 화면 그대로다', async () => {
    const [a, b] = [card(), card()]
    const { store } = await ready(fakeServer([a, b]).handler)
    store.skip()
    store.skip()

    await store.later(a)

    expect(store.getState()).toMatchObject({ index: 1 })
    expect(shows(store, 'deck')).toMatchObject({ body: 'done', toggleTo: 'list' })
  })

  it('목록에서 한 처리를 되돌리면 줄이 회차의 제자리로 돌아오고 개수가 줄어든다', async () => {
    const [a, b, c] = [card(), card(), card()]
    const server = fakeServer([a, b, c])
    const { store, all } = await ready(server.handler)
    store.skip()
    store.skip()
    await store.later(a)

    await store.undo()

    expect(all.at(-1)).toMatchObject({ path: undoPath(a), method: 'DELETE' })
    expect(ids(store)).toEqual([a.content.id, b.content.id, c.content.id])
    // 되돌린 카드가 맨 위에 온다 (#208과 같다).
    expect(store.getState()).toMatchObject({ index: 0, notice: null, tally: NO_TALLY })
    expect(shows(store, 'list').body).toBe('list')
  })

  it('목록에서 삭제를 되돌리면 콘텐츠를 되살린 다음 줄이 돌아온다', async () => {
    const [a, b] = [card(), card()]
    const server = fakeServer([a, b])
    const { store, all, restores } = await ready(server.handler)
    await store.trash(b)
    const sent = all.length

    await store.undo()

    expect(all.slice(sent).map(({ method, path }) => ({ method, path }))).toEqual([
      { method: 'POST', path: restorePath(b) },
      { method: 'DELETE', path: undoPath(b) },
    ])
    expect(ids(store)).toEqual([a.content.id, b.content.id])
    expect(store.getState().tally).toEqual(NO_TALLY)
    expect(restores.count).toBe(1)
  })

  it('목록에서 모두 처리하면 하나씩 보기와 같은 마친 화면이고, 되돌리면 목록으로 돌아온다', async () => {
    const [a, b] = [card(), card()]
    const { store } = await ready(fakeServer([a, b]).handler)
    await store.later(a)
    await store.stop(b)

    expect(shows(store, 'list')).toMatchObject({ body: 'done', toggleTo: null })
    expect(shows(store, 'deck')).toMatchObject({ body: 'done', toggleTo: null })
    expect(store.getState().tally).toEqual({ ...NO_TALLY, later: 1, stopped: 1 })

    await store.undo()

    expect(shows(store, 'list')).toMatchObject({ body: 'list', toggleTo: 'deck' })
    expect(ids(store)).toEqual([b.content.id])
    expect(store.getState().tally).toEqual({ ...NO_TALLY, later: 1 })
  })

  it('다른 화면에서 지운 콘텐츠가 보던 카드보다 앞에 있었으면 자리를 당긴다', async () => {
    const [a, b, c] = [card(), card(), card()]
    const { store } = await ready(fakeServer([a, b, c]).handler)
    store.skip()
    store.skip()

    store.forget(a.content.id)

    expect(top(store)).toBe(c.content.id)
  })
})
