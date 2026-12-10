import {
  AI_LIMITS,
  EMBEDDING_CHUNKING_VERSION,
  aiUsagePeriod,
  embeddingChunksOf,
  embeddingInputOf,
  planAt,
  youtubeVideoIdOf,
  type ContentEmbedPayload,
  type EmbeddingChunk,
} from '@rebomi/core'
import { and, asc, eq, schema, type Db, type DbTransaction } from '@rebomi/db'
import { EmbedderError, type Embedder } from '@rebomi/embedding'
import { embedBatchRequestsOf, enqueueBatchItem, isImported } from '../batch/requests.js'
import { sharedCacheKeyOf, type SharedCacheKey } from '../shared-cache.js'
import type { Attempt } from './content-process.js'

const {
  aiUsage,
  contents,
  contentBodies,
  contentChunks,
  llmCalls,
  sharedEmbeddings,
  sharedEmbeddingChunks,
  users,
} = schema

/** 풀이나 열린 트랜잭션. 아래의 단계들은 어느 쪽에서도 돈다. */
type Executor = Pick<Db | DbTransaction, 'drizzle'>

/** 임베딩을 기다리는 행만 고친다. 늦게 온 결과가 끝난 임베딩을 덮어쓰지 않게 한다. */
const pendingEmbedding = (contentId: string) =>
  and(eq(contents.id, contentId), eq(contents.embeddingStatus, 'pending'))

/** 임베딩 상태를 `pending` 에서 옮긴다. 이미 `pending` 이 아니면 아무 일도 없다. */
export const markEmbedding = (
  db: Executor,
  contentId: string,
  embeddingStatus: 'failed' | 'waiting',
) => db.drizzle.update(contents).set({ embeddingStatus }).where(pendingEmbedding(contentId))

/** 임베딩할 것이 없는 콘텐츠다: `no_content` 로 두고 옛 청크를 지운다. */
export async function markEmbeddingNoContent(db: Db, contentId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const updated = await tx.drizzle
      .update(contents)
      .set({ embeddingStatus: 'no_content' })
      .where(pendingEmbedding(contentId))
      .returning({ id: contents.id })
    if (updated.length > 0) {
      await tx.drizzle.delete(contentChunks).where(eq(contentChunks.contentId, contentId))
    }
  })
}

/** 임베딩할 준비가 된 콘텐츠. 모델에 넣을 것과 결과를 쓸 때 필요한 것이 모두 있다. */
export type EmbeddingTarget = {
  userId: string
  /** 가져온 콘텐츠인가 (`isImported`). */
  imported: boolean
  summaryStatus: string
  /** 하나 이상이다. */
  chunks: EmbeddingChunk[]
  /** 청크마다 모델에 넣는 글 (`embeddingInputOf`). 청크와 같은 순서다. */
  inputs: string[]
  /** 사용자 간 재사용의 열쇠. 대상이 아니면 null — 읽지도 넣지도 않는다. */
  shared: SharedCacheKey | null
  trialStartedAt: Date
  paidSince: Date | null
}

export type EmbeddingPrep =
  /** 콘텐츠가 없거나 임베딩을 기다리지 않는다. 할 일이 없다. */
  | { state: 'gone'; reason: 'not_found' | 'not_pending' }
  /** 지금은 임베딩하지 않는다: 휴지통·링크 소멸은 `waiting`, 글이 없으면 `no_content`. */
  | { state: 'gated'; reason: 'trashed' | 'dead_link' | 'no_text' }
  | { state: 'ready'; target: EmbeddingTarget }

/**
 * 임베딩의 첫 단계: 콘텐츠를 읽고 청크로 나누고 임베딩할 것인지 가린다. 아무것도 쓰지
 * 않는다 — 바로 처리하는 임베딩 잡과, 배치를 보내기 직전·결과를 반영하기 직전의 `ai-batch`
 * 잡이 함께 쓴다. 요금제와 한도는 여기서 보지 않는다.
 */
