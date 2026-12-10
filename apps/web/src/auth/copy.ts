import type { Locale } from '@/lib/locale'

/*
 * 로그인 화면과 그 둘레(로그인 여부 확인, 연결 오류)의 문구 (디자인 RebomiLogin).
 *
 * 디자인에 있는 것은 `title`·`sub`·`apple`·`error` 뿐이다. 나머지는 디자인에 없는 문구라
 * 같은 어조(해요체)로 여기서 정했다 — 디자인을 고칠 때 이 파일을 기준으로 맞춘다.
 * Google 버튼의 글자는 여기 없다. Google Identity Services가 그린다 (`methods/google.tsx`).
 * 약관 문구는 `legal/copy.ts` 의 `LEGAL_CONSENT_COPY` 다.
 */
export type AuthCopy = {
  title: string
  sub: string
  apple: string
  /** 이유를 모르는 로그인 실패. */
  error: string

  // 여기부터는 디자인에 없는 문구다.
  /** 서버가 신원 토큰을 받아들이지 않았다. */
  invalidToken: string
  emailNotVerified: string
  providerUnavailable: string
  unreachable: string
  googleNoCredential: string
  googleLoadFailed: string
  appleLoadFailed: string
  appleCancelled: string
  appleFailed: string
  /** 로그인 여부를 확인하는 동안. */
  checking: string
  /** 로그인 요청이 가 있는 동안. 화면에는 버튼의 진행 표시가 보이고, 이 글은 읽어 주는 용도다. */
  signingIn: string
  retry: string
}

export const AUTH_COPY: Record<Locale, AuthCopy> = {
  ko: {
    title: 'Rebomi에 로그인',
    sub: '저장해 두고 잊은 것들을 다시 만나 보세요.',
    apple: 'Apple로 계속하기',
    error: '로그인하지 못했어요. 다시 시도해 주세요.',
    invalidToken: '로그인 정보를 확인하지 못했어요. 다시 시도해 주세요.',
    emailNotVerified: '이메일이 확인되지 않은 계정이에요. 다른 계정으로 로그인해 주세요.',
    providerUnavailable: '지금은 이 로그인 방법을 쓸 수 없어요.',
    unreachable: '서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.',
    googleNoCredential: 'Google에서 로그인 정보를 받지 못했어요. 다시 시도해 주세요.',
    googleLoadFailed:
      'Google 로그인을 불러오지 못했어요. 네트워크나 광고 차단 설정을 확인해 주세요.',
    appleLoadFailed: 'Apple 로그인을 불러오지 못했어요. 네트워크나 광고 차단 설정을 확인해 주세요.',
    appleCancelled: 'Apple 로그인을 취소했어요.',
    appleFailed: 'Apple로 로그인하지 못했어요. 다시 시도해 주세요.',
    checking: '확인하고 있어요',
    signingIn: '로그인하고 있어요',
    retry: '다시 시도하기',
  },
  en: {
    title: 'Sign in to Rebomi',
    sub: 'Pick up the things you saved and forgot about.',
    apple: 'Continue with Apple',
    error: 'We couldn’t sign you in. Please try again.',
    invalidToken: 'We couldn’t verify your sign-in. Please try again.',
    emailNotVerified: 'This account’s email isn’t verified. Please use a different account.',
    providerUnavailable: 'This sign-in method isn’t available right now.',
    unreachable: 'Can’t reach the server. Please try again in a moment.',
    googleNoCredential: 'We didn’t get your sign-in details from Google. Please try again.',
    googleLoadFailed: 'Couldn’t load Google sign-in. Check your network or ad blocker settings.',
    appleLoadFailed: 'Couldn’t load Apple sign-in. Check your network or ad blocker settings.',
    appleCancelled: 'Apple sign-in was canceled.',
    appleFailed: 'We couldn’t sign you in with Apple. Please try again.',
    checking: 'Checking',
    signingIn: 'Signing in',
    retry: 'Try again',
  },
}
