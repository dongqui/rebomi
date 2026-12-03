import type { Content } from '@rebomi/api-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorBody, fakeApp, loggedIn, type FakeRequest, type FakeResponse } from '../test/fake-api'
import { createRecentStore, type RecentStore } from './recent-store'

afterEach(() => {
  vi.unstubAllGlobals()
})

let serial = 0
function content(patch: Partial<Content> = {}): Content {
  serial += 1
  const id = `5d2f3f0e-4a3e-4c58-9a0b-${String(serial).padStart(12, '0')}`
  return {
    id,
    url: `https://example.com/${serial}`,
    title: `글 ${serial}`,
    description: null,
    domain: 'example.com',
    imageUrl: null,
    savedAt: '2026-12-01T09:00:00.000Z',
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
  }
}

const page = (items: Content[], nextCursor: string | null = null): FakeResponse => ({
  status: 200,
  body: { items, nextCursor },
})

/** 로그인한 앱과 그 위의 목록. `handler` 는 콘텐츠 경로의 응답만 정한다. */
async function setup(handler: (request: FakeRequest) => FakeResponse): Promise<{
  store: RecentStore
  /** 앱이 보낸 요청 전부 (로그인 포함). 보낼 때마다 늘어난다. */
  all: FakeRequest[]
}> {
  const app = fakeApp((request) => (request.path === '/auth/login' ? loggedIn : handler(request)))
  await app.session.signIn('google', 'provider-id-token')
  const store = createRecentStore({ client: app.api })
  return { store, all: app.requests }
}

/** 콘텐츠 경로로 간 요청만. */
const contentRequests = (all: FakeRequest[]) =>
  all.filter((request) => request.path.startsWith('/contents'))

/** 진행 중인 요청이 끝날 때까지 기다린다. */
const settled = (store: RecentStore) =>
  vi.waitFor(() => {
    const state = store.getState()
    if (state.load.kind === 'loading' || state.loadingMore || state.refreshing) {
      throw new Error('아직 받는 중')
    }
  })

const titles = (store: RecentStore) => store.getState().items.map((item) => item.title)

describe('첫 쪽', () => {
  it('받기 전에는 불러오는 중이고, 받으면 저장한 콘텐츠가 서버가 준 순서대로 있다', async () => {
    const items = [content(), content()]
    const { store, all } = await setup(() => page(items))
    expect(store.getState().load).toEqual({ kind: 'loading' })

    store.start()
    await settled(store)

    expect(store.getState()).toMatchObject({ load: { kind: 'ready' }, items, hasMore: false })
    expect(contentRequests(all)).toEqual([
      expect.objectContaining({
        path: '/contents',
        method: 'GET',
        authorization: 'Bearer access-1',
      }),
    ])
  })

  it('start()를 여러 번 불러도 한 번만 받는다', async () => {
    const { store, all } = await setup(() => page([]))

    store.start()
    store.start()
    await settled(store)

    expect(contentRequests(all)).toHaveLength(1)
  })

  it('저장한 것이 없으면 준비됨이고 목록이 비어 있다 — 실패와 구분된다', async () => {
    const { store } = await setup(() => page([]))

    store.start()
    await settled(store)

    expect(store.getState()).toMatchObject({ load: { kind: 'ready' }, items: [] })
  })

  it('서버에 닿지 못하면 빈 목록이 아니라 실패이고, 다시 시도하면 받는다', async () => {
    let online = false
    const items = [content()]
    const { store } = await setup(() => (online ? page(items) : 'offline'))

    store.start()
    await settled(store)
    expect(store.getState().load).toEqual({ kind: 'failed', reason: 'unreachable' })

    online = true
    store.retry()
    expect(store.getState().load).toEqual({ kind: 'loading' })
    await settled(store)

    expect(store.getState()).toMatchObject({ load: { kind: 'ready' }, items })
  })

  it('서버가 오류를 내면 그 밖의 실패다', async () => {
    const { store } = await setup(() => ({ status: 500, body: errorBody('INTERNAL') }))

    store.start()
    await settled(store)

    expect(store.getState().load).toEqual({ kind: 'failed', reason: 'failed' })
  })
})

