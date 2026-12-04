import { describe, expect, it } from 'vitest'
import { recordEventRequestSchema } from './event.js'

const opened = {
  type: 'search_result_opened',
  contentId: '0b8f3f0e-4a3e-4c58-9a0b-0a8f8f1f2d11',
  position: 3,
}

describe('recordEventRequestSchema', () => {
  it('검색 결과에서 원문을 연 것을 받는다', () => {
    expect(recordEventRequestSchema.parse(opened)).toEqual(opened)
  })

  it('정리 화면에 들어온 것을 받는다. 콘텐츠가 없는 이벤트다', () => {
    expect(recordEventRequestSchema.parse({ type: 'tidy_viewed' })).toEqual({ type: 'tidy_viewed' })
  })

  it('순위는 1 이상의 정수다', () => {
    for (const position of [0, -1, 1.5]) {
      expect(recordEventRequestSchema.safeParse({ ...opened, position }).success).toBe(false)
    }
  })

  it('모르는 종류와 서버가 스스로 남기는 종류는 받지 않는다', () => {
    for (const type of ['unknown', 'save_completed', 'content_trashed']) {
      expect(recordEventRequestSchema.safeParse({ ...opened, type }).success).toBe(false)
    }
  })

  it('콘텐츠 ID는 UUID다', () => {
    expect(recordEventRequestSchema.safeParse({ ...opened, contentId: 'x' }).success).toBe(false)
  })
})
