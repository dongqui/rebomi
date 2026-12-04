import {
  AI_LIMITS,
  aiUsagePeriod,
  embeddingChunksOf,
  embeddingInputOf,
  planAt,
  youtubeVideoIdOf,
  type ContentEmbedPayload,
} from '@rebomi/core'
import { and, eq, schema, type Db } from '@rebomi/db'
import { EmbedderError, type Embedder } from '../embedder/types.js'
import type { Attempt } from './content-process.js'

const { aiUsage, contents, contentBodies, contentChunks, llmCalls, users } = schema

export type ContentEmbedDeps = {
  db: Db
  embedder: Embedder
  /** 지금 시각. 요금제와 집계 기간을 정한다. 테스트가 갈아끼운다. */
  now?: () => Date
  /** AI 처리 한도. 기본은 `AI_LIMITS`. */
  limits?: { trial: number; paid: number }
  log: (message: string, context?: unknown) => void
}

export type ContentEmbedHandler = (payload: ContentEmbedPayload, attempt: Attempt) => Promise<void>

/**
 * 저장한 콘텐츠를 청크로 나눠 임베딩한다 (search.md SRCH-2, §5).
 *
 * 임베딩 상태(`embedding_status`)는 요약 상태와 다른 축이다. `pending` 인 행만 처리한다.
 *
 * | 경우 | 임베딩 호출 | embedding_status | 청크 |
 * | --- | --- | --- | --- |
 * | `pending` 이 아님 · 지워짐 | 없음 | 그대로 | 그대로 |
 * | 휴지통에 있음 | 없음 | waiting | 그대로 (복구하면 바로 쓰인다) |
 * | 링크 소멸 | 없음 | waiting | 그대로 |
 * | 본문·제목·설명이 모두 없음 | 없음 | no_content | 지운다 |
 * | 무료 요금제 · 한도를 다 씀 · 요약이 요금제·한도로 대기 중 | 없음 | waiting | 그대로 |
 * | 임베딩됨 | 묶음마다 1회 | done | 전부 바꾼다 |
 * | 다시 해도 같은 오류 · 재시도 소진 | — | failed | 그대로 |
 *
 * `waiting` 인 콘텐츠는 `ai-backlog` 잡이 조건이 풀렸을 때 다시 이 큐로 보낸다.
 *
 * **무엇을 임베딩하나:** 본문이 있으면 본문의 청크(제목을 앞에 붙여), 없으면 제목·설명 한
 * 청크다. YouTube 영상은 저장한 쪽이 보낸 글이 있어도 제목·설명만 쓴다 — 그 글은 댓글과
 * 추천 목록이지 영상의 내용이 아니다(요약과 같은 이유).
 *
 * **요금제 (billing.md BILL-3):** 무료는 만들지 않는다. 체험·유료의 AI 처리 수는 요약 잡이
 * 콘텐츠마다 한 번 센다 — 임베딩은 수를 올리지 않고(같은 콘텐츠를 두 번 세지 않는다) 한도만
 * 따른다. 한도가 찼으면 기다리되, 그 콘텐츠의 요약이 이미 만들어졌으면(이미 센 콘텐츠다)
 * 임베딩한다.
 *
 * 일시 오류는 던져서 pg-boss가 다시 시도하게 한다. 마지막 시도에서는 던지지 않고 실패를
 * 기록한다. 실패해도 콘텐츠는 그대로이고 키워드 검색에 나온다.
 */
