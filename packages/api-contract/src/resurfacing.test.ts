import { describe, expect, it } from 'vitest'
import {
  ERROR_CODES,
  IMPORTED_FOLDER_MAX_LENGTH,
  RESURFACING_INCLUDED_FOLDERS_MAX,
  resurfacingCardActionSchema,
  resurfacingCardJsonSchema,
  resurfacingFeedSchema,
  resurfacingSettingsSchema,
  setContentResurfacingRequestSchema,
  undoResurfacingCardResponseSchema,
  updateResurfacingSettingsRequestSchema,
} from './index.js'

describe('resurfacingSettingsSchema', () => {
  it('빈도, 포함한 폴더, 시간대, 이메일 수신 여부를 싣는다', () => {
    const settings = {
      frequency: 'thrice_weekly',
      includedFolders: ['Bookmarks bar / 개발'],
      timezone: 'Asia/Seoul',
      emailEnabled: true,
    }
    expect(resurfacingSettingsSchema.parse(settings)).toEqual(settings)
  })

  it('시간대는 아직 없을 수 있다', () => {
    expect(
      resurfacingSettingsSchema.parse({
        frequency: 'off',
        includedFolders: [],
        timezone: null,
        emailEnabled: false,
      }).timezone,
    ).toBeNull()
  })

  it('이메일 수신 여부가 없거나 참·거짓이 아니면 거부한다', () => {
    const base = { frequency: 'off', includedFolders: [], timezone: null }
    expect(resurfacingSettingsSchema.safeParse(base).success).toBe(false)
    expect(resurfacingSettingsSchema.safeParse({ ...base, emailEnabled: 'on' }).success).toBe(false)
  })

  it('빈도는 네 선택지뿐이다', () => {
    for (const frequency of ['off', 'weekly', 'thrice_weekly', 'daily']) {
      expect(
        resurfacingSettingsSchema.safeParse({
          frequency,
          includedFolders: [],
          timezone: null,
          emailEnabled: false,
        }).success,
      ).toBe(true)
    }
    expect(
      resurfacingSettingsSchema.safeParse({
        frequency: 'hourly',
        includedFolders: [],
        timezone: null,
        emailEnabled: false,
      }).success,
    ).toBe(false)
  })
})

describe('updateResurfacingSettingsRequestSchema', () => {
  const parse = (value: unknown) => updateResurfacingSettingsRequestSchema.safeParse(value)

  it('보낸 항목만 받는다 — 하나씩도, 함께도', () => {
    expect(parse({ frequency: 'daily' }).success).toBe(true)
    expect(parse({ includedFolders: [] }).success).toBe(true)
    expect(parse({ timezone: 'America/New_York' }).success).toBe(true)
    expect(parse({ emailEnabled: true }).success).toBe(true)
    expect(parse({ emailEnabled: false }).success).toBe(true)
    expect(
      parse({ frequency: 'off', includedFolders: ['개발'], timezone: 'Asia/Seoul' }).success,
    ).toBe(true)
  })

  it('아무것도 보내지 않으면 거부한다', () => {
    expect(parse({}).success).toBe(false)
  })

  it('모르는 빈도와 모르는 시간대를 거부한다', () => {
    expect(parse({ frequency: 'twice' }).success).toBe(false)
    expect(parse({ timezone: 'Seoul' }).success).toBe(false)
    expect(parse({ timezone: '' }).success).toBe(false)
    expect(parse({ emailEnabled: 'yes' }).success).toBe(false)
  })

  it('폴더는 빈 이름과 너무 긴 이름, 너무 많은 개수를 거부한다', () => {
    expect(parse({ includedFolders: [''] }).success).toBe(false)
    expect(parse({ includedFolders: ['가'.repeat(IMPORTED_FOLDER_MAX_LENGTH + 1)] }).success).toBe(
      false,
    )
    const many = Array.from({ length: RESURFACING_INCLUDED_FOLDERS_MAX + 1 }, (_, i) => `f${i}`)
    expect(parse({ includedFolders: many }).success).toBe(false)
    expect(parse({ includedFolders: many.slice(1) }).success).toBe(true)
  })
})

