import { describe, expect, it } from 'vitest'
import { INQUIRY_RETENTION_YEARS, inquiryRetentionCutoff } from './index.js'

describe('inquiryRetentionCutoff', () => {
  it('문의는 1년 보관한다', () => {
    expect(INQUIRY_RETENTION_YEARS).toBe(1)
  })

  it('지금에서 달력으로 1년 전이다', () => {
    expect(inquiryRetentionCutoff(new Date('2026-12-04T03:20:00.000Z'))).toEqual(
      new Date('2025-12-04T03:20:00.000Z'),
    )
  })

  it('윤년을 지나도 같은 날짜다 — 365일이 아니라 1년이다', () => {
    expect(inquiryRetentionCutoff(new Date('2028-12-04T00:00:00.000Z'))).toEqual(
      new Date('2027-12-04T00:00:00.000Z'),
    )
    expect(inquiryRetentionCutoff(new Date('2029-02-01T00:00:00.000Z'))).toEqual(
      new Date('2028-02-01T00:00:00.000Z'),
    )
  })

  it('2월 29일에는 1년 전에 그 날짜가 없어 3월 1일이 된다 — 1년보다 짧게 보관하지 않는다', () => {
    expect(inquiryRetentionCutoff(new Date('2028-02-29T12:00:00.000Z'))).toEqual(
      new Date('2027-03-01T12:00:00.000Z'),
    )
  })

  it('받은 시각을 바꾸지 않는다', () => {
    const now = new Date('2026-12-04T03:20:00.000Z')
    inquiryRetentionCutoff(now)
    expect(now).toEqual(new Date('2026-12-04T03:20:00.000Z'))
  })
})
