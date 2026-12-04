import { createHash } from 'node:crypto'
import { EMBEDDING_DIMENSIONS, QUERY_EMBED_TIMEOUT_MS } from '@rebomi/core'
import { schema, type Db } from '@rebomi/db'
import { EmbedderError, type Embedder } from '@rebomi/embedding'
import type { FastifyBaseLogger } from 'fastify'

/*
 * 검색어의 임베딩 (search.md SRCH-2). 검색은 이 호출 때문에 실패하지 않는다 — 실패하거나
 * 늦으면 `null` 을 주고, 부른 쪽은 키워드 결과만으로 답한다.
 */

/** `llm_calls.purpose`. 저장한 글의 임베딩(`embedding`)과 구별한다. */
export const QUERY_EMBEDDING_PURPOSE = 'query_embedding'

/** 기억해 두는 검색어 벡터의 수와 시간. 다음 쪽을 받을 때 검색어를 다시 임베딩하지 않는다. */
const CACHE_MAX_ENTRIES = 500
const CACHE_TTL_MS = 5 * 60_000

export type QueryEmbedderOptions = {
  db: Db
  embedder: Embedder
  /** 임베딩을 기다리는 시간. 넘으면 호출을 끊고 `null` 을 준다. */
  timeoutMs?: number
}

export type QueryEmbedder = {
  /** 검색어를 임베딩하는 모델. 이 모델로 만든 청크만 비교한다. */
  readonly model: string
  /** 검색어의 벡터. 만들지 못하면 `null`. 던지지 않는다. */
  embed(input: { userId: string; query: string; log: FastifyBaseLogger }): Promise<number[] | null>
}

export function createQueryEmbedder(options: QueryEmbedderOptions): QueryEmbedder {
  const { db, embedder } = options
  const timeoutMs = options.timeoutMs ?? QUERY_EMBED_TIMEOUT_MS
  // 삽입 순서가 곧 오래된 순서다. 키는 검색어의 해시다 — 검색어 원문을 쥐고 있지 않는다.
  const cache = new Map<string, { vector: number[]; expiresAt: number }>()

  const keyOf = (query: string): string =>
    createHash('sha256').update(embedder.model).update('\n').update(query).digest('base64')

  function remember(key: string, vector: number[]): void {
    cache.delete(key)
    cache.set(key, { vector, expiresAt: Date.now() + CACHE_TTL_MS })
    while (cache.size > CACHE_MAX_ENTRIES) {
      const oldest = cache.keys().next()
      if (oldest.done) break
      cache.delete(oldest.value)
    }
  }

  async function call(query: string): Promise<Awaited<ReturnType<Embedder['embed']>>> {
    const controller = new AbortController()
    let timer: NodeJS.Timeout | undefined
    // 신호를 보지 않는 구현도 기다리지 않도록 시간으로도 끊는다.
    const timedOut = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new EmbedderError('transient', 'timeout'))
      }, timeoutMs)
    })
    try {
      return await Promise.race([
        embedder.embed([query], { kind: 'query', signal: controller.signal }),
        timedOut,
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    model: embedder.model,
    async embed({ userId, query, log }) {
      const key = keyOf(query)
      const cached = cache.get(key)
      if (cached && cached.expiresAt > Date.now()) return cached.vector

      let result: Awaited<ReturnType<Embedder['embed']>>
      try {
        result = await call(query)
      } catch (error) {
        // 검색어와 오류 객체는 남기지 않는다 — 요청(키, 검색어)이 딸려 나올 수 있다.
        const reason = error instanceof EmbedderError ? error.reason : 'unexpected'
        log.warn({ reason, model: embedder.model }, '검색어 임베딩 실패 — 키워드 결과로 답한다')
        return null
      }

      const vector = result.vectors[0]
      if (!vector || vector.length !== EMBEDDING_DIMENSIONS) {
        log.warn(
          { reason: 'invalid_output', model: embedder.model },
          '검색어 임베딩 실패 — 키워드 결과로 답한다',
        )
        return null
      }
      remember(key, vector)

      // 비용 기록. 워커의 임베딩과 같은 표에 남긴다. 실패해도 검색은 답한다.
      try {
        await db.drizzle.insert(schema.llmCalls).values({
          userId,
          contentId: null,
          purpose: QUERY_EMBEDDING_PURPOSE,
          model: embedder.model,
          inputTokens: result.inputTokens,
          outputTokens: 0,
          costMicroUsd: result.costMicroUsd,
        })
      } catch {
        log.warn({ model: embedder.model }, '검색어 임베딩의 비용을 기록하지 못했다')
      }

      return vector
    },
  }
}