describe('다음 쪽 이어 받기', () => {
  it('커서를 넘겨 다음 쪽을 받아 뒤에 붙이고, 끝나면 더 받지 않는다', async () => {
    const first = [content(), content()]
    const second = [content()]
    const { store, all } = await setup((request) =>
      request.query.cursor === 'c1' ? page(second) : page(first, 'c1'),
    )
    store.start()
    await settled(store)
    expect(store.getState().hasMore).toBe(true)

    await store.loadMore()

    expect(store.getState()).toMatchObject({ items: [...first, ...second], hasMore: false })
    expect(contentRequests(all)[1]?.query).toEqual({ cursor: 'c1' })

    await store.loadMore()
    expect(contentRequests(all)).toHaveLength(2)
  })

  it('받는 중에 또 부르면 한 번만 받는다', async () => {
    const { store, all } = await setup((request) =>
      request.query.cursor ? page([content()]) : page([content()], 'c1'),
    )
    store.start()
    await settled(store)

    await Promise.all([store.loadMore(), store.loadMore()])

    expect(contentRequests(all)).toHaveLength(2)
  })

  it('다음 쪽을 받지 못해도 받은 항목은 그대로이고, 다시 부르면 받는다', async () => {
    let online = true
    const first = [content()]
    const second = [content()]
    const { store } = await setup((request) => {
      if (!request.query.cursor) return page(first, 'c1')
      return online ? page(second) : 'offline'
    })
    store.start()
    await settled(store)

    online = false
    await store.loadMore()
    expect(store.getState()).toMatchObject({
      items: first,
      hasMore: true,
      moreError: 'unreachable',
    })

    online = true
    await store.loadMore()
    expect(store.getState()).toMatchObject({ items: [...first, ...second], moreError: null })
  })

  it('이미 있는 항목이 다음 쪽에 또 오면 두 번 넣지 않는다', async () => {
    const shared = content()
    const { store } = await setup((request) =>
      request.query.cursor ? page([shared, content()]) : page([shared], 'c1'),
    )
    store.start()
    await settled(store)

    await store.loadMore()

    expect(store.getState().items.filter((item) => item.id === shared.id)).toHaveLength(1)
    expect(store.getState().items).toHaveLength(2)
  })
})

