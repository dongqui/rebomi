import { z } from 'zod'

/**
 * 공통 에러 코드. 서버가 내는 것과 클라이언트가 만드는 것을 한 곳에 둔다 —
 * 네 클라이언트가 모두 `code` 로만 분기하므로 목록이 갈라지면 안 된다 (스펙 6장).
 */
export const ERROR_CODES = {
  /** 요청이 스키마를 만족하지 않음. 서버가 400으로 낸다. */
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  /** 처리되지 않은 서버 예외. 서버가 500으로 낸다. */
  INTERNAL: 'INTERNAL',
  /** 액세스 토큰이 없거나 형식·서명이 틀림. 서버가 401로 낸다. */
  UNAUTHORIZED: 'UNAUTHORIZED',
  /** 액세스 토큰 만료. 서버가 401로 낸다. 클라이언트는 이 코드일 때만 자동 갱신한다. */
  ACCESS_TOKEN_EXPIRED: 'ACCESS_TOKEN_EXPIRED',
  /** Google·Apple 신원 토큰의 서명·만료·발급자·대상 검증 실패. 서버가 401로 낸다. */
  INVALID_PROVIDER_TOKEN: 'INVALID_PROVIDER_TOKEN',
  /** 갱신 토큰 만료. 서버가 401로 낸다. 다시 로그인해야 한다. */
  REFRESH_TOKEN_EXPIRED: 'REFRESH_TOKEN_EXPIRED',
  /** 폐기되었거나 모르는 갱신 토큰, 또는 갱신 토큰 없음. 서버가 401로 낸다. */
  REFRESH_TOKEN_INVALID: 'REFRESH_TOKEN_INVALID',
  /** 처음 보는 신원인데 제공자가 검증한 이메일이 없음. 서버가 403으로 낸다. */
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',
  /** 그 로그인 수단이 서버에 설정되지 않음. 서버가 503으로 낸다. */
  PROVIDER_NOT_CONFIGURED: 'PROVIDER_NOT_CONFIGURED',
  /** 그 경로가 없다. 서버가 404로 낸다. */
  NOT_FOUND: 'NOT_FOUND',
  /** 휴지통에 있지 않은 콘텐츠를 완전히 지우려 함. 서버가 409로 낸다. 먼저 삭제해야 한다. */
  NOT_IN_TRASH: 'NOT_IN_TRASH',
  /**
   * 되돌리려는 재노출 카드가 지나간 회차의 것임 (resurfacing.md RES-5). 서버가 409로 낸다.
   * 되돌릴 수 있는 것은 가장 최근 회차의 카드뿐이다 — 아무것도 바뀌지 않았다.
   */
  RESURFACING_ROUND_PASSED: 'RESURFACING_ROUND_PASSED',
  /**
   * 되돌리려는 재노출 카드의 콘텐츠가 휴지통에 있음. 서버가 409로 낸다. 콘텐츠를 먼저
   * 복구해야 한다 — 아무것도 바뀌지 않았다.
   */
  RESURFACING_CARD_IN_TRASH: 'RESURFACING_CARD_IN_TRASH',
  /** 올린 파일이 북마크 파일 형식이 아님. 서버가 400으로 낸다. */
  NOT_BOOKMARKS_FILE: 'NOT_BOOKMARKS_FILE',
  /** 북마크 파일은 맞는데 가져올 수 있는 http(s) 주소가 하나도 없음. 서버가 400으로 낸다. */
  NO_BOOKMARKS_FOUND: 'NO_BOOKMARKS_FOUND',
  /**
   * 읽기 전용 계정(체험이나 구독이 끝나고 결제하지 않음)이 할 수 없는 일을 요청함: 새 저장,
   * 북마크 가져오기, 메모 수정, 재노출 설정 변경 (billing.md BILL-2, BILL-7). 서버가 403으로
   * 내고 아무것도 바꾸지 않는다. 클라이언트는 이유와 결제로 가는 길을 안내한다.
   */
  PAID_PLAN_REQUIRED: 'PAID_PLAN_REQUIRED',
  /**
   * 계정 삭제의 확인으로 보낸 이메일이 그 계정의 이메일과 다름 (account.md ACC-5). 서버가
   * 400으로 낸다. 아무것도 지워지지 않았다.
   */
  ACCOUNT_EMAIL_MISMATCH: 'ACCOUNT_EMAIL_MISMATCH',
  /** 서버에 결제가 설정되지 않음 (billing.md BILL-4). 서버가 503으로 낸다. 결제를 열 수 없다. */
  BILLING_NOT_CONFIGURED: 'BILLING_NOT_CONFIGURED',
  /**
   * 결제 서비스에서 구독 상태를 읽지 못함. 서버가 502로 낸다. 요금제는 바뀌지 않았다 —
   * 잠시 뒤 다시 동기화하면 된다.
   */
  BILLING_PROVIDER_FAILED: 'BILLING_PROVIDER_FAILED',
  /** 짧은 시간에 너무 많이 요청함. 서버가 429로 낸다. 잠시 뒤 다시 보내면 된다. */
  RATE_LIMITED: 'RATE_LIMITED',
  /** 그 밖의 클라이언트 잘못(415 등). 서버가 해당 4xx로 낸다. */
  BAD_REQUEST: 'BAD_REQUEST',
  /** 요청이 서버에 닿지 못했음. 클라이언트가 만든다. */
  NETWORK: 'NETWORK',
  /** 응답이 JSON이 아니거나 계약을 만족하지 않음. 클라이언트가 만든다. */
  MALFORMED_RESPONSE: 'MALFORMED_RESPONSE',
} as const

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES]

/** 모든 에러 응답의 바디 모양. */
export const apiErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
})

export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>
