import { describe, expect, it } from 'vitest'
import {
  aggregate,
  aggregateNoRelevant,
  hitAt,
  ndcgAt,
  percentileOf,
  recallAt,
  reciprocalRankAt,
} from './metrics.js'

/*
 * 검색 평가 지표 (Issue #77). 손으로 셈한 값과 맞춘다.
 */

const relevance = { a: 2, b: 1 }

describe('recallAt', () => {
  it('관련 문서 가운데 위 k개 안에 든 비율이다', () => {
    expect(recallAt(['x', 'a', 'y', 'b'], relevance, 2)).toBe(0.5)
    expect(recallAt(['x', 'a', 'y', 'b'], relevance, 4)).toBe(1)
    expect(recallAt(['x', 'y'], relevance, 10)).toBe(0)
  })

  it('같은 문서가 두 번 나와도 한 번만 센다', () => {
    expect(recallAt(['a', 'a', 'b'], relevance, 2)).toBe(1)
  })

  it('관련 문서가 없는 쿼리는 값이 없다', () => {
    expect(recallAt(['x'], {}, 5)).toBeNull()
  })
})

describe('hitAt', () => {
  it('등급이 기준 이상인 문서가 위 k개 안에 있으면 1이다', () => {
    expect(hitAt(['b', 'x', 'a'], relevance, 2, 2)).toBe(0)
    expect(hitAt(['b', 'x', 'a'], relevance, 3, 2)).toBe(1)
    expect(hitAt(['b', 'x', 'a'], relevance, 1)).toBe(1)
  })

  it('그 등급의 정답이 없으면 값이 없다', () => {
    expect(hitAt(['b'], { b: 1 }, 5, 2)).toBeNull()
  })
})

describe('reciprocalRankAt', () => {
  it('처음 나온 관련 문서의 순위의 역수다', () => {
    expect(reciprocalRankAt(['a'], relevance, 10)).toBe(1)
    expect(reciprocalRankAt(['x', 'y', 'b', 'a'], relevance, 10)).toBeCloseTo(1 / 3)
  })

  it('위 k개 안에 없으면 0이다', () => {
    expect(reciprocalRankAt(['x', 'y', 'a'], relevance, 2)).toBe(0)
    expect(reciprocalRankAt([], relevance, 10)).toBe(0)
  })

  it('관련 문서가 없는 쿼리는 값이 없다', () => {
    expect(reciprocalRankAt(['x'], {}, 10)).toBeNull()
  })
})

describe('ndcgAt', () => {
  it('가장 좋은 순서면 1이다', () => {
    expect(ndcgAt(['a', 'b', 'x'], relevance, 10)).toBeCloseTo(1)
  })

  it('등급이 높은 문서가 뒤에 있으면 낮아진다', () => {
    // 이상: 3/log2(2) + 1/log2(3) = 3.6309. 실제: 1/log2(2) + 3/log2(3) = 2.8928.
    expect(ndcgAt(['b', 'a'], relevance, 10)).toBeCloseTo(2.8928 / 3.6309, 4)
  })

  it('무관한 문서가 앞에 끼면 낮아진다', () => {
    // 실제: 3/log2(3) + 1/log2(5) = 1.8928 + 0.4307 = 2.3235.
    expect(ndcgAt(['x', 'a', 'y', 'b'], relevance, 10)).toBeCloseTo(2.3235 / 3.6309, 4)
  })

  it('k 밖의 문서는 세지 않는다', () => {
    expect(ndcgAt(['x', 'a'], relevance, 1)).toBe(0)
  })

  it('아무것도 찾지 못하면 0이고, 관련 문서가 없으면 값이 없다', () => {
    expect(ndcgAt([], relevance, 10)).toBe(0)
    expect(ndcgAt(['x'], {}, 10)).toBeNull()
  })
})

describe('aggregate', () => {
  it('관련 문서가 있는 쿼리만 평균한다', () => {
    const metrics = aggregate([
      { ranked: ['a', 'b'], relevance },
      { ranked: [], relevance: { c: 2 } },
      { ranked: ['x', 'y', 'z'], relevance: {} },
    ])
    expect(metrics.queries).toBe(2)
    expect(metrics.recallAt5).toBe(0.5)
    expect(metrics.recallAt10).toBe(0.5)
    expect(metrics.mrrAt10).toBe(0.5)
    expect(metrics.ndcgAt10).toBeCloseTo(0.5)
    expect(metrics.targetHitAt10).toBe(0.5)
    expect(metrics.meanResults).toBe(1)
  })
})

describe('aggregateNoRelevant', () => {
  it('관련 문서가 없는 쿼리에서 결과가 나온 비율이다', () => {
    const metrics = aggregateNoRelevant([
      { ranked: ['a'], relevance },
      { ranked: [], relevance: {} },
      { ranked: ['x', 'y', 'z'], relevance: {} },
    ])
    expect(metrics.queries).toBe(2)
    expect(metrics.falsePositiveRate).toBe(0.5)
    expect(metrics.meanResults).toBe(1.5)
  })

  it('그런 쿼리가 없으면 0이다', () => {
    expect(aggregateNoRelevant([{ ranked: ['a'], relevance }])).toEqual({
      queries: 0,
      falsePositiveRate: 0,
      meanResults: 0,
    })
  })
})

describe('percentileOf', () => {
  it('가장 가까운 순위의 값을 고른다', () => {
    const values = [5, 1, 4, 2, 3]
    expect(percentileOf(values, 0)).toBe(1)
    expect(percentileOf(values, 0.5)).toBe(3)
    expect(percentileOf(values, 0.9)).toBe(5)
    expect(percentileOf(values, 1)).toBe(5)
    expect(percentileOf([], 0.5)).toBeNull()
  })
})