describe('새로 받기 — 다른 클라이언트에서 저장한 것이 들어온다', () => {
  it('첫 쪽을 다시 받아 목록을 바꾼다. 웹에서 새로 저장한 것이 맨 위에 온다', async () => {
    const old = content({ title: '앱이 알던 것' })
    let server = [old]
    const { store } = await setup(() => page(server))
    store.start()
    await settled(store)

    server = [content({ title: '웹에서 저장한 것' }), old]
    const refreshing = store.refresh()
    expect(store.getState().refreshing).toBe(true)
    await refreshing

    expect(titles(store)).toEqual(['웹에서 저장한 것', '앱이 알던 것'])
    expect(store.getState().refreshing).toBe(false)
  })

  it('이어 받은 쪽은 버리고 첫 쪽부터 다시 시작한다', async () => {
    const first = [content()]
    const { store } = await setup((request) =>
      request.query.cursor ? page([content()]) : page(first, 'c1'),
    )
    store.start()
    await settled(store)
    await store.loadMore()
    expect(store.getState().items).toHaveLength(2)

    await store.refresh()

    expect(store.getState()).toMatchObject({ items: first, hasMore: true })
  })

  it('새로 받지 못하면 보던 목록을 그대로 두고 실패를 알린다', async () => {
    let online = true
    const items = [content()]
    const { store } = await setup(() => (online ? page(items) : 'offline'))
    store.start()
    await settled(store)

    online = false
    await store.refresh()

    expect(store.getState()).toMatchObject({
      load: { kind: 'ready' },
      items,
      refreshing: false,
      refreshError: 'unreachable',
    })

    online = true
    await store.refresh()
    expect(store.getState().refreshError).toBeNull()
  })

  it('조용한 새로 받기(앱이 앞으로 돌아옴)는 진행 표시도 실패 알림도 없다', async () => {
    let online = true
    const items = [content()]
    const { store } = await setup(() => (online ? page(items) : 'offline'))
    store.start()
    await settled(store)

    online = false
    const refreshing = store.refresh({ silent: true })
    expect(store.getState().refreshing).toBe(false)
    await refreshing

    expect(store.getState()).toMatchObject({ items, refreshError: null })
  })

  it('첫 쪽을 받지 못한 상태에서 새로 받으면 처음부터 다시 받는다', async () => {
    let online = false
    const items = [content()]
    const { store } = await setup(() => (online ? page(items) : 'offline'))
    store.start()
    await settled(store)

    online = true
    await store.refresh({ silent: true })

    expect(store.getState()).toMatchObject({ load: { kind: 'ready' }, items })
  })

  it('새로 받는 사이에 끝난 이어 받기의 응답은 버린다', async () => {
    const first = [content()]
    const stale = content({ title: '옛 커서의 항목' })
    const { store } = await setup((request) =>
      request.query.cursor ? page([stale]) : page(first, 'c1'),
    )
    store.start()
    await settled(store)

    const more = store.loadMore()
    const refresh = store.refresh()
    await Promise.all([more, refresh])

    expect(store.getState().items).toEqual(first)
    expect(store.getState().loadingMore).toBe(false)
  })
})

describe('처리 중인 항목 다시 묻기', () => {
  it('처리 중인 항목만 다시 조회해 끝난 것으로 바꾼다', async () => {
    const pending = content({ title: null, metadataStatus: 'pending' })
    const done = content()
    const fresh = { ...pending, title: '가져온 제목', metadataStatus: 'done' as const }
    const { store, all } = await setup((request) =>
      request.path === '/contents' ? page([pending, done]) : { status: 200, body: fresh },
    )
    store.start()
    await settled(store)

    await store.pollPending()

    expect(store.getState().items).toEqual([fresh, done])
    expect(contentRequests(all).map((request) => request.path)).toEqual([
      '/contents',
      `/contents/${pending.id}`,
    ])

    // 처리 중인 것이 없으면 묻지 않는다.
    await store.pollPending()
    expect(contentRequests(all)).toHaveLength(2)
  })

  it('그 사이 지워진 항목은 목록에서 뺀다. 그 밖의 실패는 그대로 둔다', async () => {
    const gone = content({ metadataStatus: 'pending' })
    const flaky = content({ metadataStatus: 'pending' })
    const { store } = await setup((request) => {
      if (request.path === '/contents') return page([gone, flaky])
      return request.path.endsWith(gone.id)
        ? { status: 404, body: errorBody('NOT_FOUND') }
        : 'offline'
    })
    store.start()
    await settled(store)

    await store.pollPending()

    expect(store.getState().items).toEqual([flaky])
  })
})

describe('구독', () => {
  it('상태가 바뀔 때마다 알리고, 구독을 끊으면 알리지 않는다', async () => {
    const { store } = await setup(() => page([content()]))
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)

    store.start()
    await settled(store)
    expect(listener).toHaveBeenCalled()

    unsubscribe()
    listener.mockClear()
    await store.refresh()
    expect(listener).not.toHaveBeenCalled()
  })
})

describe('다른 화면에서 지운 항목', () => {
  it('목록에서 빠지고 서버에는 묻지 않는다', async () => {
    const a = content()
    const b = content()
    const { store, all } = await setup(() => page([a, b]))
    store.start()
    await settled(store)
    const sent = all.length

    store.remove(a.id)
    store.remove('5d2f3f0e-4a3e-4c58-9a0b-999999999999')

    expect(store.getState().items).toEqual([b])
    expect(all).toHaveLength(sent)
  })
})
