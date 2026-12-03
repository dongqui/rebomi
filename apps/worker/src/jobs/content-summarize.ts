import {
  AI_LIMITS,
  DEFAULT_LOCALE,
  aiUsagePeriod,
  normalizeSummaryPoints,
  planAt,
  summaryInputOf,
  wantsSummaryPoints,
  type ContentSummarizePayload,
} from '@rebomi/core'
import { and, eq, gt, lt, schema, sql, type Db } from '@rebomi/db'
import { SummarizerError, type Summarizer } from '../summarizer/types.js'
import type { Attempt } from './content-process.js'

const { aiUsage, contents, contentBodies, llmCalls, users } = schema

export type ContentSummarizeDeps = {
  db: Db
  summarizer: Summarizer
  /** 지금 시각. 요금제와 집계 기간을 정한다. 테스트가 갈아끼운다. */
  now?: () => Date
  /** AI 처리 한도. 기본은 `AI_LIMITS` — 수치가 잠정이라 갈아끼울 수 있게 둔다. */
  limits?: { trial: number; paid: number }
  log: (message: string, context?: unknown) => void
}

export type ContentSummarizeHandler = (
  payload: ContentSummarizePayload,
  attempt: Attempt,
) => Promise<void>

/**
 * 글이 있는 콘텐츠의 요약을 만든다 (summary.md SUM-1, SUM-2, SUM-6, SUM-7).
 *
 * 요약 상태(`summary_status`)의 `pending` 에서 나가는 전이는 여기와 콘텐츠 처리 잡뿐이다.
 *
 * | 경우 | LLM 호출 | summary_status |
 * | --- | --- | --- |
 * | 이미 끝남(`pending` 이 아님) · 지워짐 | 없음 | 그대로 |
 * | 링크 소멸 | 없음 | no_content |
 * | 글이 없음 | 없음 | no_content |
 * | 무료 요금제 | 없음 | plan_required |
 * | 체험·유료인데 한도를 다 씀 | 없음 | limit_waiting |
 * | 요약됨 | 1회 | done |
 * | 다시 해도 같은 오류 · 재시도 소진 | — | failed |
 *
 * 일시 오류는 던져서 pg-boss가 다시 시도하게 한다. 마지막 시도에서는 던지지 않고 실패를 기록한다.
 * 글은 상한까지만 넣고(SUM-6), 짧은 글에는 핵심 포인트를 만들지 않는다(SUM-7).
 *
 * **요금제 집행 (billing.md BILL-3):** 호출 직전에 요금제를 정한다. 무료는 부르지 않는다.
 * 체험·유료는 그 집계 기간의 AI 처리 수를 먼저 하나 올리고(한도 미만일 때만 — 한 문장이라
 * 동시에 돌아도 한도를 넘지 않는다) 부른다. 호출이 실패하면 올린 수를 되돌린다.
 * 기다리게 된 콘텐츠는 `ai-backlog` 잡이 한도가 돌아왔을 때 다시 요약 큐로 보낸다.
 */
