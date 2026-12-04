/*
 * 검색 평가의 지표 (search.md §6 — Phase 2 게이트, Issue #77). 순수 함수다.
 *
 * 정답은 등급이 있다: 2는 찾으려는 바로 그 글, 1은 부분적으로 관련된 글. 정답에 없는 문서는 0이다.
 * 순위 목록은 문서 ID의 배열이고 앞이 1위다.
 */

/** 문서 ID → 등급(1 이상). 없는 문서는 관련 없는 문서다. */
export type Relevance = Readonly<Record<string, number>>

const gradeOf = (relevance: Relevance, id: string): number => relevance[id] ?? 0

const relevantCount = (relevance: Relevance): number =>
  Object.values(relevance).filter((grade) => grade > 0).length

/** 같은 문서가 두 번 나오면 처음 것만 센다. */
function topOf(ranked: readonly string[], k: number): string[] {
  return [...new Set(ranked)].slice(0, k)
}

/**
 * Recall@k: 관련 문서(등급 1 이상) 가운데 위 `k` 개 안에 든 비율. 관련 문서가 없는 쿼리는
 * 값이 없다(`null`) — 평균에서 뺀다.
 */
export function recallAt(
  ranked: readonly string[],
  relevance: Relevance,
  k: number,
): number | null {
  const total = relevantCount(relevance)
  if (total === 0) return null
  const found = topOf(ranked, k).filter((id) => gradeOf(relevance, id) > 0).length
  return found / total
}

/**
 * 위 `k` 개 안에 등급이 `minGrade` 이상인 문서가 하나라도 있는가(1 또는 0). 그런 문서가 정답에
 * 없으면 `null`.
 */
export function hitAt(
  ranked: readonly string[],
  relevance: Relevance,
  k: number,
  minGrade = 1,
): number | null {
  if (!Object.values(relevance).some((grade) => grade >= minGrade)) return null
  return topOf(ranked, k).some((id) => gradeOf(relevance, id) >= minGrade) ? 1 : 0
}

/**
 * MRR@k의 한 쿼리 값: 위 `k` 개에서 처음 나온 관련 문서(등급 1 이상)의 순위의 역수. 없으면 0.
 * 관련 문서가 없는 쿼리는 `null`.
 */
export function reciprocalRankAt(
  ranked: readonly string[],
  relevance: Relevance,
  k: number,
): number | null {
  if (relevantCount(relevance) === 0) return null
  const index = topOf(ranked, k).findIndex((id) => gradeOf(relevance, id) > 0)
  return index === -1 ? 0 : 1 / (index + 1)
}

/** 등급의 이득: 2^등급 − 1. 등급 2는 등급 1의 세 배다. */
const gainOf = (grade: number): number => 2 ** grade - 1

function dcgOf(grades: readonly number[]): number {
  return grades.reduce((sum, grade, index) => sum + gainOf(grade) / Math.log2(index + 2), 0)
}

/**
 * nDCG@k: 위 `k` 개의 DCG를 가장 좋은 순서의 DCG로 나눈 값(0~1). 관련 문서가 없는 쿼리는 `null`.
 */
export function ndcgAt(ranked: readonly string[], relevance: Relevance, k: number): number | null {
  if (relevantCount(relevance) === 0) return null
  const ideal = dcgOf(
    Object.values(relevance)
      .filter((grade) => grade > 0)
      .sort((a, b) => b - a)
      .slice(0, k),
  )
  const actual = dcgOf(topOf(ranked, k).map((id) => gradeOf(relevance, id)))
  return actual / ideal
}

export type QueryOutcome = {
  /** 결과의 문서 ID. 앞이 1위. */
  ranked: readonly string[]
  relevance: Relevance
}

export type Metrics = {
  /** 관련 문서가 있는 쿼리의 수 — 아래 평균의 분모. */
  queries: number
  recallAt5: number
  recallAt10: number
  mrrAt10: number
  ndcgAt10: number
  /** 찾으려는 바로 그 글(등급 2)이 위 10개 안에 든 쿼리의 비율. */
  targetHitAt10: number
  /** 쿼리마다 돌아온 결과 수의 평균(받은 만큼만 센다). */
  meanResults: number
}

export type NoRelevantMetrics = {
  /** 관련 문서가 없는 쿼리의 수. */
  queries: number
  /** 그 가운데 결과가 하나라도 나온 쿼리의 비율 — 없는 것을 있다고 한 비율. */
  falsePositiveRate: number
  /** 그 쿼리들에 나온 결과 수의 평균. */
  meanResults: number
}

const meanOf = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length

const defined = (values: readonly (number | null)[]): number[] =>
  values.filter((value): value is number => value !== null)

/** 관련 문서가 있는 쿼리들의 평균 지표. 관련 문서가 없는 쿼리는 세지 않는다. */
export function aggregate(outcomes: readonly QueryOutcome[]): Metrics {
  const answerable = outcomes.filter((outcome) => relevantCount(outcome.relevance) > 0)
  const each = <T extends number | null>(metric: (outcome: QueryOutcome) => T) =>
    meanOf(defined(answerable.map(metric)))
  return {
    queries: answerable.length,
    recallAt5: each((o) => recallAt(o.ranked, o.relevance, 5)),
    recallAt10: each((o) => recallAt(o.ranked, o.relevance, 10)),
    mrrAt10: each((o) => reciprocalRankAt(o.ranked, o.relevance, 10)),
    ndcgAt10: each((o) => ndcgAt(o.ranked, o.relevance, 10)),
    targetHitAt10: each((o) => hitAt(o.ranked, o.relevance, 10, 2)),
    meanResults: meanOf(answerable.map((o) => o.ranked.length)),
  }
}

/** 관련 문서가 없는 쿼리들에서 결과가 나온 비율. */
export function aggregateNoRelevant(outcomes: readonly QueryOutcome[]): NoRelevantMetrics {
  const unanswerable = outcomes.filter((outcome) => relevantCount(outcome.relevance) === 0)
  return {
    queries: unanswerable.length,
    falsePositiveRate: meanOf(unanswerable.map((o) => (o.ranked.length > 0 ? 1 : 0))),
    meanResults: meanOf(unanswerable.map((o) => o.ranked.length)),
  }
}

/** 정렬된 값에서 분위수(0~1)를 고른다. 가장 가까운 순위. 빈 배열은 `null`. */
export function percentileOf(values: readonly number[], fraction: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))
  return sorted[index]!
}
