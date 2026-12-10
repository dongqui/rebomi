import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { Capture } from '../capture/capture-tab.js'
import {
  accessExpired,
  errorBody,
  fakeApi,
  refreshRejected,
  refreshed,
  saved,
  type FakeRequest,
  type FakeResponse,
} from '../test/fake-api.js'
import { Popup } from './Popup.js'

const ARTICLE: Capture = {
  kind: 'page',
  url: 'https://example.com/posts/1?utm_source=x',
  tabTitle: '탭 제목',
  page: { title: '기사 제목', description: '설명', imageUrl: null, body: '사용자가 보던 본문' },
}

function setup(
  handler: (request: FakeRequest) => FakeResponse,
  options: { capture?: () => Promise<Capture>; strict?: boolean; locale?: 'ko' | 'en' } = {},
) {
  const fake = fakeApi(handler)
  const openLogin = vi.fn()
  const openApp = vi.fn()
  const openPlan = vi.fn()
  const capture = vi.fn(options.capture ?? (() => Promise.resolve(ARTICLE)))
  const popup = (
    <Popup
      client={fake.client}
      tokens={fake.tokens}
      openLogin={openLogin}
      openApp={openApp}
      openPlan={openPlan}
      capture={capture}
      locale={options.locale ?? 'ko'}
    />
  )
  render(options.strict ? <StrictMode>{popup}</StrictMode> : popup)
  return { ...fake, openLogin, openApp, openPlan, capture }
}

const refreshes = (requests: FakeRequest[]) =>
  requests.filter((request) => request.path === '/auth/refresh')
const saves = (requests: FakeRequest[]) =>
  requests.filter((request) => request.path === '/contents')

/** 로그인돼 있고 저장이 `response` 로 끝나는 서버. */
const signedIn =
  (response: FakeResponse) =>
  (request: FakeRequest): FakeResponse =>
    request.path === '/auth/refresh' ? refreshed() : response

describe('확장 팝업의 로그인 상태', () => {
  it('웹에 로그인돼 있으면 따로 로그인하지 않고 그 계정으로 인증된 요청을 보낸다', async () => {
    const { requests, openLogin } = setup(signedIn(saved('created')))

    expect(await screen.findByText('저장했어요')).toBeTruthy()

    // 갱신 토큰은 웹의 쿠키뿐이다. 확장은 쿠키를 실어 보낼 뿐 본문에 토큰을 넣지 않는다.
    const [refresh] = refreshes(requests)
    expect(refresh?.credentials).toBe('include')
    expect(refresh?.body).toEqual({})

    expect(saves(requests)[0]?.authorization).toBe('Bearer access-1')
    expect(openLogin).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: '로그인' })).toBeNull()
  })

  it('웹에 로그인돼 있지 않으면 저장하지 않고 로그인이 필요하다고 알리며, 버튼이 웹 로그인 페이지를 연다', async () => {
    const { requests, openLogin, capture } = setup(() => refreshRejected)

    expect(await screen.findByText('로그인하면 저장할 수 있어요')).toBeTruthy()
    // 알리기만 한다. 누르기 전에는 탭을 열지 않는다.
    expect(openLogin).not.toHaveBeenCalled()
    // 로그인하지 않았으면 페이지를 읽지도 보내지도 않는다.
    expect(capture).not.toHaveBeenCalled()
    expect(saves(requests)).toHaveLength(0)

    await userEvent.click(screen.getByRole('button', { name: '로그인' }))

    expect(openLogin).toHaveBeenCalledTimes(1)
  })

  it('확인이 끝나기 전에는 로그인 여부도 저장 결과도 말하지 않는다', () => {
    setup(signedIn(saved('created')))

    expect(screen.getByText('확인하는 중…')).toBeTruthy()
    expect(screen.queryByText('저장했어요')).toBeNull()
    expect(screen.queryByText('로그인하면 저장할 수 있어요')).toBeNull()
  })

  it('서버에 닿지 못하면 로그인이 필요하다고 하지 않고 오류를 보이며, 다시 시도하면 저장된다', async () => {
    let online = false
    setup((request) => {
      if (!online) return 'offline'
      return request.path === '/auth/refresh' ? refreshed() : saved('created')
    })

    expect((await screen.findByRole('alert')).textContent).toMatch(/서버에 연결할 수 없어요/)
    expect(screen.queryByRole('button', { name: '로그인' })).toBeNull()

    online = true
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }))

    expect(await screen.findByText('저장했어요')).toBeTruthy()
  })

  it('액세스 토큰이 만료되면 알아서 갱신하고 요청을 다시 보낸다 — 다시 로그인하지 않는다', async () => {
    let issued = 0
    const { requests, openLogin } = setup((request) => {
      if (request.path === '/auth/refresh') return refreshed(`access-${++issued}`)
      return request.authorization === 'Bearer access-1' ? accessExpired : saved('created')
    })

    expect(await screen.findByText('저장했어요')).toBeTruthy()

    expect(refreshes(requests)).toHaveLength(2)
    expect(saves(requests).map((request) => request.authorization)).toEqual([
      'Bearer access-1',
      'Bearer access-2',
    ])
    expect(openLogin).not.toHaveBeenCalled()
  })

  it('사용 중에 갱신이 거부되면 로그인이 필요한 상태로 돌아간다', async () => {
    let refreshCount = 0
    setup((request) => {
      if (request.path === '/auth/refresh') {
        return ++refreshCount === 1 ? refreshed() : refreshRejected
      }
      return accessExpired
    })

    expect(await screen.findByRole('button', { name: '로그인' })).toBeTruthy()
    await waitFor(() => expect(screen.queryByText('저장했어요')).toBeNull())
  })
})

