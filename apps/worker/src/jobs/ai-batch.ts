import { randomUUID } from 'node:crypto'
import { EMBEDDING_DIMENSIONS, type Locale } from '@rebomi/core'
import { and, asc, eq, inArray, lt, schema, sql, type Db, type DbTransaction } from '@rebomi/db'
import {
  EmbedderError,
  checkedVectors,
  embeddingCostMicroUsdOf,
  parseGeminiBatchEmbedding,
} from '@rebomi/embedding'
import { embedBatchRequestsOf, summaryBatchRequestOf } from '../batch/requests.js'
import {
  BatchClientError,
  pickBatchResult,
  type BatchItemError,
  type BatchRequest,
  type BatchResult,
  type GeminiBatchClient,
} from '../batch/types.js'
import { parseGeminiSummary } from '../summarizer/gemini.js'
import { SummarizerError, type SummarizeResult } from '../summarizer/types.js'
import {
  applyEmbeddingGate,
  applyEmbeddingResult,
  applySharedEmbedding,
  findSharedEmbedding,
  markEmbedding,
  prepareEmbedding,
} from './content-embed.js'
import {
  applySharedSummary,
  applySummaryResult,
  findSharedSummary,
  markSummary,
  prepareSummary,
} from './content-summarize.js'

const { aiBatches, aiBatchItems, llmCalls } = schema

type Kind = 'summary' | 'embedding'
const KINDS: readonly Kind[] = ['summary', 'embedding']

type Batch = typeof aiBatches.$inferSelect
type Item = typeof aiBatchItems.$inferSelect
type Executor = Pick<Db | DbTransaction, 'drizzle'>

export type AiBatchConfig = {
  /** 기다리는 항목이 이만큼 모이면 보낸다. */
  minItems: number
  /** 가장 오래 기다린 항목이 이만큼(밀리초) 지나면 덜 모였어도 보낸다. */
  maxWaitMs: number
  /** 요약 배치 하나의 요청 수 상한. */
  summaryMaxRequests: number
  /** 임베딩 배치 하나의 요청(청크) 수 상한. */
  embedMaxRequests: number
  /** 배치 하나의 요청 본문 크기 상한(바이트). 제공자의 인라인 상한은 20MB다. */
  maxBytes: number
  /** 끝나지 않은 요약 배치들의 입력 토큰(어림) 합의 상한. 제공자의 대기 토큰 한도 아래로 둔다. */
  summaryTokenBudget: number
  /** 끝나지 않은 임베딩 배치들의 입력 토큰(어림) 합의 상한. */
  embedTokenBudget: number
  /** 보낸 뒤 이만큼(시간) 지나도 끝나지 않으면 취소하고 다시 시도한다. 제공자는 48시간에 만료시킨다. */
  deadlineHours: number
  /** `submitting` 으로 이만큼(밀리초) 남아 있으면 보내다 죽은 것으로 보고 복구한다. */
  recoverAfterMs: number
  /** 배치에서 이만큼 실패하면 바로 처리로 넘긴다. */
  maxAttempts: number
  /** 배치를 쓰지 않을 때 한 번의 실행에서 바로 처리로 넘기는 항목 수의 상한. */
  drainPerRun: number
}

export const AI_BATCH_DEFAULTS: AiBatchConfig = {
  minItems: 50,
  maxWaitMs: 30 * 60_000,
  summaryMaxRequests: 300,
  embedMaxRequests: 1_000,
  maxBytes: 15_000_000,
  summaryTokenBudget: 8_000_000,
  embedTokenBudget: 400_000,
  deadlineHours: 30,
  recoverAfterMs: 10 * 60_000,
  maxAttempts: 2,
  drainPerRun: 500,
}

export type AiBatchDeps = {
  db: Db
  client: GeminiBatchClient
  /**
   * 새 배치를 보내는가 (`AI_BATCH_IMPORTS`). 꺼져 있으면 기다리던 항목을 바로 처리로 넘기고,
   * 이미 보낸 배치의 결과는 계속 받는다.
   */
  enabled: boolean
  /** 요약 배치에 쓰는 모델. 요약 잡이 쓰는 모델과 같아야 한다. */
  summaryModel: string
  /**
   * 임베딩 배치에 쓰는 모델과 차원. 임베딩 제공자가 Gemini가 아니면 null — 임베딩은 배치로
   * 보내지 않고, 기다리던 임베딩 항목은 바로 처리로 넘긴다.
   */
  embedding: { model: string; dimensions: number } | null
  /** 요약을 바로 처리하는 잡을 넣는다 (`immediate`). */
  enqueueSummary: (contentId: string) => Promise<void>
  /** 임베딩을 바로 처리하는 잡을 넣는다 (`immediate`). */
  enqueueEmbedding: (contentId: string) => Promise<void>
  /** 지금 시각. 테스트가 갈아끼운다. */
  now?: () => Date
  /**
   * 이 사용자들의 항목과 그 항목이 실린 배치만 본다. 생략하면 전부다. 테스트를 위한 것이다 —
   * 개발 DB에 있는 다른 항목과 배치를 건드리지 않는다.
   */
  userIds?: readonly string[]
  /** 기본은 `AI_BATCH_DEFAULTS`. 준 값만 바꾼다. */
  config?: Partial<AiBatchConfig>
  log: (message: string, context?: unknown) => void
}

