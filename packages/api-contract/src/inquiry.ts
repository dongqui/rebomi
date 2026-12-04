import { z } from 'zod'
import { toResponseJsonSchema } from './json-schema.js'

/** 문의 내용의 최대 길이 (mypage.md §5). 앞뒤 공백을 뗀 뒤의 길이다. */
export const INQUIRY_MESSAGE_MAX_LENGTH = 2000

/** 앱 버전 문자열의 최대 길이. 버전 표기(`1.4.0 (123)`)에는 충분하다. */
export const INQUIRY_APP_VERSION_MAX_LENGTH = 50

/** 문의를 보낸 클라이언트 (mypage.md §5). 확장에는 문의 폼이 없다. */
export const inquiryClientSchema = z.enum(['web', 'ios', 'android'])
export type InquiryClient = z.infer<typeof inquiryClientSchema>

/**
 * `POST /inquiries` 요청 — 문의를 보낸다 (mypage.md MY-6). 로그인해야 한다.
 *
 * - `message`: 앞뒤 공백을 떼고 1~2000자다. 거부되면 `VALIDATION_FAILED` 이고
 *   `details[0].code` 가 빈 문의는 `too_small`, 긴 문의는 `too_big` 이다.
 * - `client`·`appVersion`: 문제를 재현할 때 쓴다. 버전을 모르면 `appVersion` 을 보내지 않는다.
 *
 * 보낸 계정은 액세스 토큰으로 정해진다 — 이메일을 다시 받지 않는다.
 */
export const createInquiryRequestSchema = z.object({
  message: z.string().trim().min(1).max(INQUIRY_MESSAGE_MAX_LENGTH),
  client: inquiryClientSchema,
  appVersion: z.string().trim().min(1).max(INQUIRY_APP_VERSION_MAX_LENGTH).optional(),
})
export type CreateInquiryRequest = z.infer<typeof createInquiryRequestSchema>

/**
 * `POST /inquiries` 응답 (201). 문의가 접수됐다는 뜻이다 — 운영자에게 메일이 닿았는지는
 * 알려 주지 않는다. 보낸 문의를 다시 읽는 경로는 없다.
 */
export const createInquiryResponseSchema = z.object({ id: z.uuid() })
export type CreateInquiryResponse = z.infer<typeof createInquiryResponseSchema>

export const createInquiryResponseJsonSchema = toResponseJsonSchema(createInquiryResponseSchema)
