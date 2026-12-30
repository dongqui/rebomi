/**
 * 서버가 가져온 페이지가 저장한 글이 아니라 로그인 화면인지 (capture.md CAP-7, Issue #265).
 *
 * 기준은 좁다 (2026-12-30 결정): 요청한 주소가 **로그인 경로로 넘겨졌을 때만** 로그인 화면으로
 * 본다. 응답이 401·403이면 `fetchPage` 가 이미 실패로 돌려준다. 본문의 비밀번호 입력란이나
 * 사이트 목록으로는 판단하지 않는다 — 멀쩡한 글의 요약을 없애는 쪽이 로그인 화면을 놓치는
 * 쪽보다 나쁘다. 그래서 같은 주소에서 로그인 화면을 그려 주는 사이트는 놓친다.
 */

/**
 * 경로 조각 하나가 통째로 로그인을 뜻하는가 (`login`, `sign_in`, `login.php`, `nidlogin.login`).
 * 조각의 일부로만 들어 있으면 아니다 — `how-to-build-a-login-page` 는 글의 주소다.
 */
const LOGIN_SEGMENT = /^(log[-_]?in|sign[-_]?in|authwall|sso|nidlogin)(\.[a-z0-9]+)?$/

/** 호스트의 맨 앞 이름표가 이것이면 로그인 전용 호스트다 (`accounts.google.com`). */
const LOGIN_HOST_LABELS = new Set(['login', 'signin', 'accounts', 'auth', 'sso'])

function parse(url: string): URL | null {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

function decoded(pathname: string): string {
  try {
    return decodeURIComponent(pathname)
  } catch {
    return pathname
  }
}

/** 로그인 화면을 가리키는 주소인가. 경로와 호스트만 본다 — 쿼리는 보지 않는다. */
export function isLoginAddress(url: string): boolean {
  const parsed = parse(url)
  if (!parsed) return false

  const first = parsed.hostname.toLowerCase().split('.')[0] ?? ''
  if (LOGIN_HOST_LABELS.has(first)) return true

  return decoded(parsed.pathname)
    .toLowerCase()
    .split('/')
    .some((segment) => LOGIN_SEGMENT.test(segment))
}

/**
 * 요청한 주소가 로그인 화면으로 넘겨졌는가.
 *
 * 마지막 주소가 로그인 화면을 가리키고, 요청한 주소는 그렇지 않을 때다. 로그인 페이지 자체를
 * 저장한 경우(요청한 주소가 이미 로그인 경로)는 넘겨진 것이 아니다 — 그 페이지가 저장한 글이다.
 * 주소가 같으면(넘겨지지 않음) 당연히 아니다.
 */
export function isLoginRedirect(requested: string, final: string): boolean {
  if (requested === final) return false
  return isLoginAddress(final) && !isLoginAddress(requested)
}
