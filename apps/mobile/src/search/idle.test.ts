import { describe, expect, it } from 'vitest'
import { stringsFor } from '../strings'
import { idleGuideOf } from './idle'

const ko = stringsFor('ko')
const en = stringsFor('en')

describe('검색의 입력 전 안내', () => {
  it('체험과 유료에는 문장으로 적어 보라고 권하고 예시 검색어를 보인다', () => {
    for (const plan of ['trial', 'paid'] as const) {
      expect(idleGuideOf(plan, ko)).toEqual({
        desc: '제목이 기억나지 않아도 괜찮아요. 떠오르는 내용을 문장으로 적어 보세요.',
        example: 'Next.js에서 여러 서비스를 독립적으로 배포하는 방법에 관한 글',
      })
      expect(idleGuideOf(plan, en)).toEqual({
        desc: 'You don’t need the title. Describe what you remember in a sentence.',
        example: 'that article about deploying several services independently with Next.js',
      })
    }
  })

  it('읽기 전용 계정에는 글자로 찾는다고 알리고 예시는 없다 — 키워드로만 찾는다', () => {
    expect(idleGuideOf('read_only', ko)).toEqual({
      desc: '제목이나 주소, 본문에 있던 단어로 찾아요.',
      example: null,
    })
    expect(idleGuideOf('read_only', en)).toEqual({
      desc: 'Search by words from the title, URL, or text.',
      example: null,
    })
  })

  it('요금제를 아직 모르면 읽기 전용의 것을 보인다 — 못 하는 일을 권하지 않는다', () => {
    expect(idleGuideOf(null, ko)).toEqual(idleGuideOf('read_only', ko))
  })
})
