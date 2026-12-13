import type { ImportedFolder, ResurfacingSettings } from '@rebomi/api-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stringsFor } from '../strings'
import { errorBody, fakeApp, loggedIn, type FakeRequest, type FakeResponse } from '../test/fake-api'
import {
  createSettingsStore,
  folderCountText,
  mailSwitch,
  saveFailureText,
  type SettingsStore,
} from './settings-store'

afterEach(() => {
  vi.unstubAllGlobals()
})

const FOLDERS: ImportedFolder[] = [
  { path: '개발 / 프론트엔드', count: 1212 },
  { path: '읽을거리', count: 128 },
]

type Options = {
  settings?: Partial<ResurfacingSettings>
  folders?: ImportedFolder[]
  get?: () => FakeResponse | undefined
  put?: (request: FakeRequest) => FakeResponse | undefined
  noAccount?: boolean
}

/** 설정을 기억하는 가짜 서버와 로그인한 앱. `open` 은 화면을 여는 것이다 — 상태를 새로 만들고 받는다. */
async function setup(options: Options = {}) {
  let saved: ResurfacingSettings = {
    frequency: 'thrice_weekly',
    includedFolders: [],
    timezone: null,
    emailEnabled: false,
    ...options.settings,
  }
  const app = fakeApp((request) => {
    if (request.path === '/auth/login') return loggedIn
    if (request.path === '/me') {
      return options.noAccount
        ? { status: 500, body: errorBody('INTERNAL') }
        : {
            status: 200,
            body: {
              id: '2f1c1c5e-6f0b-4c0e-9d57-0b5a1b1f8a11',
              email: 'mina.park@example.com',
              name: '박민아',
              plan: 'trial',
              locale: 'ko',
              loginProviders: ['google'],
            },
          }
    }
    if (request.path === '/contents/folders') {
      return { status: 200, body: { folders: options.folders ?? [] } }
    }
    if (request.path === '/resurfacing/settings' && request.method === 'GET') {
      return options.get?.() ?? { status: 200, body: saved }
    }
    if (request.path === '/resurfacing/settings' && request.method === 'PUT') {
      const replaced = options.put?.(request)
      if (replaced) return replaced
      const patch = request.body as Partial<ResurfacingSettings>
      saved = {
        ...saved,
        ...patch,
        includedFolders: patch.includedFolders
          ? [...patch.includedFolders].sort()
          : saved.includedFolders,
      }
      return { status: 200, body: saved }
    }
    return { status: 404, body: errorBody('NOT_FOUND') }
  })
  await app.session.signIn('google', 'provider-id-token')

  const open = async (): Promise<SettingsStore> => {
    const store = createSettingsStore({ client: app.api })
    store.start()
    await vi.waitFor(() => expect(store.getState().load.kind).not.toBe('loading'))
    return store
  }
  const puts = () =>
    app.requests
      .filter((r) => r.path === '/resurfacing/settings' && r.method === 'PUT')
      .map((r) => r.body)
  /** 보낸 것이 모두 끝날 때까지 기다린다. */
  const settled = (count: number) => vi.waitFor(() => expect(puts()).toHaveLength(count))
  return { open, puts, settled, saved: () => saved, requests: app.requests }
}

const values = (store: SettingsStore) => store.getState().values!

describe('재노출 설정을 받는다', () => {
  it('정한 적 없으면 주 3회, 포함한 폴더 없음, 메일 수신 꺼짐이다', async () => {
    const { open } = await setup({ folders: FOLDERS })
    const store = await open()

    expect(store.getState().load).toEqual({ kind: 'ready' })
    expect(values(store)).toEqual({
      frequency: 'thrice_weekly',
      includedFolders: [],
      emailEnabled: false,
    })
    expect(store.getState().folders).toEqual(FOLDERS)
    expect(store.getState().failure).toBeNull()
  })

  it('받기 전에는 값이 없고 바꿀 수 없다', async () => {
    const { puts } = await setup()
    const app = fakeApp(() => 'offline')
    const store = createSettingsStore({ client: app.api })

    expect(store.getState().load).toEqual({ kind: 'loading' })
    expect(store.getState().values).toBeNull()
    store.setFrequency('daily')
    store.toggleFolder('읽을거리')
    store.setEmailEnabled(true)
    expect(store.getState().values).toBeNull()
    expect(puts()).toHaveLength(0)
  })

  it('계정 이메일을 함께 받는다. 받지 못해도 설정은 쓸 수 있다', async () => {
    const withAccount = await (await setup()).open()
    await vi.waitFor(() => expect(withAccount.getState().email).toBe('mina.park@example.com'))

    const without = await (await setup({ noAccount: true })).open()
    expect(without.getState().email).toBeNull()
    expect(without.getState().load).toEqual({ kind: 'ready' })
  })

  it('받지 못하면 이유를 남기고, 다시 시도하면 받는다', async () => {
    let response: FakeResponse | undefined = 'offline'
    const { open } = await setup({ get: () => response })
    const store = await open()

    expect(store.getState().load).toEqual({ kind: 'failed', reason: 'unreachable' })
    expect(store.getState().values).toBeNull()

    response = { status: 500, body: errorBody('INTERNAL') }
    store.retry()
    await vi.waitFor(() =>
      expect(store.getState().load).toEqual({ kind: 'failed', reason: 'failed' }),
    )

    response = undefined
    store.retry()
    await vi.waitFor(() => expect(store.getState().load).toEqual({ kind: 'ready' }))
    expect(values(store).frequency).toBe('thrice_weekly')
  })

  it('start 를 여러 번 불러도 한 번만 받는다', async () => {
    const { open, requests } = await setup()
    const store = await open()
    store.start()
    store.start()

    expect(requests.filter((r) => r.path === '/resurfacing/settings')).toHaveLength(1)
  })
})