export async function prepareEmbedding(db: Executor, contentId: string): Promise<EmbeddingPrep> {
  const [content] = await db.drizzle
    .select({
      userId: contents.userId,
      url: contents.url,
      title: contents.title,
      description: contents.description,
      source: contents.source,
      archiveState: contents.archiveState,
      linkState: contents.linkState,
      embeddingStatus: contents.embeddingStatus,
      summaryStatus: contents.summaryStatus,
      normalizedUrl: contents.normalizedUrl,
      text: contentBodies.text,
      bodyOrigin: contentBodies.origin,
      trialStartedAt: users.trialStartedAt,
      paidSince: users.paidSince,
    })
    .from(contents)
    .innerJoin(users, eq(users.id, contents.userId))
    .leftJoin(contentBodies, eq(contentBodies.contentId, contents.id))
    .where(eq(contents.id, contentId))

  if (!content || content.embeddingStatus !== 'pending') {
    return { state: 'gone', reason: content ? 'not_pending' : 'not_found' }
  }

  // 휴지통의 콘텐츠는 임베딩하지 않는다. 이미 있는 청크는 둔다 — 복구하면 바로 쓰인다.
  if (content.archiveState === 'trashed') return { state: 'gated', reason: 'trashed' }

  // 링크 소멸 콘텐츠는 임베딩하지 않는다 (architecture.md §5).
  if (content.linkState === 'dead') return { state: 'gated', reason: 'dead_link' }

  const video = youtubeVideoIdOf(content.url) !== null
  const chunks = embeddingChunksOf({
    title: content.title,
    description: content.description,
    body: video ? null : content.text,
  })
  if (chunks.length === 0) return { state: 'gated', reason: 'no_text' }

  return {
    state: 'ready',
    target: {
      userId: content.userId,
      imported: isImported(content),
      summaryStatus: content.summaryStatus,
      chunks,
      inputs: chunks.map((chunk) => embeddingInputOf(content.title, chunk)),
      // 사용자 간 재사용. 서버가 직접 가져온 본문의 청크만 대상이다 — 그 밖에는 열쇠가 없어
      // 읽지도 넣지도 않는다. 제목·설명은 저장한 쪽이 보낸 것일 수 있고, 한 청크라 아낄 것도 없다.
      shared:
        !video && chunks[0]!.source === 'body'
          ? sharedCacheKeyOf({
              normalizedUrl: content.normalizedUrl,
              title: content.title,
              text: content.text,
              origin: content.bodyOrigin,
            })
          : null,
      trialStartedAt: content.trialStartedAt,
      paidSince: content.paidSince,
    },
  }
}

/** 준비 단계가 가린 콘텐츠의 상태를 옮긴다. 바로 처리와 배치가 같은 상태를 남긴다. */
export async function applyEmbeddingGate(
  db: Db,
  contentId: string,
  reason: 'trashed' | 'dead_link' | 'no_text',
): Promise<void> {
  if (reason === 'no_text') await markEmbeddingNoContent(db, contentId)
  else await markEmbedding(db, contentId, 'waiting')
}

const chunkRowsOf = (
  contentId: string,
  target: Pick<EmbeddingTarget, 'userId' | 'chunks'>,
  vectors: readonly number[][],
  model: string,
): Array<typeof contentChunks.$inferInsert> =>
  target.chunks.map((chunk, index) => ({
    contentId,
    userId: target.userId,
    chunkIndex: chunk.index,
    source: chunk.source,
    text: chunk.text,
    startOffset: chunk.start,
    endOffset: chunk.end,
    embedding: vectors[index]!,
    model,
  }))

/**
 * 같은 주소·같은 제목과 본문·같은 모델·같은 청크 규칙으로 만들어 둔 벡터를 찾는다. 대상이
 * 아니거나 없으면 null.
 */
export async function findSharedEmbedding(
  db: Executor,
  target: Pick<EmbeddingTarget, 'shared' | 'chunks'>,
  model: string,
): Promise<number[][] | null> {
  if (target.shared === null) return null
  const cached = await db.drizzle
    .select({
      chunkCount: sharedEmbeddings.chunkCount,
      embedding: sharedEmbeddingChunks.embedding,
    })
    .from(sharedEmbeddings)
    .innerJoin(
      sharedEmbeddingChunks,
      eq(sharedEmbeddingChunks.sharedEmbeddingId, sharedEmbeddings.id),
    )
    .where(
      and(
        eq(sharedEmbeddings.urlHash, target.shared.urlHash),
        eq(sharedEmbeddings.inputHash, target.shared.inputHash),
        // 모델이 다르면 벡터 공간이 다르다. 차원은 컬럼(`vector(1024)`)이 하나로 묶는다.
        eq(sharedEmbeddings.model, model),
        eq(sharedEmbeddings.chunkingVersion, EMBEDDING_CHUNKING_VERSION),
      ),
    )
    .orderBy(asc(sharedEmbeddingChunks.chunkIndex))
  // 벡터 수가 이 본문의 청크 수와 다르면 쓰지 않는다 (열쇠가 같으면 일어나지 않는다).
  const count = target.chunks.length
  if (cached.length !== count || cached[0]?.chunkCount !== count) return null
  return cached.map((row) => row.embedding)
}

