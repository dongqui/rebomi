import type { SaveWaitlistResponseRequest } from '@rebomi/api-contract'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { ApiError, createApiClient, type AuthTokens, type TokenStore } from './index.js'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const okHealth = { status: 'ok', db: 'ok', version: '0.0.0' }

/** fetch를 대체하고, 호출 인자를 돌려준다. */
function stubFetch(impl: (url: string, init?: RequestInit) => Promise<Response>) {
  const spy = vi.fn(impl)
  vi.stubGlobal('fetch', spy)
  return spy
}

afterEach(() => {
  vi.unstubAllGlobals()
})

/** 메모리 토큰 저장소. `state.current` 로 지금 들어 있는 값을 본다. */
function memoryStore(initial: AuthTokens | null = null) {
  const state = { current: initial }
  const store: TokenStore = {
    get: () => state.current,
    set: (tokens) => {
      state.current = tokens
    },
  }
  return { store, state }
}

const storeWith = (accessToken: string): TokenStore =>
  memoryStore({ accessToken, refreshToken: 'r' }).store

describe('health()', () => {
  it('200 응답을 파싱해 반환한다', async () => {
    stubFetch(() => Promise.resolve(json(okHealth)))
    const client = createApiClient({ baseUrl: 'http://api.test' })

    await expect(client.health()).resolves.toEqual(okHealth)
  })

  it('503 degraded 응답도 던지지 않고 반환한다', async () => {
    stubFetch(() =>
      Promise.resolve(json({ status: 'degraded', db: 'error', version: '0.0.0' }, 503)),
    )
    const client = createApiClient({ baseUrl: 'http://api.test' })

    const result = await client.health()

    expect(result.status).toBe('degraded')
    expect(result.db).toBe('error')
  })
})

describe('에러 변환', () => {
  it('4xx 에러 바디를 code가 담긴 ApiError로 던진다', async () => {
    stubFetch(() =>
      Promise.resolve(json({ error: { code: 'UNAUTHORIZED', message: '토큰이 없습니다' } }, 401)),
    )
    const client = createApiClient({ baseUrl: 'http://api.test' })

    const error = await client.health().then(
      () => null,
      (caught: unknown) => caught,
    )

    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).code).toBe('UNAUTHORIZED')
    expect((error as ApiError).status).toBe(401)
  })

  it('fetch가 거부되면 NETWORK 코드의 ApiError를 던진다', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    const client = createApiClient({ baseUrl: 'http://api.test' })

    const error = await client.health().then(
      () => null,
      (caught: unknown) => caught,
    )

    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).code).toBe('NETWORK')
    expect((error as ApiError).status).toBeNull()
  })

  // Review Focus 3
  it('JSON이 아닌 응답을 MALFORMED_RESPONSE ApiError로 바꾼다', async () => {
    const cases: Response[] = [
      new Response('<html>502 Bad Gateway</html>', {
        status: 503,
        headers: { 'content-type': 'text/html' },
      }),
      new Response('', { status: 200 }),
    ]

    for (const response of cases) {
      stubFetch(() => Promise.resolve(response))
      const client = createApiClient({ baseUrl: 'http://api.test' })

      const error = await client.health().then(
        () => null,
        (caught: unknown) => caught,
      )

      expect(error).toBeInstanceOf(ApiError)
      expect((error as ApiError).code).toBe('MALFORMED_RESPONSE')
    }
  })
})

describe('인증 헤더', () => {
  it('저장소에 토큰이 있으면 Authorization 헤더를 붙인다', async () => {
    const spy = stubFetch(() => Promise.resolve(json(okHealth)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await client.health()

    const headers = new Headers(spy.mock.calls[0]?.[1]?.headers)
    expect(headers.get('authorization')).toBe('Bearer t0ken')
  })

  it('저장소가 비어 있으면 Authorization 헤더를 붙이지 않는다', async () => {
    const spy = stubFetch(() => Promise.resolve(json(okHealth)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: memoryStore().store })

    await client.health()

    const headers = new Headers(spy.mock.calls[0]?.[1]?.headers)
    expect(headers.has('authorization')).toBe(false)
  })
})

describe('타임아웃', () => {
  it('응답이 오지 않으면 NETWORK 코드의 ApiError로 끊는다', async () => {
    stubFetch(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('aborted'))
          })
        }),
    )
    const client = createApiClient({ baseUrl: 'http://api.test', timeoutMs: 50 })

    const error = await client.health().then(
      () => null,
      (caught: unknown) => caught,
    )

    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).code).toBe('NETWORK')
  })
})

describe('요청 조립 실패', () => {
  it('헤더로 쓸 수 없는 토큰이 와도 ApiError로 던진다', async () => {
    // Headers는 Latin-1 밖 문자에 TypeError를 던진다. 그것이 호출자에게
    // 그대로 새면 "클라이언트는 ApiError만 던진다"는 계약이 거짓이 된다.
    for (const badToken of ['토큰', 'abc def\u0000']) {
      stubFetch(() => Promise.resolve(json(okHealth)))
      const client = createApiClient({
        baseUrl: 'http://api.test',
        tokenStore: storeWith(badToken),
      })

      const error = await client.health().then(
        () => null,
        (caught: unknown) => caught,
      )

      expect(error).toBeInstanceOf(ApiError)
    }
  })
})

describe('비동기 토큰', () => {
  it('저장소가 Promise를 돌려줘도 Authorization 헤더를 붙인다', async () => {
    // MV3의 chrome.storage와 Expo SecureStore는 비동기 전용이다.
    const spy = stubFetch(() => Promise.resolve(json(okHealth)))
    const client = createApiClient({
      baseUrl: 'http://api.test',
      tokenStore: {
        get: () => Promise.resolve({ accessToken: 't0ken', refreshToken: 'r' }),
        set: () => Promise.resolve(),
      },
    })

    await client.health()

    const headers = new Headers(spy.mock.calls[0]?.[1]?.headers)
    expect(headers.get('authorization')).toBe('Bearer t0ken')
  })
})

const USER = { id: '0b0e7c7e-7b1f-4d0a-9d55-0d6f2f1f6a11', email: 'a@example.com' }
const expired = () =>
  json({ error: { code: 'ACCESS_TOKEN_EXPIRED', message: '액세스 토큰이 만료되었습니다' } }, 401)
const refreshed = (accessToken = 'new-access') => json({ accessToken, expiresIn: 900 })