describe('확장 팝업의 저장', () => {
  it('열면 바로 지금 페이지를 본문과 함께 저장하고, 성공과 추출 수준을 보인다', async () => {
    const { requests, capture } = setup(signedIn(saved('created', { extractionLevel: 'full' })))

    expect(await screen.findByText('저장했어요')).toBeTruthy()
    expect(screen.getByText('기사 제목')).toBeTruthy()
    expect(screen.getByText('example.com · 본문까지 저장')).toBeTruthy()

    // 캡처 전에 안내로 막지 않는다 — 누를 것 없이 한 번에 끝난다.
    expect(capture).toHaveBeenCalledTimes(1)
    expect(saves(requests)).toHaveLength(1)
    expect(saves(requests)[0]).toMatchObject({
      method: 'POST',
      body: {
        url: 'https://example.com/posts/1?utm_source=x',
        source: 'extension',
        title: '기사 제목',
        description: '설명',
        body: '사용자가 보던 본문',
      },
    })
  })

  it('이미 저장한 페이지면 중복이라고 알린다', async () => {
    setup(signedIn(saved('duplicate', { extractionLevel: 'full' })))

    expect(await screen.findByText('이미 저장한 페이지예요')).toBeTruthy()
    expect(screen.queryByText('저장했어요')).toBeNull()
    expect(screen.getByText('example.com · 본문까지 저장')).toBeTruthy()
  })

  it('휴지통에 있던 페이지면 되살렸다고 알린다', async () => {
    setup(signedIn(saved('restored', { extractionLevel: 'full' })))

    expect(await screen.findByText('휴지통에서 되살렸어요')).toBeTruthy()
    expect(screen.queryByText('저장했어요')).toBeNull()
    expect(screen.queryByText(/이미 저장한/)).toBeNull()
    expect(screen.getByText('example.com · 본문까지 저장')).toBeTruthy()
  })

  it('본문을 뽑지 못한 페이지도 저장되고 추출 수준이 낮게 표시된다', async () => {
    const { requests } = setup(signedIn(saved('created', { extractionLevel: 'metadata_only' })), {
      capture: () =>
        Promise.resolve({
          kind: 'page',
          url: 'https://example.com/app',
          tabTitle: '탭 제목',
          page: null,
        }),
    })

    expect(await screen.findByText('저장했어요')).toBeTruthy()
    expect(screen.getByText('example.com · 주소와 제목만 저장')).toBeTruthy()
    expect(saves(requests)[0]?.body).toEqual({
      url: 'https://example.com/app',
      source: 'extension',
      title: '탭 제목',
    })
  })

  it('저장할 수 없는 탭에서는 이유를 보이고 서버에 보내지 않는다', async () => {
    const { requests } = setup(signedIn(saved('created')), {
      capture: () => Promise.resolve({ kind: 'unsupported' }),
    })

    expect(await screen.findByText('저장할 수 없는 페이지예요')).toBeTruthy()
    expect(saves(requests)).toHaveLength(0)
    expect(screen.queryByText('저장했어요')).toBeNull()
  })

  it('API에 닿지 못하면 실패를 보이고 성공으로 보이지 않으며, 다시 시도하면 저장된다', async () => {
    let online = true
    const { capture } = setup((request) => {
      if (request.path === '/auth/refresh') return refreshed()
      return online ? saved('created') : 'offline'
    })
    online = false

    expect((await screen.findByRole('alert')).textContent).toMatch(/저장하지 못했어요/)
    expect(screen.queryByText('저장했어요')).toBeNull()

    online = true
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }))

    expect(await screen.findByText('저장했어요')).toBeTruthy()
    expect(capture).toHaveBeenCalledTimes(2)
  })

  it('서버가 저장을 거부하면 실패와 코드를 보인다', async () => {
    setup(
      signedIn({ status: 400, body: { error: { code: 'VALIDATION_FAILED', message: '거부' } } }),
    )

    expect((await screen.findByRole('alert')).textContent).toMatch(/VALIDATION_FAILED/)
    expect(screen.queryByText('저장했어요')).toBeNull()
  })

  it('화면이 두 번 그려져도(StrictMode) 한 번만 저장한다', async () => {
    const { requests, capture } = setup(signedIn(saved('created')), { strict: true })

    expect(await screen.findByText('저장했어요')).toBeTruthy()
    expect(capture).toHaveBeenCalledTimes(1)
    expect(saves(requests)).toHaveLength(1)
  })
})

