import { AI_LIMITS, aiUsagePeriod, planAt } from '@rebomi/core'
import { and, desc, eq, inArray, ne, notInArray, or, schema, type Db } from '@rebomi/db'

const { aiUsage, contents, users } = schema

/** AI 처리를 기다리는 상태. */
const WAITING = ['plan_required', 'limit_waiting'] as const

/** 가져온 콘텐츠의 출처 값. 워커의 `isImported` 와 같은 기준이다. */
const IMPORTED = 'import'

/** 한 번의 실행에서 한 사용자의 콘텐츠를 요약 큐(임베딩 큐)로 보내는 최대 수. 나머지는 다음 실행에서 본다. */
const MAX_PER_USER_PER_RUN = 500

export type AiBacklogDeps = {
  db: Db
  /** 요약 잡을 넣는다. */
  enqueueSummary: (contentId: string) => Promise<void>
  /** 임베딩 잡을 넣는다. 없으면 임베딩 대기는 보지 않는다 — 요약만 보는 테스트를 위한 것이다. */
  enqueueEmbedding?: (contentId: string) => Promise<void>
  /** 지금 시각. 테스트가 달의 경계를 넘길 수 있게 주입받는다. */
  now?: () => Date
  /** 유료의 AI 처리 한도. 기본은 `AI_LIMITS`. 체험은 한도가 없다. */
  limits?: { paid: number }
  log: (message: string, context?: unknown) => void
  /** 이 사용자들만 본다. 생략하면 기다리는 콘텐츠가 있는 모든 사용자다. 테스트를 위한 것이다. */
  userIds?: readonly string[]
}

export type AiBacklogResult = {
  /** 이번 실행에서 요약 큐로 보낸 콘텐츠 수. */
  requeued: number
  /** 이번 실행에서 임베딩 큐로 보낸 콘텐츠 수. */
  embeddingsRequeued: number
}

export type AiBacklogHandler = () => Promise<AiBacklogResult>

/**
 * AI 처리를 기다리는 콘텐츠를 다시 본다 (billing.md §5).
 *
 * 주기적으로(1시간마다) 불린다. 보관함에 있고 "유료 기능"·"한도 초과로 대기"인 콘텐츠를 가진
 * 사용자마다 지금의 요금제와 남은 한도를 보고:
 *
 * - **한도가 남았다** (유료의 달이 바뀌었다, 읽기 전용에서 유료가 됐다): 최근에 저장한 것부터
 *   남은 한도만큼 "생성 중"으로 되돌리고 요약 큐에 넣는다. 체험은 한도가 없어 늘 남았다.
 * - **읽기 전용이다**: "한도 초과로 대기"를 "유료 기능"으로 바꾼다 — 기다려도 돌아올 한도가
 *   없다.
 * - **한도를 다 썼다** (유료): "유료 기능"을 "한도 초과로 대기"로 바꾼다.
 *
 * **임베딩 대기 (`embedding_status = 'waiting'`)** 도 여기서 다시 본다. 읽기 전용 계정, 한도 초과,
 * 휴지통, 링크 소멸, 본문이 나중에 채워짐, 임베딩이 생기기 전에 저장됨 — 어느 이유로든 큐에
 * 잡이 없는 콘텐츠다. 읽기 전용이 아니고, 보관함에 있고, 링크가 살아 있는 것을 최근에 저장한
 * 것부터 임베딩 큐로 보낸다. 임베딩은 AI 처리 수를 올리지 않으므로 남은 한도만큼만 고르지는
 * 않는다. 다만 요약이 아직 요금제·한도로 기다리는 콘텐츠는 함께 기다리고, 한도가 찼으면 요약이
 * 이미 만들어진 콘텐츠만 보낸다(임베딩 잡의 규칙과 같다).
 *
 * **가져온 콘텐츠 (billing.md BILL-6):** 유료의 월 한도에 세지 않으므로 남은 한도와 무관하게
 * 다시 연다. 읽기 전용이 아닌 사용자의 가져온 콘텐츠는 한도가 0이어도 요약·임베딩 큐로 가고,
 * 남은 한도를 줄이지도 않는다. "유료 기능"을 "한도 초과로 대기"로 바꾸는 것도 가져온 콘텐츠는
 * 빼고 한다 — 한도를 기다리는 것이 아니다.
 *
 * 한도의 집행은 요약 잡이 한다. 여기서 보낸 수가 남은 한도보다 많아져도(그 사이 다른 저장이
 * 한도를 썼다) 요약 잡이 넘는 것을 다시 기다리게 한다. 휴지통의 콘텐츠는 보내지 않는다.
 * 한 사용자에서 실패해도 다른 사용자는 계속한다.
 */