/**
 * 재사용할 벡터를 이 콘텐츠의 청크로 옮긴다. 모델을 부르지 않았으니 비용 기록은 없다.
 * 하나의 트랜잭션 안에서 불러야 한다.
 */
export async function applySharedEmbedding(
  tx: Executor,
  contentId: string,
  target: Pick<EmbeddingTarget, 'userId' | 'chunks'>,
  vectors: readonly number[][],
  model: string,
): Promise<void> {
  const updated = await tx.drizzle
    .update(contents)
    .set({ embeddingStatus: 'done' })
    .where(pendingEmbedding(contentId))
    .returning({ id: contents.id })
  if (updated.length === 0) return
  await tx.drizzle.delete(contentChunks).where(eq(contentChunks.contentId, contentId))
  await tx.drizzle.insert(contentChunks).values(chunkRowsOf(contentId, target, vectors, model))
}

/**
 * 모델이 만든 벡터를 반영한다: 콘텐츠와 청크, 비용 기록, 재사용 테이블. 바로 처리한 결과와
 * 배치로 온 결과가 이 함수 하나로 쓰인다 — 다른 것은 비용 기록의 `batch` 뿐이다.
 * 하나의 트랜잭션 안에서 불러야 한다.
 *
 * 콘텐츠가 더는 임베딩을 기다리지 않으면 청크는 건드리지 않고 false를 준다. 호출은
 * 일어났으므로 비용은 그래도 남긴다.
 */
export async function applyEmbeddingResult(
  tx: Executor,
  contentId: string,
  target: Pick<EmbeddingTarget, 'userId' | 'chunks' | 'shared'>,
  result: {
    vectors: readonly number[][]
    inputTokens: number
    costMicroUsd: number
    model: string
  },
  options: { batch: boolean },
): Promise<boolean> {
  const updated = await tx.drizzle
    .update(contents)
    .set({ embeddingStatus: 'done' })
    .where(pendingEmbedding(contentId))
    .returning({ id: contents.id })

  // 그 사이 지워졌거나 다시 임베딩하게 됐으면(본문이 바뀜) 이 결과는 버린다. 옛 청크와
  // 새 청크는 한 트랜잭션에서 바뀐다 — 검색이 섞인 것을 보지 않는다.
  if (updated.length > 0) {
    await tx.drizzle.delete(contentChunks).where(eq(contentChunks.contentId, contentId))
    await tx.drizzle
      .insert(contentChunks)
      .values(chunkRowsOf(contentId, target, result.vectors, result.model))
  }

  // 호출은 일어났다 — 그 사이 콘텐츠가 지워졌어도 입력량과 비용은 남긴다.
  await tx.drizzle.insert(llmCalls).values({
    userId: target.userId,
    contentId: updated.length > 0 ? contentId : null,
    purpose: 'embedding',
    model: result.model,
    inputTokens: result.inputTokens,
    outputTokens: 0,
    costMicroUsd: result.costMicroUsd,
    batch: options.batch,
  })

  // 다음 사용자가 쓰게 넣어 둔다. 같은 열쇠의 잡이 동시에 돌았으면 먼저 넣은 한 벌만
  // 남는다 — 머리 행을 넣은 쪽만 벡터를 넣으므로 두 벌이 섞이지 않는다.
  if (target.shared !== null) {
    const [head] = await tx.drizzle
      .insert(sharedEmbeddings)
      .values({
        urlHash: target.shared.urlHash,
        inputHash: target.shared.inputHash,
        model: result.model,
        chunkingVersion: EMBEDDING_CHUNKING_VERSION,
        chunkCount: target.chunks.length,
      })
      .onConflictDoNothing()
      .returning({ id: sharedEmbeddings.id })
    if (head) {
      await tx.drizzle.insert(sharedEmbeddingChunks).values(
        result.vectors.map((embedding, chunkIndex) => ({
          sharedEmbeddingId: head.id,
          chunkIndex,
          embedding: [...embedding],
        })),
      )
    }
  }
  return updated.length > 0
}