/** 읽기 전용 계정의 저장에 서버가 하는 답 (billing BILL-7). */
const readOnlyRefused: FakeResponse = { status: 403, body: errorBody('PAID_PLAN_REQUIRED') }

describe('확장 팝업의 읽기 전용 안내 (Issue #222)', () => {
  it('읽기 전용이라 저장이 거부되면 "저장하지 못했어요" 대신 이유를 보이고, 버튼이 웹의 요금제 화면을 연다', async () => {
    const { requests, openPlan, openLogin } = setup(signedIn(readOnlyRefused))

    expect((await screen.findByRole('alert')).textContent).toBe(
      '지금은 저장할 수 없어요체험이나 구독이 끝났어요. 구독하면 다시 저장할 수 있어요.',
    )
    expect(screen.queryByText('저장하지 못했어요')).toBeNull()
    expect(screen.queryByText(/PAID_PLAN_REQUIRED/)).toBeNull()
    expect(screen.queryByText('저장했어요')).toBeNull()
    // 다시 시도해도 같은 답이다 — 다시 시도도, 저장하려던 페이지의 줄도 없다.
    expect(screen.queryByRole('button', { name: '다시 시도' })).toBeNull()
    expect(screen.queryByText('기사 제목')).toBeNull()
    expect(screen.getByRole('button', { name: 'Rebomi 열기' })).toBeTruthy()
    // 요금제를 미리 묻지 않는다. 저장을 한 번 보내고 그 답을 따른다.
    expect(saves(requests)).toHaveLength(1)
    expect(requests.map((request) => request.path)).toEqual(['/auth/refresh', '/contents'])

    // 알리기만 한다. 누르기 전에는 탭을 열지 않는다.
    expect(openPlan).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: '구독하기' }))

    expect(openPlan).toHaveBeenCalledTimes(1)
    expect(openLogin).not.toHaveBeenCalled()
    expect(saves(requests)).toHaveLength(1)
  })

  it('읽기 전용 안내도 브라우저가 한국어가 아니면 영어다', async () => {
    setup(signedIn(readOnlyRefused), { locale: 'en' })

    expect(await screen.findByText('You can’t save right now')).toBeTruthy()
    expect(
      screen.getByText('Your trial or subscription has ended. Subscribe to save again.'),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Subscribe' })).toBeTruthy()
    expect(screen.queryByText('Couldn’t save this page')).toBeNull()
  })

  it('다른 이유로 거부된(403) 저장은 전처럼 실패와 다시 시도를 보인다', async () => {
    const { openPlan } = setup(signedIn({ status: 403, body: errorBody('FORBIDDEN') }))

    expect((await screen.findByRole('alert')).textContent).toMatch(/저장하지 못했어요.*FORBIDDEN/)
    expect(screen.getByText('기사 제목')).toBeTruthy()
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeTruthy()
    expect(screen.queryByText('지금은 저장할 수 없어요')).toBeNull()
    expect(screen.queryByRole('button', { name: '구독하기' })).toBeNull()
    expect(openPlan).not.toHaveBeenCalled()
  })

  it('저장이 되는 계정(체험·유료)에는 읽기 전용 안내가 없다', async () => {
    const { openPlan } = setup(signedIn(saved('created')))

    expect(await screen.findByText('저장했어요')).toBeTruthy()
    expect(screen.getByRole('button', { name: '실행 취소' })).toBeTruthy()
    expect(screen.queryByText('지금은 저장할 수 없어요')).toBeNull()
    expect(screen.queryByRole('button', { name: '구독하기' })).toBeNull()
    expect(openPlan).not.toHaveBeenCalled()
  })
})

