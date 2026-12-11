import type { Content } from '@rebomi/api-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorBody, fakeApp, loggedIn, type FakeRequest, type FakeResponse } from '../test/fake-api'
import { stringsFor } from '../strings'
import { createShareStore, shareFailureView, type ShareStore } from './share-store'

afterEach(() => {
  vi.unstubAllGlobals()
})

const content: Content = {
  id: '5d2f3f0e-4a3e-4c58-9a0b-000000000001',
  url: 'https://example.com/a',
  title: '글',
  description: null,
  domain: 'example.com',
  imageUrl: null,
  savedAt: '2026-12-04T09:00:00.000Z',
  source: 'mobile',
  archiveState: 'saved',
  linkState: 'ok',
  extractionLevel: 'partial',
  summaryStatus: 'pending',
  summary: null,
  summaryPoints: [],
  metadataStatus: 'pending',
  resurfacingIncluded: true,
  note: null,
}

const saved = (status: 'created' | 'duplicate' | 'restored'): FakeResponse => ({
  status: status === 'created' ? 201 : 200,
  body: { status, content },
})

async function setup(handler: (request: FakeRequest) => FakeResponse): Promise<{
  store: ShareStore
  saves: () => FakeRequest[]
}> {
  const app = fakeApp((request) => (request.path === '/auth/login' ? loggedIn : handler(request)))
  await app.session.signIn('google', 'provider-id-token')
  const store = createShareStore({ client: app.api })
  return { store, saves: () => app.requests.filter((request) => request.path === '/contents') }
}

describe('공유받은 것을 저장한다', () => {
  it('받기 전에는 아무것도 없고, 받으면 보낼 준비가 된다 — 받는 것만으로는 보내지 않는다', async () => {
    const { store, saves } = await setup(() => saved('created'))
    expect(store.getState()).toEqual({ kind: 'idle' })

    store.receive({ text: '제목 https://example.com/a' })

    expect(store.getState()).toEqual({ kind: 'ready' })
    expect(saves()).toHaveLength(0)
  })

  it('주소와 공유 텍스트, 제목을 모바일 출처로 보내고 저장됨이 된다', async () => {
    const { store, saves } = await setup(() => saved('created'))
    store.receive({ text: '본문 한 줄\nhttps://example.com/a', subject: '글의 제목' })

    const saving = store.save()
    expect(store.getState()).toEqual({ kind: 'saving' })
    await saving

    expect(store.getState()).toEqual({ kind: 'saved', status: 'created', content })
    expect(saves()).toEqual([
      expect.objectContaining({
        method: 'POST',
        authorization: 'Bearer access-1',
        body: {
          source: 'mobile',
          url: 'https://example.com/a',
          sharedText: '본문 한 줄',
          title: '글의 제목',
        },
      }),
    ])
  })

  it('이미 저장한 주소는 중복으로, 휴지통에 있던 주소는 되살림으로 알린다', async () => {
    const duplicate = await setup(() => saved('duplicate'))
    duplicate.store.receive({ text: 'https://example.com/a' })
    await duplicate.store.save()
    expect(duplicate.store.getState()).toMatchObject({ kind: 'saved', status: 'duplicate' })

    const restored = await setup(() => saved('restored'))
    restored.store.receive({ text: 'https://example.com/a' })
    await restored.store.save()
    expect(restored.store.getState()).toMatchObject({ kind: 'saved', status: 'restored' })
  })

  it('저장한 뒤 또 불러도 두 번 보내지 않는다', async () => {
    const { store, saves } = await setup(() => saved('created'))
    store.receive({ text: 'https://example.com/a' })

    await Promise.all([store.save(), store.save()])
    await store.save()

    expect(saves()).toHaveLength(1)
  })

  it('주소가 없는 글은 저장할 것이 없다고 알리고 보내지 않는다', async () => {
    const { store, saves } = await setup(() => saved('created'))

    store.receive({ text: '주소 없는 글' })
    await store.save()

    expect(store.getState()).toEqual({ kind: 'noLink' })
    expect(saves()).toHaveLength(0)
  })
})