/** 호출을 `METHOD 경로` 로 요약한다. */
const calls = (spy: ReturnType<typeof stubFetch>): string[] =>
  spy.mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${new URL(url).pathname}`)

const bodyOf = (init?: RequestInit): unknown => JSON.parse(String(init?.body))
const bearerOf = (init?: RequestInit): string | null =>
  new Headers(init?.headers).get('authorization')

const caught = (promise: Promise<unknown>): Promise<ApiError> =>
  promise.then(
    () => {
      throw new Error('던져야 하는데 성공했다')
    },
    (error: unknown) => error as ApiError,
  )

describe('login()', () => {
  it('신원 토큰을 보내고 받은 토큰을 저장한 뒤 사용자를 돌려준다', async () => {
    const spy = stubFetch(() =>
      Promise.resolve(
        json({ accessToken: 'access', expiresIn: 900, refreshToken: 'refresh', user: USER }),
      ),
    )
    const { store, state } = memoryStore()
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: store })

    const user = await client.login('google', 'id-token')

    expect(user).toEqual(USER)
    expect(state.current).toEqual({ accessToken: 'access', refreshToken: 'refresh' })
    expect(calls(spy)).toEqual(['POST /auth/login'])
    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual({
      provider: 'google',
      idToken: 'id-token',
      session: 'body',
    })
    expect(spy.mock.calls[0]?.[1]?.credentials).toBeUndefined()
  })

  it('로그인이 거부되면 그 코드의 ApiError를 던지고 저장소는 그대로다', async () => {
    stubFetch(() =>
      Promise.resolve(json({ error: { code: 'INVALID_PROVIDER_TOKEN', message: 'x' } }, 401)),
    )
    const { store, state } = memoryStore()
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: store })

    const error = await caught(client.login('apple', 'bad'))

    expect(error).toBeInstanceOf(ApiError)
    expect(error.code).toBe('INVALID_PROVIDER_TOKEN')
    expect(state.current).toBeNull()
  })

  it('제공자가 따로 준 이름이 있으면 함께 보낸다. 200자를 넘으면 잘라 보낸다', async () => {
    const spy = stubFetch(() =>
      Promise.resolve(
        json({ accessToken: 'access', expiresIn: 900, refreshToken: 'refresh', user: USER }),
      ),
    )
    const client = createApiClient({ baseUrl: 'http://api.test' })

    await client.login('apple', 'id-token', { name: '김리보' })
    await client.login('apple', 'id-token', { name: 'x'.repeat(250) })

    expect(bodyOf(spy.mock.calls[0]?.[1])).toMatchObject({ name: '김리보' })
    expect(bodyOf(spy.mock.calls[1]?.[1])).toMatchObject({ name: 'x'.repeat(200) })
  })
})

describe('액세스 토큰 자동 갱신', () => {
  it('ACCESS_TOKEN_EXPIRED를 받으면 갱신하고 원래 요청을 다시 보낸다', async () => {
    const spy = stubFetch((url, init) => {
      if (url.endsWith('/auth/refresh')) return Promise.resolve(refreshed())
      return Promise.resolve(bearerOf(init) === 'Bearer old-access' ? expired() : json(okHealth))
    })
    const { store, state } = memoryStore({ accessToken: 'old-access', refreshToken: 'refresh' })
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: store })

    const result = await client.health()

    expect(result).toEqual(okHealth)
    expect(calls(spy)).toEqual(['GET /health', 'POST /auth/refresh', 'GET /health'])
    expect(bodyOf(spy.mock.calls[1]?.[1])).toEqual({ refreshToken: 'refresh' })
    expect(bearerOf(spy.mock.calls[2]?.[1])).toBe('Bearer new-access')
    // 갱신 토큰은 그대로다(회전 없음).
    expect(state.current).toEqual({ accessToken: 'new-access', refreshToken: 'refresh' })
  })

  it('갱신이 거부되면 저장소를 비우고 그 인증 오류를 돌려준다', async () => {
    stubFetch((url) =>
      Promise.resolve(
        url.endsWith('/auth/refresh')
          ? json({ error: { code: 'REFRESH_TOKEN_EXPIRED', message: '다시 로그인해 주세요' } }, 401)
          : expired(),
      ),
    )
    const { store, state } = memoryStore({ accessToken: 'old-access', refreshToken: 'refresh' })
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: store })

    const error = await caught(client.health())

    expect(error).toBeInstanceOf(ApiError)
    expect(error.code).toBe('REFRESH_TOKEN_EXPIRED')
    expect(error.status).toBe(401)
    expect(state.current).toBeNull()
  })

  it('갱신 요청이 서버에 닿지 못하면 토큰을 지우지 않는다', async () => {
    stubFetch((url) =>
      url.endsWith('/auth/refresh')
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve(expired()),
    )
    const tokens = { accessToken: 'old-access', refreshToken: 'refresh' }
    const { store, state } = memoryStore(tokens)
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: store })

    const error = await caught(client.health())

    expect(error.code).toBe('NETWORK')
    expect(state.current).toEqual(tokens)
  })

  it('갱신 토큰이 없으면 서버에 묻지 않고 REFRESH_TOKEN_INVALID를 던진다', async () => {
    const spy = stubFetch(() => Promise.resolve(expired()))
    const { store, state } = memoryStore({ accessToken: 'old-access', refreshToken: null })
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: store })

    const error = await caught(client.health())

    expect(error).toBeInstanceOf(ApiError)
    expect(error.code).toBe('REFRESH_TOKEN_INVALID')
    expect(calls(spy)).toEqual(['GET /health'])
    expect(state.current).toBeNull()
  })

  it('만료가 아닌 401(UNAUTHORIZED)에는 갱신하지 않는다', async () => {
    const spy = stubFetch(() =>
      Promise.resolve(json({ error: { code: 'UNAUTHORIZED', message: '인증이 필요합니다' } }, 401)),
    )
    const tokens = { accessToken: 'broken', refreshToken: 'refresh' }
    const { store, state } = memoryStore(tokens)
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: store })

    const error = await caught(client.health())

    expect(error.code).toBe('UNAUTHORIZED')
    expect(calls(spy)).toEqual(['GET /health'])
    expect(state.current).toEqual(tokens)
  })

  // Review Focus 4
  it('동시에 만료를 만난 요청들이 갱신을 한 번만 보낸다', async () => {
    const spy = stubFetch(async (url, init) => {
      // 응답을 늦춰 세 요청이 모두 만료를 본 뒤에 갱신이 끝나게 한다.
      await new Promise((resolve) => setTimeout(resolve, 5))
      if (url.endsWith('/auth/refresh')) return refreshed()
      return bearerOf(init) === 'Bearer old-access' ? expired() : json(okHealth)
    })
    const { store } = memoryStore({ accessToken: 'old-access', refreshToken: 'refresh' })
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: store })

    const results = await Promise.all([client.health(), client.health(), client.health()])

    expect(results).toEqual([okHealth, okHealth, okHealth])
    expect(calls(spy).filter((call) => call === 'POST /auth/refresh')).toHaveLength(1)
  })

  // Review Focus 5
  it('다시 보낸 요청이 또 만료라고 해도 한 번만 갱신하고 그 오류를 던진다', async () => {
    const spy = stubFetch((url) =>
      Promise.resolve(url.endsWith('/auth/refresh') ? refreshed() : expired()),
    )
    const { store } = memoryStore({ accessToken: 'old-access', refreshToken: 'refresh' })
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: store })

    const error = await caught(client.health())

    expect(error.code).toBe('ACCESS_TOKEN_EXPIRED')
    expect(calls(spy)).toEqual(['GET /health', 'POST /auth/refresh', 'GET /health'])
  })
})

describe('logout()', () => {
  it('갱신 토큰을 서버에 보내 폐기하고 저장소를 비운다', async () => {
    const spy = stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    const { store, state } = memoryStore({ accessToken: 'access', refreshToken: 'refresh' })
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: store })

    await client.logout()

    expect(calls(spy)).toEqual(['POST /auth/logout'])
    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual({ refreshToken: 'refresh' })
    expect(state.current).toBeNull()
  })

  it('서버 호출이 실패해도 저장소를 비우고 그 오류를 던진다', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    const { store, state } = memoryStore({ accessToken: 'access', refreshToken: 'refresh' })
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: store })

    const error = await caught(client.logout())

    expect(error.code).toBe('NETWORK')
    expect(state.current).toBeNull()
  })

  it('로그인하지 않은 상태에서는 서버를 부르지 않는다', async () => {
    const spy = stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: memoryStore().store })

    await client.logout()

    expect(spy).not.toHaveBeenCalled()
  })
})

describe('쿠키 방식 (웹)', () => {
  it('로그인은 session: cookie 와 credentials: include 로 보내고 갱신 토큰 없이 저장한다', async () => {
    const spy = stubFetch(() =>
      Promise.resolve(
        json({ accessToken: 'access', expiresIn: 900, refreshToken: null, user: USER }),
      ),
    )
    const { store, state } = memoryStore()
    const client = createApiClient({
      baseUrl: 'http://api.test',
      tokenStore: store,
      session: 'cookie',
    })

    await client.login('google', 'id-token')

    expect(bodyOf(spy.mock.calls[0]?.[1])).toMatchObject({ session: 'cookie' })
    expect(spy.mock.calls[0]?.[1]?.credentials).toBe('include')
    expect(state.current).toEqual({ accessToken: 'access', refreshToken: null })
  })

  it('새로고침 뒤 저장소가 비어 있어도 refresh()가 쿠키로 세션을 되살린다', async () => {
    const spy = stubFetch((url) =>
      Promise.resolve(url.endsWith('/auth/refresh') ? refreshed('revived') : json(okHealth)),
    )
    const client = createApiClient({ baseUrl: 'http://api.test', session: 'cookie' })

    await client.refresh()
    await client.health()

    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual({})
    expect(spy.mock.calls[0]?.[1]?.credentials).toBe('include')
    expect(bearerOf(spy.mock.calls[1]?.[1])).toBe('Bearer revived')
  })

  it('일반 요청에는 쿠키를 실어 보내지 않는다', async () => {
    const spy = stubFetch(() => Promise.resolve(json(okHealth)))
    const client = createApiClient({ baseUrl: 'http://api.test', session: 'cookie' })

    await client.health()

    expect(spy.mock.calls[0]?.[1]?.credentials).toBeUndefined()
  })

  it('로그아웃은 저장한 갱신 토큰이 없어도 쿠키로 서버를 부른다', async () => {
    const spy = stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    const client = createApiClient({ baseUrl: 'http://api.test', session: 'cookie' })

    await client.logout()

    expect(calls(spy)).toEqual(['POST /auth/logout'])
    expect(spy.mock.calls[0]?.[1]?.credentials).toBe('include')
  })
})

describe('토큰 저장소 실패', () => {
  it('저장소가 던져도 ApiError로 바꾼다', async () => {
    stubFetch(() =>
      Promise.resolve(
        json({ accessToken: 'access', expiresIn: 900, refreshToken: 'refresh', user: USER }),
      ),
    )
    const client = createApiClient({
      baseUrl: 'http://api.test',
      tokenStore: {
        get: () => null,
        set: () => {
          throw new Error('disk full')
        },
      },
    })

    const error = await caught(client.login('google', 'id-token'))

    expect(error).toBeInstanceOf(ApiError)
  })
})

const CONTENT = {
  id: '5d3c1f0a-6c0e-4c57-9d0b-2f4c8b1a7e11',
  url: 'https://example.com/a',
  title: null,
  description: null,
  domain: 'example.com',
  imageUrl: null,
  savedAt: '2026-11-12T03:00:00.000Z',
  source: 'web',
  archiveState: 'saved',
  linkState: 'ok',
  extractionLevel: 'metadata_only',
  summaryStatus: 'pending',
  summary: null,
  summaryPoints: [],
  metadataStatus: 'pending',
  resurfacingIncluded: true,
  note: null,
}

describe('saveContent()', () => {
  it('새로 저장하면(201) status created와 콘텐츠를 돌려준다', async () => {
    const spy = stubFetch(() => Promise.resolve(json({ status: 'created', content: CONTENT }, 201)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const result = await client.saveContent({ url: 'https://example.com/a', source: 'web' })

    expect(result).toEqual({ status: 'created', content: CONTENT })
    expect(calls(spy)).toEqual(['POST /contents'])
    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual({ url: 'https://example.com/a', source: 'web' })
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('함께 보내는 제목·설명·본문·대표 이미지를 요청에 그대로 싣는다', async () => {
    const spy = stubFetch(() => Promise.resolve(json({ status: 'created', content: CONTENT }, 201)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })
    const request = {
      url: 'https://example.com/a',
      source: 'extension',
      title: '다시 만나는 글',
      description: '페이지가 밝힌 설명',
      body: '본문 텍스트',
      imageUrl: 'https://example.com/cover.png',
    } as const

    await client.saveContent(request)

    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual(request)
  })

  it('이미 저장한 URL이면(200) 던지지 않고 status duplicate와 기존 콘텐츠를 돌려준다', async () => {
    stubFetch(() => Promise.resolve(json({ status: 'duplicate', content: CONTENT }, 200)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const result = await client.saveContent({
      url: 'https://example.com/a?utm_source=x',
      source: 'web',
    })

    expect(result.status).toBe('duplicate')
    expect(result.content.id).toBe(CONTENT.id)
  })

  it('휴지통에서 되살린 응답(200)은 status restored로 돌려준다', async () => {
    stubFetch(() => Promise.resolve(json({ status: 'restored', content: CONTENT }, 200)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const result = await client.saveContent({ url: 'https://example.com/a', source: 'web' })

    expect(result.status).toBe('restored')
    expect(result.content.id).toBe(CONTENT.id)
  })

  it('검증 실패(400)는 VALIDATION_FAILED 코드의 ApiError로 던진다', async () => {
    stubFetch(() =>
      Promise.resolve(
        json({ error: { code: 'VALIDATION_FAILED', message: 'http 또는 https 주소만' } }, 400),
      ),
    )
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const error = await caught(client.saveContent({ url: 'ftp://example.com', source: 'web' }))

    expect(error).toBeInstanceOf(ApiError)
    expect(error.code).toBe('VALIDATION_FAILED')
    expect(error.status).toBe(400)
  })

  it('액세스 토큰이 만료됐으면 갱신한 뒤 같은 본문으로 다시 보낸다', async () => {
    const spy = stubFetch((url, init) => {
      if (url.endsWith('/auth/refresh')) return Promise.resolve(refreshed())
      return Promise.resolve(
        bearerOf(init) === 'Bearer old-access'
          ? expired()
          : json({ status: 'created', content: CONTENT }, 201),
      )
    })
    const { store } = memoryStore({ accessToken: 'old-access', refreshToken: 'refresh' })
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: store })

    const result = await client.saveContent({ url: 'https://example.com/a', source: 'mobile' })

    expect(result.status).toBe('created')
    expect(calls(spy)).toEqual(['POST /contents', 'POST /auth/refresh', 'POST /contents'])
    expect(bodyOf(spy.mock.calls[2]?.[1])).toEqual({
      url: 'https://example.com/a',
      source: 'mobile',
    })
  })

  it('계약과 다른 성공 응답은 MALFORMED_RESPONSE다', async () => {
    stubFetch(() => Promise.resolve(json({ status: 'updated', content: CONTENT }, 200)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const error = await caught(client.saveContent({ url: 'https://example.com/a', source: 'web' }))

    expect(error.code).toBe('MALFORMED_RESPONSE')
  })
})

describe('getContent()', () => {
  it('ID로 콘텐츠 하나를 받는다', async () => {
    const spy = stubFetch(() => Promise.resolve(json(CONTENT)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const result = await client.getContent(CONTENT.id)

    expect(result).toEqual(CONTENT)
    expect(spy.mock.calls[0]?.[0]).toBe(`http://api.test/contents/${CONTENT.id}`)
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('ID를 경로에 넣을 때 인코딩한다', async () => {
    const spy = stubFetch(() =>
      Promise.resolve(json({ error: { code: 'NOT_FOUND', message: '없음' } }, 404)),
    )
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await caught(client.getContent('a/b?c'))

    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/contents/a%2Fb%3Fc')
  })

  it('없는 콘텐츠(404)는 NOT_FOUND 코드의 ApiError로 던진다', async () => {
    stubFetch(() => Promise.resolve(json({ error: { code: 'NOT_FOUND', message: '없음' } }, 404)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const error = await caught(client.getContent(CONTENT.id))

    expect(error.code).toBe('NOT_FOUND')
    expect(error.status).toBe(404)
  })
})