const trashes = (requests: FakeRequest[]) =>
  requests.filter((request) => request.path.endsWith('/trash'))

/** 저장과 삭제(휴지통)를 받는 서버. 삭제한 뒤에 다시 저장하면 되살렸다고 답한다. */
function savingServer(options: { trash?: () => FakeResponse } = {}) {
  let trashed = false
  return (request: FakeRequest): FakeResponse => {
    if (request.path === '/auth/refresh') return refreshed()
    if (request.path.endsWith('/trash')) {
      if (options.trash) return options.trash()
      trashed = true
      const response = saved('created')
      return response === 'offline'
        ? response
        : { status: 200, body: (response.body as { content: unknown }).content }
    }
    const response = saved(trashed ? 'restored' : 'created')
    trashed = false
    return response
  }
}

describe('확장 팝업의 모양과 되돌리기 (Issue #202)', () => {
  it('저장하는 동안 무엇을 저장하는지 보이고, 끝나면 사이트와 추출 수준을 함께 보인다', async () => {
    let finish: (capture: Capture) => void = () => {}
    setup(savingServer(), {
      capture: () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    })

    expect(await screen.findByText('저장하는 중…')).toBeTruthy()
    expect(screen.queryByText('기사 제목')).toBeNull()

    finish(ARTICLE)

    expect(await screen.findByText('저장했어요')).toBeTruthy()
    expect(screen.getByText('기사 제목')).toBeTruthy()
    expect(screen.getByText('example.com · 본문까지 저장')).toBeTruthy()
  })

  it('"실행 취소"를 누르면 그 콘텐츠를 휴지통으로 보내고, "다시 저장"을 누르면 돌아온다', async () => {
    const { requests } = setup(savingServer())

    await userEvent.click(await screen.findByRole('button', { name: '실행 취소' }))

    expect(await screen.findByText('삭제했어요')).toBeTruthy()
    expect(trashes(requests)).toHaveLength(1)
    expect(trashes(requests)[0]).toMatchObject({
      method: 'POST',
      path: '/contents/0b0e7c7e-7b1f-4d0a-9d55-0d6f2f1f6a11/trash',
    })
    expect(screen.queryByText('기사 제목')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: '다시 저장' }))

    expect(await screen.findByText('휴지통에서 되살렸어요')).toBeTruthy()
    expect(saves(requests)).toHaveLength(2)
  })

  it('이미 저장한 페이지에서는 되돌리기가 "삭제"다', async () => {
    setup(signedIn(saved('duplicate')))

    expect(await screen.findByRole('button', { name: '삭제' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '실행 취소' })).toBeNull()
  })

  it('삭제하지 못하면 알리고, 다시 시도할 수 있다', async () => {
    let online = false
    const { requests } = setup(
      savingServer({
        trash: () => {
          if (!online) return 'offline'
          const response = saved('created')
          return response === 'offline'
            ? response
            : { status: 200, body: (response.body as { content: unknown }).content }
        },
      }),
    )

    await userEvent.click(await screen.findByRole('button', { name: '실행 취소' }))

    expect((await screen.findByRole('alert')).textContent).toMatch(/삭제하지 못했어요/)
    expect(screen.queryByText('삭제했어요')).toBeNull()

    online = true
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }))

    expect(await screen.findByText('삭제했어요')).toBeTruthy()
    expect(trashes(requests)).toHaveLength(2)
  })

  it('"Rebomi 열기"가 웹 앱을 연다. 로그인하지 않았으면 그 줄이 없다', async () => {
    const signed = setup(savingServer())
    await userEvent.click(await screen.findByRole('button', { name: 'Rebomi 열기' }))
    expect(signed.openApp).toHaveBeenCalledTimes(1)
  })

  it('로그인하지 않았으면 "Rebomi 열기"가 없다', async () => {
    setup(() => refreshRejected)

    expect(await screen.findByRole('button', { name: '로그인' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Rebomi 열기' })).toBeNull()
  })

  it('브라우저가 한국어가 아니면 영어로 보인다', async () => {
    setup(savingServer(), { locale: 'en' })

    expect(await screen.findByText('Saved')).toBeTruthy()
    expect(screen.getByText('example.com · Page text saved')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy()
  })
})
