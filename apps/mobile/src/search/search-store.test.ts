import type { Content, SearchResult } from '@rebomi/api-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorBody, fakeApp, loggedIn, type FakeRequest, type FakeResponse } from '../test/fake-api'
import { createSearchStore, type SearchStore } from './search-store'

afterEach(() => {
  vi.unstubAllGlobals()
})

let serial = 0
function result(patch: Partial<Content> = {}): SearchResult {
  serial += 1
  const id = `7d2f3f0e-4a3e-4c58-9a0b-${String(serial).padStart(12, '0')}`
  const title = `검색 글 ${serial}`
  return {
    content: {
      id,
      url: `https://example.com/${serial}`,
      title,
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
    },
    matches: [{ field: 'title', text: title, ranges: [{ start: 0, end: 2 }] }],
  }
}

const page = (items: SearchResult[], nextCursor: string | null = null): FakeResponse => ({
  status: 200,
  body: { items, nextCursor },
})

const body = (request: FakeRequest) => request.body as { query: string; cursor?: string }

async function setup(handler: (request: FakeRequest) => FakeResponse): Promise<{
  store: SearchStore
  all: FakeRequest[]
  trashedIds: string[]
  restores: { count: number }
}> {
  const app = fakeApp((request) => (request.path === '/auth/login' ? loggedIn : handler(request)))
  await app.session.signIn('google', 'provider-id-token')
  const trashedIds: string[] = []
  const restores = { count: 0 }
  const store = createSearchStore({
    client: app.api,
    onTrashed: (id) => trashedIds.push(id),
    onRestored: () => {
      restores.count += 1
    },
  })
  return { store, all: app.requests, trashedIds, restores }
}

const searches = (all: FakeRequest[]) => all.filter((request) => request.path === '/search')

/** 진행 중인 요청이 끝날 때까지 기다린다. */
const settled = (store: SearchStore) =>
  vi.waitFor(() => {
    const state = store.getState()
    if (state.view.kind === 'loading' || state.loadingMore) throw new Error('아직 받는 중')
  })

const titles = (store: SearchStore) => {
  const { view } = store.getState()
  return view.kind === 'results' ? view.items.map((item) => item.content.title) : null
}

describe('검색', () => {
  it('입력 전에는 아무것도 보내지 않는다', async () => {
    const { store, all } = await setup(() => page([]))

    expect(store.getState()).toMatchObject({ query: '', view: { kind: 'idle' } })
    expect(searches(all)).toHaveLength(0)
  })

  it('검색어를 본문으로 보내고, 결과와 매칭 근거를 서버가 준 순서대로 갖는다', async () => {
    const items = [result(), result()]
    const { store, all } = await setup(() => page(items))

    store.submit('  검색  ')
    expect(store.getState()).toMatchObject({ query: '검색', view: { kind: 'loading' } })
    await settled(store)

    expect(store.getState()).toMatchObject({ view: { kind: 'results', items }, hasMore: false })
    expect(searches(all)).toEqual([
      expect.objectContaining({
        method: 'POST',
        // 검색어는 주소에 싣지 않는다.
        query: {},
        body: { query: '검색' },
        authorization: 'Bearer access-1',
      }),
    ])
  })

  it('결과가 없으면 결과 없음이다 — 실패와 구분된다', async () => {
    const { store } = await setup(() => page([]))

    store.submit('없는말')
    await settled(store)

    expect(store.getState().view).toEqual({ kind: 'empty' })
  })

  it('서버에 닿지 못하면 실패이고, 다시 시도하면 같은 검색어로 찾는다', async () => {
    let online = false
    const items = [result()]
    const { store, all } = await setup(() => (online ? page(items) : 'offline'))

    store.submit('검색')
    await settled(store)
    expect(store.getState().view).toEqual({ kind: 'failed', reason: 'unreachable' })

    online = true
    store.retry()
    await settled(store)

    expect(store.getState().view).toEqual({ kind: 'results', items })
    expect(searches(all).map((request) => body(request).query)).toEqual(['검색', '검색'])
  })

  it('서버가 검색어를 받지 않으면 검색어가 잘못된 것이다', async () => {
    const { store } = await setup(() => ({ status: 400, body: errorBody('VALIDATION_FAILED') }))

    store.submit('a b c d e f g h i j k')
    await settled(store)

    expect(store.getState().view).toEqual({ kind: 'failed', reason: 'invalid' })
  })

  it('검색어를 비우면 입력 전으로 돌아간다', async () => {
    const { store } = await setup(() => page([result()]))
    store.submit('검색')
    await settled(store)

    store.submit('   ')

    expect(store.getState()).toMatchObject({ query: '', view: { kind: 'idle' }, hasMore: false })
  })

  it('검색어를 바꾸면 먼저 보낸 검색의 늦은 응답은 버린다', async () => {
    const old = [result()]
    const fresh = [result()]
    const { store } = await setup((request) => page(body(request).query === '옛말' ? old : fresh))

    store.submit('옛말')
    store.submit('새말')
    await settled(store)
    // 두 응답이 모두 돌아올 때까지.
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(store.getState()).toMatchObject({
      query: '새말',
      view: { kind: 'results', items: fresh },
    })
  })
})

