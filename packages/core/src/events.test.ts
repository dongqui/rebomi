import { describe, expect, it } from 'vitest'
import { EVENT_RETENTION_DAYS, EVENT_TYPES, REUSE_EVENT_TYPES } from './index.js'

describe('EVENT_TYPES', () => {
  it('이름이 서로 겹치지 않는다', () => {
    const names = Object.values(EVENT_TYPES)
    expect(new Set(names).size).toBe(names.length)
  })

  it('재활용은 원문 열기·나중에 다시 보기·요약 읽기이고 삭제는 아니다 (product.md §8)', () => {
    expect([...REUSE_EVENT_TYPES].sort()).toEqual(
      [
        'resurfacing_original_opened',
        'resurfacing_snoozed',
        'resurfacing_summary_read',
        'search_result_opened',
      ].sort(),
    )
    expect(REUSE_EVENT_TYPES).not.toContain(EVENT_TYPES.CONTENT_TRASHED)
    expect(REUSE_EVENT_TYPES).not.toContain(EVENT_TYPES.CONTENT_DELETED)
  })

  it('1년 보관한다', () => {
    expect(EVENT_RETENTION_DAYS).toBe(365)
  })
})
