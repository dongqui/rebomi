import { z } from 'zod'
import { toResponseJsonSchema } from './json-schema.js'

/** 이름의 최대 길이 (mypage.md §5). 앞뒤 공백을 뗀 뒤의 길이다. */
export const ACCOUNT_NAME_MAX_LENGTH = 50

/** 요금제 이름: 무료 / 체험 / 유료 (mypage.md MY-5, billing.md §2). */
export const planNameSchema = z.enum(['free', 'trial', 'paid'])
export type PlanName = z.infer<typeof planNameSchema>

/**
 * 내 계정 정보 (`GET /me`).
 *
 * `name` 은 사용자가 정한 적이 없으면 null이다 — 무엇을 대신 보여줄지는 화면이 정한다.
 * 이메일은 고칠 수 없다.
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
 * 내 요금제와 AI 처리 수 (`GET /me/plan`, billing.md §6).
 *
 * - `trial`: 체험 중일 때만 있다. `daysLeft` 는 올림한 남은 날(1~14)이다.
 * - `ai`: AI 처리(요약·임베딩) 수와 한도. 무료는 AI 처리를 하지 않으므로 null이다.
 *   체험은 기간 전체의 수이고 `resetsAt` 이 null이다. 유료는 이번 달(UTC)의 수이고
 *   `resetsAt` 은 한도가 돌아오는 다음 달 1일이다.
 *
 * 한도는 서버가 집행한다. 클라이언트는 이 값을 보여 주기만 한다.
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
      limit: z.number().int().positive(),
      resetsAt: z.iso.datetime().nullable(),
    })
    .nullable(),
})
export type PlanStatus = z.infer<typeof planStatusSchema>

export const planStatusJsonSchema = toResponseJsonSchema(planStatusSchema)
