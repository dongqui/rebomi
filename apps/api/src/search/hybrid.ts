import type { SearchMatch } from '@rebomi/api-contract'
import {
  HYBRID_KEYWORD_WINDOW,
  SEMANTIC_MAX_CONTENTS,
  semanticMinSimilarityOf,
  passageOf,
  rrfFuse,
} from '@rebomi/core'
import type { Db } from '@rebomi/db'
import { keywordEvidence, keywordRank, type KeywordSearchResult } from './keyword.js'
import { semanticSearch, type SemanticHit } from './semantic.js'

/*
 * 키워드 결과와 의미 결과의 결합 (search.md SRCH-3).
 *
 * 순서는 두 부분이다.
 *
 * 1. 앞부분: 키워드 결과의 위 `keywordWindow` 개와 의미 결과(많아야 `SEMANTIC_MAX_CONTENTS` 개)를
 *    RRF로 합친 것. 요청마다 처음부터 다시 구하므로 어느 쪽을 요청해도 같다.
 * 2. 뒷부분: 그 뒤의 키워드 결과를 키워드 순서대로. 앞부분에 이미 나온 것은 뺀다.
 *
 * 뒷부분의 키워드 결과는 RRF 점수로도 앞부분의 어느 의미 결과보다 낮다(창이 의미 결과의
 * 상한보다 크다) — 그래서 뒤에 이어 붙여도 순서가 어긋나지 않는다. 커서는 이 순서에서의
 * 위치다.
 */

export type HybridSearchInput = {
  userId: string
  terms: string[]
  vector: number[]
  model: string
  limit: number
  offset: number
  /** 없으면 그 모델의 기준(`semanticMinSimilarityOf`). */
  minSimilarity?: number
  keywordWindow?: number
  /** RRF의 상수. 없으면 `RRF_K`. 평가(`pnpm search:eval`)가 바꿔 가며 잰다. */
  rrfK?: number
}

const semanticMatchOf = (hit: SemanticHit): SearchMatch => ({
  // 본문의 토막이면 본문, 제목·설명으로 만든 청크면 설명 자리에 싣는다. 일치한 글자는 없다.
  field: hit.source === 'body' ? 'body' : 'description',
  text: passageOf(hit.text),
  ranges: [],
  kind: 'semantic',
})

export async function hybridSearch(db: Db, input: HybridSearchInput): Promise<KeywordSearchResult> {
  const { userId, terms, limit, offset } = input
  const window = input.keywordWindow ?? HYBRID_KEYWORD_WINDOW

  // 창보다 하나 더 읽어 뒷부분이 있는지 본다.
  const [keywordTop, semantic] = await Promise.all([
    keywordRank(db, { userId, terms, limit: window + 1, offset: 0 }),
    semanticSearch(db, {
      userId,
      vector: input.vector,
      model: input.model,
      minSimilarity: input.minSimilarity ?? semanticMinSimilarityOf(input.model),
      maxContents: SEMANTIC_MAX_CONTENTS,
    }),
  ])

  const keywordHead = keywordTop.slice(0, window)
  const hasTail = keywordTop.length > window
  const semanticById = new Map(semantic.map((hit) => [hit.contentId, hit]))
  // 키워드 목록이 앞이다 — 점수가 같으면 키워드 결과가 먼저 온다.
  const head = rrfFuse([keywordHead, semantic.map((hit) => hit.contentId)], {
    k: input.rrfK,
  }).map((item) => item.id)

  const headPart = head.slice(offset, offset + limit)
  const need = limit - headPart.length
  let tailPart: string[] = []
  let hasMore = offset + limit < head.length

  if (hasTail && !hasMore) {
    const inHead = new Set(keywordHead)
    // 하나 더 읽어 다음 페이지가 있는지 본다.
    const tail = await keywordRank(db, {
      userId,
      terms,
      limit: need + 1,
      offset: window + Math.max(0, offset - head.length),
      // 창 밖에서 키워드로도 걸리는 의미 결과는 앞부분에 이미 있다.
      excludeIds: semantic.map((hit) => hit.contentId).filter((id) => !inHead.has(id)),
    })
    tailPart = tail.slice(0, need)
    hasMore = tail.length > need
  }

  const pageIds = [...headPart, ...tailPart]
  if (pageIds.length === 0) return { items: [], hasMore: false }

  const keywordFound = new Set([...keywordHead, ...tailPart])
  const evidence = await keywordEvidence(db, { userId, ids: pageIds, terms })
  const items = pageIds.flatMap((id) => {
    const found = evidence.get(id)
    // 두 질의 사이에 지워진 행은 건너뛴다.
    if (!found) return []
    if (keywordFound.has(id)) return [found]
    const hit = semanticById.get(id)
    return hit ? [{ row: found.row, matches: [semanticMatchOf(hit)] }] : []
  })

  return { items, hasMore }
}
