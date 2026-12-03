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
export const accountSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string().nullable(),
  plan: planNameSchema,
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

export const accountJsonSchema = toResponseJsonSchema(accountSchema)
