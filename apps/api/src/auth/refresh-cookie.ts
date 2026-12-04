import type { FastifyReply } from 'fastify'
import { REFRESH_TOKEN_TTL_SECONDS } from './tokens.js'

/** 웹의 갱신 토큰 쿠키. 스크립트가 읽을 수 없고(`HttpOnly`) `/auth` 경로에만 실린다. */
export const REFRESH_COOKIE = 'rebomi_refresh'
const COOKIE_PATH = '/auth'

const cookieOptions = (secure: boolean) =>
  ({ httpOnly: true, sameSite: 'lax', path: COOKIE_PATH, secure }) as const

/** `secure` 는 쿠키에 Secure 를 붙일지다. 운영에서 true. */
export function setRefreshCookie(reply: FastifyReply, token: string, secure: boolean): void {
  void reply.setCookie(REFRESH_COOKIE, token, {
    ...cookieOptions(secure),
    maxAge: REFRESH_TOKEN_TTL_SECONDS,
  })
}

/**
 * 브라우저에게 쿠키를 지우라고 한다. 쿠키는 `/auth` 경로에만 실리지만, 지우라는 응답은
 * 어느 경로에서든 보낼 수 있다 (계정 삭제의 `POST /me/delete`).
 */
export function clearRefreshCookie(reply: FastifyReply, secure: boolean): void {
  void reply.setCookie(REFRESH_COOKIE, '', { ...cookieOptions(secure), maxAge: 0 })
}
