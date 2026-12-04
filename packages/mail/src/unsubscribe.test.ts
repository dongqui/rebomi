import { describe, expect, it } from 'vitest'
import {
  UNSUBSCRIBE_PATH,
  signUnsubscribeToken,
  unsubscribeUrl,
  verifyUnsubscribeToken,
} from './unsubscribe.js'

const SECRET = 'test-unsubscribe-secret-0123456789abcdef'
const USER_ID = '3f2b8c1e-5a4d-4e6f-9b7a-0c1d2e3f4a5b'

describe('수신 거부 토큰', () => {
  it('서명한 토큰을 검증하면 그 사용자가 나온다', () => {
    const token = signUnsubscribeToken(SECRET, USER_ID)

    expect(verifyUnsubscribeToken(SECRET, token)).toBe(USER_ID)
  })

  it('토큰에 사용자 ID가 그대로 보이지 않고 주소에 넣을 수 있는 글자뿐이다', () => {
    const token = signUnsubscribeToken(SECRET, USER_ID)

    expect(token).not.toContain(USER_ID)
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
  })

  it('같은 사용자의 토큰은 늘 같다 — 만료가 없다', () => {
    expect(signUnsubscribeToken(SECRET, USER_ID)).toBe(signUnsubscribeToken(SECRET, USER_ID))
  })

  it('다른 키로 서명한 토큰은 거부한다', () => {
    const token = signUnsubscribeToken('another-secret-0123456789abcdefghij', USER_ID)

    expect(verifyUnsubscribeToken(SECRET, token)).toBeNull()
  })

  it('사용자 부분을 바꾼 토큰은 거부한다', () => {
    const [, signature] = signUnsubscribeToken(SECRET, USER_ID).split('.')
    const [otherPayload] = signUnsubscribeToken(
      SECRET,
      '00000000-0000-4000-8000-000000000001',
    ).split('.')

    expect(verifyUnsubscribeToken(SECRET, `${otherPayload}.${signature}`)).toBeNull()
  })

  it('서명을 바꾼 토큰은 거부한다', () => {
    const token = signUnsubscribeToken(SECRET, USER_ID)
    const flipped = token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A')

    expect(verifyUnsubscribeToken(SECRET, flipped)).toBeNull()
  })

  it.each(['', 'abc', '.', 'a.b.c', `${USER_ID}.sig`, 'not base64!.sig'])(
    '모양이 다른 값은 거부한다: %j',
    (value) => {
      expect(verifyUnsubscribeToken(SECRET, value)).toBeNull()
    },
  )

  it('UUID가 아닌 사용자 ID는 서명하지 않는다', () => {
    expect(() => signUnsubscribeToken(SECRET, 'not-a-uuid')).toThrow()
  })
})

describe('unsubscribeUrl()', () => {
  it('API 주소 아래의 수신 거부 경로에 토큰과 언어를 붙인다', () => {
    const url = new URL(unsubscribeUrl('https://api.example.com', 'tok.en', 'en'))

    expect(url.origin + url.pathname).toBe(`https://api.example.com${UNSUBSCRIBE_PATH}`)
    expect(url.searchParams.get('token')).toBe('tok.en')
    expect(url.searchParams.get('lang')).toBe('en')
  })

  it('API 주소에 경로가 있고 끝에 /가 있어도 된다', () => {
    const url = new URL(unsubscribeUrl('https://example.com/api/', 't.s', 'ko'))

    expect(url.pathname).toBe(`/api${UNSUBSCRIBE_PATH}`)
  })
})
