import {
  ERROR_CODES,
  searchRequestSchema,
  searchResponseJsonSchema,
  searchTermsOf,
  type SearchMode,
  type SearchResponse,
} from '@rebomi/api-contract'
import { EVENT_TYPES, planAt, wantsSemanticSearch } from '@rebomi/core'
import { eq, schema, type Db } from '@rebomi/db'
import type { Embedder } from '@rebomi/embedding'
import type { FastifyInstance } from 'fastify'
import { errorBody } from '../errors.js'
import { recordEvents } from '../events.js'
import { hybridSearch } from '../search/hybrid.js'
import { keywordSearch } from '../search/keyword.js'
import { createQueryEmbedder } from '../search/query-embedding.js'
import { toContent } from './contents.js'

/** 커서로 넘어갈 수 있는 가장 먼 위치. 그보다 뒤는 검색어를 좁혀야 한다. */
const MAX_OFFSET = 10_000

/**
 * 커서가 가리키는 순서. `offset` 은 키워드 순서, `hybrid` 는 키워드와 의미를 합친 순서다.
 * 두 순서는 서로 다르므로 커서가 어느 쪽에서 나왔는지 함께 담는다.
 */
const CURSOR_KINDS = { keyword: 'offset', hybrid: 'hybrid' } as const

type Cursor = { mode: SearchMode; offset: number }

/**
 * 커서는 "몇 번째부터"다. 관련도순에는 저장일 같은 고정된 기준이 없어 위치로 넘긴다.
 * 페이지 사이에 새 콘텐츠가 저장되면 한 항목이 겹칠 수 있다.
 */
function encodeCursor(mode: SearchMode, offset: number): string {
  return Buffer.from(JSON.stringify([CURSOR_KINDS[mode], offset])).toString('base64url')
}

/** 우리가 만든 커서가 아니면 null. */
function decodeCursor(cursor: string): Cursor | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch {
    return null
  }

  if (!Array.isArray(parsed) || parsed.length !== 2) return null
  const [kind, offset] = parsed as unknown[]
  const mode =
    kind === CURSOR_KINDS.keyword ? 'keyword' : kind === CURSOR_KINDS.hybrid ? 'hybrid' : null
  if (mode === null) return null
  if (typeof offset !== 'number' || !Number.isInteger(offset)) return null
  if (offset < 1 || offset > MAX_OFFSET) return null
  return { mode, offset }
}