describe('빈도 (RES-6)', () => {
  it('바꾸면 화면에 먼저 반영하고 저장한다. 화면을 다시 열어도 남아 있다', async () => {
    const { open, puts, settled } = await setup()
    const store = await open()

    store.setFrequency('daily')
    expect(values(store).frequency).toBe('daily')
    await settled(1)
    expect(puts()).toEqual([{ frequency: 'daily' }])

    expect(values(await open()).frequency).toBe('daily')
  })

  it('끌 수 있고 다시 열어도 꺼져 있다. 메일 수신 동의는 지우지 않는다', async () => {
    const { open, settled, saved } = await setup({ settings: { emailEnabled: true } })
    const store = await open()

    store.setFrequency('off')
    await settled(1)

    expect(saved()).toMatchObject({ frequency: 'off', emailEnabled: true })
    const reopened = await open()
    expect(values(reopened).frequency).toBe('off')
    expect(mailSwitch(values(reopened))).toEqual({ on: false, disabled: true })

    reopened.setFrequency('weekly')
    await settled(2)
    expect(mailSwitch(values(reopened))).toEqual({ on: true, disabled: false })
  })

  it('저장하지 못하면 고르기 전으로 되돌리고 이유를 남긴다. 다시 바꾸면 이유를 지운다', async () => {
    let response: FakeResponse | undefined = { status: 500, body: errorBody('INTERNAL') }
    const { open, settled } = await setup({ put: () => response })
    const store = await open()

    store.setFrequency('daily')
    await vi.waitFor(() => expect(store.getState().failure).toBe('failed'))
    expect(values(store).frequency).toBe('thrice_weekly')

    response = 'offline'
    store.setFrequency('weekly')
    expect(store.getState().failure).toBeNull()
    await vi.waitFor(() => expect(store.getState().failure).toBe('unreachable'))
    expect(values(store).frequency).toBe('thrice_weekly')

    response = undefined
    store.setFrequency('weekly')
    await settled(3)
    await vi.waitFor(() => expect(values(store).frequency).toBe('weekly'))
    expect(store.getState().failure).toBeNull()
  })

  it('읽기 전용 계정이라 거부되면(403 PAID_PLAN_REQUIRED) 되돌리고 그 이유를 남긴다', async () => {
    const { open } = await setup({
      put: () => ({ status: 403, body: errorBody('PAID_PLAN_REQUIRED') }),
    })
    const store = await open()

    store.setFrequency('daily')

    await vi.waitFor(() => expect(store.getState().failure).toBe('readOnly'))
    expect(values(store).frequency).toBe('thrice_weekly')
  })

  it('같은 값을 다시 고르면 보내지 않는다', async () => {
    const { open, puts } = await setup()
    const store = await open()

    store.setFrequency('thrice_weekly')
    await Promise.resolve()

    expect(puts()).toHaveLength(0)
  })
})

