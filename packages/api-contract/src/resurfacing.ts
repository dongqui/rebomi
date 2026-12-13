import { z } from 'zod'
import { IMPORTED_FOLDER_MAX_LENGTH, contentSchema } from './content.js'
import { toResponseJsonSchema } from './json-schema.js'

/**
 * 재노출 빈도 (resurfacing.md RES-6): 끄기 / 주 1회(월) / 주 3회(월·수·금, 기본) / 매일.
 */
export const resurfacingFrequencySchema = z.enum(['off', 'weekly', 'thrice_weekly', 'daily'])
export type ResurfacingFrequency = z.infer<typeof resurfacingFrequencySchema>

/** 재노출에 포함시킬 수 있는 가져온 폴더의 최대 개수. */
export const RESURFACING_INCLUDED_FOLDERS_MAX = 500

/** 시간대 이름의 최대 길이. */
export const TIMEZONE_MAX_LENGTH = 64

const isTimezone = (value: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

/** IANA 시간대 이름 (`Asia/Seoul`). 기기의 `Intl.DateTimeFormat().resolvedOptions().timeZone`. */
export const timezoneSchema = z
  .string()
  .min(1)
  .max(TIMEZONE_MAX_LENGTH)
  .refine(isTimezone, { message: '알 수 없는 시간대입니다' })

/**
 * 재노출 설정 (`GET /resurfacing/settings`).
 *
 * - `frequency` 는 정한 적이 없으면 `thrice_weekly` 다.
 * - `includedFolders` 는 재노출에 포함시킨 가져온 폴더의 `path` 들이다(글자순). 가져온 콘텐츠는
 *   폴더를 포함시키기 전까지 재노출되지 않는다.
 * - `timezone` 은 기기가 알려 준 시간대다. 회차는 그 시간대의 오전 8시에 만들어진다. 아직
 *   알려 준 적이 없으면 null이고, 그동안 서버는 한국 시간으로 본다.
 * - `emailEnabled` 는 회차를 이메일로도 받겠다는 동의다 (RES-8). 켠 적이 없으면 false다.
 *   재노출을 끄면(`frequency: 'off'`) 이 값이 켜져 있어도 메일은 가지 않는다 — 값은 그대로 남는다.
 */
export const resurfacingSettingsSchema = z.object({
  frequency: resurfacingFrequencySchema,
  includedFolders: z.array(z.string()),
  timezone: z.string().nullable(),
  emailEnabled: z.boolean(),
})
export type ResurfacingSettings = z.infer<typeof resurfacingSettingsSchema>

/**
 * `PUT /resurfacing/settings` 요청. 보낸 항목만 바꾼다 — 적어도 하나는 보내야 한다.
 *
 * `includedFolders` 는 통째로 바꾼다: 보낸 목록이 새 목록이다. 빈 배열이면 포함한 폴더가
 * 없어진다.
 */
export const updateResurfacingSettingsRequestSchema = z
  .object({
    frequency: resurfacingFrequencySchema.optional(),
    includedFolders: z
      .array(z.string().min(1).max(IMPORTED_FOLDER_MAX_LENGTH))
      .max(RESURFACING_INCLUDED_FOLDERS_MAX)
      .optional(),
    timezone: timezoneSchema.optional(),
    emailEnabled: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.frequency !== undefined ||
      value.includedFolders !== undefined ||
      value.timezone !== undefined ||
      value.emailEnabled !== undefined,
    { message: '바꿀 항목이 없습니다' },
  )
export type UpdateResurfacingSettingsRequest = z.infer<
  typeof updateResurfacingSettingsRequestSchema
>

/**
 * `PUT /contents/:id/resurfacing` 요청 — 콘텐츠 하나의 재노출을 중단하거나 포함시킨다
 * (resurfacing.md RES-3). `false` 가 "재노출 중단"이다. 폴더 설정과 출처 기본값보다 이것이
 * 먼저다.
 */
export const setContentResurfacingRequestSchema = z.object({
  included: z.boolean(),
})
export type SetContentResurfacingRequest = z.infer<typeof setContentResurfacingRequestSchema>

/**
 * 홈의 재노출 카드 하나 (resurfacing.md RES-4).
 *
 * `openedAt` 은 이 카드에서 원문을 처음 연 시각이다(연 적 없으면 null). 원문을 열어도 카드는
 * 피드에 남는다 — 연 카드를 어떻게 보일지는 화면이 정한다.
 */
export const resurfacingCardSchema = z.object({
  content: contentSchema,
  openedAt: z.iso.datetime().nullable(),
})
export type ResurfacingCard = z.infer<typeof resurfacingCardSchema>

/**
 * `GET /resurfacing/feed` 응답 — 가장 최근 회차와 그 가운데 아직 처리하지 않은 카드.
 *
 * - `round` 가 null이면 아직 회차가 만들어진 적이 없다. 홈은 안내를 보인다.
 * - `round` 가 있고 `cards` 가 비었으면 이번 회차를 모두 처리했다. 홈은 마쳤다는 화면을 보인다.
 * - `round.total` 은 그 회차에 들어 있던 카드 수다. `cards` 는 처리한 것(나중에 다시 보기,
 *   재노출 중단, 삭제하기)을 뺀 나머지이고 회차의 순서대로 온다.
 */
export const resurfacingFeedSchema = z.object({
  round: z
    .object({
      id: z.uuid(),
      /** 회차의 날짜 (`YYYY-MM-DD`, 사용자의 시간대). */
      date: z.string(),
      createdAt: z.iso.datetime(),
      total: z.number().int().nonnegative(),
    })
    .nullable(),
  cards: z.array(resurfacingCardSchema),
})
export type ResurfacingFeed = z.infer<typeof resurfacingFeedSchema>

/**
 * 재노출 카드에서 하는 일 (`POST /resurfacing/cards/:contentId/:action`, resurfacing.md RES-5).
 *
 * | 액션 | 뜻 | 카드 |
 * | --- | --- | --- |
 * | `open` | 원문을 열었다 | 남는다 |
 * | `view` | 자세히 보기를 열었다 | 남는다 |
 * | `snooze` | 나중에 다시 보기 — 7일 뒤부터 다시 후보다 | 피드에서 빠진다 |
 * | `stop` | 재노출 중단 — 다시 고르지 않는다 | 피드에서 빠진다 |
 * | `trash` | 삭제하기 — 휴지통으로 간다 | 피드에서 빠진다 |
 */
export const resurfacingCardActionSchema = z.enum(['open', 'view', 'snooze', 'stop', 'trash'])
export type ResurfacingCardAction = z.infer<typeof resurfacingCardActionSchema>

/**
 * 카드 처리 되돌리기 (`DELETE /resurfacing/cards/:contentId/action`, resurfacing.md RES-5).
 *
 * `snooze`·`stop`·`trash` 로 처리한 카드를 처리하기 전으로 돌린다. 본문 없이 부르고, 응답은
 * 되돌린 뒤의 그 카드다 — 피드의 카드와 같은 모양(`resurfacingCardSchema`)이다.
 *
 * - 처리한 적 없는 카드에 보내면 아무것도 바꾸지 않고 그 카드를 준다. 같은 요청을 두 번 보내도
 *   결과가 같다.
 * - 가장 최근 회차의 카드만 되돌린다. 지나간 회차의 카드는 409 `RESURFACING_ROUND_PASSED`.
 * - 콘텐츠가 휴지통에 있으면 409 `RESURFACING_CARD_IN_TRASH`. 삭제로 처리한 카드는 콘텐츠를
 *   복구한 뒤에 되돌린다.
 * - 회차에 들어간 적 없는 콘텐츠·남의 것·없는 것은 구분하지 않고 404 `NOT_FOUND`.
 * - `open`·`view` 는 카드를 처리하지 않으므로 되돌릴 것이 없다 — 연 시각은 그대로 남는다.
 */
export const undoResurfacingCardResponseSchema = resurfacingCardSchema
export type UndoResurfacingCardResponse = ResurfacingCard

export const resurfacingCardJsonSchema = toResponseJsonSchema(resurfacingCardSchema)
export const resurfacingSettingsJsonSchema = toResponseJsonSchema(resurfacingSettingsSchema)
export const resurfacingFeedJsonSchema = toResponseJsonSchema(resurfacingFeedSchema)
