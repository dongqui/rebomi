/**
 * 키워드 결과와 의미 결과를 합치는 규칙 (search.md SRCH-3). 순수 함수와 수치다 — 질의와
 * 임베딩 호출은 `apps/api` 가 한다.
 *
 * 유사도 기준은 한·영 혼합 쿼리 100개 평가(#77)로 모델마다 맞췄다. RRF 상수와 키워드 창은 그
 * 평가에서 어떤 값으로도 결과가 달라지지 않아 시작 값 그대로다(`eval/search/results/`).
 */

/** RRF의 상수. 원 논문(Cormack 외, 2009)의 값이고 널리 쓰이는 기본값이다. */
export const RRF_K = 60

/**
 * 의미 결과와 섞는 키워드 결과의 수(위에서부터). 그 뒤의 키워드 결과는 섞지 않고 키워드
 * 순서대로 뒤에 잇는다 — 어느 페이지를 요청해도 같은 순서가 나오게 하려는 것이다.
 */
export const HYBRID_KEYWORD_WINDOW = 100

/** 한 검색에서 의미로 찾는 콘텐츠 수의 상한. */
export const SEMANTIC_MAX_CONTENTS = 50

/**
 * 의미 결과에 넣는 최소 코사인 유사도. 이 기준이 없으면 어떤 검색어에도 저장한 것이 전부
 * 딸려 나온다.
 *
 * 적당한 값은 모델마다 다르다 — 모델별 값은 아래 `SEMANTIC_MIN_SIMILARITY_BY_MODEL` 에 있다.
 * 이 값은 거기 없는 모델에 쓰는 기본값이고, 재어 본 적 없는 모델에는 맞지 않을 수 있다
 * (bge-m3에 0.65를 쓰면 정답 글의 3분의 2가 빠진다). 설정 `SEARCH_SEMANTIC_MIN_SIMILARITY` 가
 * 있으면 그 값이 모델과 무관하게 앞선다.
 */
export const SEMANTIC_MIN_SIMILARITY = 0.65

/**
 * 모델별 기준. 한·영 혼합 쿼리 100개 평가(#77, `eval/search/results/2026-12-04.md`)에서, 관련
 * 글이 없는 쿼리에 아무것도 내지 않는 기준 가운데 순위 품질(nDCG@10)이 가장 높은 값으로 잡았다.
 *
 * - `gemini-embedding-2` 0.625: 정답 글의 유사도는 0.63~0.87, 관련 글이 없는 쿼리의 가장 가까운
 *   글은 0.56~0.61이었다. 0.65에서는 정답 글 하나(0.634)가 빠졌다.
 * - `BAAI/bge-m3` 0.525: 정답 글 0.45~0.77, 관련 글이 없는 쿼리 0.38~0.51 — 두 범위가 겹쳐
 *   어느 값도 깨끗하지 않다. 이 값에서 정답 글의 5%가 빠진다.
 *
 * 문서 218개짜리 지어낸 묶음에서 잰 값이다. 보관함이 크면 기준을 넘는 무관한 글이 늘어난다.
 */
export const SEMANTIC_MIN_SIMILARITY_BY_MODEL: Readonly<Record<string, number>> = {
  'gemini-embedding-2': 0.625,
  'BAAI/bge-m3': 0.525,
}

/** 그 모델의 벡터에 쓰는 최소 코사인 유사도. 표에 없는 모델은 `SEMANTIC_MIN_SIMILARITY`. */
export function semanticMinSimilarityOf(model: string): number {
  return Object.hasOwn(SEMANTIC_MIN_SIMILARITY_BY_MODEL, model)
    ? SEMANTIC_MIN_SIMILARITY_BY_MODEL[model]!
    : SEMANTIC_MIN_SIMILARITY
}

/** 공백을 뺀 글자가 이보다 적은 검색어는 의미 검색을 하지 않는다. 한 글자에는 뜻이 없다. */
export const SEMANTIC_MIN_QUERY_CHARS = 2

