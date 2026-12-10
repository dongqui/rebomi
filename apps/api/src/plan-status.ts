import type { PlanStatus } from '@rebomi/api-contract'
import {
  AI_LIMITS,
  aiUsagePeriod,
  entitlementActiveAt,
  nextAiLimitResetAt,
  planAt,
  trialDaysLeft,
  trialEndsAt,
} from '@rebomi/core'
import { and, eq, schema, type Db } from '@rebomi/db'

/**
 * 한 계정의 요금제, 체험의 남은 날, AI 처리 수와 한도, 구독 (billing.md §6). 계정이 없으면 null.
 *
 * 요금제는 저장된 사실(체험 시작, 유료가 된 시각)과 지금 시각으로 정한다 — 체험이 끝났다고
 * 행을 고치는 잡이 없다. 체험도 유료도 아니면 읽기 전용이다. AI 처리 수는 지금의 집계 기간
 * 것만 본다: 체험은 기간 전체, 유료는 이번 달(UTC). 달이 바뀌면 기간이 바뀌어 0부터 센다.
 * 체험은 한도가 없어 `limit` 이 null이다 — 수는 그대로 센다.
 *
 * 구독은 요금제와 다른 축이다. 결제 서비스에서 마지막으로 읽은 모습을 그대로 싣고, 유료인지는
 * 여기서 다시 판단하지 않는다 — `users.paid_since` 를 맞추는 것은 구독 동기화가 한다.
 */
export async function readPlanStatus(db: Db, userId: string, at: Date): Promise<PlanStatus | null> {
  const [row] = await db.drizzle.select().from(schema.users).where(eq(schema.users.id, userId))
  if (!row) return null

  const plan = planAt(row, at)
  const period = aiUsagePeriod(plan, at)
  let used = 0
  if (period) {
    const [usage] = await db.drizzle
      .select({ count: schema.aiUsage.count })
      .from(schema.aiUsage)
      .where(and(eq(schema.aiUsage.userId, userId), eq(schema.aiUsage.period, period)))
    used = usage?.count ?? 0
  }

  const [subscription] = await db.drizzle
    .select()
    .from(schema.subscriptions)
    .where(eq(schema.subscriptions.userId, userId))

  return {
    plan,
    trial:
      plan === 'trial'
        ? {
            endsAt: trialEndsAt(row.trialStartedAt).toISOString(),
            daysLeft: trialDaysLeft(row.trialStartedAt, at),
          }
        : null,
    ai:
      plan === 'read_only'
        ? null
        : {
            used,
            limit: AI_LIMITS[plan],
            resetsAt: plan === 'paid' ? nextAiLimitResetAt(at).toISOString() : null,
          },
    subscription: subscription
      ? {
          store: subscription.store,
          status: entitlementActiveAt(subscription.expiresAt, at) ? 'active' : 'expired',
          expiresAt: subscription.expiresAt?.toISOString() ?? null,
          willRenew: subscription.willRenew,
          billingIssue: subscription.billingIssueAt !== null,
          managementUrl: subscription.managementUrl,
        }
      : null,
  }
}