describe('listContents()', () => {
  it('조건 없이 부르면 쿼리 없이 요청하고 목록을 돌려준다', async () => {
    const spy = stubFetch(() => Promise.resolve(json({ items: [CONTENT], nextCursor: 'next' })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const result = await client.listContents()

    expect(result).toEqual({ items: [CONTENT], nextCursor: 'next' })
    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/contents')
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('limit과 cursor를 쿼리로 보낸다. cursor는 인코딩한다', async () => {
    const spy = stubFetch(() => Promise.resolve(json({ items: [], nextCursor: null })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await client.listContents({ limit: 20, cursor: 'a+b/c=&x' })

    const url = new URL(spy.mock.calls[0]![0])
    expect(url.pathname).toBe('/contents')
    expect(url.searchParams.get('limit')).toBe('20')
    expect(url.searchParams.get('cursor')).toBe('a+b/c=&x')
  })

  it('잘못된 커서(400)는 VALIDATION_FAILED 코드의 ApiError로 던진다', async () => {
    stubFetch(() =>
      Promise.resolve(json({ error: { code: 'VALIDATION_FAILED', message: 'x' } }, 400)),
    )
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const error = await caught(client.listContents({ cursor: 'bad' }))

    expect(error.code).toBe('VALIDATION_FAILED')
  })

  it('로그인하지 않았으면 서버의 UNAUTHORIZED를 그대로 던진다', async () => {
    stubFetch(() =>
      Promise.resolve(json({ error: { code: 'UNAUTHORIZED', message: '인증이 필요합니다' } }, 401)),
    )
    const client = createApiClient({ baseUrl: 'http://api.test' })

    const error = await caught(client.listContents())

    expect(error.code).toBe('UNAUTHORIZED')
  })

  it('보관 상태와 정렬을 쿼리로 보낸다', async () => {
    const spy = stubFetch(() => Promise.resolve(json({ items: [], nextCursor: null })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await client.listContents({ archiveState: 'trashed', sort: 'oldest' })

    const url = new URL(spy.mock.calls[0]![0])
    expect(url.searchParams.get('archiveState')).toBe('trashed')
    expect(url.searchParams.get('sort')).toBe('oldest')
  })
})

describe('listContents({ linkState }) — 정리 화면의 목록 (LIB-7)', () => {
  it('링크 상태를 쿼리로 보내고 전체 개수를 함께 돌려준다', async () => {
    const dead = { ...CONTENT, linkState: 'dead' }
    const spy = stubFetch(() =>
      Promise.resolve(json({ items: [dead], nextCursor: 'next', total: 7 })),
    )
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const result = await client.listContents({ linkState: 'dead', limit: 100 })

    expect(result).toEqual({ items: [dead], nextCursor: 'next', total: 7 })
    const url = new URL(spy.mock.calls[0]![0])
    expect(url.pathname).toBe('/contents')
    expect(url.searchParams.get('linkState')).toBe('dead')
    expect(url.searchParams.get('limit')).toBe('100')
  })
})

describe.each([
  ['trashContent', 'trash', 'trashed'],
  ['restoreContent', 'restore', 'saved'],
] as const)('%s()', (method, path, archiveState) => {
  it('그 콘텐츠의 동작 경로로 본문 없이 POST하고 바뀐 콘텐츠를 돌려준다', async () => {
    const changed = { ...CONTENT, archiveState }
    const spy = stubFetch(() => Promise.resolve(json(changed)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const result = await client[method](CONTENT.id)

    expect(result).toEqual(changed)
    expect(spy.mock.calls[0]?.[0]).toBe(`http://api.test/contents/${CONTENT.id}/${path}`)
    expect(spy.mock.calls[0]?.[1]?.method).toBe('POST')
    expect(spy.mock.calls[0]?.[1]?.body).toBeUndefined()
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('ID를 경로에 넣을 때 인코딩한다', async () => {
    const spy = stubFetch(() =>
      Promise.resolve(json({ error: { code: 'NOT_FOUND', message: '없음' } }, 404)),
    )
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const error = await caught(client[method]('a/b?c'))

    expect(spy.mock.calls[0]?.[0]).toBe(`http://api.test/contents/a%2Fb%3Fc/${path}`)
    expect(error.code).toBe('NOT_FOUND')
  })
})

describe('없어진 동작', () => {
  it('보관하기(archiveContent)는 없다', () => {
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(client).not.toHaveProperty('archiveContent')
  })
})

describe('searchContents()', () => {
  const RESULT = {
    items: [
      {
        content: CONTENT,
        matches: [{ field: 'title', text: '검색엔진', ranges: [{ start: 0, end: 2 }] }],
      },
    ],
    nextCursor: 'next',
  }

  it('검색어를 주소가 아니라 본문에 실어 POST하고 결과를 돌려준다', async () => {
    const spy = stubFetch(() => Promise.resolve(json(RESULT)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const result = await client.searchContents({ query: '검색 postgres' })

    expect(result).toEqual(RESULT)
    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/search')
    expect(spy.mock.calls[0]?.[1]?.method).toBe('POST')
    expect(JSON.parse(spy.mock.calls[0]?.[1]?.body as string)).toEqual({ query: '검색 postgres' })
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('의미로 찾은 근거와 검색 방식을 그대로 돌려준다', async () => {
    const hybrid = {
      items: [
        {
          content: CONTENT,
          matches: [{ field: 'body', text: '앱을 잠그면 덜 쓴다.', ranges: [], kind: 'semantic' }],
        },
      ],
      nextCursor: null,
      mode: 'hybrid',
    }
    stubFetch(() => Promise.resolve(json(hybrid)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.searchContents({ query: '앱을 잠그는 방법' })).toEqual(hybrid)
  })

  it('크기와 커서를 함께 보낸다', async () => {
    const spy = stubFetch(() => Promise.resolve(json({ items: [], nextCursor: null })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const result = await client.searchContents({ query: '검색', limit: 10, cursor: 'c' })

    expect(result).toEqual({ items: [], nextCursor: null })
    expect(JSON.parse(spy.mock.calls[0]?.[1]?.body as string)).toEqual({
      query: '검색',
      limit: 10,
      cursor: 'c',
    })
  })

  it('거부된 검색어(400)는 VALIDATION_FAILED 코드의 ApiError로 던진다', async () => {
    stubFetch(() =>
      Promise.resolve(json({ error: { code: 'VALIDATION_FAILED', message: 'x' } }, 400)),
    )
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const error = await caught(client.searchContents({ query: '' }))

    expect(error.code).toBe('VALIDATION_FAILED')
    expect(error.status).toBe(400)
  })

  it('근거의 모양이 계약과 다르면 MALFORMED_RESPONSE로 던진다', async () => {
    stubFetch(() =>
      Promise.resolve(
        json({ items: [{ content: CONTENT, matches: [{ field: 'title' }] }], nextCursor: null }),
      ),
    )
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const error = await caught(client.searchContents({ query: '검색' }))

    expect(error.code).toBe('MALFORMED_RESPONSE')
  })
})

describe('saveWaitlistResponse()', () => {
  const ID = '0b0e7c7e-7b1f-4d0a-9d55-0d6f2f1f6a11'
  const ANSWERS: SaveWaitlistResponseRequest = {
    locale: 'ko',
    headline: 'progress',
    hero: 'none',
    occupation: 'employed',
  }

  it('응답 ID의 경로로 PUT하고 지금까지의 답을 그대로 싣는다', async () => {
    const spy = stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    const client = createApiClient({ baseUrl: 'http://api.test' })
    const request: SaveWaitlistResponseRequest = {
      ...ANSWERS,
      saveIntent: 'learn',
      email: 'a@example.com',
    }

    const result = await client.saveWaitlistResponse(ID, request)

    expect(result).toBeUndefined()
    expect(calls(spy)).toEqual([`PUT /waitlist/responses/${ID}`])
    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual(request)
  })

  it('로그인돼 있어도 액세스 토큰을 붙이지 않는다', async () => {
    const spy = stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await client.saveWaitlistResponse(ID, ANSWERS)

    expect(bearerOf(spy.mock.calls[0]?.[1])).toBeNull()
  })

  it('요청 한도를 넘으면(429) RATE_LIMITED 코드의 ApiError로 던진다', async () => {
    stubFetch(() =>
      Promise.resolve(
        json({ error: { code: 'RATE_LIMITED', message: '요청이 너무 많습니다' } }, 429),
      ),
    )
    const client = createApiClient({ baseUrl: 'http://api.test' })

    const error = await caught(client.saveWaitlistResponse(ID, ANSWERS))

    expect(error).toBeInstanceOf(ApiError)
    expect(error.code).toBe('RATE_LIMITED')
    expect(error.status).toBe(429)
  })

  it('서버에 닿지 못하면 NETWORK 코드의 ApiError로 던진다', async () => {
    stubFetch(() => Promise.reject(new TypeError('fetch failed')))
    const client = createApiClient({ baseUrl: 'http://api.test' })

    const error = await caught(client.saveWaitlistResponse(ID, ANSWERS))

    expect(error.code).toBe('NETWORK')
  })
})

describe('deleteContent()', () => {
  it('그 콘텐츠 경로로 DELETE하고 본문 없는 204를 받는다', async () => {
    const spy = stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await expect(client.deleteContent('a/b')).resolves.toBeUndefined()

    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/contents/a%2Fb')
    expect(spy.mock.calls[0]?.[1]?.method).toBe('DELETE')
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('휴지통에 있지 않으면(409) NOT_IN_TRASH 코드의 ApiError로 던진다', async () => {
    stubFetch(() => Promise.resolve(json({ error: { code: 'NOT_IN_TRASH', message: 'x' } }, 409)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const error = await caught(client.deleteContent(CONTENT.id))

    expect(error.code).toBe('NOT_IN_TRASH')
    expect(error.status).toBe(409)
  })
})

describe('emptyTrash()', () => {
  it('휴지통 경로로 DELETE하고 지운 개수를 돌려준다', async () => {
    const spy = stubFetch(() => Promise.resolve(json({ deleted: 3 })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.emptyTrash()).toEqual({ deleted: 3 })

    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/contents/trash')
    expect(spy.mock.calls[0]?.[1]?.method).toBe('DELETE')
  })

  it('계약에 맞지 않는 응답은 MALFORMED_RESPONSE로 던진다', async () => {
    stubFetch(() => Promise.resolve(json({ deleted: -1 })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect((await caught(client.emptyTrash())).code).toBe('MALFORMED_RESPONSE')
  })
})

describe('trashContents()', () => {
  it('고른 ID를 일괄 삭제 경로로 POST하고 결과를 돌려준다', async () => {
    const result = { trashed: [CONTENT.id], notFound: [] }
    const spy = stubFetch(() => Promise.resolve(json(result)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.trashContents([CONTENT.id])).toEqual(result)

    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/contents/bulk-trash')
    expect(spy.mock.calls[0]?.[1]?.method).toBe('POST')
    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual({ ids: [CONTENT.id] })
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })
})

describe('saveNote() · deleteNote()', () => {
  it('메모 경로로 PUT하고 바뀐 콘텐츠를 돌려준다', async () => {
    const changed = { ...CONTENT, note: '메모' }
    const spy = stubFetch(() => Promise.resolve(json(changed)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.saveNote(CONTENT.id, '메모')).toEqual(changed)

    expect(spy.mock.calls[0]?.[0]).toBe(`http://api.test/contents/${CONTENT.id}/note`)
    expect(spy.mock.calls[0]?.[1]?.method).toBe('PUT')
    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual({ note: '메모' })
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('메모 경로로 DELETE하고 메모가 없는 콘텐츠를 돌려준다', async () => {
    const spy = stubFetch(() => Promise.resolve(json(CONTENT)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect((await client.deleteNote(CONTENT.id)).note).toBeNull()

    expect(spy.mock.calls[0]?.[0]).toBe(`http://api.test/contents/${CONTENT.id}/note`)
    expect(spy.mock.calls[0]?.[1]?.method).toBe('DELETE')
  })
})

describe('exportData()', () => {
  const FILE = {
    format: 'rebomi-export',
    version: 1,
    exportedAt: '2026-12-03T00:00:00.000Z',
    contents: [
      {
        url: 'https://example.com/a',
        title: '제목',
        savedAt: '2026-12-01T09:00:00.000Z',
        note: null,
        summary: '요약',
        summaryPoints: ['하나'],
      },
    ],
  }

  it('/me/export 를 토큰과 함께 GET하고 내보낸 데이터를 돌려준다', async () => {
    const spy = stubFetch(() => Promise.resolve(json(FILE)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.exportData()).toEqual(FILE)

    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/me/export')
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('모양이 다르면 MALFORMED_RESPONSE', async () => {
    stubFetch(() => Promise.resolve(json({ ...FILE, version: 2 })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await expect(client.exportData()).rejects.toMatchObject({ code: 'MALFORMED_RESPONSE' })
  })
})

describe('deleteAccount()', () => {
  it('확인 이메일을 /me/delete 로 보내고, 성공하면 이 기기의 토큰을 지운다', async () => {
    const spy = stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    const { store, state } = memoryStore()
    state.current = { accessToken: 't0ken', refreshToken: 'refresh' }
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: store })

    await client.deleteAccount('me@example.com')

    expect(calls(spy)).toEqual(['POST /me/delete'])
    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual({ email: 'me@example.com' })
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
    expect(state.current).toBeNull()
  })

  it('이메일이 다르다고 거부되면 던지고 토큰을 그대로 둔다', async () => {
    stubFetch(() =>
      Promise.resolve(
        json({ error: { code: 'ACCOUNT_EMAIL_MISMATCH', message: '다릅니다' } }, 400),
      ),
    )
    const { store, state } = memoryStore()
    state.current = { accessToken: 't0ken', refreshToken: 'refresh' }
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: store })

    await expect(client.deleteAccount('other@example.com')).rejects.toMatchObject({
      code: 'ACCOUNT_EMAIL_MISMATCH',
    })
    expect(state.current).toEqual({ accessToken: 't0ken', refreshToken: 'refresh' })
  })
})

describe('deleteAccount() — 쿠키 방식 (웹)', () => {
  it('쿠키를 실어 보낸다 — 서버가 갱신 토큰 쿠키를 지우라고 답할 수 있게', async () => {
    const spy = stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    const { store, state } = memoryStore()
    state.current = { accessToken: 't0ken', refreshToken: null }
    const client = createApiClient({
      baseUrl: 'http://api.test',
      session: 'cookie',
      tokenStore: store,
    })

    await client.deleteAccount('me@example.com')

    expect(calls(spy)).toEqual(['POST /me/delete'])
    expect(spy.mock.calls[0]?.[1]?.credentials).toBe('include')
    expect(state.current).toBeNull()
  })

  it('본문 방식(모바일)은 쿠키를 싣지 않는다', async () => {
    const spy = stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await client.deleteAccount('me@example.com')

    expect(spy.mock.calls[0]?.[1]?.credentials).toBeUndefined()
  })

  it('서버에 닿지 못하면 던지고 토큰을 그대로 둔다', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    const { store, state } = memoryStore()
    state.current = { accessToken: 't0ken', refreshToken: 'refresh' }
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: store })

    await expect(client.deleteAccount('me@example.com')).rejects.toMatchObject({ code: 'NETWORK' })
    expect(state.current).toEqual({ accessToken: 't0ken', refreshToken: 'refresh' })
  })
})

describe('getAccount() · updateAccountName()', () => {
  const ACCOUNT = {
    id: '0b8f3f0e-4a3e-4c58-9a0b-0a8f8f1f2d11',
    email: 'me@example.com',
    name: null,
    plan: 'read_only',
    locale: null,
    loginProviders: ['google'],
  }

  it('/me 를 토큰과 함께 GET하고 계정 정보를 돌려준다', async () => {
    const spy = stubFetch(() => Promise.resolve(json(ACCOUNT)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.getAccount()).toEqual(ACCOUNT)

    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/me')
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('/me/name 으로 PUT하고 바뀐 계정 정보를 돌려준다', async () => {
    const changed = { ...ACCOUNT, name: '동진' }
    const spy = stubFetch(() => Promise.resolve(json(changed)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.updateAccountName('동진')).toEqual(changed)

    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/me/name')
    expect(spy.mock.calls[0]?.[1]?.method).toBe('PUT')
    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual({ name: '동진' })
  })

  it('/me/plan 을 토큰과 함께 GET하고 요금제 상태를 돌려준다', async () => {
    const status = {
      plan: 'trial',
      trial: { endsAt: '2026-12-15T09:00:00.000Z', daysLeft: 12 },
      ai: { used: 12, limit: 300, resetsAt: null },
      subscription: null,
    }
    const spy = stubFetch(() => Promise.resolve(json(status)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.getPlanStatus()).toEqual(status)

    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/me/plan')
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('구독 필드가 없는 응답(이전 서버)은 구독이 없는 것으로 읽는다', async () => {
    stubFetch(() => Promise.resolve(json({ plan: 'read_only', trial: null, ai: null })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.getPlanStatus()).toEqual({
      plan: 'read_only',
      trial: null,
      ai: null,
      subscription: null,
    })
  })

  it('계약에 없는 요금제 이름은 MALFORMED_RESPONSE', async () => {
    stubFetch(() => Promise.resolve(json({ ...ACCOUNT, plan: 'pro' })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await expect(client.getAccount()).rejects.toMatchObject({ code: 'MALFORMED_RESPONSE' })
  })
})

describe('결제', () => {
  const PAID = {
    plan: 'paid',
    trial: null,
    ai: { used: 0, limit: 3000, resetsAt: '2027-01-01T00:00:00.000Z' },
    subscription: {
      store: 'paddle',
      status: 'active',
      expiresAt: '2027-01-07T09:00:00.000Z',
      willRenew: true,
      billingIssue: false,
      managementUrl: 'https://customer-portal.paddle.com/cpl_test',
    },
  }

  it('getBillingConfig 는 /billing/config 를 토큰 없이 GET한다', async () => {
    const config = {
      enabled: true,
      monthlyPriceLabel: '월 6,900원',
      paddle: { environment: 'sandbox', clientToken: 'test_token', priceId: 'pri_test' },
      revenueCat: { entitlementId: 'paid', iosApiKey: null, androidApiKey: null },
    }
    const spy = stubFetch(() => Promise.resolve(json(config)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.getBillingConfig()).toEqual(config)

    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/billing/config')
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBeNull()
  })

  it('syncSubscription 은 /billing/sync 로 본문 없이 POST하고 요금제 상태를 돌려준다', async () => {
    const spy = stubFetch(() => Promise.resolve(json(PAID)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.syncSubscription()).toEqual(PAID)

    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/billing/sync')
    expect(spy.mock.calls[0]?.[1]?.method).toBe('POST')
    expect(spy.mock.calls[0]?.[1]?.body).toBeUndefined()
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('서버의 결제 오류 코드를 그대로 던진다', async () => {
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })
    for (const [status, code] of [
      [503, 'BILLING_NOT_CONFIGURED'],
      [502, 'BILLING_PROVIDER_FAILED'],
    ] as const) {
      stubFetch(() => Promise.resolve(json({ error: { code, message: '결제 오류' } }, status)))

      await expect(client.syncSubscription()).rejects.toMatchObject({ code, status })
    }
  })
})

describe('recordEvent()', () => {
  const EVENT = {
    type: 'search_result_opened',
    contentId: '0b8f3f0e-4a3e-4c58-9a0b-0a8f8f1f2d11',
    position: 2,
  } as const

  it('/events 로 POST하고 본문 없는 204를 받는다', async () => {
    const spy = stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await expect(client.recordEvent(EVENT)).resolves.toBeUndefined()

    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/events')
    expect(spy.mock.calls[0]?.[1]?.method).toBe('POST')
    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual(EVENT)
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })
})

describe('recordEvent() — 정리 화면 진입', () => {
  it('콘텐츠 없이 종류만 보낸다', async () => {
    const spy = stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await expect(client.recordEvent({ type: 'tidy_viewed' })).resolves.toBeUndefined()

    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual({ type: 'tidy_viewed' })
  })
})

describe('sendInquiry()', () => {
  const CREATED = { id: '0b8f3f0e-4a3e-4c58-9a0b-0a8f8f1f2d11' }

  it('/inquiries 로 토큰과 함께 POST하고 접수된 문의의 ID를 돌려준다', async () => {
    const spy = stubFetch(() => Promise.resolve(json(CREATED, 201)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })
    const inquiry = { message: '저장이 안 돼요', client: 'ios', appVersion: '1.4.0' } as const

    expect(await client.sendInquiry(inquiry)).toEqual(CREATED)

    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/inquiries')
    expect(spy.mock.calls[0]?.[1]?.method).toBe('POST')
    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual(inquiry)
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('앱 버전을 모르면 보내지 않는다', async () => {
    const spy = stubFetch(() => Promise.resolve(json(CREATED, 201)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await client.sendInquiry({ message: '안녕하세요', client: 'web' })

    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual({ message: '안녕하세요', client: 'web' })
  })

  it('서버가 거부하면 그 코드의 ApiError 를 던진다', async () => {
    stubFetch(() =>
      Promise.resolve(
        json({ error: { code: 'RATE_LIMITED', message: '요청이 너무 많습니다' } }, 429),
      ),
    )
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const error = await client
      .sendInquiry({ message: '안녕하세요', client: 'web' })
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).code).toBe('RATE_LIMITED')
  })
})

describe('registerPushDevice() · removePushDevice()', () => {
  const TOKEN = 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]'

  it('/push/devices 로 토큰과 기기 종류를 PUT하고 본문 없는 204를 받는다', async () => {
    const spy = stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await expect(client.registerPushDevice(TOKEN, 'android')).resolves.toBeUndefined()

    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/push/devices')
    expect(spy.mock.calls[0]?.[1]?.method).toBe('PUT')
    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual({ token: TOKEN, platform: 'android' })
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('해제는 토큰을 주소가 아니라 본문으로 보낸다', async () => {
    const spy = stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await expect(client.removePushDevice(TOKEN)).resolves.toBeUndefined()

    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/push/devices/remove')
    expect(spy.mock.calls[0]?.[1]?.method).toBe('POST')
    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual({ token: TOKEN })
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('서버가 거부하면 그 코드의 ApiError 를 던진다', async () => {
    stubFetch(() =>
      Promise.resolve(json({ error: { code: 'VALIDATION_FAILED', message: '잘못된 요청' } }, 400)),
    )
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    const error = await client.registerPushDevice('nope', 'ios').catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).code).toBe('VALIDATION_FAILED')
  })
})

describe('createImport() · getImport()', () => {
  const IMPORT = {
    id: '0b8f3f0e-4a3e-4c58-9a0b-0a8f8f1f2d11',
    createdAt: '2026-12-03T00:00:00.000Z',
    total: 3,
    registered: 2,
    duplicates: 1,
    skipped: 0,
    processed: 0,
  }

  it('파일 내용을 /imports 로 POST하고 결과를 돌려준다', async () => {
    const spy = stubFetch(() => Promise.resolve(json(IMPORT, 201)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.createImport('<!DOCTYPE NETSCAPE-Bookmark-file-1>')).toEqual(IMPORT)

    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/imports')
    expect(spy.mock.calls[0]?.[1]?.method).toBe('POST')
    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual({ html: '<!DOCTYPE NETSCAPE-Bookmark-file-1>' })
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('큰 파일을 올리는 동안에는 보통 요청의 제한 시간으로 끊지 않는다', async () => {
    // 응답이 다른 요청의 제한 시간(50ms)보다 늦게 온다.
    stubFetch(
      (_url, init) =>
        new Promise<Response>((resolve, reject) => {
          const timer = setTimeout(() => resolve(json(IMPORT, 201)), 150)
          init?.signal?.addEventListener('abort', () => {
            clearTimeout(timer)
            reject(new Error('aborted'))
          })
        }),
    )
    const client = createApiClient({
      baseUrl: 'http://api.test',
      tokenStore: storeWith('t0ken'),
      timeoutMs: 50,
    })

    expect(await client.createImport('<!DOCTYPE NETSCAPE-Bookmark-file-1>')).toEqual(IMPORT)
  })

  it('형식이 아닌 파일은 NOT_BOOKMARKS_FILE 로 던진다', async () => {
    stubFetch(() =>
      Promise.resolve(json({ error: { code: 'NOT_BOOKMARKS_FILE', message: 'x' } }, 400)),
    )
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await expect(client.createImport('hello')).rejects.toMatchObject({
      code: 'NOT_BOOKMARKS_FILE',
    })
  })

  it('진행 상태를 /imports/:id 로 GET한다', async () => {
    const spy = stubFetch(() => Promise.resolve(json({ ...IMPORT, processed: 2 })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect((await client.getImport(IMPORT.id)).processed).toBe(2)
    expect(spy.mock.calls[0]?.[0]).toBe(`http://api.test/imports/${IMPORT.id}`)
  })
})

describe('가져온 폴더 — listImportedFolders() · listContents({ folder })', () => {
  it('/contents/folders 를 GET하고 폴더 목록을 돌려준다', async () => {
    const folders = { folders: [{ path: 'Bookmarks bar / 개발', count: 2 }] }
    const spy = stubFetch(() => Promise.resolve(json(folders)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.listImportedFolders()).toEqual(folders)
    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/contents/folders')
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('folder 를 쿼리로 싣는다 — 경로의 공백과 빗금은 인코딩된다', async () => {
    const spy = stubFetch(() => Promise.resolve(json({ items: [], nextCursor: null })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await client.listContents({ folder: 'Bookmarks bar / 개발' })

    const url = new URL(String(spy.mock.calls[0]?.[0]))
    expect(url.pathname).toBe('/contents')
    expect(url.searchParams.get('folder')).toBe('Bookmarks bar / 개발')
  })
})

describe('재노출 설정 — getResurfacingSettings() · updateResurfacingSettings() · setContentResurfacing()', () => {
  const SETTINGS = {
    frequency: 'thrice_weekly',
    includedFolders: ['Bookmarks bar / 개발'],
    timezone: 'Asia/Seoul',
    emailEnabled: false,
  }

  it('/resurfacing/settings 를 GET하고 설정을 돌려준다', async () => {
    const spy = stubFetch(() => Promise.resolve(json(SETTINGS)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.getResurfacingSettings()).toEqual(SETTINGS)
    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/resurfacing/settings')
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('보낸 항목만 PUT으로 싣고 바뀐 설정을 돌려준다', async () => {
    const changed = { ...SETTINGS, frequency: 'off' }
    const spy = stubFetch(() => Promise.resolve(json(changed)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.updateResurfacingSettings({ frequency: 'off' })).toEqual(changed)

    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/resurfacing/settings')
    expect(spy.mock.calls[0]?.[1]?.method).toBe('PUT')
    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual({ frequency: 'off' })
  })

  it('이메일 수신 여부를 PUT으로 싣고 바뀐 설정을 돌려준다', async () => {
    const changed = { ...SETTINGS, emailEnabled: true }
    const spy = stubFetch(() => Promise.resolve(json(changed)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.updateResurfacingSettings({ emailEnabled: true })).toEqual(changed)
    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual({ emailEnabled: true })
  })

  it('콘텐츠의 재노출 경로로 PUT하고 바뀐 콘텐츠를 돌려준다', async () => {
    const changed = { ...CONTENT, resurfacingIncluded: false }
    const spy = stubFetch(() => Promise.resolve(json(changed)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.setContentResurfacing(CONTENT.id, false)).toEqual(changed)

    expect(spy.mock.calls[0]?.[0]).toBe(`http://api.test/contents/${CONTENT.id}/resurfacing`)
    expect(spy.mock.calls[0]?.[1]?.method).toBe('PUT')
    expect(bodyOf(spy.mock.calls[0]?.[1])).toEqual({ included: false })
  })

  it('서버가 거부하면 그 코드의 ApiError를 던진다', async () => {
    stubFetch(() =>
      Promise.resolve(
        json({ error: { code: 'NOT_FOUND', message: '콘텐츠를 찾을 수 없습니다' } }, 404),
      ),
    )
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await expect(client.setContentResurfacing(CONTENT.id, false)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
  })
})

describe('재노출 피드 — getResurfacingFeed() · actOnResurfacingCard()', () => {
  it('/resurfacing/feed 를 GET하고 회차와 카드를 돌려준다', async () => {
    const feed = {
      round: {
        id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
        date: '2026-12-04',
        createdAt: '2026-12-03T23:00:00.000Z',
        total: 5,
      },
      cards: [{ content: CONTENT, openedAt: null }],
    }
    const spy = stubFetch(() => Promise.resolve(json(feed)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.getResurfacingFeed()).toEqual(feed)
    expect(spy.mock.calls[0]?.[0]).toBe('http://api.test/resurfacing/feed')
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('회차가 없는 피드도 받는다', async () => {
    stubFetch(() => Promise.resolve(json({ round: null, cards: [] })))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.getResurfacingFeed()).toEqual({ round: null, cards: [] })
  })

  it('카드 액션은 그 콘텐츠와 액션의 경로로 본문 없이 POST한다', async () => {
    const spy = stubFetch(() => Promise.resolve(json(CONTENT)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    for (const action of ['open', 'view', 'snooze', 'stop', 'trash'] as const) {
      expect(await client.actOnResurfacingCard(CONTENT.id, action)).toEqual(CONTENT)
    }

    expect(spy.mock.calls.map((call) => call[0])).toEqual(
      ['open', 'view', 'snooze', 'stop', 'trash'].map(
        (action) => `http://api.test/resurfacing/cards/${CONTENT.id}/${action}`,
      ),
    )
    expect(spy.mock.calls[0]?.[1]?.method).toBe('POST')
    expect(spy.mock.calls[0]?.[1]?.body).toBeUndefined()
  })
})

describe('카드 처리 되돌리기 — undoResurfacingCard()', () => {
  it('그 카드의 action 경로로 본문 없이 DELETE하고 되돌린 카드를 돌려준다', async () => {
    const card = { content: CONTENT, openedAt: '2026-12-04T01:00:00.000Z' }
    const spy = stubFetch(() => Promise.resolve(json(card)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    expect(await client.undoResurfacingCard(CONTENT.id)).toEqual(card)

    expect(spy.mock.calls[0]?.[0]).toBe(`http://api.test/resurfacing/cards/${CONTENT.id}/action`)
    expect(spy.mock.calls[0]?.[1]?.method).toBe('DELETE')
    expect(spy.mock.calls[0]?.[1]?.body).toBeUndefined()
    expect(bearerOf(spy.mock.calls[0]?.[1])).toBe('Bearer t0ken')
  })

  it('되돌릴 수 없는 이유를 코드로 가른다', async () => {
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    for (const [status, code] of [
      [409, 'RESURFACING_ROUND_PASSED'],
      [409, 'RESURFACING_CARD_IN_TRASH'],
      [404, 'NOT_FOUND'],
    ] as const) {
      stubFetch(() =>
        Promise.resolve(json({ error: { code, message: '되돌릴 수 없습니다' } }, status)),
      )

      await expect(client.undoResurfacingCard(CONTENT.id)).rejects.toMatchObject({ status, code })
    }
  })

  it('카드 모양이 아닌 응답은 MALFORMED_RESPONSE 다', async () => {
    stubFetch(() => Promise.resolve(json(CONTENT)))
    const client = createApiClient({ baseUrl: 'http://api.test', tokenStore: storeWith('t0ken') })

    await expect(client.undoResurfacingCard(CONTENT.id)).rejects.toMatchObject({
      code: 'MALFORMED_RESPONSE',
    })
  })
})
