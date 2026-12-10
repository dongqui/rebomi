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
  type Locale,
} from '@rebomi/core'
import { and, eq, gt, lt, schema, sql, type Db, type DbTransaction } from '@rebomi/db'
import { enqueueBatchItem, isImported, summaryBatchRequestOf } from '../batch/requests.js'
import { sharedCacheKeyOf, type SharedCacheKey } from '../shared-cache.js'
import { SummarizerError, type SummarizeResult, type Summarizer } from '../summarizer/types.js'
import type { Attempt } from './content-process.js'

const { aiUsage, contents, contentBodies, llmCalls, sharedSummaries, users } = schema

/** 영상 요약에 참고로 넘기는 설명의 상한(글자 수). 설명란은 링크와 홍보 문구로 길어지곤 한다. */
const VIDEO_DESCRIPTION_MAX_CHARS = 1_000

/** 풀이나 열린 트랜잭션. 아래의 단계들은 어느 쪽에서도 돈다. */
type Executor = Pick<Db | DbTransaction, 'drizzle'>

/** 요약을 기다리는 행만 고친다. 늦게 온 결과가 끝난 요약을 덮어쓰지 않게 한다. */
const pendingSummary = (contentId: string) =>
  and(eq(contents.id, contentId), eq(contents.summaryStatus, 'pending'))

/** 요약 상태를 `pending` 에서 옮긴다. 이미 `pending` 이 아니면 아무 일도 없다. */
export const markSummary = (
  db: Executor,
  contentId: string,
  summaryStatus: 'no_content' | 'failed' | 'plan_required' | 'limit_waiting',
) => db.drizzle.update(contents).set({ summaryStatus }).where(pendingSummary(contentId))

/** 요약할 준비가 된 콘텐츠. 모델에 넣을 것과 결과를 쓸 때 필요한 것이 모두 있다. */
export type SummaryTarget = {
  userId: string
  /** 가져온 콘텐츠인가 (`isImported`). */
  imported: boolean
  title: string | null
  description: string | null
  /** YouTube 영상이면 그 ID, 아니면 null. */
  videoId: string | null
  /** 본문 전체. 핵심 포인트를 만들지는 잘리기 전의 길이로 본다. */
  text: string
  /** 상한에 맞춰 자른 글. */
  input: string
  /** 요약을 쓸 언어 — 사용자의 화면 언어다. */
  language: Locale
  withPoints: boolean
  /** 사용자 간 재사용의 열쇠. 대상이 아니면 null — 읽지도 넣지도 않는다. */
  shared: SharedCacheKey | null
  trialStartedAt: Date
  paidSince: Date | null
}

export type SummaryPrep =
  /** 콘텐츠가 없거나 요약을 기다리지 않는다. 할 일이 없다. */
  | { state: 'gone'; found: boolean }
  /** 요약하지 않는 콘텐츠다. `summary_status` 를 `no_content` 로 둔다. */
  | { state: 'gated'; reason: 'dead_link' | 'no_text' }
  | { state: 'ready'; target: SummaryTarget }

/**
 * 요약의 첫 단계: 콘텐츠를 읽고 요약할 것인지 가린다. 아무것도 쓰지 않는다 — 바로 처리하는
 * 요약 잡과, 배치를 보내기 직전·결과를 반영하기 직전의 `ai-batch` 잡이 함께 쓴다.
 * 요금제와 한도는 여기서 보지 않는다(요약 잡이 대기열에 넣을 때만 본다).
 */
