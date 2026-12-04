import { createHmac, timingSafeEqual } from 'node:crypto'

/*
 * 재노출 메일의 수신 거부 링크 (resurfacing.md §5 "이메일"). 로그인 없이 한 번에 꺼져야 하므로
 * 링크가 곧 권한이다. 워커가 서명해 메일에 넣고 api가 검증한다 — 두 쪽이 같은 구현을 쓴다.
 *
 * 토큰: `<사용자 ID 16바이트의 base64url>.<HMAC-SHA256의 base64url>`.
 * - 서버의 비밀키(`MAIL_UNSUBSCRIBE_SECRET`) 없이는 만들 수 없다. 사용자 ID를 알아도 같다.
 * - 만료가 없다. 오래된 메일의 링크도 수신을 끌 수 있어야 한다. 이 토큰으로 할 수 있는 일은
 *   그 사용자의 재노출 메일을 끄는 것 하나뿐이다(켜지 못하고, 아무것도 읽지 못한다).
 * - 용도를 서명에 넣었다. 같은 키로 다른 것을 서명하게 되더라도 토큰이 섞이지 않는다.
 */

/** api의 수신 거부 경로. `GET` 은 메일의 링크, `POST` 는 메일 프로그램의 원클릭 수신 거부다. */
export const UNSUBSCRIBE_PATH = '/resurfacing/email/unsubscribe'

/** 서명 키의 최소 길이. 짧은 키는 추측될 수 있어 받지 않는다. */
export const UNSUBSCRIBE_SECRET_MIN_LENGTH = 32

const PURPOSE = 'rebomi:resurfacing-email-unsubscribe:v1:'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BASE64URL = /^[A-Za-z0-9_-]+$/

function signatureOf(secret: string, userId: string): Buffer {
  return createHmac('sha256', secret)
    .update(PURPOSE + userId.toLowerCase())
    .digest()
}

/** 그 사용자의 수신 거부 토큰. 같은 사용자면 늘 같은 값이다. */
export function signUnsubscribeToken(secret: string, userId: string): string {
  if (!UUID.test(userId)) throw new Error('수신 거부 토큰은 UUID 사용자 ID에만 만든다')
  const payload = Buffer.from(userId.replaceAll('-', ''), 'hex').toString('base64url')
  return `${payload}.${signatureOf(secret, userId).toString('base64url')}`
}

/** 토큰이 우리가 서명한 것이면 사용자 ID를, 아니면 null을 준다. 던지지 않는다. */
export function verifyUnsubscribeToken(secret: string, token: string): string | null {
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [payload, signature] = parts as [string, string]
  if (!BASE64URL.test(payload) || !BASE64URL.test(signature)) return null

  const raw = Buffer.from(payload, 'base64url')
  if (raw.length !== 16) return null
  const hex = raw.toString('hex')
  const userId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`

  const expected = signatureOf(secret, userId)
  const given = Buffer.from(signature, 'base64url')
  if (given.length !== expected.length) return null
  // 다시 인코딩한 값이 같아야 한다 — base64url의 남는 비트만 다른 변형을 받지 않는다.
  if (given.toString('base64url') !== signature) return null
  return timingSafeEqual(given, expected) ? userId : null
}

/** 메일에 넣을 수신 거부 주소. `lang` 은 결과 화면의 언어다. */
export function unsubscribeUrl(apiBaseUrl: string, token: string, lang: 'ko' | 'en'): string {
  const base = apiBaseUrl.replace(/\/+$/, '')
  const query = new URLSearchParams({ token, lang })
  return `${base}${UNSUBSCRIBE_PATH}?${query.toString()}`
}