export function createContentEmbedHandler(deps: ContentEmbedDeps): ContentEmbedHandler {
  const { db, embedder, log } = deps
  const now = deps.now ?? (() => new Date())
  const limits = deps.limits ?? AI_LIMITS

  /** 임베딩을 기다리는 행만 고친다. 늦게 온 잡이 끝난 임베딩을 덮어쓰지 않게 한다. */
  const pending = (contentId: string) =>
    and(eq(contents.id, contentId), eq(contents.embeddingStatus, 'pending'))

  const mark = (contentId: string, embeddingStatus: 'failed' | 'waiting') =>
    db.drizzle.update(contents).set({ embeddingStatus }).where(pending(contentId))

  return async (payload, attempt) => {
    try {
      await run(payload, attempt)
    } catch (error) {
      // 예상하지 못한 오류(DB 등)로 마지막 시도까지 실패하면 `pending` 으로 영원히 남는다.
      if (attempt.isLast) await mark(payload.contentId, 'failed').catch(() => {})
      throw error
    }
  }

  async function run(payload: ContentEmbedPayload, attempt: Attempt): Promise<void> {
    const { contentId } = payload
    const skip = (reason: string) => log('worker: content-embed skipped', { contentId, reason })

    const [content] = await db.drizzle
      .select({
        userId: contents.userId,
        url: contents.url,
        title: contents.title,
        description: contents.description,
        archiveState: contents.archiveState,
        linkState: contents.linkState,
        embeddingStatus: contents.embeddingStatus,
        summaryStatus: contents.summaryStatus,
        text: contentBodies.text,
        trialStartedAt: users.trialStartedAt,
        paidSince: users.paidSince,
      })
      .from(contents)
      .innerJoin(users, eq(users.id, contents.userId))
      .leftJoin(contentBodies, eq(contentBodies.contentId, contents.id))
      .where(eq(contents.id, contentId))

    if (!content || content.embeddingStatus !== 'pending') {
      return skip(content ? 'not_pending' : 'not_found')
    }

    // 휴지통의 콘텐츠는 임베딩하지 않는다. 이미 있는 청크는 둔다 — 복구하면 바로 쓰인다.
    if (content.archiveState === 'trashed') {
      await mark(contentId, 'waiting')
      return skip('trashed')
    }

    // 링크 소멸 콘텐츠는 임베딩하지 않는다 (architecture.md §5).
    if (content.linkState === 'dead') {
      await mark(contentId, 'waiting')
      return skip('dead_link')
    }

    const video = youtubeVideoIdOf(content.url) !== null
    const chunks = embeddingChunksOf({
      title: content.title,
      description: content.description,
      body: video ? null : content.text,
    })
    if (chunks.length === 0) {
      await db.transaction(async (tx) => {
        const updated = await tx.drizzle
          .update(contents)
          .set({ embeddingStatus: 'no_content' })
          .where(pending(contentId))
          .returning({ id: contents.id })
        if (updated.length > 0) {
          await tx.drizzle.delete(contentChunks).where(eq(contentChunks.contentId, contentId))
        }
      })
      return skip('no_text')
    }

    // 요금제 집행. 임베딩할 것이 없는 콘텐츠는 위에서 이미 걸러졌다.
    const at = now()
    const plan = planAt(content, at)
    const period = aiUsagePeriod(plan, at)
    if (plan === 'free' || period === null) {
      await mark(contentId, 'waiting')
      return skip('plan_required')
    }
    // 요약이 요금제·한도로 기다리면 같은 콘텐츠의 임베딩도 함께 기다린다.
    if (content.summaryStatus === 'plan_required' || content.summaryStatus === 'limit_waiting') {
      await mark(contentId, 'waiting')
      return skip('summary_waiting')
    }
    // 요약이 만들어진 콘텐츠는 이미 한도에서 센 것이다. 그 밖에는 한도가 남아 있어야 한다.
    if (content.summaryStatus !== 'done') {
      const [usage] = await db.drizzle
        .select({ count: aiUsage.count })
        .from(aiUsage)
        .where(and(eq(aiUsage.userId, content.userId), eq(aiUsage.period, period)))
      if ((usage?.count ?? 0) >= limits[plan]) {
        await mark(contentId, 'waiting')
        return skip('limit_reached')
      }
    }

    let result
    try {
      result = await embedder.embed(
        chunks.map((chunk) => embeddingInputOf(content.title, chunk)),
        { kind: 'document' },
      )
    } catch (error) {
      if (!(error instanceof EmbedderError)) throw error

      const context = { contentId, reason: error.reason, retryCount: attempt.retryCount }
      if (error.kind === 'transient' && !attempt.isLast) {
        log('worker: content-embed will retry', context)
        throw error
      }
      await mark(contentId, 'failed')
      log('worker: content-embed failed', context)
      return
    }
    if (result.vectors.length !== chunks.length) {
      throw new Error('임베딩 구현이 입력과 다른 수의 벡터를 돌려줬습니다')
    }

    await db.transaction(async (tx) => {
      const updated = await tx.drizzle
        .update(contents)
        .set({ embeddingStatus: 'done' })
        .where(pending(contentId))
        .returning({ id: contents.id })

      // 그 사이 지워졌거나 다시 임베딩하게 됐으면(본문이 바뀜) 이 결과는 버린다. 옛 청크와
      // 새 청크는 한 트랜잭션에서 바뀐다 — 검색이 섞인 것을 보지 않는다.
      if (updated.length > 0) {
        await tx.drizzle.delete(contentChunks).where(eq(contentChunks.contentId, contentId))
        await tx.drizzle.insert(contentChunks).values(
          chunks.map((chunk, index) => ({
            contentId,
            userId: content.userId,
            chunkIndex: chunk.index,
            source: chunk.source,
            text: chunk.text,
            startOffset: chunk.start,
            endOffset: chunk.end,
            embedding: result.vectors[index]!,
            model: embedder.model,
          })),
        )
      }

      // 호출은 일어났다 — 그 사이 콘텐츠가 지워졌어도 입력량과 비용은 남긴다.
      await tx.drizzle.insert(llmCalls).values({
        userId: content.userId,
        contentId: updated.length > 0 ? contentId : null,
        purpose: 'embedding',
        model: embedder.model,
        inputTokens: result.inputTokens,
        outputTokens: 0,
        costMicroUsd: result.costMicroUsd,
      })
    })

    log('worker: content-embed done', {
      contentId,
      model: embedder.model,
      chunks: chunks.length,
      source: chunks[0]!.source,
      inputTokens: result.inputTokens,
      costMicroUsd: result.costMicroUsd,
    })
  }
}
