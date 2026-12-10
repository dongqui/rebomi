import { syncSubscription, type BillingProvider } from '@rebomi/billing'
import { BILLING_WEBHOOK_EVENT_RETENTION_DAYS } from '@rebomi/core'
import { and, asc, eq, inArray, isNotNull, lt, lte, schema, type Db } from '@rebomi/db'

const { billingWebhookEvents, subscriptions, users } = schema

/** 한 번의 실행에서 다시 읽는 구독의 최대 수. 나머지는 다음 실행에서 본다. */
const MAX_PER_RUN = 200

const DAY_MS = 24 * 60 * 60 * 1000

export type BillingReconcileDeps = {
  db: Db
  provider: BillingProvider
  /** 지금 시각. 테스트가 만료를 넘길 수 있게 주입받는다. */
  now?: () => Date
  log: (message: string, context?: unknown) => void
  /** 이 사용자들만 본다. 생략하면 모든 사용자다. 테스트를 위한 것이다. */
  userIds?: readonly string[]
}

export type BillingReconcileResult = {
  /** 이번 실행에서 다시 읽은 구독 수. */
  checked: number
  /** 그 가운데 유료가 끝난 계정 수. */
  ended: number
  /** 결제 서비스를 읽지 못해 다음 실행으로 미룬 수. */
  failed: number
}

export type BillingReconcileHandler = () => Promise<BillingReconcileResult>

/**
 * 끝날 시각이 지났는데 아직 유료로 남은 구독을 결제 서비스에서 다시 읽는다 (billing.md BILL-4,
 * architecture.md §7 "구독 상태").
 *
 * 1시간마다 불린다. 구독이 끝나면 보통 웹훅이 알리지만, 웹훅은 놓칠 수 있다(서버가 내려가
 * 있었다, 재시도를 다 썼다). 이 실행이 있어 웹훅이 오지 않아도 구독이 끝난 계정은 읽기 전용이 된다.
 *
 * 끝날 시각이 지났다고 바로 읽기 전용으로 바꾸지 않는다 — 갱신됐을 수 있다. 결제 서비스의 지금 상태를
 * 읽어 그대로 맞춘다(`syncSubscription`): 갱신됐으면 새 만료 시각이 적히고 유료가 이어진다.
 *
 * 결제 서비스를 읽지 못한 계정은 유료로 둔 채 다음 실행에서 다시 본다. 한 계정에서 실패해도
 * 다른 계정은 계속한다. 처리한 웹훅의 기록 가운데 90일이 지난 것도 여기서 지운다.
 *
 * 로그에는 수만 남긴다.
 */
export function createBillingReconcileHandler(deps: BillingReconcileDeps): BillingReconcileHandler {
  const { db, provider, log } = deps
  const now = deps.now ?? (() => new Date())

  return async () => {
    const at = now()

    const due = await db.drizzle
      .select({ userId: subscriptions.userId })
      .from(subscriptions)
      .innerJoin(users, eq(users.id, subscriptions.userId))
      .where(
        and(
          isNotNull(users.paidSince),
          lte(subscriptions.expiresAt, at),
          deps.userIds ? inArray(subscriptions.userId, [...deps.userIds]) : undefined,
        ),
      )
      .orderBy(asc(subscriptions.expiresAt))
      .limit(MAX_PER_RUN)

    let ended = 0
    let failed = 0
    for (const { userId } of due) {
      try {
        const result = await syncSubscription({ db, provider, now, log }, userId)
        if (result.status === 'synced' && result.ended) ended += 1
      } catch (error) {
        failed += 1
        log('worker: billing-reconcile could not read a subscription', {
          error: error instanceof Error ? `${error.name}: ${error.message}` : 'unknown',
        })
      }
    }

    // 테스트가 사용자를 좁혔으면 다른 테스트의 기록을 건드리지 않는다.
    if (!deps.userIds) {
      const cutoff = new Date(at.getTime() - BILLING_WEBHOOK_EVENT_RETENTION_DAYS * DAY_MS)
      await db.drizzle
        .delete(billingWebhookEvents)
        .where(lt(billingWebhookEvents.processedAt, cutoff))
    }

    const result = { checked: due.length, ended, failed }
    log('worker: billing-reconcile done', result)
    return result
  }
}
