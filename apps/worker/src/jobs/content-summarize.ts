import {
  AI_LIMITS,
  DEFAULT_LOCALE,
  SUMMARY_CACHE_VERSION,
  VIDEO_SUMMARY_FPS,
  VIDEO_SUMMARY_MAX_SECONDS,
  aiUsagePeriod,
  normalizeSummaryPoints,
  planAt,
  summaryInputOf,
  wantsSummaryPoints,
  youtubeVideoIdOf,
  youtubeWatchUrlOf,
  type ContentSummarizePayload,
} from '@rebomi/core'
import { and, eq, gt, lt, schema, sql, type Db } from '@rebomi/db'
import { sharedCacheKeyOf } from '../shared-cache.js'
import { SummarizerError, type Summarizer } from '../summarizer/types.js'
import type { Attempt } from './content-process.js'

const { aiUsage, contents, contentBodies, llmCalls, sharedSummaries, users } = schema

/** 영상 요약에 참고로 넘기는 설명의 상한(글자 수). 설명란은 링크와 홍보 문구로 길어지곤 한다. */
const VIDEO_DESCRIPTION_MAX_CHARS = 1_000

export type ContentSummarizeDeps = {
  db: Db
  summarizer: Summarizer
  /** 지금 시각. 요금제와 집계 기간을 정한다. 테스트가 갈아끼운다. */
  now?: () => Date
  /** 유료의 AI 처리 한도. 기본은 `AI_LIMITS`. 체험은 한도가 없어 갈아끼울 것이 없다. */
  limits?: { paid: number }
  log: (message: string, context?: unknown) => void
}

export type ContentSummarizeHandler = (
  payload: ContentSummarizePayload,
  attempt: Attempt,
) => Promise<void>