export type AiBatchResult = {
  /** 보내다 죽은 배치 가운데 제공자에서 찾아 되살린 수. */
  recovered: number
  /** 끝난 것을 확인해 닫은 배치 수 (성공·실패·취소 모두). */
  finished: number
  /** 결과를 반영한 항목 수. */
  applied: number
  /** 새로 보낸 배치 수. */
  submitted: number
  /** 배치를 쓰지 않아 바로 처리로 넘긴 항목 수. */
  drained: number
}

export type AiBatchHandler = () => Promise<AiBatchResult>

/** 항목의 오류 가운데 다시 해도 같은 것. 요청이 잘못됐다는 답(`INVALID_ARGUMENT`, 코드 3)뿐이다. */
const isPermanentItemError = (error: BatchItemError): boolean =>
  error.code === 3 || error.status === 'INVALID_ARGUMENT'

const itemErrorReasonOf = (error: BatchItemError): string =>
  `item_${error.status ?? String(error.code ?? 'error')}`

/** 버리는 결과의 비용. 호출은 일어났으므로 비용 기록은 남긴다. */
type Usage = {
  purpose: 'summary' | 'embedding'
  model: string
  inputTokens: number
  outputTokens: number
  costMicroUsd: number
}

/** 배치에 실을 항목 하나. */
type Built = {
  item: Item
  requests: BatchRequest[]
  bytes: number
  estimatedTokens: number
  inputHash: string
  language: Locale | null
  withPoints: boolean
}

/**
 * 가져온 콘텐츠의 요약·임베딩을 Gemini Batch API로 처리한다 (billing.md BILL-6).
 *
 * 5분마다 불리고 한 번에 하나만 돈다. 요약 잡·임베딩 잡이 `ai_batch_items` 에 넣어 둔 항목을
 * 묶어 보내고, 끝난 배치의 결과를 항목마다 반영한다. 반영은 바로 처리하는 잡과 같은 단계
 * (`applySummaryResult`, `applyEmbeddingResult`)로 한다 — 콘텐츠가 같은 모양이 된다. 실행마다
 * 차례로:
 *
 * 1. **복구.** `submitting` 으로 오래 남은 배치는 보내다 죽은 것이다. 배치 생성은 멱등이 아니라
 *    다시 보내지 않고, 표시 이름(우리 배치 ID)으로 제공자에서 찾는다. 있으면 이어서 기다리고,
 *    없으면 항목을 대기열로 되돌린다.
 * 2. **결과 확인.** 보낸 배치마다 상태를 본다. 끝났으면 항목마다 결과를 반영한다. 기한
 *    (`deadlineHours`)이 지나도 끝나지 않으면 취소하고, 온 결과만 반영하고 나머지는 다시 시도한다.
 * 3. **제출.** 종류(요약·임베딩)마다 기다리는 항목이 `minItems` 이상이거나 가장 오래된 것이
 *    `maxWaitMs` 를 넘으면 오래된 것부터 한 배치로 보낸다. 보내기 직전에 콘텐츠를 다시 읽는다:
 *    더는 기다리지 않으면 뺀다, 재사용할 것이 생겼으면 그것을 쓴다. 요청은 바로 부를 때와 같은
 *    함수로 만든다.
 *
 * **항목의 실패.** 다시 해도 같은 오류(요청이 잘못됨, 막힌 글)는 콘텐츠를 실패로 적는다. 그 밖의
 * 오류(잘린 답, 깨진 답, 과부하, 결과 없음)와 배치가 통째로 실패·만료·취소된 경우는 항목을
 * 대기열로 되돌려 다음 배치에 한 번 더 싣고, 두 번째에도 실패하면 바로 처리하는 큐로 넘긴다
 * (`immediate` — 그쪽의 재시도 규칙을 따른다). 한 항목의 실패는 다른 항목에 닿지 않는다.
 *
 * **늦은 결과.** 결과가 왔을 때 콘텐츠가 지워졌으면 항목도 지워져 있어 버려진다. 콘텐츠가 더는
 * 기다리지 않으면 버리고, 보낸 뒤에 글이 바뀌었으면(요청의 해시가 다르다) 버리고 대기열로
 * 되돌린다. 버린 결과도 호출은 일어났으므로 비용 기록(`llm_calls`, `batch = true`)은 남긴다.
 *
 * **요금제.** 여기서는 보지 않는다. 요약 잡·임베딩 잡이 대기열에 넣을 때만 본다 — 체험 중에
 * 넣은 것은 체험이 끝나도 마저 처리한다 (billing.md §5).
 *
 * **꺼져 있을 때** (`enabled` 가 false, 또는 임베딩 제공자가 Gemini가 아님): 새 배치를 보내지
 * 않고 기다리던 항목을 바로 처리하는 큐로 넘긴다. 이미 보낸 배치의 결과는 계속 받는다.
 */
