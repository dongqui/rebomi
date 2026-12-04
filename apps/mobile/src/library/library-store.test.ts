import type { Content } from '@rebomi/api-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorBody, fakeApp, loggedIn, type FakeRequest, type FakeResponse } from '../test/fake-api'
import { createLibraryStore, type LibraryStore } from './library-store'

afterEach(() => {
  vi.unstubAllGlobals()
})

let serial = 0
function content(patch: Partial<Content> = {}): Content {
  serial += 1
  const id = `6d2f3f0e-4a3e-4c58-9a0b-${String(serial).padStart(12, '0')}`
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

const trashedContent = (patch: Partial<Content> = {}) =>
  content({ archiveState: 'trashed', ...patch })

const PAGE_SIZE = 2

/**
 * 서버 자리의 가짜: 콘텐츠를 쥐고 목록·삭제·복구·완전 삭제·비우기에 답한다. 목록은 쥔
 * 순서대로(최근순이라 치고) 두 개씩 준다. `fail` 이 고른 요청은 서버에 닿지 못한다.
 */
function fakeServer(initial: Content[]) {
  const server = {
    contents: [...initial],
    fail: (() => false) as (request: FakeRequest) => boolean,
    handle(request: FakeRequest): FakeResponse {
      if (server.fail(request)) return 'offline'
      const { path, method } = request

      if (path === '/contents' && method === 'GET') {
        const state = request.query.archiveState ?? 'saved'
        const matching = server.contents.filter((item) => item.archiveState === state)
        const from = Number(request.query.cursor ?? 0)
        const items = matching.slice(from, from + PAGE_SIZE)
        const next = from + PAGE_SIZE
        return {
          status: 200,
          body: { items, nextCursor: next < matching.length ? String(next) : null },
        }
      }
      if (path === '/contents/trash' && method === 'DELETE') {
        const before = server.contents.length
        server.contents = server.contents.filter((item) => item.archiveState !== 'trashed')
        return { status: 200, body: { deleted: before - server.contents.length } }
      }

      const [, , id, action] = path.split('/')
      const found = server.contents.find((item) => item.id === id)
      if (!found) return { status: 404, body: errorBody('NOT_FOUND') }
      if (method === 'DELETE') {
        if (found.archiveState !== 'trashed') {
          return { status: 409, body: errorBody('NOT_IN_TRASH') }
        }
        server.contents = server.contents.filter((item) => item.id !== id)
        return { status: 204 }
      }
      if (method === 'POST' && (action === 'trash' || action === 'restore')) {
        const changed: Content = {
          ...found,
          archiveState: action === 'trash' ? 'trashed' : 'saved',
        }
        server.contents = server.contents.map((item) => (item.id === id ? changed : item))
        return { status: 200, body: changed }
      }
      return { status: 200, body: found }
    },
  }
  return server
}

async function setup(initial: Content[]): Promise<{
  store: LibraryStore
  server: ReturnType<typeof fakeServer>
  /** 콘텐츠 경로로 간 요청을 "METHOD 경로?질의" 로. 보낼 때마다 늘어난다. */
  sent(): string[]
  trashedIds: string[]
  restores: { count: number }
}> {
  const server = fakeServer(initial)
  const app = fakeApp((request) =>
    request.path === '/auth/login' ? loggedIn : server.handle(request),
  )
  await app.session.signIn('google', 'provider-id-token')
  const trashedIds: string[] = []
  const restores = { count: 0 }
  const store = createLibraryStore({
    client: app.api,
    onTrashed: (id) => trashedIds.push(id),
    onRestored: () => {
      restores.count += 1
    },
  })
  const sent = () =>
    app.requests
      .filter((request) => request.path.startsWith('/contents'))
      .map((request) => {
        const query = new URLSearchParams(request.query).toString()
        return `${request.method} ${request.path}${query ? `?${query}` : ''}`
      })
  return { store, server, sent, trashedIds, restores }
}

const current = (store: LibraryStore) => store.getState()[store.getState().view]

/** 지금 보기의 목록이 받기를 마칠 때까지 기다린다. */
const settled = (store: LibraryStore) =>
  vi.waitFor(() => {
    const list = current(store)
    if (list.load.kind === 'loading' || list.loadingMore || list.refreshing) {
      throw new Error('아직 받는 중')
    }
  })

const titles = (store: LibraryStore) => current(store).items.map((item) => item.title)

/** 탭을 열고 첫 쪽을 받은 상태. */
async function opened(initial: Content[]) {
  const context = await setup(initial)
  context.store.focus()
  await settled(context.store)
  return context
}

describe('보관함', () => {
  it('탭을 열면 휴지통에 있지 않은 콘텐츠를 서버가 준 순서대로 받는다', async () => {
    const a = content()
    const gone = trashedContent()
    const b = content()
    const { store, sent } = await setup([a, gone, b])
    expect(store.getState()).toMatchObject({ view: 'all', all: { load: { kind: 'loading' } } })

    store.focus()
    await settled(store)

    expect(store.getState().all).toMatchObject({
      load: { kind: 'ready' },
      items: [a, b],
      hasMore: false,
    })
    expect(sent()).toEqual(['GET /contents'])
  })

  it('저장한 것이 없으면 준비됨이고 비어 있다 — 실패와 구분된다', async () => {
    const { store } = await opened([])

    expect(store.getState().all).toMatchObject({ load: { kind: 'ready' }, items: [] })
  })

  it('탭을 다시 보면 조용히 새로 받는다 — 그 사이 저장한 것이 맨 위에 나타난다', async () => {
    const old = content({ title: '전에 저장한 것' })
    const { store, server } = await opened([old])

    server.contents = [content({ title: '방금 공유로 저장한 것' }), old]
    store.focus()
    // 사용자가 시킨 것이 아니라 진행 표시가 없다.
    expect(store.getState().all.refreshing).toBe(false)
    await vi.waitFor(() =>
      expect(titles(store)).toEqual(['방금 공유로 저장한 것', '전에 저장한 것']),
    )
  })

  it('당겨서 새로 받으면 진행을 보이고, 받지 못하면 보던 목록을 둔 채 알린다', async () => {
    const item = content()
    const { store, server } = await opened([item])

    server.fail = () => true
    const refreshing = store.refresh()
    expect(store.getState().all.refreshing).toBe(true)
    await refreshing

    expect(store.getState().all).toMatchObject({
      items: [item],
      refreshing: false,
      refreshError: 'unreachable',
    })
  })

  it('다음 쪽을 커서로 이어 받아 뒤에 붙인다', async () => {
    const items = [content(), content(), content()]
    const { store, sent } = await opened(items)
    expect(store.getState().all).toMatchObject({ items: items.slice(0, 2), hasMore: true })

    await store.loadMore()

    expect(store.getState().all).toMatchObject({ items, hasMore: false })
    expect(sent()).toEqual(['GET /contents', 'GET /contents?cursor=2'])
  })

  it('다음 쪽을 받지 못해도 받은 항목은 그대로이고, 다시 부르면 받는다', async () => {
    const items = [content(), content(), content()]
    const { store, server } = await opened(items)

    server.fail = () => true
    await store.loadMore()
    expect(store.getState().all).toMatchObject({
      items: items.slice(0, 2),
      hasMore: true,
      moreError: 'unreachable',
    })

    server.fail = () => false
    await store.loadMore()
    expect(store.getState().all).toMatchObject({ items, moreError: null })
  })

  it('서버에 닿지 못하면 빈 목록이 아니라 실패이고, 다시 시도하면 받는다', async () => {
    const item = content()
    const { store, server } = await setup([item])
    server.fail = () => true

    store.focus()
    await settled(store)
    expect(store.getState().all.load).toEqual({ kind: 'failed', reason: 'unreachable' })

    server.fail = () => false
    store.retry()
    expect(store.getState().all.load).toEqual({ kind: 'loading' })
    await settled(store)

    expect(store.getState().all).toMatchObject({ load: { kind: 'ready' }, items: [item] })
  })

  it('처리 중인 항목만 다시 조회해 끝난 것으로 바꾼다', async () => {
    const pending = content({ title: null, metadataStatus: 'pending' })
    const { store, server, sent } = await opened([pending, content()])

    const fresh: Content = { ...pending, title: '가져온 제목', metadataStatus: 'done' }
    server.contents = server.contents.map((item) => (item.id === pending.id ? fresh : item))
    await store.pollPending()

    expect(store.getState().all.items[0]).toEqual(fresh)
    expect(sent()).toEqual(['GET /contents', `GET /contents/${pending.id}`])
  })
})

describe('휴지통 보기', () => {
  it('휴지통으로 바꾸면 삭제한 콘텐츠만 받는다. 보관함은 그대로 남는다', async () => {
    const kept = content()
    const gone = trashedContent()
    const { store, sent } = await opened([kept, gone])

    store.show('trash')
    expect(store.getState()).toMatchObject({ view: 'trash', trash: { load: { kind: 'loading' } } })
    await settled(store)

    expect(store.getState().trash).toMatchObject({ load: { kind: 'ready' }, items: [gone] })
    expect(store.getState().all.items).toEqual([kept])
    expect(sent()).toEqual(['GET /contents', 'GET /contents?archiveState=trashed'])
  })

  it('휴지통도 다음 쪽을 이어 받는다', async () => {
    const gone = [trashedContent(), trashedContent(), trashedContent()]
    const { store, sent } = await opened(gone)
    store.show('trash')
    await settled(store)

    await store.loadMore()

    expect(store.getState().trash).toMatchObject({ items: gone, hasMore: false })
    expect(sent().at(-1)).toBe('GET /contents?cursor=2&archiveState=trashed')
  })

  it('휴지통을 받지 못한 것은 비어 있는 것과 다르고, 다시 시도하면 받는다', async () => {
    const gone = trashedContent()
    const { store, server } = await opened([gone])

    server.fail = () => true
    store.show('trash')
    await settled(store)
    expect(store.getState().trash.load).toEqual({ kind: 'failed', reason: 'unreachable' })

    server.fail = () => false
    store.retry()
    await settled(store)
    expect(store.getState().trash.items).toEqual([gone])
  })

  it('보기를 오갈 때마다 조용히 새로 받는다 — 다른 곳에서 지운 것이 들어온다', async () => {
    const a = content()
    const { store, server } = await opened([a])
    store.show('trash')
    await settled(store)
    expect(store.getState().trash.items).toEqual([])

    store.show('all')
    server.contents = [{ ...a, archiveState: 'trashed' }]
    store.show('trash')

    await vi.waitFor(() => expect(store.getState().trash.items).toHaveLength(1))
    expect(store.getState().trash.refreshing).toBe(false)
  })
})

describe('삭제와 되돌리기', () => {
  it('삭제하면 휴지통으로 보내고 보관함에서 빠지며, 휴지통 보기에 나타난다', async () => {
    const a = content()
    const b = content()
    const { store, sent, trashedIds } = await opened([a, b])

    await store.trash(a)

    expect(sent().at(-1)).toBe(`POST /contents/${a.id}/trash`)
    expect(store.getState().all.items).toEqual([b])
    expect(store.getState().notice).toEqual({ kind: 'trashed' })
    // 홈의 최근 저장에서도 빠져야 한다.
    expect(trashedIds).toEqual([a.id])

    store.show('trash')
    await settled(store)
    expect(store.getState().trash.items.map((item) => item.id)).toEqual([a.id])
  })

  it('되돌리면 복구 요청을 보내고 보관함의 제자리로 돌아온다', async () => {
    const a = content()
    const b = content()
    const { store, sent, restores } = await opened([a, b])
    await store.trash(b)
    await store.trash(a)

    await store.undo()

    expect(sent().at(-1)).toBe(`POST /contents/${a.id}/restore`)
    expect(store.getState().all.items.map((item) => item.id)).toEqual([a.id])
    expect(store.getState().all.items[0]?.archiveState).toBe('saved')
    expect(store.getState().notice).toBeNull()
    expect(restores.count).toBe(1)

    // 두 번 눌러도 한 번만 되돌린다.
    const before = sent().length
    await store.undo()
    expect(sent()).toHaveLength(before)
  })

  it('삭제하지 못하면 목록은 그대로이고 실패를 알린다', async () => {
    const a = content()
    const { store, server, trashedIds } = await opened([a])

    server.fail = (request) => request.method === 'POST'
    await store.trash(a)

    expect(store.getState().all.items).toEqual([a])
    expect(store.getState().notice).toEqual({ kind: 'deleteFailed' })
    expect(trashedIds).toEqual([])
  })

  it('되돌리지 못하면 알리고, 다시 누르면 되돌린다', async () => {
    const a = content()
    const { store, server } = await opened([a])
    await store.trash(a)

    server.fail = (request) => request.method === 'POST'
    await store.undo()
    expect(store.getState().notice).toEqual({ kind: 'undoFailed' })
    expect(store.getState().all.items).toEqual([])

    server.fail = () => false
    await store.undo()
    expect(store.getState().all.items.map((item) => item.id)).toEqual([a.id])
    expect(store.getState().notice).toBeNull()
  })

  it('알림을 닫으면 사라진다', async () => {
    const a = content()
    const { store } = await opened([a])
    await store.trash(a)

    store.dismissNotice()

    expect(store.getState().notice).toBeNull()
  })

  it('다른 화면에서 지운 것은 서버에 묻지 않고 보관함에서 뺀다', async () => {
    const a = content()
    const b = content()
    const { store, sent } = await opened([a, b])
    const before = sent().length

    store.forget(a.id)

    expect(store.getState().all.items).toEqual([b])
    expect(sent()).toHaveLength(before)
  })
})

describe('복구', () => {
  it('휴지통에서 복구하면 요청을 보내고 휴지통에서 빠지며, 보관함에 다시 나타난다', async () => {
    const kept = content()
    const gone = trashedContent()
    const { store, sent, restores } = await opened([kept, gone])
    store.show('trash')
    await settled(store)

    await store.restore(gone)

    expect(sent().at(-1)).toBe(`POST /contents/${gone.id}/restore`)
    expect(store.getState().trash.items).toEqual([])
    expect(store.getState().notice).toEqual({ kind: 'restored' })
    // 홈의 최근 저장이 다시 받아야 한다.
    expect(restores.count).toBe(1)

    store.show('all')
    await vi.waitFor(() =>
      expect(store.getState().all.items.map((item) => item.id)).toEqual([kept.id, gone.id]),
    )
  })

  it('복구하지 못하면 휴지통에 그대로 있고 실패를 알린다', async () => {
    const gone = trashedContent()
    const { store, server, restores } = await opened([gone])
    store.show('trash')
    await settled(store)

    server.fail = (request) => request.method === 'POST'
    await store.restore(gone)

    expect(store.getState().trash.items).toEqual([gone])
    expect(store.getState().notice).toEqual({ kind: 'restoreFailed' })
    expect(restores.count).toBe(0)
  })
})

describe('완전히 지우기 — 확인을 거쳐야 한다', () => {
  async function inTrash(initial: Content[]) {
    const context = await opened(initial)
    context.store.show('trash')
    await settled(context.store)
    return context
  }

  it('묻기만 해서는 아무것도 보내지 않는다. 확인하면 완전 삭제 요청을 보내고 목록에서 뺀다', async () => {
    const a = trashedContent()
    const b = trashedContent()
    const { store, server, sent } = await inTrash([a, b])
    const before = sent().length

    store.askPurge(a)
    expect(store.getState().confirming).toEqual({ kind: 'purge', content: a })
    expect(sent()).toHaveLength(before)
    expect(store.getState().trash.items).toEqual([a, b])

    await store.confirm()

    expect(sent().at(-1)).toBe(`DELETE /contents/${a.id}`)
    expect(store.getState().trash.items).toEqual([b])
    expect(store.getState().confirming).toBeNull()
    expect(server.contents.map((item) => item.id)).toEqual([b.id])
  })

  it('묻지 않고 확인하면 아무 일도 없고, 한 번 물은 것은 한 번만 지운다', async () => {
    const a = trashedContent()
    const { store, sent } = await inTrash([a])
    const before = sent().length

    await store.confirm()
    expect(sent()).toHaveLength(before)

    store.askPurge(a)
    await Promise.all([store.confirm(), store.confirm()])
    expect(sent()).toHaveLength(before + 1)
  })

  it('취소하면 지우지 않는다', async () => {
    const a = trashedContent()
    const { store, sent } = await inTrash([a])
    const before = sent().length

    store.askPurge(a)
    store.cancel()
    await store.confirm()

    expect(store.getState().confirming).toBeNull()
    expect(sent()).toHaveLength(before)
    expect(store.getState().trash.items).toEqual([a])
  })

  it('지우지 못하면 휴지통에 그대로 있고 실패를 알린다', async () => {
    const a = trashedContent()
    const { store, server } = await inTrash([a])

    server.fail = (request) => request.method === 'DELETE'
    store.askPurge(a)
    await store.confirm()

    expect(store.getState().trash.items).toEqual([a])
    expect(store.getState().notice).toEqual({ kind: 'purgeFailed' })
  })

  it('이미 지워진 것이면 실패가 아니라 목록에서 뺀다', async () => {
    const a = trashedContent()
    const { store, server } = await inTrash([a])

    server.contents = []
    store.askPurge(a)
    await store.confirm()

    expect(store.getState().trash.items).toEqual([])
    expect(store.getState().notice).toBeNull()
  })
})

describe('휴지통 비우기 — 확인을 거쳐야 한다', () => {
  it('다 받았으면 개수를 알고 묻는다. 확인하면 비우기 요청을 보내고 목록이 빈다', async () => {
    const kept = content()
    const gone = [trashedContent(), trashedContent()]
    const { store, server, sent } = await opened([kept, ...gone])
    store.show('trash')
    await settled(store)
    const before = sent().length

    store.askEmptyTrash()
    expect(store.getState().confirming).toEqual({ kind: 'empty', count: 2 })
    expect(sent()).toHaveLength(before)

    await store.confirm()

    expect(sent().at(-1)).toBe('DELETE /contents/trash')
    expect(store.getState().trash).toMatchObject({ items: [], hasMore: false })
    expect(server.contents).toEqual([kept])
  })

  it('다 받지 못했으면 개수 없이 묻고, 비우면 받지 않은 것까지 사라진다', async () => {
    const gone = [trashedContent(), trashedContent(), trashedContent()]
    const { store } = await opened(gone)
    store.show('trash')
    await settled(store)

    store.askEmptyTrash()
    expect(store.getState().confirming).toEqual({ kind: 'empty', count: null })
    await store.confirm()

    expect(store.getState().trash).toMatchObject({ items: [], hasMore: false })
  })

  it('휴지통이 비어 있으면 묻지 않는다', async () => {
    const { store } = await opened([content()])
    store.show('trash')
    await settled(store)

    store.askEmptyTrash()

    expect(store.getState().confirming).toBeNull()
  })

  it('비우지 못하면 목록은 그대로이고 실패를 알린다', async () => {
    const gone = trashedContent()
    const { store, server } = await opened([gone])
    store.show('trash')
    await settled(store)

    server.fail = (request) => request.method === 'DELETE'
    store.askEmptyTrash()
    await store.confirm()

    expect(store.getState().trash.items).toEqual([gone])
    expect(store.getState().notice).toEqual({ kind: 'emptyFailed' })
  })
})

describe('구독', () => {
  it('상태가 바뀔 때마다 알리고, 구독을 끊으면 알리지 않는다', async () => {
    const a = content()
    const { store } = await setup([a])
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)

    store.focus()
    await settled(store)
    expect(listener).toHaveBeenCalled()

    unsubscribe()
    listener.mockClear()
    await store.trash(a)
    expect(listener).not.toHaveBeenCalled()
  })

  it('바뀐 것이 없으면 같은 상태 객체를 돌려준다', async () => {
    const { store } = await opened([content()])

    expect(store.getState()).toBe(store.getState())
  })
})