describe('가져온 폴더 (RES-3)', () => {
  it('폴더를 넣고 빼면 목록 전체를 저장한다. 다시 열어도 남아 있다', async () => {
    const { open, puts, settled } = await setup({ folders: FOLDERS })
    const store = await open()

    store.toggleFolder('읽을거리')
    expect(values(store).includedFolders).toEqual(['읽을거리'])
    await settled(1)
    expect(puts()).toEqual([{ includedFolders: ['읽을거리'] }])

    const reopened = await open()
    expect(values(reopened).includedFolders).toEqual(['읽을거리'])

    reopened.toggleFolder('읽을거리')
    await settled(2)
    expect(puts()[1]).toEqual({ includedFolders: [] })
    expect(values(await open()).includedFolders).toEqual([])
  })

  it('보내는 동안 또 바꾼 것은 앞의 요청이 끝난 뒤에 이어서 보낸다 — 마지막에 고른 대로 남는다', async () => {
    const { open, puts, saved } = await setup({ folders: FOLDERS })
    const store = await open()

    store.toggleFolder('읽을거리')
    store.toggleFolder('개발 / 프론트엔드')
    store.setFrequency('daily')

    await vi.waitFor(() =>
      expect(saved()).toMatchObject({
        frequency: 'daily',
        includedFolders: ['개발 / 프론트엔드', '읽을거리'],
      }),
    )
    // 요청이 겹치지 않는다: 첫 요청, 그리고 그 사이 바뀐 것을 묶은 요청.
    expect(puts()).toEqual([
      { includedFolders: ['읽을거리'] },
      { frequency: 'daily', includedFolders: ['읽을거리', '개발 / 프론트엔드'] },
    ])
    expect(store.getState().failure).toBeNull()
  })

  it('저장하지 못하면 고르기 전으로 되돌리고 이유를 남긴다', async () => {
    const { open } = await setup({
      folders: FOLDERS,
      settings: { includedFolders: ['읽을거리'] },
      put: () => ({ status: 500, body: errorBody('INTERNAL') }),
    })
    const store = await open()

    store.toggleFolder('개발 / 프론트엔드')
    expect(values(store).includedFolders).toEqual(['읽을거리', '개발 / 프론트엔드'])

    await vi.waitFor(() => expect(store.getState().failure).toBe('failed'))
    expect(values(store).includedFolders).toEqual(['읽을거리'])
  })

  it('실패한 항목만 되돌린다 — 그 사이 바꾼 다른 항목은 이어서 저장한다', async () => {
    let first = true
    const { open, saved } = await setup({
      folders: FOLDERS,
      put: () => {
        if (!first) return undefined
        first = false
        return { status: 500, body: errorBody('INTERNAL') }
      },
    })
    const store = await open()

    store.toggleFolder('읽을거리')
    store.setEmailEnabled(true)

    await vi.waitFor(() => expect(saved().emailEnabled).toBe(true))
    expect(values(store)).toMatchObject({ includedFolders: [], emailEnabled: true })
    expect(store.getState().failure).toBe('failed')
  })
})

describe('이메일 수신 (RES-8)', () => {
  it('기본은 꺼짐이고, 켜고 끄면 저장된다. 다시 열어도 남아 있다', async () => {
    const { open, puts, settled } = await setup()
    const store = await open()
    expect(mailSwitch(values(store))).toEqual({ on: false, disabled: false })

    store.setEmailEnabled(true)
    expect(values(store).emailEnabled).toBe(true)
    await settled(1)
    expect(puts()).toEqual([{ emailEnabled: true }])

    const reopened = await open()
    expect(values(reopened).emailEnabled).toBe(true)

    reopened.setEmailEnabled(false)
    await settled(2)
    expect(values(await open()).emailEnabled).toBe(false)
  })

  it('저장하지 못하면 꺼진 채로 되돌리고 이유를 남긴다', async () => {
    const { open } = await setup({ put: () => 'offline' })
    const store = await open()

    store.setEmailEnabled(true)

    await vi.waitFor(() => expect(store.getState().failure).toBe('unreachable'))
    expect(values(store).emailEnabled).toBe(false)
  })
})

describe('문구', () => {
  const ko = stringsFor('ko')
  const en = stringsFor('en')

  it('빈도 네 선택지의 이름과 설명이 한국어와 영어로 있다', () => {
    expect(Object.keys(ko.settings.frequencies)).toEqual([
      'off',
      'weekly',
      'thrice_weekly',
      'daily',
    ])
    expect(ko.settings.frequencies.thrice_weekly).toEqual({
      label: '주 3회',
      desc: '월 · 수 · 금요일',
    })
    expect(en.settings.frequencies.off).toEqual({ label: 'Off', desc: 'Nothing is brought back.' })
    expect(ko.settings.title).toBe('재노출 설정')
    expect(en.settings.title).toBe('Resurfacing settings')
  })

  it('폴더의 콘텐츠 수는 세 자리마다 끊고, 영어는 하나일 때가 다르다', () => {
    expect(folderCountText(128, ko)).toBe('128개')
    expect(folderCountText(1212, ko)).toBe('1,212개')
    expect(folderCountText(1, ko)).toBe('1개')
    expect(folderCountText(1212, en)).toBe('1,212 items')
    expect(folderCountText(1, en)).toBe('1 item')
  })

  it('메일이 갈 주소를 알면 보이고, 모르면 주소 없이 안내한다', () => {
    expect(ko.settings.mailDesc('mina.park@example.com')).toBe(
      '같은 날 mina.park@example.com 주소로 보내 드려요.',
    )
    expect(ko.settings.mailDesc(null)).toBe('같은 날 계정 이메일로 보내 드려요.')
    expect(en.settings.mailDesc('mina.park@example.com')).toBe(
      'Sent to mina.park@example.com on the same days.',
    )
  })

  it('저장하지 못한 이유를 말로 옮긴다', () => {
    expect(saveFailureText(null, ko)).toBeNull()
    expect(saveFailureText('failed', ko)).toBe('저장하지 못했어요. 다시 시도해 주세요.')
    expect(saveFailureText('unreachable', ko)).toBe(ko.unreachable)
    expect(saveFailureText('failed', en)).toBe('We couldn’t save that. Please try again.')
    // 읽기 전용이라 거부된 것은 다시 시도하라고 하지 않는다.
    expect(saveFailureText('readOnly', ko)).toBe('체험이나 구독이 끝나서 바꿀 수 없어요.')
    expect(saveFailureText('readOnly', en)).toBe(
      'Your trial or subscription has ended, so you can’t change this.',
    )
  })
})
