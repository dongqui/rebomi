import { EVENT_TYPES, entitlementActiveAt, planAt, type SubscriptionStore } from '@rebomi/core'
import { eq, schema, type Db } from '@rebomi/db'
import type { BillingProvider } from './provider.js'

const { events, subscriptions, users } = schema

export type SyncSubscriptionDeps = {
  db: Db
  provider: BillingProvider
  /** 지금 시각. 테스트가 만료를 넘길 수 있게 주입받는다. */
  now?: () => Date
  /** 계측이 실패했을 때만 불린다. */
  log?: (message: string, context?: unknown) => void
}

export type SyncSubscriptionResult =
  /** 그 계정이 없다(그 사이에 삭제됐다). 아무것도 하지 않았다. */
  | { status: 'no_user' }
  /** 더 새로운 상태가 이미 반영돼 있다. 아무것도 하지 않았다. */
  | { status: 'stale' }
  | {
      status: 'synced'
      /** 동기화 뒤에 유료인가. */
      paid: boolean
      /** 이번 동기화로 유료가 됐는가 — 유료가 아니던 계정이 유료가 됐을 때만 true다. */
      started: boolean
      /** 이번 동기화로 유료가 끝났는가. */
      ended: boolean
    }

/**
 * 한 계정의 구독 상태를 결제 서비스에서 다시 읽어 맞춘다 (architecture.md §7 "구독 상태").
 *
 * 결제 직후의 동기화 요청, 웹훅, 워커의 주기 확인이 모두 이것을 부른다 — 무엇이 계기였든
 * 결제 서비스의 **지금** 상태를 읽어 덮어쓰므로, 이벤트가 뒤바뀌어 오거나 두 번 와도 결과가
 * 같다.
 *
 * - 권한이 유효하면(끝나는 시각이 지금보다 뒤) `users.paid_since` 를 채운다. 이미 채워져
 *   있으면 그대로 둔다 — 갱신은 유료가 된 시각을 바꾸지 않는다.
 * - 권한이 끝났거나 사라졌으면 `paid_since` 를 비운다. 콘텐츠와 요약은 건드리지 않는다.
 * - 결제 서비스가 그 계정의 권한을 전혀 모르고 우리도 구독을 기록한 적이 없으면 `paid_since`
 *   를 건드리지 않는다 — 결제가 넣지 않은 유료(운영자가 직접 준 것)는 결제가 거두지 않는다.
 * - 유료가 아니던 계정이 유료가 되면 `subscription_started` 이벤트를 남긴다. 계측이 실패해도
 *   동기화는 성공이다.
 *
 * 결제 서비스를 읽지 못하면 던지고 아무것도 바꾸지 않는다.
 */
export async function syncSubscription(
  deps: SyncSubscriptionDeps,
  userId: string,
): Promise<SyncSubscriptionResult> {
  const { db, provider } = deps
  const snapshot = await provider.getEntitlement(userId)
  const at = (deps.now ?? (() => new Date()))()

  let started: { from: 'trial' | 'read_only'; store: SubscriptionStore; first: boolean } | null =
    null

  const result = await db.transaction<SyncSubscriptionResult>(async (tx) => {
    // 계정 행을 잠근다 — 같은 계정의 동기화 둘이 겹치면 하나씩 한다.
    const [user] = await tx.drizzle
      .select({ trialStartedAt: users.trialStartedAt, paidSince: users.paidSince })
      .from(users)
      .where(eq(users.id, userId))
      .for('update')
    if (!user) return { status: 'no_user' }

    const [current] = await tx.drizzle
      .select({ syncedAt: subscriptions.syncedAt })
      .from(subscriptions)
      .where(eq(subscriptions.userId, userId))
    if (current && current.syncedAt.getTime() > snapshot.asOf.getTime()) return { status: 'stale' }

    const wasPaid = user.paidSince !== null
    const entitlement = snapshot.entitlement

    if (!entitlement) {
      if (!current) return { status: 'synced', paid: wasPaid, started: false, ended: false }
      await tx.drizzle.delete(subscriptions).where(eq(subscriptions.userId, userId))
      if (wasPaid) {
        await tx.drizzle.update(users).set({ paidSince: null }).where(eq(users.id, userId))
      }
      return { status: 'synced', paid: false, started: false, ended: wasPaid }
    }

    const values = {
      store: entitlement.store,
      productId: entitlement.productId,
      expiresAt: entitlement.expiresAt,
      willRenew: entitlement.willRenew,
      billingIssueAt: entitlement.billingIssueAt,
      managementUrl: entitlement.managementUrl,
      syncedAt: snapshot.asOf,
    }
    await tx.drizzle
      .insert(subscriptions)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: subscriptions.userId, set: values })

    const paid = entitlementActiveAt(entitlement.expiresAt, at)
    if (paid && !wasPaid) {
      const before = planAt(user, at)
      await tx.drizzle.update(users).set({ paidSince: at }).where(eq(users.id, userId))
      started = {
        from: before === 'trial' ? 'trial' : 'read_only',
        store: entitlement.store,
        first: !current,
      }
    } else if (!paid && wasPaid) {
      await tx.drizzle.update(users).set({ paidSince: null }).where(eq(users.id, userId))
    }
    return { status: 'synced', paid, started: paid && !wasPaid, ended: !paid && wasPaid }
  })

  // 커밋된 뒤에 남긴다. 계측이 실패해도 요금제는 이미 바뀌었고 그것이 맞다.
  const conversion = started as { from: string; store: string; first: boolean } | null
  if (conversion) {
    try {
      await db.drizzle
        .insert(events)
        .values({ userId, type: EVENT_TYPES.SUBSCRIPTION_STARTED, properties: conversion })
    } catch (error) {
      deps.log?.('billing: event not recorded', {
        type: EVENT_TYPES.SUBSCRIPTION_STARTED,
        error: error instanceof Error ? error.name : 'unknown',
      })
    }
  }

  return result
}