describe('저장하지 못했을 때', () => {
  it('서버에 닿지 못하면 실패이고 저장됨으로 보이지 않는다. 다시 시도하면 저장된다', async () => {
    let online = false
    const { store, saves } = await setup(() => (online ? saved('created') : 'offline'))
    store.receive({ text: 'https://example.com/a' })

    await store.save()
    expect(store.getState()).toEqual({ kind: 'failed', reason: 'unreachable' })

    online = true
    await store.save()
    expect(store.getState()).toMatchObject({ kind: 'saved', status: 'created' })
    expect(saves()).toHaveLength(2)
  })

  it('서버가 주소를 받지 않으면 다시 보내지 않는다', async () => {
    const { store, saves } = await setup(() => ({
      status: 400,
      body: errorBody('VALIDATION_FAILED'),
    }))
    store.receive({ text: 'https://localhost/a' })

    await store.save()
    expect(store.getState()).toEqual({ kind: 'failed', reason: 'invalid' })

    await store.save()
    expect(saves()).toHaveLength(1)
  })

  it('읽기 전용 계정이라 거부되면(403 PAID_PLAN_REQUIRED) 그 이유로 남고 다시 보내지 않는다', async () => {
    const { store, saves } = await setup(() => ({
      status: 403,
      body: errorBody('PAID_PLAN_REQUIRED'),
    }))
    store.receive({ text: 'https://example.com/a' })

    await store.save()
    expect(store.getState()).toEqual({ kind: 'failed', reason: 'readOnly' })

    await store.save()
    expect(saves()).toHaveLength(1)
  })

  it('앱은 미리 막지 않는다 — 서버가 받으면 저장된다', async () => {
    // 읽기 전용 집행이 꺼져 있으면(ENFORCE_READ_ONLY) 읽기 전용 계정의 저장도 서버가 받는다.
    const { store, saves } = await setup(() => saved('created'))
    store.receive({ text: 'https://example.com/a' })

    await store.save()

    expect(store.getState()).toMatchObject({ kind: 'saved', status: 'created' })
    expect(saves()).toHaveLength(1)
  })

  it('서버 오류는 그 밖의 실패다', async () => {
    const { store } = await setup(() => ({ status: 500, body: errorBody('INTERNAL') }))
    store.receive({ text: 'https://example.com/a' })

    await store.save()

    expect(store.getState()).toEqual({ kind: 'failed', reason: 'failed' })
  })
})

describe('저장하지 못한 공유에 보이는 것', () => {
  const ko = stringsFor('ko')
  const en = stringsFor('en')

  it('읽기 전용이라 거부된 저장은 일반 실패 대신 이유와 "구독하기"다', () => {
    expect(shareFailureView('readOnly', ko)).toEqual({
      title: '체험이나 구독이 끝나서 새로 저장할 수 없어요.',
      canRetry: false,
      canSubscribe: true,
    })
    expect(shareFailureView('readOnly', en)).toEqual({
      title: 'Your trial or subscription has ended, so you can’t save anything new.',
      canRetry: false,
      canSubscribe: true,
    })
    expect(shareFailureView('readOnly', ko).title).not.toBe(ko.share.failed)
    expect([ko.readOnly.subscribe, en.readOnly.subscribe]).toEqual(['구독하기', 'Subscribe'])
  })

  it('그 밖의 실패는 전과 같다 — 구독하기는 없다', () => {
    expect(shareFailureView('unreachable', ko)).toEqual({
      title: ko.unreachable,
      canRetry: true,
      canSubscribe: false,
    })
    expect(shareFailureView('invalid', ko)).toEqual({
      title: '저장할 수 없는 링크예요',
      canRetry: false,
      canSubscribe: false,
    })
    expect(shareFailureView('failed', ko)).toEqual({
      title: '저장하지 못했어요. 다시 시도해 주세요.',
      canRetry: true,
      canSubscribe: false,
    })
  })
})

describe('공유가 바뀔 때', () => {
  it('버리면 처음으로 돌아가고, 늦게 온 응답은 화면을 덮지 않는다', async () => {
    const { store } = await setup(() => saved('created'))
    store.receive({ text: 'https://example.com/a' })

    const saving = store.save()
    store.clear()
    await saving

    expect(store.getState()).toEqual({ kind: 'idle' })
  })

  it('저장하는 중에 새 공유가 오면 새것을 다룬다', async () => {
    const { store, saves } = await setup(() => saved('created'))
    store.receive({ text: 'https://example.com/a' })
    const first = store.save()

    store.receive({ text: 'https://example.com/b' })
    await first
    expect(store.getState()).toEqual({ kind: 'ready' })

    await store.save()
    expect(saves().map((request) => (request.body as { url: string }).url)).toEqual([
      'https://example.com/a',
      'https://example.com/b',
    ])
  })

  it('상태가 바뀌면 구독자에게 알린다', async () => {
    const { store } = await setup(() => saved('created'))
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)

    store.receive({ text: 'https://example.com/a' })
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    store.clear()
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
