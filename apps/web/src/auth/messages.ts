import { ApiError } from '@rebomi/api-client'
import { ERROR_CODES } from '@rebomi/api-contract'
import type { AuthCopy } from './copy'

const LOGIN_MESSAGES: Record<string, keyof AuthCopy> = {
  [ERROR_CODES.INVALID_PROVIDER_TOKEN]: 'invalidToken',
  [ERROR_CODES.EMAIL_NOT_VERIFIED]: 'emailNotVerified',
  [ERROR_CODES.PROVIDER_NOT_CONFIGURED]: 'providerUnavailable',
  [ERROR_CODES.NETWORK]: 'unreachable',
}

/** 로그인 실패를 사용자에게 보일 문구로 바꾼다. 분기는 에러 코드로만 한다. */
export function loginErrorMessage(error: unknown, copy: AuthCopy): string {
  const known = error instanceof ApiError ? LOGIN_MESSAGES[error.code] : undefined
  return copy[known ?? 'error']
}