export async function prepareSummary(db: Executor, contentId: string): Promise<SummaryPrep> {
  const [content] = await db.drizzle
    .select({
      userId: contents.userId,
      url: contents.url,
      title: contents.title,
      description: contents.description,
      source: contents.source,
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
    return { state: 'gone', found: Boolean(content) }
  }

  // 링크 소멸 콘텐츠는 요약하지 않는다 (SUM-6).
  if (content.linkState === 'dead') return { state: 'gated', reason: 'dead_link' }

  const videoId = youtubeVideoIdOf(content.url)
  const text = content.text ?? ''
  const input = summaryInputOf(text)
  if (videoId === null && input === '') return { state: 'gated', reason: 'no_text' }

  return {
    state: 'ready',
    target: {
      userId: content.userId,
      imported: isImported(content),
      title: content.title,
      description: content.description,
      videoId,
      text,
      input,
      language: content.locale ?? DEFAULT_LOCALE,
      withPoints: wantsSummaryPoints(text),
      // 사용자 간 재사용. 서버가 직접 가져온 본문이 아니면 열쇠가 없다 — 읽지도 넣지도 않는다.
      // YouTube 영상은 본문이 아니라 영상에서 요약하므로 대상이 아니다.
      shared:
        videoId === null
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

export type SharedSummary = { summary: string; summaryPoints: string[] }

/** 같은 주소·같은 언어·같은 제목과 본문으로 만들어 둔 요약을 찾는다. 대상이 아니거나 없으면 null. */
export async function findSharedSummary(
  db: Executor,
  target: Pick<SummaryTarget, 'shared' | 'language'>,
): Promise<SharedSummary | null> {
  if (target.shared === null) return null
  const [cached] = await db.drizzle
    .select({ summary: sharedSummaries.summary, summaryPoints: sharedSummaries.summaryPoints })
    .from(sharedSummaries)
    .where(
      and(
        eq(sharedSummaries.urlHash, target.shared.urlHash),
        eq(sharedSummaries.language, target.language),
        eq(sharedSummaries.inputHash, target.shared.inputHash),
        eq(sharedSummaries.version, SUMMARY_CACHE_VERSION),
      ),
    )
  return cached ?? null
}

/** 재사용할 요약을 콘텐츠에 쓴다. 모델을 부르지 않았으니 비용 기록(`llm_calls`)은 없다. */
export async function applySharedSummary(
  db: Executor,
  contentId: string,
  target: Pick<SummaryTarget, 'language'>,
  cached: SharedSummary,
): Promise<void> {
  await db.drizzle
    .update(contents)
    .set({
      summaryStatus: 'done',
      summary: cached.summary,
      summaryPoints: cached.summaryPoints,
      summaryLanguage: target.language,
    })
    .where(pendingSummary(contentId))
}

/**
 * 모델이 만든 요약을 반영한다: 콘텐츠, 비용 기록, 재사용 테이블. 바로 처리한 결과와 배치로
 * 온 결과가 이 함수 하나로 쓰인다 — 두 길의 콘텐츠가 같은 모양이 된다. 다른 것은 비용 기록의
 * `batch` 뿐이다. 하나의 트랜잭션 안에서 불러야 한다.
 *
 * 콘텐츠가 더는 요약을 기다리지 않으면(지워짐, 이미 끝남) 콘텐츠는 건드리지 않고 false를 준다.
 * 호출은 일어났으므로 비용은 그래도 남긴다.
 */
export async function applySummaryResult(
  tx: Executor,
  contentId: string,
  target: Pick<SummaryTarget, 'userId' | 'language' | 'shared'>,
  result: SummarizeResult,
  options: { batch: boolean },
): Promise<boolean> {
  const summary = result.summary.trim()
  const summaryPoints = normalizeSummaryPoints(result.points)

  const updated = await tx.drizzle
    .update(contents)
    .set({ summaryStatus: 'done', summary, summaryPoints, summaryLanguage: target.language })
    .where(pendingSummary(contentId))
    .returning({ id: contents.id })

  // 호출은 일어났다 — 그 사이 콘텐츠가 지워졌어도 비용은 남긴다.
  await tx.drizzle.insert(llmCalls).values({
    userId: target.userId,
    contentId: updated.length > 0 ? contentId : null,
    purpose: 'summary',
    model: result.model,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    costMicroUsd: result.costMicroUsd,
    batch: options.batch,
  })

  // 다음 사용자가 쓰게 넣어 둔다. 같은 열쇠의 잡이 동시에 돌았으면 먼저 넣은 것이 남는다.
  if (target.shared !== null) {
    await tx.drizzle
      .insert(sharedSummaries)
      .values({
        urlHash: target.shared.urlHash,
        language: target.language,
        inputHash: target.shared.inputHash,
        version: SUMMARY_CACHE_VERSION,
        summary,
        summaryPoints,
        model: result.model,
      })
      .onConflictDoNothing()
  }
  return updated.length > 0
}

export type ContentSummarizeDeps = {
  db: Db
  summarizer: Summarizer
  /**
   * 가져온 콘텐츠를 배치 대기열에 넣는가 (billing.md BILL-6). 설정(`AI_BATCH_IMPORTS`)이 켜져
   * 있고 배치를 보낼 수 있을 때만 true다. 기본은 false — 가져온 콘텐츠도 바로 처리한다.
   */
  batchImports?: boolean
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
 * | 유료인데 한도를 다 씀 (직접 저장한 콘텐츠만) | 없음 | limit_waiting |
 * | 같은 주소·언어·본문의 요약이 이미 있음 (서버가 가져온 본문만) | 없음 | done |
 * | 가져온 콘텐츠이고 배치가 켜져 있음 (YouTube 영상이 아님) | 없음 — 배치 대기열에 넣는다 | pending 그대로 |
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
 *
 * **가져온 콘텐츠 (billing.md BILL-6):** 북마크 가져오기로 들어온 콘텐츠(`isImported`)는 AI 처리
 * 수를 올리지 않고 유료의 한도도 보지 않는다 — 체험이든 유료든, 배치로 가든 바로 처리하든
 * 같다. 읽기 전용 계정은 가져온 것도 하지 않는다. `batchImports` 가 켜져 있으면 모델을 부르지
 * 않고 배치 대기열(`ai_batch_items`)에 넣고 끝낸다 — 요약 상태는 `pending`("생성 중") 그대로이고,
 * `ai-batch` 잡이 묶어 보내고 결과를 같은 단계(`applySummaryResult`)로 반영한다. 재사용할 요약이
 * 있으면 대기열에 넣지 않고 바로 쓴다. YouTube 영상은 배치로 보내지 않는다(배치에서 영상
 * 주소를 읽는지 확인되지 않았다). 페이로드에 `immediate` 가 있으면(배치에서 두 번 실패했거나
 * 배치가 꺼졌다) 가져온 콘텐츠도 바로 부른다.
 */
export function createContentSummarizeHandler(deps: ContentSummarizeDeps): ContentSummarizeHandler {
  const { db, summarizer, log } = deps
  const now = deps.now ?? (() => new Date())
  const limits = deps.limits ?? AI_LIMITS
  const batchImports = deps.batchImports ?? false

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
      if (attempt.isLast) await markSummary(db, payload.contentId, 'failed').catch(() => {})
      throw error
    }
  }

  async function run(payload: ContentSummarizePayload, attempt: Attempt): Promise<void> {
    const { contentId } = payload

    const prep = await prepareSummary(db, contentId)
    if (prep.state === 'gone') {
      log('worker: content-summarize skipped', { contentId, found: prep.found })
      return
    }
    if (prep.state === 'gated') {
      await markSummary(db, contentId, 'no_content')
      log('worker: content-summarize skipped', { contentId, reason: prep.reason })
      return
    }
    const { target } = prep
    const { videoId, language } = target

    // 요금제 집행. 요약할 것이 없거나 링크가 죽은 콘텐츠는 위에서 이미 걸러져 한도를 쓰지 않는다.
    const at = now()
    const plan = planAt(target, at)
    const period = aiUsagePeriod(plan, at)
    if (plan === 'read_only' || period === null) {
      await markSummary(db, contentId, 'plan_required')
      log('worker: content-summarize skipped', { contentId, reason: 'plan_required' })
      return
    }
    // 가져온 콘텐츠는 세지 않고 한도도 보지 않는다 (BILL-6). 직접 저장한 것은 센다:
    // 체험은 한도가 없고 (BILL-3) 유료만 월 한도까지다.
    const counted = !target.imported
    if (counted && !(await reserve(target.userId, period, plan === 'paid' ? limits.paid : null))) {
      await markSummary(db, contentId, 'limit_waiting')
      log('worker: content-summarize skipped', { contentId, reason: 'limit_reached', plan })
      return
    }

    const cached = await findSharedSummary(db, target)
    if (cached) {
      // 모델을 부르지 않았다 — 비용 기록을 남기지 않는다. AI 처리 수는 위에서 센 그대로다.
      await applySharedSummary(db, contentId, target, cached)
      log('worker: content-summarize reused', { contentId, language })
      return
    }

    // 가져온 콘텐츠는 배치로 보낸다. 상태는 `pending` 그대로 두고 `ai-batch` 잡에 넘긴다.
    if (target.imported && batchImports && videoId === null && !payload.immediate) {
      const request = summaryBatchRequestOf(target)
      await enqueueBatchItem(db, {
        kind: 'summary',
        contentId,
        userId: target.userId,
        requestCount: 1,
        language,
        withPoints: target.withPoints,
        inputHash: request.inputHash,
        estimatedTokens: request.estimatedTokens,
        createdAt: at,
      })
      log('worker: content-summarize batched', { contentId, language })
      return
    }

    let result
    try {
      result =
        videoId === null
          ? await summarizer.summarize({
              title: target.title,
              text: target.input,
              language,
              withPoints: target.withPoints,
            })
          : await summarizer.summarizeVideo({
              url: youtubeWatchUrlOf(videoId),
              title: target.title,
              description: target.description?.slice(0, VIDEO_DESCRIPTION_MAX_CHARS) ?? null,
              language,
              maxSeconds: VIDEO_SUMMARY_MAX_SECONDS,
              fps: VIDEO_SUMMARY_FPS,
            })
    } catch (error) {
      // 요약을 만들지 못했다 — 한도에서 빼지 않는다.
      if (counted) await release(target.userId, period)
      if (!(error instanceof SummarizerError)) throw error

      const context = { contentId, reason: error.reason, retryCount: attempt.retryCount }
      // 모델이 영상을 읽지 못했다. 저장은 그대로이고 제목·설명으로 남는다 (SUM-8).
      if (error.kind === 'unreadable') {
        await markSummary(db, contentId, 'no_content')
        log('worker: content-summarize unreadable', context)
        return
      }
      if (error.kind === 'transient' && !attempt.isLast) {
        log('worker: content-summarize will retry', context)
        throw error
      }
      await markSummary(db, contentId, 'failed')
      log('worker: content-summarize failed', context)
      return
    }

    await db.transaction((tx) =>
      applySummaryResult(tx, contentId, target, result, { batch: false }),
    )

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
