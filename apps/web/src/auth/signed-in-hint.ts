/*
 * 이 브라우저에서 로그인해 있는지의 표시. 랜딩(`/`)이 버튼을 고르는 데만 쓴다 (waitlist.md WAIT-14).
 *
 * 세션 자체가 아니다 — 갱신 토큰은 httpOnly 쿠키에 있어 화면이 읽지 못한다. 랜딩은 서버에 묻지
 * 않고 바로 떠야 하므로(WAIT-1), 로그인 화면과 앱이 세션 상태를 알게 될 때마다 여기에 적어 둔다.
 * 표시가 틀려도 잃는 것은 없다: `/app` 은 로그인이 없으면 `/login` 으로, `/login` 은 로그인돼
 * 있으면 `/app` 으로 보낸다.
 */

const KEY = 'rebomi.signedIn'

const listeners = new Set<() => void>()

export function readSignedInHint(): boolean {
  try {
    return window.localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function writeSignedInHint(signedIn: boolean): void {
  try {
    if (signedIn) window.localStorage.setItem(KEY, '1')
    else window.localStorage.removeItem(KEY)
  } catch {
    // 저장소를 못 쓰는 브라우저에서는 늘 "로그인" 버튼이 보인다.
  }
  for (const listener of listeners) listener()
}

/** 다른 탭에서 로그인·로그아웃한 것도 따라간다. */
export function subscribeSignedInHint(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}