/** 대소문자만 다른 단어는 같은 단어다. 같은 조건을 두 번 걸지 않는다. */
export function uniqueTerms(query: string): string[] {
  const seen = new Set<string>()
  return searchTermsOf(query).filter((term) => {
    const key = term.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** 의미 검색의 설정. 실제 임베딩 구현은 server.ts 만 만든다. */
export type SearchDeps = {
  /** 검색어를 임베딩할 구현. 없으면 키워드 결과만 준다. */
  embedder: Embedder | null
  /** 검색어 임베딩을 기다리는 시간(ms). 없으면 `QUERY_EMBED_TIMEOUT_MS`. */
  embedTimeoutMs?: number
  /** 의미 결과에 넣는 최소 코사인 유사도. 없으면 그 모델의 기준(`semanticMinSimilarityOf`). */
  minSimilarity?: number
  /** 의미 결과와 섞는 키워드 결과의 수. 없으면 `HYBRID_KEYWORD_WINDOW`. 테스트가 줄인다. */
  keywordWindow?: number
}

export type SearchRouteDeps = {
  db: Db
  search?: SearchDeps
  now?: () => Date
}

export function registerSearchRoutes(app: FastifyInstance, deps: SearchRouteDeps): void {
  const { db, search } = deps
  const now = deps.now ?? (() => new Date())
  const queryEmbedder = search?.embedder
    ? createQueryEmbedder({ db, embedder: search.embedder, timeoutMs: search.embedTimeoutMs })
    : null

  /** 읽기 전용 계정에게는 의미 검색이 꺼져 있다 (billing.md §5). 서버가 집행한다. */
  async function semanticAllowedFor(userId: string): Promise<boolean> {
    const [user] = await db.drizzle
      .select({
        trialStartedAt: schema.users.trialStartedAt,
        paidSince: schema.users.paidSince,
      })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
    return user !== undefined && planAt(user, now()) !== 'read_only'
  }

  /**
   * `POST /search` — 요청한 사용자의 콘텐츠를 찾는다 (search.md SRCH-1~4).
   *
   * 조회지만 POST다. 검색어를 주소에 실으면 서버 로그와 프록시에 남는다.
   *
   * 키워드: 검색어를 공백으로 나눈 단어가 모두 들어 있는 콘텐츠를 관련도순으로 준다. 대상은
   * 제목, 주소·도메인, 설명, 메모, 요약, 추출된 본문이고 휴지통은 빠진다.
   *
   * 의미: 체험·유료 사용자에게는 검색어와 뜻이 가까운 콘텐츠도 찾아 키워드 결과와 합친다
   * (`search/hybrid.ts`). 응답의 `mode` 가 `hybrid` 다. 읽기 전용 계정, 임베딩 설정이 없는 서버,
   * 한 글자 검색어, 검색어 임베딩의 실패·지연은 키워드 결과만 준다(`mode: keyword`) — 검색은
   * 임베딩 때문에 실패하지 않는다.
   *
   * 결과마다 왜 나왔는지(`matches`)가 온다. 일치가 없으면 빈 목록이다.
   */
  app.post(
    '/search',
    {
      preHandler: app.requireAuth,
      schema: { response: { 200: searchResponseJsonSchema } as Record<number, unknown> },
    },
    async (request, reply) => {
      const body = searchRequestSchema.parse(request.body)

      const cursor = body.cursor === undefined ? null : decodeCursor(body.cursor)
      if (body.cursor !== undefined && cursor === null) {
        return reply
          .status(400)
          .send(errorBody(ERROR_CODES.VALIDATION_FAILED, '요청이 올바르지 않습니다'))
      }
      const offset = cursor?.offset ?? 0
      const terms = uniqueTerms(body.query)

      // 키워드 순서로 시작한 검색의 다음 쪽은 키워드 순서를 잇는다 — 중간에 순서를 바꾸지 않는다.
      const vector =
        queryEmbedder !== null &&
        cursor?.mode !== 'keyword' &&
        wantsSemanticSearch(body.query) &&
        (await semanticAllowedFor(request.userId))
          ? await queryEmbedder.embed({
              userId: request.userId,
              query: body.query,
              log: request.log,
            })
          : null

      // 결합한 순서의 커서인데 임베딩하지 못했으면 같은 위치의 키워드 결과로 잇는다. 순서가
      // 달라 항목이 겹치거나 빠질 수 있지만 오류보다 낫다.
      const mode: SearchMode = vector !== null && queryEmbedder !== null ? 'hybrid' : 'keyword'
      const found =
        vector !== null && queryEmbedder !== null
          ? await hybridSearch(db, {
              userId: request.userId,
              terms,
              vector,
              model: queryEmbedder.model,
              limit: body.limit,
              offset,
              minSimilarity: search?.minSimilarity,
              keywordWindow: search?.keywordWindow,
            })
          : await keywordSearch(db, { userId: request.userId, terms, limit: body.limit, offset })

      // 계측: 검색 실행과 결과 수. 검색어 원문은 남기지 않는다 — 단어 수와 길이만 남긴다.
      await recordEvents(
        db,
        [
          {
            userId: request.userId,
            type: EVENT_TYPES.SEARCH_EXECUTED,
            properties: {
              resultCount: found.items.length,
              hasMore: found.hasMore,
              // 0이면 새 검색, 그보다 크면 같은 검색의 다음 쪽이다.
              offset,
              termCount: terms.length,
              queryLength: body.query.length,
              mode,
            },
          },
        ],
        request.log,
      )

      const next = offset + body.limit
      const response: SearchResponse = {
        items: found.items.map(({ row, matches }) => ({ content: toContent(row), matches })),
        nextCursor: found.hasMore && next <= MAX_OFFSET ? encodeCursor(mode, next) : null,
        mode,
      }
      return reply.status(200).send(response)
    },
  )
}