/**
 * 글이 있는 콘텐츠와 YouTube 영상의 요약을 만든다 (summary.md SUM-1, SUM-2, SUM-6~SUM-8).
 *
 * 요약 상태(`summary_status`)의 `pending` 에서 나가는 전이는 여기와 콘텐츠 처리 잡뿐이다.
 *
 * | 경우 | LLM 호출 | summary_status |
 * | --- | --- | --- |
 * | 이미 끝남(`pending` 이 아님) · 지워짐 | 없음 | 그대로 |
 * | 링크 소멸 | 없음 | no_content |
 * | 글이 없음 (YouTube 영상이 아님) | 없음 | no_content |
 * | 읽기 전용 계정 | 없음 | plan_required |
 * | 체험·유료인데 한도를 다 씀 | 없음 | limit_waiting |
 * | 같은 주소·언어·본문의 요약이 이미 있음 (서버가 가져온 본문만) | 없음 | done |
 * | 요약됨 | 1회 | done |
 * | 모델이 영상을 읽지 못함 (비공개·삭제) | 1회 | no_content |
 * | 다시 해도 같은 오류 · 재시도 소진 | — | failed |
 *
 * 일시 오류는 던져서 pg-boss가 다시 시도하게 한다. 마지막 시도에서는 던지지 않고 실패를 기록한다.
 * 글은 상한까지만 넣고(SUM-6), 짧은 글에는 핵심 포인트를 만들지 않는다(SUM-7).
 *
 * **YouTube 영상 (SUM-8):** 글이 아니라 영상 주소를 모델에 넘긴다. 저장한 쪽이 보낸 글이
 * 있어도 그렇다 — YouTube 페이지의 글은 댓글과 추천 목록이지 영상의 내용이 아니다. 긴 영상은
 * `VIDEO_SUMMARY_MAX_SECONDS`(3시간)까지는 통째로 읽고 그보다 길면 거기서 자른다. 모델이 영상을 읽지 못하면 실패가 아니라
 * "본문 없음"이다 — 콘텐츠는 제목·설명으로 남고 AI 처리 한도도 쓰지 않는다.
 *
 * **요금제 집행 (billing.md BILL-3):** 호출 직전에 요금제를 정한다. 읽기 전용 계정은 부르지 않는다.
 * 체험·유료는 그 집계 기간의 AI 처리 수를 먼저 하나 올리고(한도 미만일 때만 — 한 문장이라
 * 동시에 돌아도 한도를 넘지 않는다) 부른다. 호출이 실패하면 올린 수를 되돌린다.
 * 기다리게 된 콘텐츠는 `ai-backlog` 잡이 한도가 돌아왔을 때 다시 요약 큐로 보낸다.
 *
 * **사용자 간 재사용 (SUM-6, §5):** 서버가 로그인 없이 직접 가져온 본문이면, 부르기 전에
 * 같은 주소·같은 언어·같은 제목과 본문으로 만든 요약이 있는지 본다(`shared_summaries`). 있으면
 * 부르지 않고 그것을 쓴다 — 비용 기록(`llm_calls`)도 없다. 없으면 부르고 결과를 넣어 둔다.
 * 저장한 쪽이 보낸 본문과 YouTube 영상은 보지도 넣지도 않는다. 요금제와 한도는 재사용보다
 * 앞선다: 읽기 전용 계정은 재사용도 받지 않고, 재사용한 요약도 AI 처리 수에 1건으로 센다(세는 방식을
 * 바꾸지 않았다 — 재사용을 세지 않을지는 정해지지 않았다).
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
   * 한도가 없으면(`limit` 이 null — 체험) 언제나 올린다: 막지 않지만 수는 센다.
   */
  async function reserve(userId: string, period: string, limit: number | null): Promise<boolean> {
    if (limit !== null && limit <= 0) return false
    const rows = await db.drizzle
      .insert(aiUsage)
      .values({ userId, period, count: 1 })
      .onConflictDoUpdate({
        target: [aiUsage.userId, aiUsage.period],
        set: { count: sql`${aiUsage.count} + 1` },
        ...(limit === null ? {} : { setWhere: lt(aiUsage.count, limit) }),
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
        url: contents.url,
        title: contents.title,
        description: contents.description,
        linkState: contents.linkState,
        summaryStatus: contents.summaryStatus,
        normalizedUrl: contents.normalizedUrl,
        text: contentBodies.text,
        bodyOrigin: contentBodies.origin,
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

    const videoId = youtubeVideoIdOf(content.url)
    const text = content.text ?? ''
    const input = summaryInputOf(text)
    if (videoId === null && input === '') {
      await mark(contentId, 'no_content')
      log('worker: content-summarize skipped', { contentId, reason: 'no_text' })
      return
    }

    // 요금제 집행. 요약할 것이 없거나 링크가 죽은 콘텐츠는 위에서 이미 걸러져 한도를 쓰지 않는다.
    const at = now()
    const plan = planAt(content, at)
    const period = aiUsagePeriod(plan, at)
    if (plan === 'read_only' || period === null) {
      await mark(contentId, 'plan_required')
      log('worker: content-summarize skipped', { contentId, reason: 'plan_required' })
      return
    }
    // 체험은 한도가 없다 (BILL-3). 유료만 월 한도까지다.
    if (!(await reserve(content.userId, period, plan === 'paid' ? limits.paid : null))) {
      await mark(contentId, 'limit_waiting')
      log('worker: content-summarize skipped', { contentId, reason: 'limit_reached', plan })
      return
    }

    const language = content.locale ?? DEFAULT_LOCALE

    // 사용자 간 재사용. 서버가 직접 가져온 본문이 아니면 열쇠가 없다 — 읽지도 넣지도 않는다.
    // YouTube 영상은 본문이 아니라 영상에서 요약하므로 대상이 아니다.
    const shared =
      videoId === null
        ? sharedCacheKeyOf({
            normalizedUrl: content.normalizedUrl,
            title: content.title,
            text: content.text,
            origin: content.bodyOrigin,
          })
        : null
    if (shared !== null) {
      const [cached] = await db.drizzle
        .select({ summary: sharedSummaries.summary, summaryPoints: sharedSummaries.summaryPoints })
        .from(sharedSummaries)
        .where(
          and(
            eq(sharedSummaries.urlHash, shared.urlHash),
            eq(sharedSummaries.language, language),
            eq(sharedSummaries.inputHash, shared.inputHash),
            eq(sharedSummaries.version, SUMMARY_CACHE_VERSION),
          ),
        )
      if (cached) {
        // 모델을 부르지 않았다 — 비용 기록을 남기지 않는다. AI 처리 수는 위에서 센 그대로다.
        await db.drizzle
          .update(contents)
          .set({
            summaryStatus: 'done',
            summary: cached.summary,
            summaryPoints: cached.summaryPoints,
            summaryLanguage: language,
          })
          .where(pending(contentId))
        log('worker: content-summarize reused', { contentId, language })
        return
      }
    }

    let result
    try {
      result =
        videoId === null
          ? await summarizer.summarize({
              title: content.title,
              text: input,
              language,
              withPoints: wantsSummaryPoints(text),
            })
          : await summarizer.summarizeVideo({
              url: youtubeWatchUrlOf(videoId),
              title: content.title,
              description: content.description?.slice(0, VIDEO_DESCRIPTION_MAX_CHARS) ?? null,
              language,
              maxSeconds: VIDEO_SUMMARY_MAX_SECONDS,
              fps: VIDEO_SUMMARY_FPS,
            })
    } catch (error) {
      // 요약을 만들지 못했다 — 한도에서 빼지 않는다.
      await release(content.userId, period)
      if (!(error instanceof SummarizerError)) throw error

      const context = { contentId, reason: error.reason, retryCount: attempt.retryCount }
      // 모델이 영상을 읽지 못했다. 저장은 그대로이고 제목·설명으로 남는다 (SUM-8).
      if (error.kind === 'unreadable') {
        await mark(contentId, 'no_content')
        log('worker: content-summarize unreadable', context)
        return
      }
      if (error.kind === 'transient' && !attempt.isLast) {
        log('worker: content-summarize will retry', context)
        throw error
      }
      await mark(contentId, 'failed')
      log('worker: content-summarize failed', context)
      return
    }

    const summary = result.summary.trim()
    const summaryPoints = normalizeSummaryPoints(result.points)

    await db.transaction(async (tx) => {
      const updated = await tx.drizzle
        .update(contents)
        .set({ summaryStatus: 'done', summary, summaryPoints, summaryLanguage: language })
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

      // 다음 사용자가 쓰게 넣어 둔다. 같은 열쇠의 잡이 동시에 돌았으면 먼저 넣은 것이 남는다.
      if (shared !== null) {
        await tx.drizzle
          .insert(sharedSummaries)
          .values({
            urlHash: shared.urlHash,
            language,
            inputHash: shared.inputHash,
            version: SUMMARY_CACHE_VERSION,
            summary,
            summaryPoints,
            model: result.model,
          })
          .onConflictDoNothing()
      }
    })

    log('worker: content-summarize done', {
      contentId,
      language,
      video: videoId !== null,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      costMicroUsd: result.costMicroUsd,
    })
  }
}
