import { describe, expect, it } from 'vitest'
import {
  IMPORTED_FOLDER_MAX_LENGTH,
  RESURFACING_INCLUDED_FOLDERS_MAX,
  resurfacingSettingsSchema,
  setContentResurfacingRequestSchema,
  updateResurfacingSettingsRequestSchema,
} from './index.js'

describe('resurfacingSettingsSchema', () => {
  it('빈도, 포함한 폴더, 시간대를 싣는다', () => {
    const settings = {
      frequency: 'thrice_weekly',
      includedFolders: ['Bookmarks bar / 개발'],
      timezone: 'Asia/Seoul',
    }
    expect(resurfacingSettingsSchema.parse(settings)).toEqual(settings)
  })

  it('시간대는 아직 없을 수 있다', () => {
    expect(
      resurfacingSettingsSchema.parse({ frequency: 'off', includedFolders: [], timezone: null })
        .timezone,
    ).toBeNull()
  })

  it('빈도는 네 선택지뿐이다', () => {
    for (const frequency of ['off', 'weekly', 'thrice_weekly', 'daily']) {
      expect(
        resurfacingSettingsSchema.safeParse({ frequency, includedFolders: [], timezone: null })
          .success,
      ).toBe(true)
    }
    expect(
      resurfacingSettingsSchema.safeParse({
        frequency: 'hourly',
        includedFolders: [],
        timezone: null,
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