describe('다음 쪽 이어 받기', () => {
  it('같은 검색어와 커서로 다음 쪽을 받아 뒤에 붙인다', async () => {
    const first = [result(), result()]
    const second = [result()]
    const { store, all } = await setup((request) =>
      body(request).cursor === 'c1' ? page(second) : page(first, 'c1'),
    )
    store.submit('검색')
    await settled(store)
    expect(store.getState().hasMore).toBe(true)

    await store.loadMore()

    expect(store.getState()).toMatchObject({
      view: { kind: 'results', items: [...first, ...second] },
      hasMore: false,
    })
    expect(body(searches(all)[1]!)).toEqual({ query: '검색', cursor: 'c1' })

    await store.loadMore()
    expect(searches(all)).toHaveLength(2)
  })

  it('다음 쪽을 받지 못해도 받은 결과는 그대로이고 다시 받을 수 있다', async () => {
    const first = [result()]
    const second = [result()]
    let online = true
    const { store } = await setup((request) => {
      if (body(request).cursor !== 'c1') return page(first, 'c1')
      return online ? page(second) : 'offline'
    })
    store.submit('검색')
    await settled(store)

    online = false
    await store.loadMore()
    expect(store.getState()).toMatchObject({
      view: { kind: 'results', items: first },
      moreError: 'unreachable',
      hasMore: true,
    })

    online = true
    await store.loadMore()
    expect(store.getState()).toMatchObject({
      view: { kind: 'results', items: [...first, ...second] },
      moreError: null,
    })
  })

  it('이미 있는 항목이 다음 쪽에 또 오면 한 번만 둔다', async () => {
    const a = result()
    const b = result()
    const { store } = await setup((request) =>
      body(request).cursor === 'c1' ? page([a, b]) : page([a], 'c1'),
    )
    store.submit('검색')
    await settled(store)

    await store.loadMore()

    expect(titles(store)).toEqual([a.content.title, b.content.title])
  })
})

describe('결과에서 삭제', () => {
  const trashPath = (item: SearchResult) => `/contents/${item.content.id}/trash`
  const restorePath = (item: SearchResult) => `/contents/${item.content.id}/restore`

  it('휴지통으로 보내면 결과에서 빠지고 다른 목록에도 알린다', async () => {
    const a = result()
    const b = result()
    const { store, all, trashedIds } = await setup((request) =>
      request.path === '/search'
        ? page([a, b])
        : { status: 200, body: { ...a.content, archiveState: 'trashed' } },
    )
    store.submit('검색')
    await settled(store)

    await store.trash(a)

    expect(titles(store)).toEqual([b.content.title])
    expect(store.getState().notice).toEqual({ kind: 'trashed' })
    expect(trashedIds).toEqual([a.content.id])
    expect(all.at(-1)).toMatchObject({ path: trashPath(a), method: 'POST' })
  })

  it('되돌리면 제자리에 다시 보이고 알림이 사라진다', async () => {
    const a = result()
    const b = result()
    const { store, all, restores } = await setup((request) => {
      if (request.path === '/search') return page([a, b])
      return {
        status: 200,
        body: {
          ...a.content,
          archiveState: request.path.endsWith('/trash') ? 'trashed' : 'saved',
        },
      }
    })
    store.submit('검색')
    await settled(store)
    await store.trash(a)

    await store.undo()

    expect(titles(store)).toEqual([a.content.title, b.content.title])
    expect(store.getState().notice).toBeNull()
    expect(restores.count).toBe(1)
    expect(all.at(-1)).toMatchObject({ path: restorePath(a), method: 'POST' })

    // 되돌릴 것이 없으면 아무것도 보내지 않는다.
    const sent = all.length
    await store.undo()
    expect(all).toHaveLength(sent)
  })

  it('마지막 결과를 지워도 결과 없음 안내로 바뀌지 않는다 — 찾지 못한 것이 아니다', async () => {
    const a = result()
    const { store } = await setup((request) =>
      request.path === '/search'
        ? page([a])
        : { status: 200, body: { ...a.content, archiveState: 'trashed' } },
    )
    store.submit('검색')
    await settled(store)

    await store.trash(a)

    expect(store.getState().view).toEqual({ kind: 'results', items: [] })
  })

  it('삭제하지 못하면 결과는 그대로이고 실패를 알린다', async () => {
    const a = result()
    const { store, trashedIds } = await setup((request) =>
      request.path === '/search' ? page([a]) : 'offline',
    )
    store.submit('검색')
    await settled(store)

    await store.trash(a)

    expect(titles(store)).toEqual([a.content.title])
    expect(store.getState().notice).toEqual({ kind: 'deleteFailed' })
    expect(trashedIds).toEqual([])

    store.dismissNotice()
    expect(store.getState().notice).toBeNull()
  })

  it('되돌리지 못하면 빠진 채로 두고 실패를 알리며, 다시 되돌릴 수 있다', async () => {
    const a = result()
    let online = true
    const { store } = await setup((request) => {
      if (request.path === '/search') return page([a])
      if (request.path.endsWith('/trash')) {
        return { status: 200, body: { ...a.content, archiveState: 'trashed' } }
      }
      return online ? { status: 200, body: a.content } : 'offline'
    })
    store.submit('검색')
    await settled(store)
    await store.trash(a)

    online = false
    await store.undo()
    expect(titles(store)).toEqual([])
    expect(store.getState().notice).toEqual({ kind: 'undoFailed' })

    online = true
    await store.undo()
    expect(titles(store)).toEqual([a.content.title])
  })
})