export function createContentSummarizeHandler(deps: ContentSummarizeDeps): ContentSummarizeHandler {
  const { db, summarizer, log } = deps
  const now = deps.now ?? (() => new Date())
  const limits = deps.limits ?? AI_LIMITS

  /** 요약을 기다리는 행만 고친다. 늦게 온 잡이 끝난 요약을 덮어쓰지 않게 한다. */
  const pending = (contentId: string) =>
    and(eq(contents.id, contentId), eq(contents.summaryStatus, 'pending'))

  const mark = (
    contentId: string,
    summaryStatus: 'no_content' | 'failed' | 'plan_required' | 'limit_waiting',
  ) => db.drizzle.update(contents).set({ summaryStatus }).where(pending(contentId))

  /**
   * 그 기간의 AI 처리 수를 하나 올린다. 한도에 닿아 있으면 올리지 않고 false다.
   * 확인과 증가가 한 문장이다 — 잡 여럿이 동시에 돌아도 한도를 넘지 않는다.
   */
  async function reserve(userId: string, period: string, limit: number): Promise<boolean> {
    if (limit <= 0) return false
    const rows = await db.drizzle
      .insert(aiUsage)
      .values({ userId, period, count: 1 })
      .onConflictDoUpdate({
        target: [aiUsage.userId, aiUsage.period],
        set: { count: sql`${aiUsage.count} + 1` },
        setWhere: lt(aiUsage.count, limit),
      })
      .returning({ count: aiUsage.count })
    return rows.length > 0
  }

  /** 호출이 실패했다 — 올린 수를 되돌린다. */
  const release = (userId: string, period: string) =>
    db.drizzle
      .update(aiUsage)
      .set({ count: sql`${aiUsage.count} - 1` })
      .where(and(eq(aiUsage.userId, userId), eq(aiUsage.period, period), gt(aiUsage.count, 0)))

  return async (payload, attempt) => {
    try {
      await run(payload, attempt)
    } catch (error) {
      // 예상하지 못한 오류(DB 등)로 마지막 시도까지 실패하면 "생성 중"으로 영원히 남는다.
      if (attempt.isLast) await mark(payload.contentId, 'failed').catch(() => {})
      throw error
    }
  }

  async function run(payload: ContentSummarizePayload, attempt: Attempt): Promise<void> {
    const { contentId } = payload

    const [content] = await db.drizzle
      .select({
        userId: contents.userId,
        title: contents.title,
        linkState: contents.linkState,
        summaryStatus: contents.summaryStatus,
        text: contentBodies.text,
        locale: users.locale,
        trialStartedAt: users.trialStartedAt,
        paidSince: users.paidSince,
      })
      .from(contents)
      .innerJoin(users, eq(users.id, contents.userId))
      .leftJoin(contentBodies, eq(contentBodies.contentId, contents.id))
      .where(eq(contents.id, contentId))

    if (!content || content.summaryStatus !== 'pending') {
      log('worker: content-summarize skipped', { contentId, found: Boolean(content) })
      return
    }

    // 링크 소멸 콘텐츠는 요약하지 않는다 (SUM-6).
    if (content.linkState === 'dead') {
      await mark(contentId, 'no_content')
      log('worker: content-summarize skipped', { contentId, reason: 'dead_link' })
      return
    }

    const text = content.text ?? ''
    const input = summaryInputOf(text)
    if (input === '') {
      await mark(contentId, 'no_content')
      log('worker: content-summarize skipped', { contentId, reason: 'no_text' })
      return
    }

    // 요금제 집행. 글이 없거나 링크가 죽은 콘텐츠는 위에서 이미 걸러져 한도를 쓰지 않는다.
    const at = now()
    const plan = planAt(content, at)
    const period = aiUsagePeriod(plan, at)
    if (plan === 'free' || period === null) {
      await mark(contentId, 'plan_required')
      log('worker: content-summarize skipped', { contentId, reason: 'plan_required' })
      return
    }
    if (!(await reserve(content.userId, period, limits[plan]))) {
      await mark(contentId, 'limit_waiting')
      log('worker: content-summarize skipped', { contentId, reason: 'limit_reached', plan })
      return
    }

    const language = content.locale ?? DEFAULT_LOCALE

    let result
    try {
      result = await summarizer.summarize({
        title: content.title,
        text: input,
        language,
        withPoints: wantsSummaryPoints(text),
      })
    } catch (error) {
      // 요약을 만들지 못했다 — 한도에서 빼지 않는다.
      await release(content.userId, period)
      if (!(error instanceof SummarizerError)) throw error

      const context = { contentId, reason: error.reason, retryCount: attempt.retryCount }
      if (error.kind === 'transient' && !attempt.isLast) {
        log('worker: content-summarize will retry', context)
        throw error
      }
      await mark(contentId, 'failed')
      log('worker: content-summarize failed', context)
      return
    }

    await db.transaction(async (tx) => {
      const updated = await tx.drizzle
        .update(contents)
        .set({
          summaryStatus: 'done',
          summary: result.summary.trim(),
          summaryPoints: normalizeSummaryPoints(result.points),
          summaryLanguage: language,
        })
        .where(pending(contentId))
        .returning({ id: contents.id })

      // 호출은 일어났다 — 그 사이 콘텐츠가 지워졌어도 비용은 남긴다.
      await tx.drizzle.insert(llmCalls).values({
        userId: content.userId,
        contentId: updated.length > 0 ? contentId : null,
        purpose: 'summary',
        model: result.model,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        costMicroUsd: result.costMicroUsd,
      })
    })

    log('worker: content-summarize done', {
      contentId,
      language,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      costMicroUsd: result.costMicroUsd,
    })
  }
}
