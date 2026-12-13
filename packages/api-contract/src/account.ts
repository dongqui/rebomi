import { z } from 'zod'
import { authProviderSchema } from './auth.js'
import { subscriptionSchema } from './billing.js'
import { toResponseJsonSchema } from './json-schema.js'

/** 이름의 최대 길이 (mypage.md §5). 앞뒤 공백을 뗀 뒤의 길이다. */
export const ACCOUNT_NAME_MAX_LENGTH = 50

/**
 * 요금제 이름: 체험 / 유료 / 읽기 전용 (mypage.md MY-5, billing.md §2 BILL-1).
 *
 * `read_only` 는 체험이나 구독이 끝나고 결제하지 않은 계정이다 — 무료 요금제는 없다. 읽기 전용
 * 계정은 보고, 키워드로 찾고, 지우고, 내보내고, 결제할 수 있지만 새로 저장하거나 가져오거나
 * 메모·재노출 설정을 바꾸지 못한다. 그런 요청은 403 `PAID_PLAN_REQUIRED` 다.
 */
export const planNameSchema = z.enum(['read_only', 'trial', 'paid'])
export type PlanName = z.infer<typeof planNameSchema>

/**
 * 내 계정 정보 (`GET /me`).
 *
 * `name` 은 사용자가 정한 적이 없으면 null이다 — 무엇을 대신 보여줄지는 화면이 정한다.
 * 이메일은 고칠 수 없다.
 *
 * `loginProviders` 는 이 계정에 붙은 로그인 수단이다 (mypage.md MY-8). 붙은 순서이고 같은
 * 수단은 한 번만 나온다. 수단의 이름뿐이다 — 제공자가 준 식별자나 이메일은 싣지 않는다.
 * `PUT /me/name` 과 `PUT /me/locale` 도 이 모양으로 답한다.
 */
/** 화면 언어. 요약을 이 언어로 만든다 (summary.md SUM-2). */
export const localeSchema = z.enum(['ko', 'en'])
export type Locale = z.infer<typeof localeSchema>

export const accountSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string().nullable(),
  plan: planNameSchema,
  /** 클라이언트가 알려 준 화면 언어. 아직 알려 준 적이 없으면 null이고 서버는 한국어로 본다. */
  locale: localeSchema.nullable(),
  /** 로그인 수단. 처음 붙은 것이 앞이다. */
  loginProviders: z.array(authProviderSchema),
})
export type Account = z.infer<typeof accountSchema>

/**
 * `PUT /me/name` 요청. 이름은 앞뒤 공백을 떼고 1~50자다.
 *
 * 거부되면 `VALIDATION_FAILED` 이고 `details[0].code` 가 원인을 가른다:
 * 빈 이름은 `too_small`, 긴 이름은 `too_big`.
 */
export const updateAccountNameRequestSchema = z.object({
  name: z.string().trim().min(1).max(ACCOUNT_NAME_MAX_LENGTH),
})
export type UpdateAccountNameRequest = z.infer<typeof updateAccountNameRequestSchema>

/**
 * `PUT /me/locale` 요청. 클라이언트가 지금 보여 주는 화면 언어를 알린다. 앱을 열 때마다
 * 보내도 된다. 이후에 만드는 요약부터 이 언어다 — 이미 만든 요약은 바뀌지 않는다.
 */
export const updateAccountLocaleRequestSchema = z.object({ locale: localeSchema })
export type UpdateAccountLocaleRequest = z.infer<typeof updateAccountLocaleRequestSchema>

export const accountJsonSchema = toResponseJsonSchema(accountSchema)

/**
 * `POST /me/delete` 요청 — 계정과 데이터를 지운다 (account.md ACC-5).
 *
 * `email` 은 확인 절차로 사용자가 입력한 계정 이메일이다. 앞뒤 공백과 대소문자는 가리지
 * 않는다. 계정의 이메일과 다르면 400 `ACCOUNT_EMAIL_MISMATCH` 이고 아무것도 지워지지 않는다.
 * 맞으면 바로 지우고 204다 — 유예 기간이 없고 되돌릴 수 없다.
 */
export const deleteAccountRequestSchema = z.object({
  email: z.string().trim().min(1).max(320),
})
export type DeleteAccountRequest = z.infer<typeof deleteAccountRequestSchema>

/** 내보낸 파일의 형식 버전. 항목의 뜻이 바뀌면 올린다. */
export const DATA_EXPORT_VERSION = 1

/**
 * 내보낸 콘텐츠 하나 (account.md ACC-4): 링크, 제목, 저장일, 메모, 요약.
 *
 * - `url` 은 사용자가 저장한 그대로다.
 * - `summary` 는 "한눈에 보기", `summaryPoints` 는 "좀 더 보기"다. 요약이 없으면 null과
 *   빈 배열이다.
 */
export const dataExportItemSchema = z.object({
  url: z.string(),
  title: z.string().nullable(),
  savedAt: z.iso.datetime(),
  note: z.string().nullable(),
  summary: z.string().nullable(),
  summaryPoints: z.array(z.string()),
})
export type DataExportItem = z.infer<typeof dataExportItemSchema>

/**
 * 내 데이터 내보내기 (`GET /me/export`). 응답 본문이 곧 내려받는 JSON 파일이다.
 *
 * 보관함의 콘텐츠 전부가 저장일이 최근인 것부터 들어 있다. 휴지통의 콘텐츠는 없다.
 * 요금제와 무관하게 받을 수 있다.
 */
export const dataExportSchema = z.object({
  format: z.literal('rebomi-export'),
  version: z.literal(DATA_EXPORT_VERSION),
  exportedAt: z.iso.datetime(),
  contents: z.array(dataExportItemSchema),
})
export type DataExport = z.infer<typeof dataExportSchema>

export const dataExportJsonSchema = toResponseJsonSchema(dataExportSchema)

/**
 * 내 요금제와 AI 처리 수 (`GET /me/plan`, billing.md §6).
 *
 * - `trial`: 체험 중일 때만 있다. `daysLeft` 는 올림한 남은 날(1~14)이다.
 * - `ai`: AI 처리(요약·임베딩) 수와 한도. 읽기 전용 계정에는 AI 처리를 하지 않으므로 null이다.
 *   체험은 기간 전체의 수이고 한도가 없어 `limit` 과 `resetsAt` 이 null이다. 유료는 이번
 *   달(UTC)의 수이고 `limit` 은 월 한도, `resetsAt` 은 한도가 돌아오는 다음 달 1일이다.
 * - `subscription`: 구독을 결제한 적이 있으면 그 구독의 모습이다(끝난 구독도 남는다).
 *   결제한 적이 없으면 null이다. 이 필드가 없는 응답(이전 서버)은 null로 읽는다.
 *
 * 한도는 서버가 집행한다. 클라이언트는 이 값을 보여 주기만 한다.
 * `POST /billing/sync` 도 이 모양으로 답한다.
 */
export const planStatusSchema = z.object({
  plan: planNameSchema,
  trial: z
    .object({
      endsAt: z.iso.datetime(),
      daysLeft: z.number().int().positive(),
    })
    .nullable(),
  ai: z
    .object({
      used: z.number().int().nonnegative(),
      /** 한도. 한도가 없으면(체험) null이다. */
      limit: z.number().int().positive().nullable(),
      resetsAt: z.iso.datetime().nullable(),
    })
    .nullable(),
  subscription: subscriptionSchema.nullable().default(null),
})
export type PlanStatus = z.infer<typeof planStatusSchema>

export const planStatusJsonSchema = toResponseJsonSchema(planStatusSchema)