describe('setContentResurfacingRequestSchema', () => {
  it('포함 여부 하나만 받는다', () => {
    expect(setContentResurfacingRequestSchema.parse({ included: false })).toEqual({
      included: false,
    })
    expect(setContentResurfacingRequestSchema.safeParse({}).success).toBe(false)
    expect(setContentResurfacingRequestSchema.safeParse({ included: 'no' }).success).toBe(false)
  })
})

describe('resurfacingFeedSchema', () => {
  it('회차가 없는 피드를 받는다', () => {
    expect(resurfacingFeedSchema.parse({ round: null, cards: [] })).toEqual({
      round: null,
      cards: [],
    })
  })

  it('회차는 날짜와 전체 카드 수를 싣는다', () => {
    const feed = {
      round: {
        id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
        date: '2026-12-04',
        createdAt: '2026-12-03T23:00:00.000Z',
        total: 5,
      },
      cards: [],
    }
    expect(resurfacingFeedSchema.parse(feed)).toEqual(feed)
    expect(
      resurfacingFeedSchema.safeParse({ ...feed, round: { ...feed.round, total: -1 } }).success,
    ).toBe(false)
  })
})

describe('resurfacingCardActionSchema', () => {
  it('다섯 가지뿐이다 — 보관하기는 없다', () => {
    expect(resurfacingCardActionSchema.options).toEqual(['open', 'view', 'snooze', 'stop', 'trash'])
    expect(resurfacingCardActionSchema.safeParse('archive').success).toBe(false)
  })
})

describe('undoResurfacingCardResponseSchema — 카드 처리 되돌리기 (RES-5)', () => {
  const content = {
    id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
    url: 'https://example.com/a',
    title: '제목',
    description: null,
    domain: 'example.com',
    imageUrl: null,
    savedAt: '2026-12-01T00:00:00.000Z',
    source: 'web',
    archiveState: 'saved',
    linkState: 'ok',
    extractionLevel: 'metadata_only',
    summaryStatus: 'pending',
    summary: null,
    summaryPoints: [],
    metadataStatus: 'pending',
    resurfacingIncluded: true,
    note: null,
  }

  it('응답은 피드의 카드와 같은 모양이다', () => {
    const feed = resurfacingFeedSchema.parse({
      round: {
        id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
        date: '2026-12-04',
        createdAt: '2026-12-03T23:00:00.000Z',
        total: 1,
      },
      cards: [{ content, openedAt: '2026-12-04T01:00:00.000Z' }],
    })

    expect(undoResurfacingCardResponseSchema.parse(feed.cards[0])).toEqual(feed.cards[0])
    expect(undoResurfacingCardResponseSchema.parse({ content, openedAt: null }).openedAt).toBeNull()
  })

  it('콘텐츠만 온 응답과 연 시각이 빠진 응답을 거부한다', () => {
    expect(undoResurfacingCardResponseSchema.safeParse(content).success).toBe(false)
    expect(undoResurfacingCardResponseSchema.safeParse({ content }).success).toBe(false)
  })

  it('서버가 응답을 직렬화할 JSON 스키마가 카드의 두 항목을 싣는다', () => {
    expect(resurfacingCardJsonSchema).toMatchObject({
      type: 'object',
      properties: { content: { type: 'object' }, openedAt: {} },
    })
  })

  it('되돌릴 수 없는 이유마다 코드가 따로 있다', () => {
    expect(ERROR_CODES).toMatchObject({
      RESURFACING_ROUND_PASSED: 'RESURFACING_ROUND_PASSED',
      RESURFACING_CARD_IN_TRASH: 'RESURFACING_CARD_IN_TRASH',
      NOT_FOUND: 'NOT_FOUND',
    })
  })
})
