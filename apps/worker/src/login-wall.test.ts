import { describe, expect, it } from 'vitest'
import { isLoginAddress, isLoginRedirect } from './login-wall.js'

describe('isLoginAddress — 로그인 화면을 가리키는 주소', () => {
  it.each([
    'https://www.linkedin.com/uas/login?session_redirect=https%3A%2F%2Fwww.linkedin.com%2Ffeed%2F',
    'https://www.linkedin.com/authwall?trk=bf',
    'https://example.com/login',
    'https://example.com/users/sign_in',
    'https://example.com/account/sign-in/',
    'https://example.com/SignIn',
    'https://example.com/member/login.php',
    'https://nid.naver.com/nidlogin.login?url=https%3A%2F%2Fcafe.naver.com%2Fx',
    'https://accounts.google.com/v3/signin/identifier',
    'https://login.microsoftonline.com/common/oauth2/authorize',
    'https://sso.example.com/start',
    'https://example.com/sso/start',
  ])('%s', (url) => {
    expect(isLoginAddress(url)).toBe(true)
  })

  it.each([
    'https://example.com/article',
    'https://example.com/blog/how-to-build-a-login-page-in-react',
    'https://example.com/posts/blogin',
    'https://example.com/signing-contracts',
    'https://example.com/designing/systems',
    // 쿼리는 보지 않는다 — 글의 주소에 붙은 매개변수로는 판단하지 않는다.
    'https://example.com/article?ref=login',
    'https://account.example.com/orders',
    '주소가 아님',
  ])('%s 는 아니다', (url) => {
    expect(isLoginAddress(url)).toBe(false)
  })

  it('조각이 통째로 "login" 이면 글의 주소여도 로그인으로 본다 — 넘겨졌을 때만 쓰이므로 괜찮다', () => {
    // 이 함수만으로는 글과 구분하지 못한다. `isLoginRedirect` 가 요청한 주소도 함께 본다.
    expect(isLoginAddress('https://example.com/blog/login')).toBe(true)
  })
})

describe('isLoginRedirect — 요청한 주소가 로그인 화면으로 넘겨졌는가', () => {
  it('글의 주소가 로그인 경로로 넘겨졌으면 그렇다', () => {
    expect(
      isLoginRedirect(
        'https://www.linkedin.com/feed/',
        'https://www.linkedin.com/uas/login?session_redirect=https%3A%2F%2Fwww.linkedin.com%2Ffeed%2F',
      ),
    ).toBe(true)
    expect(
      isLoginRedirect('https://cafe.example.com/post/1', 'https://accounts.example.com/'),
    ).toBe(true)
  })

  it('넘겨지지 않았으면 아니다 — 같은 주소에서 로그인 화면을 그리는 사이트는 놓친다', () => {
    expect(isLoginRedirect('https://www.linkedin.com/', 'https://www.linkedin.com/')).toBe(false)
  })

  it('로그인이 아닌 곳으로 넘겨진 것은 아니다 (http→https, 주소 정리, 옮겨 간 글)', () => {
    expect(isLoginRedirect('http://example.com/a', 'https://example.com/a')).toBe(false)
    expect(isLoginRedirect('https://example.com/a', 'https://example.com/articles/a/')).toBe(false)
  })

  it('로그인 페이지 자체를 저장했으면 아니다 — 그 페이지가 저장한 것이다', () => {
    expect(isLoginRedirect('https://example.com/login', 'https://example.com/login/')).toBe(false)
    expect(isLoginRedirect('http://example.com/signin', 'https://example.com/users/sign_in')).toBe(
      false,
    )
  })
})