export type ContentEmbedDeps = {
  db: Db
  embedder: Embedder
  /**
   * 가져온 콘텐츠를 배치 대기열에 넣는가 (billing.md BILL-6). 설정(`AI_BATCH_IMPORTS`)이 켜져
   * 있고 임베딩 제공자가 Gemini일 때만 true다 — 배치는 Gemini의 것이다. 기본은 false.
   */
  batchImports?: boolean
  /** 지금 시각. 요금제와 집계 기간을 정한다. 테스트가 갈아끼운다. */
  now?: () => Date
  /** 유료의 AI 처리 한도. 기본은 `AI_LIMITS`. 체험은 한도가 없다. */
  limits?: { paid: number }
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
 * | 읽기 전용 계정 · 한도를 다 씀 · 요약이 요금제·한도로 대기 중 | 없음 | waiting | 그대로 |
 * | 같은 주소·본문·모델의 벡터가 이미 있음 (서버가 가져온 본문만) | 없음 | done | 전부 바꾼다 |
 * | 가져온 콘텐츠이고 배치가 켜져 있음 | 없음 — 배치 대기열에 넣는다 | pending 그대로 | 그대로 |
 * | 임베딩됨 | 묶음마다 1회 | done | 전부 바꾼다 |
 * | 다시 해도 같은 오류 · 재시도 소진 | — | failed | 그대로 |
 *
 * `waiting` 인 콘텐츠는 `ai-backlog` 잡이 조건이 풀렸을 때 다시 이 큐로 보낸다.
 *
 * **무엇을 임베딩하나:** 본문이 있으면 본문의 청크(제목을 앞에 붙여), 없으면 제목·설명 한
 * 청크다. YouTube 영상은 저장한 쪽이 보낸 글이 있어도 제목·설명만 쓴다 — 그 글은 댓글과
 * 추천 목록이지 영상의 내용이 아니다(요약과 같은 이유).
 *
 * **요금제 (billing.md BILL-3):** 읽기 전용 계정은 만들지 않는다. 체험·유료의 AI 처리 수는 요약 잡이
 * 콘텐츠마다 한 번 센다 — 임베딩은 수를 올리지 않고(같은 콘텐츠를 두 번 세지 않는다) 한도만
 * 따른다. 한도가 찼으면 기다리되, 그 콘텐츠의 요약이 이미 만들어졌으면(이미 센 콘텐츠다)
 * 임베딩한다.
 *
 * **사용자 간 재사용 (summary.md SUM-6, §5):** 서버가 로그인 없이 직접 가져온 본문의 청크면,
 * 부르기 전에 같은 주소·같은 제목과 본문·같은 모델·같은 청크 규칙으로 만든 벡터가 있는지
 * 본다(`shared_embeddings`). 있으면 부르지 않고 그 벡터를 이 콘텐츠의 청크로 옮긴다 — 청크의
 * 글과 위치는 이 콘텐츠의 본문에서 나눈 것이고, 비용 기록(`llm_calls`)은 없다. 없으면 부르고
 * 결과를 넣어 둔다. 저장한 쪽이 보낸 본문, 제목·설명 청크, YouTube 영상은 보지도 넣지도
 * 않는다. 요금제와 한도는 재사용보다 앞선다 — 읽기 전용 계정은 재사용도 받지 않는다.
 *
 * **가져온 콘텐츠 (billing.md BILL-6):** 북마크 가져오기로 들어온 콘텐츠(`isImported`)는 유료의
 * 한도를 보지 않는다(읽기 전용 계정과 요약이 기다리는 콘텐츠는 그대로 기다린다).
 * `batchImports` 가 켜져 있으면 모델을 부르지 않고 배치 대기열(`ai_batch_items`)에 넣고 끝낸다 —
 * 임베딩 상태는 `pending` 그대로이고 `ai-batch` 잡이 묶어 보내고 결과를 같은 단계
 * (`applyEmbeddingResult`)로 반영한다. 재사용할 벡터가 있으면 대기열에 넣지 않고 바로 쓴다.
 * 페이로드에 `immediate` 가 있으면 가져온 콘텐츠도 바로 부른다.
 *
 * 일시 오류는 던져서 pg-boss가 다시 시도하게 한다. 마지막 시도에서는 던지지 않고 실패를
 * 기록한다. 실패해도 콘텐츠는 그대로이고 키워드 검색에 나온다.
 */
export function createContentEmbedHandler(deps: ContentEmbedDeps): ContentEmbedHandler {
  const { db, embedder, log } = deps
  const now = deps.now ?? (() => new Date())
  const limits = deps.limits ?? AI_LIMITS
  const batchImports = deps.batchImports ?? false

  return async (payload, attempt) => {
    try {
      await run(payload, attempt)
    } catch (error) {
      // 예상하지 못한 오류(DB 등)로 마지막 시도까지 실패하면 `pending` 으로 영원히 남는다.
      if (attempt.isLast) await markEmbedding(db, payload.contentId, 'failed').catch(() => {})
      throw error
    }
  }

  async function run(payload: ContentEmbedPayload, attempt: Attempt): Promise<void> {
    const { contentId } = payload
    const skip = (reason: string) => log('worker: content-embed skipped', { contentId, reason })

    const prep = await prepareEmbedding(db, contentId)
    if (prep.state === 'gone') return skip(prep.reason)
    if (prep.state === 'gated') {
      await applyEmbeddingGate(db, contentId, prep.reason)
      return skip(prep.reason)
    }
    const { target } = prep
    const { chunks } = target

    // 요금제 집행. 임베딩할 것이 없는 콘텐츠는 위에서 이미 걸러졌다.
    const at = now()
    const plan = planAt(target, at)
    const period = aiUsagePeriod(plan, at)
    if (plan === 'read_only' || period === null) {
      await markEmbedding(db, contentId, 'waiting')
      return skip('plan_required')
    }
    // 요약이 요금제·한도로 기다리면 같은 콘텐츠의 임베딩도 함께 기다린다.
    if (target.summaryStatus === 'plan_required' || target.summaryStatus === 'limit_waiting') {
      await markEmbedding(db, contentId, 'waiting')
      return skip('summary_waiting')
    }
    // 요약이 만들어진 콘텐츠는 이미 한도에서 센 것이다. 그 밖에는 한도가 남아 있어야 한다.
    // 체험은 한도가 없어 보지 않는다 (BILL-3). 가져온 콘텐츠는 한도에 세지 않는다 (BILL-6).
    if (plan === 'paid' && !target.imported && target.summaryStatus !== 'done') {
      const [usage] = await db.drizzle
        .select({ count: aiUsage.count })
        .from(aiUsage)
        .where(and(eq(aiUsage.userId, target.userId), eq(aiUsage.period, period)))
      if ((usage?.count ?? 0) >= limits.paid) {
        await markEmbedding(db, contentId, 'waiting')
        return skip('limit_reached')
      }
    }

    const cached = await findSharedEmbedding(db, target, embedder.model)
    if (cached) {
      await db.transaction((tx) =>
        applySharedEmbedding(tx, contentId, target, cached, embedder.model),
      )
      // 모델을 부르지 않았다 — 비용 기록을 남기지 않는다.
      log('worker: content-embed reused', {
        contentId,
        model: embedder.model,
        chunks: chunks.length,
      })
      return
    }

    // 가져온 콘텐츠는 배치로 보낸다. 상태는 `pending` 그대로 두고 `ai-batch` 잡에 넘긴다.
    if (target.imported && batchImports && !payload.immediate) {
      const request = embedBatchRequestsOf(embedder, target.inputs)
      await enqueueBatchItem(db, {
        kind: 'embedding',
        contentId,
        userId: target.userId,
        requestCount: chunks.length,
        language: null,
        withPoints: false,
        inputHash: request.inputHash,
        estimatedTokens: request.estimatedTokens,
        createdAt: at,
      })
      log('worker: content-embed batched', { contentId, chunks: chunks.length })
      return
    }

    let result
    try {
      result = await embedder.embed(target.inputs, { kind: 'document' })
    } catch (error) {
      if (!(error instanceof EmbedderError)) throw error

      const context = { contentId, reason: error.reason, retryCount: attempt.retryCount }
      if (error.kind === 'transient' && !attempt.isLast) {
        log('worker: content-embed will retry', context)
        throw error
      }
      await markEmbedding(db, contentId, 'failed')
      log('worker: content-embed failed', context)
      return
    }
    if (result.vectors.length !== chunks.length) {
      throw new Error('임베딩 구현이 입력과 다른 수의 벡터를 돌려줬습니다')
    }

    await db.transaction((tx) =>
      applyEmbeddingResult(
        tx,
        contentId,
        target,
        { ...result, model: embedder.model },
        { batch: false },
      ),
    )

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