/** 검색어 임베딩을 기다리는 시간. 넘으면 키워드 결과만으로 답한다. */
export const QUERY_EMBED_TIMEOUT_MS = 2_000

/** 의미로 찾은 결과의 근거로 싣는 글의 최대 글자 수. 문장 두셋이다. */
export const SEMANTIC_PASSAGE_MAX_CHARS = 300

export type RrfItem = { id: string; score: number }

/**
 * Reciprocal Rank Fusion. 순위 목록들을 하나로 합친다: 항목의 점수는 그 항목이 든 목록마다
 * `1 / (k + 순위)` 를 더한 값이다(순위는 1부터). 점수의 크기가 서로 다른 검색(키워드 점수,
 * 코사인 거리)을 순위만으로 합치므로 맞출 가중치가 없다.
 *
 * 점수가 같으면 가장 높은 순위가 앞선 것이, 그것도 같으면 앞 목록의 것이 먼저다. 키워드
 * 목록을 앞에 주면 두 목록의 1위 가운데 키워드 1위가 먼저 온다 — 모든 단어가 그대로 들어
 * 있는 콘텐츠가 뜻만 가까운 콘텐츠에 밀리지 않는다.
 */
export function rrfFuse(
  lists: readonly (readonly string[])[],
  options: { k?: number } = {},
): RrfItem[] {
  const k = options.k ?? RRF_K
  const found = new Map<string, { score: number; bestRank: number; list: number }>()

  lists.forEach((list, listIndex) => {
    const seen = new Set<string>()
    let rank = 0
    for (const id of list) {
      if (seen.has(id)) continue
      seen.add(id)
      rank += 1
      const entry = found.get(id)
      if (entry) {
        entry.score += 1 / (k + rank)
        entry.bestRank = Math.min(entry.bestRank, rank)
      } else {
        found.set(id, { score: 1 / (k + rank), bestRank: rank, list: listIndex })
      }
    }
  })

  return [...found.entries()]
    .sort(([, a], [, b]) => b.score - a.score || a.bestRank - b.bestRank || a.list - b.list)
    .map(([id, entry]) => ({ id, score: entry.score }))
}

/** 이 검색어로 의미 검색을 할 만한가. 길이의 상한은 검색 계약이 이미 막는다(200자). */
export function wantsSemanticSearch(query: string): boolean {
  return [...query.replace(/\s+/gu, '')].length >= SEMANTIC_MIN_QUERY_CHARS
}

/** 문장이 끝나는 자리: 마침표류 뒤에 공백이나 글의 끝이 오거나, 전각 마침표류. */
const PASSAGE_SENTENCE_END = /[.!?…]+["'”’)\]]*(?=\s|$)|[。！？]+["'”’」』)\]]*/gu

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

/**
 * 청크의 글에서 근거로 보일 구절을 만든다. 줄바꿈을 한 칸으로 줄이고, 길면 상한 안의 마지막
 * 문장 끝까지만 싣는다. 문장 끝이 너무 앞에 있거나 없으면 공백에서 자르고 말줄임표를 붙인다.
 *
 * 청크의 어느 문장이 검색어와 가까운지는 알 수 없다(임베딩은 청크 단위다). 그래서 청크의
 * 앞부분을 싣는다.
 */
export function passageOf(text: string, maxChars: number = SEMANTIC_PASSAGE_MAX_CHARS): string {
  const flat = text.replace(/\s+/gu, ' ').trim()
  if (flat.length <= maxChars) return flat

  let sentenceEnd = 0
  for (const match of flat.matchAll(PASSAGE_SENTENCE_END)) {
    const end = match.index + match[0].length
    if (end > maxChars) break
    sentenceEnd = end
  }
  if (sentenceEnd >= maxChars * 0.4) return flat.slice(0, sentenceEnd)

  const space = flat.lastIndexOf(' ', maxChars)
  if (space >= maxChars * 0.6) return `${flat.slice(0, space)}…`

  let cut = maxChars
  if (isLowSurrogate(flat.charCodeAt(cut))) cut -= 1
  return `${flat.slice(0, cut)}…`
}
