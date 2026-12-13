import type { Account } from '@rebomi/api-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stringsFor } from '../strings'
import { errorBody, fakeApp, loggedIn, type FakeRequest, type FakeResponse } from '../test/fake-api'
import {
  createAccountStore,
  deleteMessage,
  displayName,
  emailMatches,
  initialOf,
  nameMessage,
  nameProblem,
  signedWithLine,
  versionLine,
  type AccountStore,
} from './account-store'

afterEach(() => {
  vi.unstubAllGlobals()
})

const account = (patch: Partial<Account> = {}): Account => ({
  id: '2f1c1c5e-6f0b-4c0e-9d57-0b5a1b1f8a11',
  email: 'user@example.com',
  name: '김리보',
  plan: 'trial',
  locale: null,
  loginProviders: ['google'],
  ...patch,
})

const ok = (body: Account): FakeResponse => ({ status: 200, body })

/** 서버가 이름을 거부할 때의 응답 (`PUT /me/name`). */
const rejected = (code: 'too_small' | 'too_big'): FakeResponse => ({
  status: 400,
  body: { error: { code: 'VALIDATION_FAILED', message: 'invalid', details: [{ code }] } },
})

/** 로그인한 앱과 그 위의 마이페이지 상태. `handler` 는 `/me` 경로의 응답만 정한다. */
async function setup(handler: (request: FakeRequest) => FakeResponse): Promise<{
  store: AccountStore
  session: ReturnType<typeof fakeApp>['session']
  storage: ReturnType<typeof fakeApp>['storage']
  /** `/me` 로 간 요청만. 보낼 때마다 늘어난다. */
  me: () => FakeRequest[]
  all: FakeRequest[]
}> {
  const app = fakeApp((request) => {
    if (request.path === '/auth/login') return loggedIn
    if (request.path === '/auth/logout') return { status: 204 }
    return handler(request)
  })
  await app.session.signIn('google', 'provider-id-token')
  const store = createAccountStore({ client: app.api })
  return {
    store,
    session: app.session,
    storage: app.storage,
    me: () => app.requests.filter((request) => request.path.startsWith('/me')),
    all: app.requests,
  }
}

/** 진행 중인 요청이 끝날 때까지 기다린다. */
const settled = (store: AccountStore) =>
  vi.waitFor(() => {
    const state = store.getState()
    if (state.load.kind === 'loading' || state.edit?.saving) throw new Error('아직 받는 중')
  })

/** 계정을 받은 뒤의 상태. */
async function loaded(handler: (request: FakeRequest) => FakeResponse) {
  const context = await setup(handler)
  context.store.start()
  await settled(context.store)
  return context
}

describe('이름 자리에 보이는 말', () => {
  it('이름이 있으면 이름이다', () => {
    expect(displayName(account({ name: '김리보' }))).toBe('김리보')
  })

  it('이름이 없으면 이메일의 @ 앞부분이다', () => {
    expect(displayName(account({ name: null, email: 'dana.kim@example.com' }))).toBe('dana.kim')
    expect(displayName(account({ name: '   ', email: 'dana@example.com' }))).toBe('dana')
  })

  it('머리글자는 보이는 이름의 첫 글자를 대문자로 한 것이다', () => {
    expect(initialOf('dana.kim')).toBe('D')
    expect(initialOf('김리보')).toBe('김')
    // 두 코드 단위로 된 글자를 반으로 자르지 않는다.
    expect(initialOf('😀abc')).toBe('😀')
    expect(initialOf('')).toBe('')
  })
})

