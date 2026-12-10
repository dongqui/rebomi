import { z } from 'zod'
import { contentSchema } from './content.js'
import { toResponseJsonSchema } from './json-schema.js'

/*
 * 검색 (search.md SRCH-1~4). 키워드로 찾고, 체험·유료 사용자에게는 뜻이 가까운 콘텐츠도 함께
 * 찾아 합친다. 요청의 모양은 같다 — 어느 방식으로 찾았는지는 응답의 `mode` 가 알린다.
 *
 * 검색어는 주소가 아니라 요청 본문으로 보낸다 — 주소는 서버 로그에 남는다.
 */

/** 검색어의 상한(글자 수). 앞뒤 공백을 뗀 뒤에 센다. */
export const SEARCH_QUERY_MAX_LENGTH = 200
/** 검색어를 공백으로 나눈 단어 수의 상한. */
export const SEARCH_MAX_TERMS = 10
/** 검색 결과 한 페이지의 기본 크기와 상한. */
export const SEARCH_DEFAULT_LIMIT = 20
export const SEARCH_MAX_LIMIT = 50

/**
 * 검색어를 단어로 나눈다. 공백이 경계다. 결과에는 모든 단어가 들어 있는 콘텐츠만 온다.
 * `OR`, `-`, 따옴표 같은 검색 문법은 없다 — 글자 그대로 찾는다.
 */
export function searchTermsOf(query: string): string[] {
  return query.split(/\s+/u).filter((term) => term !== '')
}

/** 검색 요청. */
export const searchRequestSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1)
    .max(SEARCH_QUERY_MAX_LENGTH)
    .refine((query) => searchTermsOf(query).length <= SEARCH_MAX_TERMS, {
      message: `단어는 ${SEARCH_MAX_TERMS}개까지 쓸 수 있습니다`,
    }),
  limit: z.number().int().min(1).max(SEARCH_MAX_LIMIT).default(SEARCH_DEFAULT_LIMIT),
  /** 같은 검색어로 받은 이전 응답의 `nextCursor`. 없으면 첫 페이지. */
  cursor: z.string().min(1).max(512).optional(),
})

/** 클라이언트가 넘기는 검색 조건. */
export type SearchRequest = z.input<typeof searchRequestSchema>

/**
 * 검색어가 일치한 곳. 도메인에서 일치한 것은 `url` 로 온다. `note` 는 사용자의 메모,
 * `summary` 는 AI 요약(한 줄 요약이나 핵심 포인트 하나)이다.
 */
export const searchMatchFieldSchema = z.enum([
  'title',
  'url',
  'description',
  'note',
  'summary',
  'body',
])
export type SearchMatchField = z.infer<typeof searchMatchFieldSchema>

/**
 * 근거의 종류. `keyword` 는 검색어의 글자가 일치한 곳이고, `semantic` 은 글자는 달라도 뜻이
 * 가까워 찾은 구절이다.
 */
export const searchMatchKindSchema = z.enum(['keyword', 'semantic'])
export type SearchMatchKind = z.infer<typeof searchMatchKindSchema>

/**
 * 매칭 근거 하나: 어디에서, 어떤 글의 어느 부분이 일치했는가.
 *
 * `text` 는 HTML이 아닌 글 그대로다. 화면은 `ranges` 의 위치를 강조해서 그린다.
 */
export const searchMatchSchema = z.object({
  field: searchMatchFieldSchema,
  /** 일치한 부분을 담은 글. 본문은 일치한 곳 주변의 조각이고, 나머지는 그 값 전체다. */
  text: z.string(),
  /**
   * `text` 안에서 일치한 구간. `start` 부터 `end` 앞까지이고, JS 문자열의 위치(UTF-16
   * 코드 단위)다 — `text.slice(start, end)` 가 일치한 글자다. 앞에서부터 순서대로 오고
   * 겹치지 않는다.
   */
  ranges: z.array(z.object({ start: z.number().int().min(0), end: z.number().int().min(0) })),
  /**
   * 근거의 종류. 없으면 `keyword` 다. `semantic` 이면 `text` 는 뜻이 가까운 구절이고(본문의 한
   * 토막이면 `field` 가 `body`, 제목·설명이면 `description`) `ranges` 는 비어 있다 — 일치한
   * 글자가 없다. 새 `field` 값을 더하지 않아, 이 값을 모르는 클라이언트도 구절을 그대로 그린다.
   */
  kind: searchMatchKindSchema.optional(),
})
export type SearchMatch = z.infer<typeof searchMatchSchema>

/** 검색 결과 하나. 추출 수준은 `content.extractionLevel` 에 있다. */
export const searchResultSchema = z.object({
  content: contentSchema,
  /** 왜 이 콘텐츠가 나왔는지. 하나 이상 온다. */
  matches: z.array(searchMatchSchema),
})
export type SearchResult = z.infer<typeof searchResultSchema>

/**
 * 어떻게 찾았는가. `keyword` 는 키워드 결과만이고, `hybrid` 는 키워드 결과와 의미 결과를 합친
 * 것이다. 읽기 전용 계정, 임베딩 설정이 없는 서버, 검색어 임베딩의 실패·지연, 너무 짧은 검색어는
 * `keyword` 다.
 */
export const searchModeSchema = z.enum(['keyword', 'hybrid'])
export type SearchMode = z.infer<typeof searchModeSchema>

/** 검색 응답. 관련도가 높은 것부터 온다. 일치가 없으면 `items` 가 빈 배열이다. */
export const searchResponseSchema = z.object({
  items: z.array(searchResultSchema),
  /** 다음 페이지를 요청할 때 같은 검색어와 함께 돌려보내는 불투명한 값. 더 없으면 null. */
  nextCursor: z.string().nullable(),
  /** 이 응답을 만든 방식. 서버는 늘 싣는다. 이 필드가 생기기 전의 서버는 싣지 않는다. */
  mode: searchModeSchema.optional(),
})
export type SearchResponse = z.infer<typeof searchResponseSchema>

export const searchResponseJsonSchema = toResponseJsonSchema(searchResponseSchema)