export function createAiBatchHandler(deps: AiBatchDeps): AiBatchHandler {
  const { db, client, log } = deps
  const now = deps.now ?? (() => new Date())
  const config: AiBatchConfig = { ...AI_BATCH_DEFAULTS, ...deps.config }

  /** 볼 항목의 범위. 운영에서는 조건이 없다. */
  const itemScope = deps.userIds ? inArray(aiBatchItems.userId, [...deps.userIds]) : undefined
  /** 볼 배치의 범위: 범위 안의 항목이 실린 배치. */
  const batchScope = itemScope
    ? sql`exists (select 1 from ${aiBatchItems} where ${aiBatchItems.batchId} = ${aiBatches.id} and ${itemScope})`
    : undefined

  const describe = (error: unknown): string =>
    error instanceof BatchClientError || error instanceof SummarizerError
      ? error.reason
      : error instanceof Error
        ? `${error.name}: ${error.message}`
        : String(error)

  const sendImmediate = (item: Pick<Item, 'kind' | 'contentId'>) =>
    item.kind === 'summary'
      ? deps.enqueueSummary(item.contentId)
      : deps.enqueueEmbedding(item.contentId)

  const setStatus = (tx: Executor, itemId: string, status: 'done' | 'dropped' | 'failed') =>
    tx.drizzle.update(aiBatchItems).set({ status }).where(eq(aiBatchItems.id, itemId))

  /** 항목을 대기열로 되돌린다. 다음 배치에 다시 실린다. */
  const backToQueue = (tx: Executor, itemId: string, attempts?: number) =>
    tx.drizzle
      .update(aiBatchItems)
      .set({
        status: 'queued',
        batchId: null,
        position: null,
        ...(attempts === undefined ? {} : { attempts }),
      })
      .where(eq(aiBatchItems.id, itemId))

  /**
   * 다시 하면 될 수 있는 실패. 한 번은 다음 배치에 다시 싣고, 그다음에는 바로 처리로 넘긴다.
   * 잡을 먼저 넣고 항목을 닫는다 — 그 사이에 죽어도 콘텐츠가 "생성 중"으로 남지 않는다.
   */
  async function retry(item: Item, reason: string): Promise<void> {
    const attempts = item.attempts + 1
    if (attempts < config.maxAttempts) {
      await backToQueue(db, item.id, attempts)
      log('worker: ai-batch item will retry', { itemId: item.id, kind: item.kind, reason })
      return
    }
    await sendImmediate(item)
    await db.drizzle
      .update(aiBatchItems)
      .set({ status: 'failed', attempts })
      .where(eq(aiBatchItems.id, item.id))
    log('worker: ai-batch item sent to immediate', { itemId: item.id, kind: item.kind, reason })
  }

  /** 다시 해도 같은 실패. 콘텐츠를 실패로 적는다 — 바로 처리하는 잡과 같은 상태다. */
  async function failPermanently(item: Item, reason: string): Promise<void> {
    await db.transaction(async (tx) => {
      if (item.kind === 'summary') await markSummary(tx, item.contentId, 'failed')
      else await markEmbedding(tx, item.contentId, 'failed')
      await setStatus(tx, item.id, 'failed')
    })
    log('worker: ai-batch item failed', { itemId: item.id, kind: item.kind, reason })
  }

  /**
   * 결과를 쓰지 않고 항목을 닫는다(`dropped`) 또는 대기열로 되돌린다(`queued`). 답이 왔으면
   * 호출은 일어난 것이므로 비용을 남긴다 — 콘텐츠는 가리키지 않는다(반영하지 않았다).
   */
  async function discard(item: Item, to: 'dropped' | 'queued', usage: Usage | null): Promise<void> {
    await db.transaction(async (tx) => {
      if (usage) {
        await tx.drizzle
          .insert(llmCalls)
          .values({ ...usage, userId: item.userId, contentId: null, batch: true })
      }
      if (to === 'queued') await backToQueue(tx, item.id)
      else await setStatus(tx, item.id, 'dropped')
    })
    log('worker: ai-batch result discarded', { itemId: item.id, kind: item.kind, to })
  }

  /** 요약 항목 하나에 결과를 반영한다. 반영했으면 true. */
  async function applySummaryItem(
    batch: Batch,
    item: Item,
    results: readonly BatchResult[],
  ): Promise<boolean> {
    const result = pickBatchResult(results, item.position ?? -1, item.id)
    if (!result) return retry(item, 'missing_result').then(() => false)
    if (result.error) {
      const reason = itemErrorReasonOf(result.error)
      await (isPermanentItemError(result.error) ? failPermanently : retry)(item, reason)
      return false
    }

    // 답은 바로 받은 답과 같은 규칙으로 읽는다. 실패도 같은 종류로 나뉜다.
    let parsed: SummarizeResult | SummarizerError
    try {
      parsed = parseGeminiSummary(result.response, {
        model: batch.model,
        withPoints: item.withPoints,
        batch: true,
      })
    } catch (error) {
      if (!(error instanceof SummarizerError)) throw error
      parsed = error
    }
    const usage: Usage | null =
      parsed instanceof SummarizerError
        ? null
        : {
            purpose: 'summary',
            model: parsed.model,
            inputTokens: parsed.inputTokens,
            outputTokens: parsed.outputTokens,
            costMicroUsd: parsed.costMicroUsd,
          }

    // 보낸 뒤에 콘텐츠가 바뀌었을 수 있다. 지금의 콘텐츠로 다시 본다.
    const prep = await prepareSummary(db, item.contentId)
    if (prep.state !== 'ready') {
      if (prep.state === 'gated') await markSummary(db, item.contentId, 'no_content')
      await discard(item, 'dropped', usage)
      return false
    }
    const { target } = prep
    if (target.videoId !== null || summaryBatchRequestOf(target).inputHash !== item.inputHash) {
      // 다른 글에서 나온 요약이다. 쓰지 않고 지금의 글로 다시 보낸다.
      await discard(item, 'queued', usage)
      return false
    }

    if (parsed instanceof SummarizerError) {
      await (parsed.kind === 'transient' ? retry : failPermanently)(item, parsed.reason)
      return false
    }
    const summary = parsed
    await db.transaction(async (tx) => {
      await applySummaryResult(tx, item.contentId, target, summary, { batch: true })
      await setStatus(tx, item.id, 'done')
    })
    return true
  }

  /** 임베딩 항목 하나에 결과를 반영한다. 청크 하나라도 실패하면 항목 전체가 실패다. */
  async function applyEmbeddingItem(
    batch: Batch,
    item: Item,
    results: readonly BatchResult[],
  ): Promise<boolean> {
    const count = item.requestCount
    const base = item.position ?? -1
    const picked = Array.from({ length: count }, (_, index) =>
      pickBatchResult(results, base + index, `${item.id}:${index}`),
    )
    if (picked.some((result) => result === null)) {
      return retry(item, 'missing_result').then(() => false)
    }
    const errors = picked.flatMap((result) => (result?.error ? [result.error] : []))
    if (errors.length > 0) {
      const permanent = errors.find(isPermanentItemError)
      await (permanent ? failPermanently : retry)(item, itemErrorReasonOf(permanent ?? errors[0]!))
      return false
    }

    const dimensions = deps.embedding?.dimensions ?? EMBEDDING_DIMENSIONS
    const answers = picked.map((result) => parseGeminiBatchEmbedding(result?.response))
    let vectors: number[][] | EmbedderError
    try {
      vectors = checkedVectors(
        answers.map((answer) => answer.values),
        count,
        dimensions,
      )
    } catch (error) {
      if (!(error instanceof EmbedderError)) throw error
      vectors = error
    }
    // 답에 토큰 수가 없으면 보낼 때 어림한 값으로 비용을 적는다.
    const inputTokens = answers.every((answer) => answer.inputTokens !== null)
      ? answers.reduce((sum, answer) => sum + (answer.inputTokens ?? 0), 0)
      : item.estimatedTokens
    const costMicroUsd = embeddingCostMicroUsdOf(batch.model, inputTokens, { batch: true })
    const usage: Usage | null =
      vectors instanceof EmbedderError
        ? null
        : { purpose: 'embedding', model: batch.model, inputTokens, outputTokens: 0, costMicroUsd }

    const prep = await prepareEmbedding(db, item.contentId)
    if (prep.state !== 'ready') {
      if (prep.state === 'gated') await applyEmbeddingGate(db, item.contentId, prep.reason)
      await discard(item, 'dropped', usage)
      return false
    }
    const { target } = prep
    // 지금의 임베딩 모델이 배치를 보낼 때와 다르면 그 벡터는 검색에 쓰이지 않는다.
    const sameModel = deps.embedding !== null && deps.embedding.model === batch.model
    const stale =
      !sameModel ||
      target.chunks.length !== count ||
      embedBatchRequestsOf({ model: batch.model, dimensions }, target.inputs).inputHash !==
        item.inputHash
    if (stale) {
      // 다른 글에서 나온 벡터다. 쓰지 않고 지금의 글로 다시 보낸다.
      await discard(item, 'queued', usage)
      return false
    }

    if (vectors instanceof EmbedderError) {
      await (vectors.kind === 'transient' ? retry : failPermanently)(item, vectors.reason)
      return false
    }
    const embedded = vectors
    await db.transaction(async (tx) => {
      await applyEmbeddingResult(
        tx,
        item.contentId,
        target,
        { vectors: embedded, inputTokens, costMicroUsd, model: batch.model },
        { batch: true },
      )
      await setStatus(tx, item.id, 'done')
    })
    return true
  }

  /**
   * 끝난(또는 포기한) 배치를 닫는다: 아직 실려 있는 항목마다 결과를 반영하거나 다시 시도로
   * 돌린다. 항목마다 따로 한다 — 하나가 던져도 나머지는 계속한다. 닫지 못한 항목이 있으면
   * 배치를 그대로 둬 다음 실행이 이어서 한다.
   */
  async function settle(
    batch: Batch,
    results: readonly BatchResult[],
    state: 'applied' | 'failed',
    at: Date,
  ): Promise<number> {
    const items = await db.drizzle
      .select()
      .from(aiBatchItems)
      .where(and(eq(aiBatchItems.batchId, batch.id), eq(aiBatchItems.status, 'submitted')))
      .orderBy(asc(aiBatchItems.position))

    let applied = 0
    let leftover = false
    for (const item of items) {
      try {
        const done =
          batch.kind === 'summary'
            ? await applySummaryItem(batch, item, results)
            : await applyEmbeddingItem(batch, item, results)
        if (done) applied += 1
      } catch (error) {
        log('worker: ai-batch item apply failed', { itemId: item.id, error: describe(error) })
        try {
          await retry(item, 'apply_error')
        } catch {
          leftover = true
        }
      }
    }

    if (!leftover) {
      await db.drizzle
        .update(aiBatches)
        .set({ state, finishedAt: at })
        .where(eq(aiBatches.id, batch.id))
    }
    log('worker: ai-batch settled', {
      batchId: batch.id,
      kind: batch.kind,
      state,
      items: items.length,
      applied,
    })
    return applied
  }

  /** 1. 보내다 죽은 배치를 제공자에서 찾아 되살리거나, 없으면 항목을 되돌린다. */
  async function recover(at: Date): Promise<number> {
    const stuck = await db.drizzle
      .select()
      .from(aiBatches)
      .where(
        and(
          eq(aiBatches.state, 'submitting'),
          lt(aiBatches.createdAt, new Date(at.getTime() - config.recoverAfterMs)),
          batchScope,
        ),
      )

    let recovered = 0
    for (const batch of stuck) {
      let found: { name: string } | null
      try {
        found = await client.findByDisplayName(batch.id)
      } catch (error) {
        // 찾아볼 수 없다. 다시 해도 같다는 답이 아니면 다음 실행에서 다시 본다.
        if (!(error instanceof BatchClientError) || error.kind !== 'permanent') {
          log('worker: ai-batch recover deferred', { batchId: batch.id, error: describe(error) })
          continue
        }
        found = null
      }

      if (found) {
        await markSubmitted(batch.id, found.name, at)
        recovered += 1
        log('worker: ai-batch recovered', { batchId: batch.id })
        continue
      }
      await releaseItems(batch.id, at)
      log('worker: ai-batch lost before submit', { batchId: batch.id })
    }
    return recovered
  }

  const markSubmitted = (batchId: string, providerName: string, at: Date) =>
    db.drizzle
      .update(aiBatches)
      .set({
        state: 'submitted',
        providerName,
        submittedAt: at,
        deadlineAt: new Date(at.getTime() + config.deadlineHours * 3_600_000),
      })
      .where(eq(aiBatches.id, batchId))

  /** 제공자가 받지 않은 배치다. 항목을 그대로(시도 횟수를 올리지 않고) 대기열로 되돌린다. */
  const releaseItems = (batchId: string, at: Date) =>
    db.transaction(async (tx) => {
      await tx.drizzle
        .update(aiBatchItems)
        .set({ status: 'queued', batchId: null, position: null })
        .where(and(eq(aiBatchItems.batchId, batchId), eq(aiBatchItems.status, 'submitted')))
      await tx.drizzle
        .update(aiBatches)
        .set({ state: 'failed', finishedAt: at })
        .where(eq(aiBatches.id, batchId))
    })

  /** 2. 보낸 배치의 상태를 보고, 끝났으면 결과를 반영한다. */
  async function poll(at: Date): Promise<{ finished: number; applied: number }> {
    const open = await db.drizzle
      .select()
      .from(aiBatches)
      .where(and(eq(aiBatches.state, 'submitted'), batchScope))
      .orderBy(asc(aiBatches.createdAt))

    let finished = 0
    let applied = 0
    for (const batch of open) {
      try {
        const outcome = await pollOne(batch, at)
        if (outcome !== null) {
          finished += 1
          applied += outcome
        }
      } catch (error) {
        log('worker: ai-batch poll failed', { batchId: batch.id, error: describe(error) })
      }
    }
    return { finished, applied }
  }

  /** 배치 하나를 본다. 닫았으면 반영한 항목 수를, 아직 기다리면 null을 준다. */
  async function pollOne(batch: Batch, at: Date): Promise<number | null> {
    const overdue = batch.deadlineAt !== null && at >= batch.deadlineAt
    const name = batch.providerName
    if (!name) return settle(batch, [], 'failed', at)

    let snapshot
    try {
      snapshot = await client.get(name)
    } catch (error) {
      // 제공자가 그 배치를 모른다(다시 해도 같다) — 결과를 받을 길이 없다.
      if (error instanceof BatchClientError && error.kind === 'permanent') {
        log('worker: ai-batch lost', { batchId: batch.id, error: error.reason })
        return settle(batch, [], 'failed', at)
      }
      if (!overdue) throw error
      snapshot = null
    }

    if (snapshot) {
      await db.drizzle
        .update(aiBatches)
        .set({ lastPolledAt: at, providerState: snapshot.providerState })
        .where(eq(aiBatches.id, batch.id))

      if (snapshot.state === 'succeeded') return settle(batch, snapshot.results, 'applied', at)
      if (snapshot.state !== 'pending' && snapshot.state !== 'running') {
        // 통째로 실패·만료·취소됐다. 온 결과가 있으면 그것만 반영하고 나머지는 다시 시도한다.
        return settle(batch, snapshot.results, 'failed', at)
      }
    }
    if (!overdue) return null

    // 기한이 지났다. 취소하고, 그때까지 온 결과만 반영하고, 나머지는 다시 시도한다.
    // 취소는 비동기라 바로 끝나지 않을 수 있다 — 그래도 더 기다리지 않는다.
    await client.cancel(name).catch((error: unknown) => {
      log('worker: ai-batch cancel failed', { batchId: batch.id, error: describe(error) })
    })
    const last = await client.get(name).catch(() => null)
    if (last) {
      await db.drizzle
        .update(aiBatches)
        .set({ lastPolledAt: at, providerState: last.providerState })
        .where(eq(aiBatches.id, batch.id))
    }
    log('worker: ai-batch cancelled after deadline', { batchId: batch.id })
    return settle(batch, last?.results ?? [], 'failed', at)
  }

  /** 요약 항목을 배치에 실을 수 있게 만든다. 실을 필요가 없어졌으면 항목을 닫고 null을 준다. */
  async function buildSummary(item: Item): Promise<Built | null> {
    const prep = await prepareSummary(db, item.contentId)
    if (prep.state !== 'ready') {
      if (prep.state === 'gated') await markSummary(db, item.contentId, 'no_content')
      await setStatus(db, item.id, 'dropped')
      return null
    }
    const { target } = prep
    if (target.videoId !== null) {
      // 영상은 배치로 보내지 않는다. 대기열에 들어올 일이 없지만 있으면 바로 처리로 넘긴다.
      await sendImmediate(item)
      await setStatus(db, item.id, 'dropped')
      return null
    }

    // 기다리는 동안 다른 사용자가 같은 글의 요약을 만들었을 수 있다.
    const cached = await findSharedSummary(db, target)
    if (cached) {
      await db.transaction(async (tx) => {
        await applySharedSummary(tx, item.contentId, target, cached)
        await setStatus(tx, item.id, 'done')
      })
      return null
    }

    const built = summaryBatchRequestOf(target)
    const requests = [{ key: item.id, request: built.request }]
    return {
      item,
      requests,
      bytes: Buffer.byteLength(JSON.stringify(requests)),
      estimatedTokens: built.estimatedTokens,
      inputHash: built.inputHash,
      language: target.language,
      withPoints: target.withPoints,
    }
  }

  /** 임베딩 항목을 배치에 실을 수 있게 만든다. 청크마다 요청 하나다. */
  async function buildEmbedding(
    item: Item,
    embedding: { model: string; dimensions: number },
  ): Promise<Built | null> {
    const prep = await prepareEmbedding(db, item.contentId)
    if (prep.state !== 'ready') {
      if (prep.state === 'gated') await applyEmbeddingGate(db, item.contentId, prep.reason)
      await setStatus(db, item.id, 'dropped')
      return null
    }
    const { target } = prep

    const cached = await findSharedEmbedding(db, target, embedding.model)
    if (cached) {
      await db.transaction(async (tx) => {
        await applySharedEmbedding(tx, item.contentId, target, cached, embedding.model)
        await setStatus(tx, item.id, 'done')
      })
      return null
    }

    const built = embedBatchRequestsOf(embedding, target.inputs)
    const requests = built.requests.map((request, index) => ({
      key: `${item.id}:${index}`,
      request,
    }))
    return {
      item,
      requests,
      bytes: Buffer.byteLength(JSON.stringify(requests)),
      estimatedTokens: built.estimatedTokens,
      inputHash: built.inputHash,
      language: null,
      withPoints: false,
    }
  }

  /** 배치를 쓰지 않는다. 기다리던 항목을 바로 처리하는 큐로 넘긴다. */
  async function drain(kind: Kind): Promise<number> {
    const waiting = await db.drizzle
      .select()
      .from(aiBatchItems)
      .where(and(eq(aiBatchItems.kind, kind), eq(aiBatchItems.status, 'queued'), itemScope))
      .orderBy(asc(aiBatchItems.createdAt), asc(aiBatchItems.id))
      .limit(config.drainPerRun)
    for (const item of waiting) {
      await sendImmediate(item)
      await setStatus(db, item.id, 'dropped')
    }
    if (waiting.length > 0) log('worker: ai-batch drained', { kind, items: waiting.length })
    return waiting.length
  }

  /** 3. 그 종류의 기다리는 항목을 한 배치로 보낸다. 보냈으면 true. */
  async function submit(kind: Kind, at: Date): Promise<boolean> {
    const embedding = deps.embedding
    const model = kind === 'summary' ? deps.summaryModel : embedding?.model
    if (!model) return false

    const queued = and(eq(aiBatchItems.kind, kind), eq(aiBatchItems.status, 'queued'), itemScope)
    const [waiting] = await db.drizzle
      .select({
        count: sql<number>`count(*)::int`,
        oldest: sql<Date | null>`min(${aiBatchItems.createdAt})`,
      })
      .from(aiBatchItems)
      .where(queued)
    const count = waiting?.count ?? 0
    if (count === 0 || !waiting?.oldest) return false
    const waitedMs = at.getTime() - new Date(waiting.oldest).getTime()
    if (count < config.minItems && waitedMs < config.maxWaitMs) return false

    // 제공자는 끝나지 않은 배치의 토큰 합에 한도를 둔다. 그 아래에서만 보낸다.
    const [inflight] = await db.drizzle
      .select({ tokens: sql<number>`coalesce(sum(${aiBatches.estimatedTokens}), 0)::int` })
      .from(aiBatches)
      .where(
        and(
          eq(aiBatches.kind, kind),
          inArray(aiBatches.state, ['submitting', 'submitted']),
          batchScope,
        ),
      )
    const inflightTokens = inflight?.tokens ?? 0
    const budget =
      (kind === 'summary' ? config.summaryTokenBudget : config.embedTokenBudget) - inflightTokens
    if (budget <= 0) return false

    const maxRequests = kind === 'summary' ? config.summaryMaxRequests : config.embedMaxRequests
    const candidates = await db.drizzle
      .select()
      .from(aiBatchItems)
      .where(queued)
      .orderBy(asc(aiBatchItems.createdAt), asc(aiBatchItems.id))
      .limit(maxRequests)

    const picked: Built[] = []
    let requestCount = 0
    let bytes = 0
    let tokens = 0
    for (const item of candidates) {
      // 이미 가득 찼으면 다음 항목을 준비하지 않는다 — 준비는 재사용 반영 같은 일을 한다.
      if (requestCount >= maxRequests) break
      const built =
        kind === 'summary'
          ? await buildSummary(item)
          : embedding
            ? await buildEmbedding(item, embedding)
            : null
      if (!built) continue

      const fits =
        requestCount + built.requests.length <= maxRequests &&
        bytes + built.bytes <= config.maxBytes &&
        tokens + built.estimatedTokens <= budget
      // 혼자서도 한도를 넘는 항목은 다른 배치가 없을 때 혼자 보낸다 — 영영 밀리지 않게 한다.
      const alone = picked.length === 0 && inflightTokens === 0
      if (!fits && !alone) break
      picked.push(built)
      requestCount += built.requests.length
      bytes += built.bytes
      tokens += built.estimatedTokens
      if (!fits) break
    }
    if (picked.length === 0) return false

    // 배치 행을 먼저 남긴다. 보낸 뒤에 죽어도 이 행으로 제공자의 배치를 찾는다.
    const batchId = randomUUID()
    const sent = await db.transaction(async (tx) => {
      const live = await tx.drizzle
        .select({ id: aiBatchItems.id })
        .from(aiBatchItems)
        .where(
          and(
            inArray(
              aiBatchItems.id,
              picked.map((built) => built.item.id),
            ),
            eq(aiBatchItems.status, 'queued'),
          ),
        )
        .for('update')
      const liveIds = new Set(live.map((row) => row.id))
      const kept = picked.filter((built) => liveIds.has(built.item.id))
      if (kept.length === 0) return []

      await tx.drizzle.insert(aiBatches).values({
        id: batchId,
        kind,
        model,
        state: 'submitting',
        requestCount: kept.reduce((sum, built) => sum + built.requests.length, 0),
        estimatedTokens: kept.reduce((sum, built) => sum + built.estimatedTokens, 0),
        createdAt: at,
      })
      let position = 0
      for (const built of kept) {
        await tx.drizzle
          .update(aiBatchItems)
          .set({
            status: 'submitted',
            batchId,
            position,
            requestCount: built.requests.length,
            language: built.language,
            withPoints: built.withPoints,
            inputHash: built.inputHash,
            estimatedTokens: built.estimatedTokens,
          })
          .where(eq(aiBatchItems.id, built.item.id))
        position += built.requests.length
      }
      return kept
    })
    if (sent.length === 0) return false

    const input = {
      model,
      displayName: batchId,
      requests: sent.flatMap((built) => built.requests),
    }
    let created: { name: string }
    try {
      created =
        kind === 'summary' ? await client.createGenerate(input) : await client.createEmbed(input)
    } catch (error) {
      const context = { batchId, kind, error: describe(error) }
      if (error instanceof BatchClientError && error.kind === 'transient') {
        // 제공자가 받지 않았다(요청 제한, 서버 오류). 항목을 되돌리고 다음 실행에서 다시 보낸다.
        await db.transaction(async (tx) => {
          await tx.drizzle
            .update(aiBatchItems)
            .set({ status: 'queued', batchId: null, position: null })
            .where(eq(aiBatchItems.batchId, batchId))
          await tx.drizzle.delete(aiBatches).where(eq(aiBatches.id, batchId))
        })
        log('worker: ai-batch submit deferred', context)
        return false
      }
      if (error instanceof BatchClientError && error.kind === 'permanent') {
        // 제공자가 거절했다. 다시 보내도 같을 수 있다 — 항목마다 실패 한 번으로 센다.
        log('worker: ai-batch submit rejected', context)
        const [batch] = await db.drizzle.select().from(aiBatches).where(eq(aiBatches.id, batchId))
        if (batch) await settle(batch, [], 'failed', at)
        return false
      }
      // 받았는지 알 수 없다. `submitting` 으로 두고 복구 단계가 제공자에서 찾아본다.
      log('worker: ai-batch submit outcome unknown', context)
      return false
    }

    await markSubmitted(batchId, created.name, at)
    log('worker: ai-batch submitted', {
      batchId,
      kind,
      items: sent.length,
      requests: input.requests.length,
      estimatedTokens: sent.reduce((sum, built) => sum + built.estimatedTokens, 0),
    })
    return true
  }

  return async () => {
    const at = now()
    const result: AiBatchResult = {
      recovered: 0,
      finished: 0,
      applied: 0,
      submitted: 0,
      drained: 0,
    }

    result.recovered = await recover(at)
    const polled = await poll(at)
    result.finished = polled.finished
    result.applied = polled.applied

    for (const kind of KINDS) {
      try {
        const batchable = deps.enabled && (kind === 'summary' || deps.embedding !== null)
        if (!batchable) result.drained += await drain(kind)
        else if (await submit(kind, at)) result.submitted += 1
      } catch (error) {
        log('worker: ai-batch submit failed', { kind, error: describe(error) })
      }
    }

    log('worker: ai-batch done', result)
    return result
  }
}