describe('로그인 수단 줄 (MY-8, 디자인 RebomiAccount의 signedWith)', () => {
  const ko = stringsFor('ko')
  const en = stringsFor('en')

  it('Google로 로그인한 계정', () => {
    const google = account({ loginProviders: ['google'] })
    expect(signedWithLine(google, ko)).toBe('Google로 로그인함')
    expect(signedWithLine(google, en)).toBe('Signed in with Google')
  })

  it('Apple로 로그인한 계정', () => {
    const apple = account({ loginProviders: ['apple'] })
    expect(signedWithLine(apple, ko)).toBe('Apple로 로그인함')
    expect(signedWithLine(apple, en)).toBe('Signed in with Apple')
  })

  it('둘 다 붙은 계정은 붙은 순서대로 한 줄이다', () => {
    const both = account({ loginProviders: ['google', 'apple'] })
    expect(signedWithLine(both, ko)).toBe('Google, Apple로 로그인함')
    expect(signedWithLine(both, en)).toBe('Signed in with Google and Apple')
    const appleFirst = account({ loginProviders: ['apple', 'google'] })
    expect(signedWithLine(appleFirst, ko)).toBe('Apple, Google로 로그인함')
    expect(signedWithLine(appleFirst, en)).toBe('Signed in with Apple and Google')
  })

  it('수단이 없으면 줄이 없다', () => {
    expect(signedWithLine(account({ loginProviders: [] }), ko)).toBeNull()
  })
})

describe('버전 줄 (디자인 RebomiAccount의 version)', () => {
  it('앱 설정의 버전을 적는다', () => {
    expect(versionLine('1.0.0', stringsFor('ko'))).toBe('버전 1.0.0')
    expect(versionLine('1.0.0', stringsFor('en'))).toBe('Version 1.0.0')
    expect(versionLine('0.1.0', stringsFor('ko'))).toBe('버전 0.1.0')
  })

  it('버전을 모르면 줄이 없다', () => {
    expect(versionLine(null, stringsFor('ko'))).toBeNull()
    expect(versionLine('  ', stringsFor('en'))).toBeNull()
  })
})

describe('이름의 규칙', () => {
  it('앞뒤 공백을 떼고 1~50자다', () => {
    expect(nameProblem('김리보')).toBeNull()
    expect(nameProblem('  a  ')).toBeNull()
    expect(nameProblem('가'.repeat(50))).toBeNull()
    expect(nameProblem(`  ${'가'.repeat(50)}  `)).toBeNull()
    expect(nameProblem('')).toBe('empty')
    expect(nameProblem('   ')).toBe('empty')
    expect(nameProblem('가'.repeat(51))).toBe('too_long')
  })
})

describe('불러오기', () => {
  it('받기 전에는 불러오는 중이고, 받으면 이름·이메일·요금제가 있다', async () => {
    const { store, me } = await setup(() => ok(account()))
    expect(store.getState()).toMatchObject({ load: { kind: 'loading' }, account: null })

    store.start()
    await settled(store)

    expect(store.getState()).toMatchObject({
      load: { kind: 'ready' },
      account: {
        name: '김리보',
        email: 'user@example.com',
        plan: 'trial',
        loginProviders: ['google'],
      },
      edit: null,
    })
    expect(me()).toEqual([
      expect.objectContaining({ path: '/me', method: 'GET', authorization: 'Bearer access-1' }),
    ])
  })

  it('여러 번 시작해도 한 번만 받는다', async () => {
    const { store, me } = await setup(() => ok(account()))
    store.start()
    store.start()
    await settled(store)
    expect(me()).toHaveLength(1)
  })

  it('서버에 닿지 못하면 그 이유로 실패하고, 다시 시도하면 받는다', async () => {
    let online = false
    const { store } = await setup(() => (online ? ok(account()) : 'offline'))
    store.start()
    await settled(store)
    expect(store.getState().load).toEqual({ kind: 'failed', reason: 'unreachable' })

    online = true
    store.retry()
    expect(store.getState().load).toEqual({ kind: 'loading' })
    await settled(store)
    expect(store.getState()).toMatchObject({ load: { kind: 'ready' }, account: { name: '김리보' } })
  })

  it('서버가 실패를 돌려주면 닿지 못한 것과 구분한다', async () => {
    const { store } = await setup(() => ({ status: 500, body: errorBody('INTERNAL') }))
    store.start()
    await settled(store)
    expect(store.getState().load).toEqual({ kind: 'failed', reason: 'failed' })
  })
})