export function createAiBacklogHandler(deps: AiBacklogDeps): AiBacklogHandler {
  const { db, enqueueSummary, enqueueEmbedding, log } = deps
  const now = deps.now ?? (() => new Date())
  const limits = deps.limits ?? AI_LIMITS

  const waitingOf = (userId: string) =>
    and(
      eq(contents.userId, userId),
      eq(contents.archiveState, 'saved'),
      inArray(contents.summaryStatus, WAITING),
    )

  /** 읽기 전용이 됐다: 기다려도 돌아올 한도가 없다. 가져온 것도 직접 저장한 것도 같다. */
  const relabelPlanRequired = (userId: string) =>
    db.drizzle
      .update(contents)
      .set({ summaryStatus: 'plan_required' })
      .where(and(eq(contents.userId, userId), eq(contents.summaryStatus, 'limit_waiting')))

  /** 한도를 기다린다. 가져온 콘텐츠는 한도에 세지 않으므로 이 안내를 받지 않는다. */
  const relabelLimitWaiting = (userId: string) =>
    db.drizzle
      .update(contents)
      .set({ summaryStatus: 'limit_waiting' })
      .where(
        and(
          eq(contents.userId, userId),
          eq(contents.summaryStatus, 'plan_required'),
          ne(contents.source, IMPORTED),
        ),
      )

  /**
   * 임베딩을 기다리는 콘텐츠를 임베딩 큐로 보낸다. 읽기 전용이 아닌 사용자에게만 부른다.
   * `hasRoom` 은 AI 한도가 남았는가다.
   */
  async function requeueEmbeddingsFor(userId: string, hasRoom: boolean): Promise<number> {
    if (!enqueueEmbedding) return 0

    const picked = await db.drizzle
      .select({ id: contents.id })
      .from(contents)
      .where(
        and(
          eq(contents.userId, userId),
          eq(contents.archiveState, 'saved'),
          eq(contents.linkState, 'ok'),
          eq(contents.embeddingStatus, 'waiting'),
          hasRoom
            ? notInArray(contents.summaryStatus, [...WAITING])
            : or(
                eq(contents.summaryStatus, 'done'),
                // 가져온 콘텐츠는 한도를 보지 않는다 (BILL-6).
                and(
                  eq(contents.source, IMPORTED),
                  notInArray(contents.summaryStatus, [...WAITING]),
                ),
              ),
        ),
      )
      .orderBy(desc(contents.savedAt), desc(contents.id))
      .limit(MAX_PER_USER_PER_RUN)
    if (picked.length === 0) return 0

    const reopened = await db.drizzle
      .update(contents)
      .set({ embeddingStatus: 'pending' })
      .where(
        and(
          inArray(
            contents.id,
            picked.map((row) => row.id),
          ),
          eq(contents.embeddingStatus, 'waiting'),
        ),
      )
      .returning({ id: contents.id })

    // 고른 순서(최근에 저장한 것부터)대로 큐에 넣는다 — `returning` 의 순서는 정해져 있지 않다.
    const opened = new Set(reopened.map((row) => row.id))
    for (const row of picked) if (opened.has(row.id)) await enqueueEmbedding(row.id)
    return reopened.length
  }

  async function requeueFor(
    user: { id: string; trialStartedAt: Date; paidSince: Date | null },
    at: Date,
  ): Promise<AiBacklogResult> {
    const plan = planAt(user, at)
    const period = aiUsagePeriod(plan, at)
    if (plan === 'read_only' || period === null) {
      await relabelPlanRequired(user.id)
      return { requeued: 0, embeddingsRequeued: 0 }
    }

    const [usage] = await db.drizzle
      .select({ count: aiUsage.count })
      .from(aiUsage)
      .where(and(eq(aiUsage.userId, user.id), eq(aiUsage.period, period)))
    // 체험은 한도가 없다 (BILL-3) — 기다리는 것이 있으면(예전의 체험 한도로 밀린 것) 모두 보낸다.
    const remaining = plan === 'paid' ? limits.paid - (usage?.count ?? 0) : Number.POSITIVE_INFINITY

    // 가져온 콘텐츠는 남은 한도와 무관하게 먼저 연다 — 한도를 쓰지 않는다.
    const requeued =
      (await reopenSummaries(user.id, true, MAX_PER_USER_PER_RUN)) +
      (await requeueSummariesFor(user, remaining))
    // 요약을 다시 열고 난 뒤에 본다 — 방금 `pending` 이 된 콘텐츠의 임베딩도 함께 보낸다.
    const embeddingsRequeued = await requeueEmbeddingsFor(user.id, remaining > 0)
    return { requeued, embeddingsRequeued }
  }

  /**
   * 요약을 기다리는 콘텐츠를 최근에 저장한 것부터 (billing.md §5) `limit` 개까지 "생성 중"으로
   * 되돌려 요약 큐에 넣는다. `imported` 로 가져온 것과 직접 저장한 것을 가른다.
   */
  async function reopenSummaries(
    userId: string,
    imported: boolean,
    limit: number,
  ): Promise<number> {
    const picked = await db.drizzle
      .select({ id: contents.id })
      .from(contents)
      .where(
        and(
          waitingOf(userId),
          imported ? eq(contents.source, IMPORTED) : ne(contents.source, IMPORTED),
        ),
      )
      .orderBy(desc(contents.savedAt), desc(contents.id))
      .limit(limit)
    if (picked.length === 0) return 0

    const reopened = await db.drizzle
      .update(contents)
      .set({ summaryStatus: 'pending' })
      .where(
        and(
          inArray(
            contents.id,
            picked.map((row) => row.id),
          ),
          inArray(contents.summaryStatus, WAITING),
        ),
      )
      .returning({ id: contents.id })

    // 고른 순서(최근에 저장한 것부터)대로 큐에 넣는다 — `returning` 의 순서는 정해져 있지 않다.
    const opened = new Set(reopened.map((row) => row.id))
    for (const row of picked) if (opened.has(row.id)) await enqueueSummary(row.id)
    return reopened.length
  }

  /**
   * 직접 저장한 콘텐츠 가운데 요약을 기다리는 것을 남은 한도만큼 요약 큐로 보낸다. 읽기 전용이
   * 아닌 사용자에게만 부른다.
   */
  async function requeueSummariesFor(user: { id: string }, remaining: number): Promise<number> {
    if (remaining <= 0) {
      await relabelLimitWaiting(user.id)
      return 0
    }

    const reopened = await reopenSummaries(
      user.id,
      false,
      Math.min(remaining, MAX_PER_USER_PER_RUN),
    )

    // 한도보다 많이 기다리고 있으면 나머지는 이제 "한도 초과로 대기"다.
    await relabelLimitWaiting(user.id)
    return reopened
  }

  return async () => {
    const at = now()

    const waitingUsers = await db.drizzle
      .selectDistinct({
        id: users.id,
        trialStartedAt: users.trialStartedAt,
        paidSince: users.paidSince,
      })
      .from(users)
      .innerJoin(contents, eq(contents.userId, users.id))
      .where(
        and(
          eq(contents.archiveState, 'saved'),
          or(
            inArray(contents.summaryStatus, WAITING),
            enqueueEmbedding
              ? and(eq(contents.embeddingStatus, 'waiting'), eq(contents.linkState, 'ok'))
              : undefined,
          ),
          deps.userIds ? inArray(users.id, [...deps.userIds]) : undefined,
        ),
      )

    let requeued = 0
    let embeddingsRequeued = 0
    for (const user of waitingUsers) {
      try {
        const result = await requeueFor(user, at)
        requeued += result.requeued
        embeddingsRequeued += result.embeddingsRequeued
      } catch (error) {
        log('worker: ai-backlog user failed', {
          userId: user.id,
          error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        })
      }
    }

    log('worker: ai-backlog done', { users: waitingUsers.length, requeued, embeddingsRequeued })
    return { requeued, embeddingsRequeued }
  }
}