describe('원문 열기 기록', () => {
  it('결과에서 원문을 열면 콘텐츠와 순위를 기록한다 — 검색어는 보내지 않는다', async () => {
    const a = result()
    const { store, all } = await setup((request) =>
      request.path === '/search' ? page([a]) : { status: 204 },
    )
    store.submit('검색')
    await settled(store)

    store.opened(a, 1)
    await vi.waitFor(() => expect(all.at(-1)?.path).toBe('/events'))

    expect(all.at(-1)).toMatchObject({
      method: 'POST',
      body: { type: 'search_result_opened', contentId: a.content.id, position: 1 },
    })
  })

  it('끊긴 링크의 원문을 열면 링크를 다시 확인해 달라고 한다', async () => {
    const dead = result({ linkState: 'dead' })
    const { store, all } = await setup((request) =>
      request.path === '/search'
        ? page([dead])
        : request.path === '/events'
          ? { status: 204 }
          : { status: 200, body: dead.content },
    )
    store.submit('검색')
    await settled(store)

    store.opened(dead, 1)
    const path = `/contents/${dead.content.id}/link-check`
    await vi.waitFor(() => expect(all.some((request) => request.path === path)).toBe(true))

    expect(all.filter((request) => request.path === path)).toEqual([
      expect.objectContaining({ method: 'POST', authorization: 'Bearer access-1' }),
    ])
    // 열었다는 기록도 그대로 남긴다.
    expect(all.some((request) => request.path === '/events')).toBe(true)
  })

  it('살아 있는 링크는 다시 확인하지 않는다', async () => {
    const a = result()
    const { store, all } = await setup((request) =>
      request.path === '/search' ? page([a]) : { status: 204 },
    )
    store.submit('검색')
    await settled(store)

    store.opened(a, 1)
    await vi.waitFor(() => expect(all.at(-1)?.path).toBe('/events'))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(all.some((request) => request.path.endsWith('/link-check'))).toBe(false)
  })

  it('링크 확인을 요청하지 못해도 조용하다', async () => {
    const dead = result({ linkState: 'dead' })
    const { store } = await setup((request) =>
      request.path === '/search' ? page([dead]) : 'offline',
    )
    store.submit('검색')
    await settled(store)
    const before = store.getState()

    expect(() => store.opened(dead, 1)).not.toThrow()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(store.getState()).toBe(before)
  })

  it('기록하지 못해도 조용하다', async () => {
    const a = result()
    const { store } = await setup((request) => (request.path === '/search' ? page([a]) : 'offline'))
    store.submit('검색')
    await settled(store)

    expect(() => store.opened(a, 1)).not.toThrow()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(store.getState().notice).toBeNull()
  })
})