describe('이름 고치기', () => {
  it('고치기를 누르면 지금 이름에서 시작한다', async () => {
    const { store } = await loaded(() => ok(account({ name: '김리보' })))
    store.beginEdit()
    expect(store.getState().edit).toEqual({ draft: '김리보', saving: false, failure: null })
  })

  it('이름이 없는 계정은 대신 보인 이메일 앞부분이 아니라 빈칸에서 시작한다', async () => {
    const { store } = await loaded(() => ok(account({ name: null })))
    store.beginEdit()
    expect(store.getState().edit?.draft).toBe('')
  })

  it('계정을 받기 전에는 고칠 수 없다', async () => {
    const { store } = await setup(() => ok(account()))
    store.beginEdit()
    expect(store.getState().edit).toBeNull()
  })

  it('저장하면 앞뒤 공백을 뗀 이름을 서버에 보내고, 서버가 준 이름으로 바뀐다', async () => {
    let saved = account({ name: '김리보' })
    const { store, me } = await loaded((request) => {
      if (request.method === 'PUT') {
        saved = { ...saved, name: (request.body as { name: string }).name }
      }
      return ok(saved)
    })

    store.beginEdit()
    store.setDraft('  새 이름  ')
    const done = store.save()
    expect(store.getState().edit).toMatchObject({ saving: true })
    await done

    expect(me().at(-1)).toMatchObject({
      path: '/me/name',
      method: 'PUT',
      body: { name: '새 이름' },
      authorization: 'Bearer access-1',
    })
    expect(store.getState()).toMatchObject({ account: { name: '새 이름' }, edit: null })
  })

  it('고친 이름은 다시 열어도 그대로다 — 새로 만든 화면 상태가 서버에서 같은 이름을 받는다', async () => {
    let saved = account({ name: '김리보' })
    const handler = (request: FakeRequest) => {
      if (request.method === 'PUT') {
        saved = { ...saved, name: (request.body as { name: string }).name }
      }
      return ok(saved)
    }
    const app = fakeApp((request) => (request.path === '/auth/login' ? loggedIn : handler(request)))
    await app.session.signIn('google', 'provider-id-token')

    const first = createAccountStore({ client: app.api })
    first.start()
    await settled(first)
    first.beginEdit()
    first.setDraft('고친 이름')
    await first.save()

    const reopened = createAccountStore({ client: app.api })
    reopened.start()
    await settled(reopened)
    expect(reopened.getState().account?.name).toBe('고친 이름')
  })

  it('빈 이름은 서버에 보내지 않는다', async () => {
    const { store, me } = await loaded(() => ok(account()))
    store.beginEdit()
    store.setDraft('   ')
    await store.save()

    expect(me().filter((request) => request.method === 'PUT')).toEqual([])
    expect(store.getState()).toMatchObject({
      account: { name: '김리보' },
      edit: { draft: '   ', saving: false },
    })
    expect(nameMessage(store.getState().edit!, stringsFor('ko'))).toEqual({
      text: '이름을 입력해 주세요.',
      bad: true,
    })
  })

  it('50자를 넘는 이름은 서버에 보내지 않는다', async () => {
    const { store, me } = await loaded(() => ok(account()))
    const long = '가'.repeat(51)
    store.beginEdit()
    store.setDraft(long)
    await store.save()

    expect(me().filter((request) => request.method === 'PUT')).toEqual([])
    expect(store.getState()).toMatchObject({ account: { name: '김리보' }, edit: { draft: long } })
    expect(nameMessage(store.getState().edit!, stringsFor('ko'))).toEqual({
      text: '50자까지 쓸 수 있어요.',
      bad: true,
    })
  })

  it('서버가 이름을 거부하면 이유를 남기고 쓰던 이름을 지우지 않는다', async () => {
    let answer: FakeResponse = rejected('too_big')
    const { store } = await loaded((request) => (request.method === 'PUT' ? answer : ok(account())))
    store.beginEdit()
    store.setDraft('서버만 싫어하는 이름')
    await store.save()
    expect(store.getState()).toMatchObject({
      account: { name: '김리보' },
      edit: { draft: '서버만 싫어하는 이름', saving: false, failure: 'too_long' },
    })

    answer = rejected('too_small')
    await store.save()
    expect(store.getState().edit).toMatchObject({ failure: 'empty' })
    expect(nameMessage(store.getState().edit!, stringsFor('ko'))).toEqual({
      text: '이름을 입력해 주세요.',
      bad: true,
    })
  })

  it('서버에 닿지 못하면 그 이유를 남기고 쓰던 이름을 지우지 않는다', async () => {
    const { store } = await loaded((request) =>
      request.method === 'PUT' ? 'offline' : ok(account()),
    )
    store.beginEdit()
    store.setDraft('새 이름')
    await store.save()

    expect(store.getState()).toMatchObject({
      account: { name: '김리보' },
      edit: { draft: '새 이름', saving: false, failure: 'unreachable' },
    })
    expect(nameMessage(store.getState().edit!, stringsFor('ko'))).toEqual({
      text: stringsFor('ko').unreachable,
      bad: true,
    })
  })

  it('그 밖의 실패는 저장하지 못했다고 알린다', async () => {
    const { store } = await loaded((request) =>
      request.method === 'PUT' ? { status: 500, body: errorBody('INTERNAL') } : ok(account()),
    )
    store.beginEdit()
    store.setDraft('새 이름')
    await store.save()

    expect(store.getState().edit).toMatchObject({ draft: '새 이름', failure: 'failed' })
    expect(nameMessage(store.getState().edit!, stringsFor('en'))).toEqual({
      text: 'We couldn’t save that. Please try again.',
      bad: true,
    })
  })

  it('입력을 고치면 서버가 남긴 실패가 사라진다', async () => {
    const { store } = await loaded((request) =>
      request.method === 'PUT' ? 'offline' : ok(account()),
    )
    store.beginEdit()
    store.setDraft('새 이름')
    await store.save()
    store.setDraft('새 이름2')

    expect(store.getState().edit).toMatchObject({ draft: '새 이름2', failure: null })
    expect(nameMessage(store.getState().edit!, stringsFor('ko'))).toEqual({
      text: '50자까지 쓸 수 있어요.',
      bad: false,
    })
  })

  it('저장하는 중에 다시 눌러도 한 번만 보낸다', async () => {
    const { store, me } = await loaded((request) =>
      request.method === 'PUT' ? ok(account({ name: '새 이름' })) : ok(account()),
    )
    store.beginEdit()
    store.setDraft('새 이름')
    await Promise.all([store.save(), store.save()])
    expect(me().filter((request) => request.method === 'PUT')).toHaveLength(1)
  })

  it('취소하면 쓰던 것을 버리고 서버에 보내지 않는다', async () => {
    const { store, me } = await loaded(() => ok(account()))
    store.beginEdit()
    store.setDraft('버릴 이름')
    store.cancel()

    expect(store.getState()).toMatchObject({ account: { name: '김리보' }, edit: null })
    expect(me().filter((request) => request.method === 'PUT')).toEqual([])
  })

  it('상태가 바뀌면 듣는 쪽에 알린다', async () => {
    const { store } = await loaded(() => ok(account()))
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)
    store.beginEdit()
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
    store.cancel()
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('문구', () => {
  it('요금제 이름은 한국어로 읽기 전용·체험·유료, 영어로 Read-only·Trial·Paid다', () => {
    expect(stringsFor('ko').account.plans).toEqual({
      read_only: '읽기 전용',
      trial: '체험',
      paid: '유료',
    })
    expect(stringsFor('en').account.plans).toEqual({
      read_only: 'Read-only',
      trial: 'Trial',
      paid: 'Paid',
    })
  })
})

describe('로그아웃', () => {
  it('마이페이지가 부르는 로그아웃은 서버의 세션을 끝내고 기기의 토큰을 지운다', async () => {
    const { session, storage, all } = await loaded(() => ok(account()))
    expect(session.getStatus()).toBe('signed-in')

    // 화면의 로그아웃 버튼은 `useSession().signOut` — 이 함수다.
    await session.signOut()

    expect(session.getStatus()).toBe('signed-out')
    expect(storage.value).toBeNull()
    expect(all.some((request) => request.path === '/auth/logout')).toBe(true)
  })
})

describe('계정 삭제 (ACC-5)', () => {
  const deletes = (all: FakeRequest[]) => all.filter((request) => request.path === '/me/delete')

  /** `/me/delete` 는 `respond` 가, 나머지 `/me` 는 계정 정보가 답한다. */
  const withDelete = (respond: () => FakeResponse) =>
    loaded((request) => (request.path === '/me/delete' ? respond() : ok(account())))

  const deleting = (store: AccountStore) =>
    vi.waitFor(() => {
      if (store.getState().removal?.deleting) throw new Error('아직 지우는 중')
    })

  it('확인 입력은 계정의 이메일과 같아야 한다 — 앞뒤 공백과 대소문자는 가리지 않는다', () => {
    expect(emailMatches('user@example.com', 'user@example.com')).toBe(true)
    expect(emailMatches('  User@Example.COM ', 'user@example.com')).toBe(true)
    expect(emailMatches('user@example.co', 'user@example.com')).toBe(false)
    expect(emailMatches('other@example.com', 'user@example.com')).toBe(false)
    expect(emailMatches('', 'user@example.com')).toBe(false)
  })

  it('계정 정보를 받기 전에는 삭제 확인을 열 수 없다 — 확인할 이메일을 모른다', async () => {
    const { store } = await setup(() => ({ status: 500, body: errorBody('INTERNAL') }))
    store.start()
    await settled(store)

    store.beginDelete()

    expect(store.getState().removal).toBeNull()
  })

  it('확인을 열면 입력이 비어 있고, 닫으면 아무것도 보내지 않는다. 다시 열면 또 비어 있다', async () => {
    const { store, all, session } = await withDelete(() => ({ status: 204 }))

    store.beginDelete()
    expect(store.getState().removal).toEqual({ draft: '', deleting: false, failure: null })
    store.setDeleteDraft('user@example.com')
    store.cancelDelete()

    expect(store.getState().removal).toBeNull()
    store.beginDelete()
    expect(store.getState().removal?.draft).toBe('')
    expect(deletes(all)).toHaveLength(0)
    expect(session.getStatus()).toBe('signed-in')
  })

  it('이메일이 맞지 않으면 서버에 보내지 않는다', async () => {
    const { store, all, session } = await withDelete(() => ({ status: 204 }))
    store.beginDelete()
    store.setDeleteDraft('other@example.com')

    await store.confirmDelete()

    expect(deletes(all)).toHaveLength(0)
    expect(store.getState().removal).toMatchObject({ deleting: false, failure: null })
    expect(session.getStatus()).toBe('signed-in')
  })

  it('이메일이 맞으면 서버에 확인 이메일을 보내 지우고, 세션이 끝나 기기의 토큰이 지워진다', async () => {
    const { store, all, session, storage } = await withDelete(() => ({ status: 204 }))
    expect(storage.value).not.toBeNull()
    store.beginDelete()
    store.setDeleteDraft('  User@example.com ')

    await store.confirmDelete()

    expect(deletes(all)).toHaveLength(1)
    expect(deletes(all)[0]).toMatchObject({ method: 'POST', body: { email: 'User@example.com' } })
    expect(session.getStatus()).toBe('signed-out')
    expect(storage.value).toBeNull()
    // 지운 계정의 세션을 서버에서 따로 끝낼 것은 없다.
    expect(all.some((request) => request.path === '/auth/logout')).toBe(false)
  })

  it('지우는 동안에는 다시 보내지 않고, 입력을 바꾸거나 닫을 수도 없다', async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    const context = await loaded((request) =>
      request.path === '/me/delete' ? { status: 204 } : ok(account()),
    )
    const { store, all } = context
    // 응답을 붙들어 둔다.
    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      const response = await realFetch(...args)
      await gate
      return response
    })
    store.beginDelete()
    store.setDeleteDraft('user@example.com')

    const first = store.confirmDelete()
    expect(store.getState().removal).toMatchObject({ deleting: true })
    await store.confirmDelete()
    store.setDeleteDraft('바꾼 값')
    store.cancelDelete()
    expect(store.getState().removal).toMatchObject({ draft: 'user@example.com', deleting: true })

    release?.()
    await first
    expect(deletes(all)).toHaveLength(1)
  })

  it('서버가 이메일이 다르다고 하면 이유를 남기고 확인과 입력을 그대로 둔다', async () => {
    const { store, session, storage } = await withDelete(() => ({
      status: 400,
      body: errorBody('ACCOUNT_EMAIL_MISMATCH'),
    }))
    store.beginDelete()
    store.setDeleteDraft('user@example.com')

    await store.confirmDelete()
    await deleting(store)

    expect(store.getState().removal).toEqual({
      draft: 'user@example.com',
      deleting: false,
      failure: 'mismatch',
    })
    expect(session.getStatus()).toBe('signed-in')
    expect(storage.value).not.toBeNull()
  })

  it('서버에 닿지 못했을 때와 그 밖의 실패를 구분하고, 다시 하면 지운다', async () => {
    let response: FakeResponse = 'offline'
    const { store, all, session } = await withDelete(() => response)
    store.beginDelete()
    store.setDeleteDraft('user@example.com')

    await store.confirmDelete()
    expect(store.getState().removal?.failure).toBe('unreachable')

    response = { status: 500, body: errorBody('INTERNAL') }
    await store.confirmDelete()
    expect(store.getState().removal?.failure).toBe('failed')
    expect(session.getStatus()).toBe('signed-in')

    response = { status: 204 }
    await store.confirmDelete()
    expect(deletes(all)).toHaveLength(3)
    expect(session.getStatus()).toBe('signed-out')
  })

  it('입력을 고치면 실패 이유가 지워진다', async () => {
    const { store } = await withDelete(() => ({ status: 500, body: errorBody('INTERNAL') }))
    store.beginDelete()
    store.setDeleteDraft('user@example.com')
    await store.confirmDelete()
    expect(store.getState().removal?.failure).toBe('failed')

    store.setDeleteDraft('user@example.co')

    expect(store.getState().removal).toMatchObject({ draft: 'user@example.co', failure: null })
  })

  it('실패 이유마다 문구가 다르다', () => {
    const ko = stringsFor('ko')
    expect(deleteMessage('mismatch', ko)).toBe('계정의 이메일과 달라요. 다시 확인해 주세요.')
    expect(deleteMessage('unreachable', ko)).toBe(ko.unreachable)
    expect(deleteMessage('failed', ko)).toBe('계정을 삭제하지 못했어요. 다시 시도해 주세요.')
    expect(deleteMessage(null, ko)).toBeNull()
  })

  it('문구는 한국어와 영어가 있다', () => {
    expect(stringsFor('ko').account).toMatchObject({
      deleteAccount: '계정 삭제',
      deleteTitle: '계정을 삭제할까요?',
      deleteDesc: '저장한 것과 메모, 요약이 모두 영구히 삭제돼요. 되돌릴 수 없어요.',
      deleteEmailLabel: '확인을 위해 계정 이메일을 입력해 주세요.',
      deleteConfirm: '삭제하기',
    })
    expect(stringsFor('en').account).toMatchObject({
      deleteAccount: 'Delete account',
      deleteTitle: 'Delete your account?',
      deleteDesc:
        'Everything you saved, with its notes and summaries, will be deleted for good. This can’t be undone.',
      deleteEmailLabel: 'Type your account email to confirm.',
      deleteConfirm: 'Delete account',
    })
  })
})
