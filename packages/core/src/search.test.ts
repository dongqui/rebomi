import { describe, expect, it } from 'vitest'
import {
  RRF_K,
  SEMANTIC_MIN_QUERY_CHARS,
  SEMANTIC_MIN_SIMILARITY,
  SEMANTIC_MIN_SIMILARITY_BY_MODEL,
  SEMANTIC_PASSAGE_MAX_CHARS,
  passageOf,
  rrfFuse,
  semanticMinSimilarityOf,
  wantsSemanticSearch,
} from './search.js'

describe('rrfFuse', () => {
  it('목록이 하나면 그 순서 그대로다', () => {
    expect(rrfFuse([['a', 'b', 'c']]).map((item) => item.id)).toEqual(['a', 'b', 'c'])
  })

  it('빈 목록들은 빈 결과다', () => {
    expect(rrfFuse([])).toEqual([])
    expect(rrfFuse([[], []])).toEqual([])
  })

  it('점수는 목록마다 1 / (k + 순위)를 더한 값이다', () => {
    const fused = rrfFuse([
      ['a', 'b'],
      ['b', 'c'],
    ])
    const scoreOf = (id: string) => fused.find((item) => item.id === id)!.score
    expect(scoreOf('a')).toBeCloseTo(1 / (RRF_K + 1), 12)
    expect(scoreOf('b')).toBeCloseTo(1 / (RRF_K + 2) + 1 / (RRF_K + 1), 12)
    expect(scoreOf('c')).toBeCloseTo(1 / (RRF_K + 2), 12)
  })

  it('두 목록에 다 있는 것이 한쪽에만 있는 것보다 위에 오고, 같은 것은 한 번만 나온다', () => {
    const fused = rrfFuse([
      ['k1', 'both', 'k3'],
      ['s1', 'both'],
    ])
    expect(fused.map((item) => item.id)).toEqual(['both', 'k1', 's1', 'k3'])
  })

  it('점수가 같으면 앞 목록의 것이 먼저다 — 두 목록의 1위는 앞 목록이 이긴다', () => {
    const fused = rrfFuse([
      ['k1', 'k2'],
      ['s1', 's2'],
    ])
    expect(fused.map((item) => item.id)).toEqual(['k1', 's1', 'k2', 's2'])
  })

  it('한 목록 안에서 되풀이된 것은 처음 나온 순위만 센다', () => {
    const fused = rrfFuse([['a', 'a', 'b']])
    expect(fused.map((item) => item.id)).toEqual(['a', 'b'])
    expect(fused[0]!.score).toBeCloseTo(1 / (RRF_K + 1), 12)
  })

  it('k를 바꿀 수 있다', () => {
    expect(rrfFuse([['a']], { k: 1 })[0]!.score).toBeCloseTo(0.5, 12)
  })
})

describe('semanticMinSimilarityOf', () => {
  it('평가(#77)로 맞춘 모델은 그 모델의 기준을 쓴다', () => {
    expect(semanticMinSimilarityOf('gemini-embedding-2')).toBe(0.625)
    expect(semanticMinSimilarityOf('BAAI/bge-m3')).toBe(0.525)
  })

  it('재어 본 적 없는 모델은 기본값을 쓴다', () => {
    expect(SEMANTIC_MIN_SIMILARITY).toBe(0.65)
    expect(semanticMinSimilarityOf('some-other-model')).toBe(SEMANTIC_MIN_SIMILARITY)
    // 객체의 내장 속성 이름이 모델 이름으로 와도 숫자가 나온다.
    expect(semanticMinSimilarityOf('toString')).toBe(SEMANTIC_MIN_SIMILARITY)
  })

  it('기준은 모두 0과 1 사이다', () => {
    for (const value of Object.values(SEMANTIC_MIN_SIMILARITY_BY_MODEL)) {
      expect(value).toBeGreaterThan(0)
      expect(value).toBeLessThan(1)
    }
  })
})

describe('wantsSemanticSearch', () => {
  it('공백을 뺀 글자가 기준보다 적으면 의미 검색을 하지 않는다', () => {
    expect(SEMANTIC_MIN_QUERY_CHARS).toBe(2)
    expect(wantsSemanticSearch('가')).toBe(false)
    expect(wantsSemanticSearch(' a ')).toBe(false)
    expect(wantsSemanticSearch('수면')).toBe(true)
    expect(wantsSemanticSearch('a b')).toBe(true)
    expect(wantsSemanticSearch('스마트폰 중독을 줄이는 방법')).toBe(true)
  })
})

describe('passageOf', () => {
  it('짧은 글은 그대로다 (앞뒤 공백만 뗀다)', () => {
    expect(passageOf('  앱을 잠그면 덜 쓴다.  ')).toBe('앱을 잠그면 덜 쓴다.')
  })

  it('긴 글은 상한 안에서 마지막 문장 끝까지만 싣는다', () => {
    const first = `${'가'.repeat(120)}.`
    const second = `${'나'.repeat(120)}.`
    const third = `${'다'.repeat(120)}.`
    const passage = passageOf(`${first} ${second} ${third}`)
    expect(passage).toBe(`${first} ${second}`)
    expect(passage.length).toBeLessThanOrEqual(SEMANTIC_PASSAGE_MAX_CHARS)
  })

  it('문장 끝이 없으면 공백에서 자르고 말줄임표를 붙인다', () => {
    const words = Array.from({ length: 100 }, () => 'word').join(' ')
    const passage = passageOf(words)
    expect(passage.endsWith('word…')).toBe(true)
    expect(passage.length).toBeLessThanOrEqual(SEMANTIC_PASSAGE_MAX_CHARS + 1)
  })

  it('공백도 없으면 글자 수로 자르고, 이모지의 가운데를 자르지 않는다', () => {
    const passage = passageOf('😀'.repeat(400), 5)
    expect(passage).toBe('😀😀…')
  })

  it('줄바꿈과 이어진 공백은 한 칸으로 줄인다', () => {
    expect(passageOf('첫 줄\n\n둘째   줄')).toBe('첫 줄 둘째 줄')
  })
})
