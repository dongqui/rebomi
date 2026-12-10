import type { ApiClient } from '@rebomi/api-client'
import type { PlanName, PlanStatus, Subscription, SubscriptionStore } from '@rebomi/api-contract'
import type { Strings } from '../strings'
import type { PlanNotice } from './plan-store'

/**
 * 요금제 화면과 마이페이지의 구독 카드에 보일 말 (billing.md §6). 서버가 준 것(`GET /me/plan`)을
 * 문구로 옮길 뿐이다 — 요금제나 한도를 여기서 정하지 않는다.
 */

const group = (count: number) => String(count).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** 해지를 예약했고 끝나는 날이 정해져 있다. */
function endingOn(status: PlanStatus): Date | null {
  const subscription = status.subscription
  if (status.plan !== 'paid' || subscription === null) return null
  if (subscription.willRenew || subscription.expiresAt === null) return null
  return new Date(subscription.expiresAt)
}

/** 요금제 이름 옆의 짧은 말: 체험의 남은 날, 유료의 다음 갱신일이나 끝나는 날. 없으면 null. */
export function planSide(status: PlanStatus, strings: Strings): string | null {
  const t = strings.plan
  if (status.plan === 'trial') {
    return status.trial === null ? null : t.daysLeft(status.trial.daysLeft)
  }
  const expiresAt = status.subscription?.expiresAt ?? null
  if (status.plan !== 'paid' || status.subscription === null || expiresAt === null) return null
  const day = t.monthDay(new Date(expiresAt))
  return status.subscription.willRenew ? t.renews(day) : t.ends(day)
}

export type Usage = {
  /** "이번 달 AI 요약" / "체험 기간 AI 요약". */
  label: string
  /** "1,240 / 3,000". */
  text: string
  /** 막대의 길이, 0~100. */
  percent: number
  /** 한도를 다 썼다. */
  over: boolean
}

/** AI 처리 수와 한도. 무료는 한도가 없어 null이다. */
export function usageOf(status: PlanStatus, strings: Strings): Usage | null {
  const ai = status.ai
  // 한도가 없으면(체험, `limit` 이 null) 처리 수를 보이지 않는다. 화면은 #223에서 고친다.
  if (ai === null || ai.limit === null) return null
  const { limit } = ai
  return {
    label: status.plan === 'trial' ? strings.plan.usageTrial : strings.plan.usage,
    text: `${group(ai.used)} / ${group(limit)}`,
    percent: Math.min(100, Math.round((ai.used / limit) * 100)),
    over: ai.used >= limit,
  }
}

/** 한도를 다 썼을 때의 안내. 다 쓰지 않았으면 null. */
export function overText(status: PlanStatus, strings: Strings): string | null {
  if (!usageOf(status, strings)?.over) return null
  return status.plan === 'trial' ? strings.plan.overTrial : strings.plan.over
}

/** 해지를 예약했을 때의 안내. 아니면 null. */
export function endingText(status: PlanStatus, strings: Strings): string | null {
  const day = endingOn(status)
  return day === null ? null : strings.plan.ending(strings.plan.monthDay(day))
}

/** 스토어의 구독 관리 화면. 서버가 관리 주소를 주지 않았을 때 쓴다. */
const STORE_SUBSCRIPTIONS: Partial<Record<SubscriptionStore, string>> = {
  app_store: 'https://apps.apple.com/account/subscriptions',
  play_store: 'https://play.google.com/store/account/subscriptions',
}

/** 그 스토어의 구독을 관리할 수 있는 기기 (`Platform.OS`). */
const STORE_PLATFORM: Partial<Record<SubscriptionStore, string>> = {
  app_store: 'ios',
  play_store: 'android',
}

/**
 * 구독을 어디서 관리하는가 (architecture §7 "구독 상태" — 구독은 결제한 곳에서만 관리한다).
 *
 * - `open`: 이 기기의 스토어에서 결제한 구독이다. 스토어의 구독 관리 화면을 연다.
 * - `elsewhere`: 웹(Paddle)이나 다른 스토어에서 결제했다. 앱에서는 해지할 수 없어 어디서 하는지만
 *   알린다 — 링크는 두지 않는다 (앱 안에서 스토어 밖의 결제 화면으로 보내지 않는다).
 */
export type ManageTarget = { kind: 'open'; url: string } | { kind: 'elsewhere'; text: string }

export function manageTarget(
  subscription: Subscription,
  platform: string,
  strings: Strings,
): ManageTarget {
  const { store, managementUrl } = subscription
  if (STORE_PLATFORM[store] !== platform) {
    return { kind: 'elsewhere', text: strings.plan.manageElsewhere[store] }
  }
  const fallback = STORE_SUBSCRIPTIONS[store] as string
  return {
    kind: 'open',
    url: managementUrl !== null && managementUrl.startsWith('https://') ? managementUrl : fallback,
  }
}

/** 유료일 때 요금제 카드 아래쪽에 보일 구독 정보. 구독이 없는 유료(운영자가 준 것)는 null. */
export type SubscriptionView = {
  /** 어디서 결제했는지. 알 수 없는 곳이면 null. */
  paidAt: string | null
  /** 스토어가 결제 실패를 알렸다. */
  billingIssue: boolean
  manage: ManageTarget
}

export function subscriptionView(
  status: PlanStatus,
  platform: string,
  strings: Strings,
): SubscriptionView | null {
  const subscription = status.subscription
  if (status.plan !== 'paid' || subscription === null) return null
  return {
    paidAt: strings.plan.paidAt[subscription.store] || null,
    billingIssue: subscription.billingIssue,
    manage: manageTarget(subscription, platform, strings),
  }
}

/** 한 일의 결과로 보일 말과, 그것이 나쁜 소식인가. */
export function noticeText(
  notice: PlanNotice | null,
  strings: Strings,
): { text: string; bad: boolean } | null {
  const t = strings.plan
  switch (notice) {
    case null:
      return null
    case 'purchased':
      return { text: t.purchased, bad: false }
    case 'restored':
      return { text: t.restored, bad: false }
    case 'pending':
      return { text: t.pending, bad: false }
    case 'nothing_to_restore':
      return { text: t.nothingToRestore, bad: false }
    case 'failed':
      return { text: t.failed, bad: true }
    case 'restore_failed':
      return { text: t.restoreFailed, bad: true }
  }
}

/** 요금제 비교표의 줄: 항목, 무료, 유료. */
export function comparisonRows(
  status: PlanStatus | null,
  strings: Strings,
): { key: string; label: string; free: string; paid: string }[] {
  const t = strings.plan
  // 유료의 한도는 유료일 때만 서버가 알려 준다.
  const paidLimit =
    status?.plan === 'paid' && status.ai !== null && status.ai.limit !== null
      ? group(status.ai.limit)
      : null
  return [
    { key: 'saving', label: t.rows.saving, free: t.unlimited, paid: t.unlimited },
    { key: 'keyword', label: t.rows.keyword, free: t.yes, paid: t.yes },
    { key: 'resurfacing', label: t.rows.resurfacing, free: t.yes, paid: t.yes },
    { key: 'ai', label: t.rows.ai, free: t.no, paid: t.aiPaid(paidLimit) },
    { key: 'import', label: t.rows.import, free: t.no, paid: t.unlimited },
  ]
}

/** 비교표 아래의 체험 안내. 체험의 한도는 체험 중일 때만 서버가 알려 준다. */
export function trialNote(status: PlanStatus | null, strings: Strings): string {
  const limit =
    status?.plan === 'trial' && status.ai !== null && status.ai.limit !== null
      ? group(status.ai.limit)
      : null
  return strings.plan.trialNote(limit)
}

/** 마이페이지의 구독 카드 (디자인 RebomiAccount). */
export type PlanSummary = {
  name: string
  line: string
  /** AI 처리 수와 한도 ("이번 달 AI 요약 1,240 / 3,000"). 무료이거나 아직 받지 못했으면 null. */
  usage: string | null
  button: string
  /** 무료·체험일 때만 버튼을 채워서 강조한다. 이미 구독 중이면 조용한 버튼이다. */
  emphasized: boolean
}

/**
 * 마이페이지의 구독 카드에 보일 말. `status` 를 아직 받지 못했거나 받지 못했으면 계정 정보의
 * 요금제 이름(`plan`)만으로 그린다.
 */
export function planSummary(
  plan: PlanName,
  status: PlanStatus | null,
  strings: Strings,
): PlanSummary {
  const t = strings.account
  const current = status?.plan ?? plan
  const name = t.plans[current]
  const used = status === null ? null : usageOf(status, strings)
  const usage = used === null ? null : `${used.label} ${used.text}`
  if (current === 'read_only') {
    return { name, line: t.planLines.free, usage, button: t.seePlans, emphasized: true }
  }
  if (current === 'trial') {
    // 남은 날은 요금제 상태를 받아야 안다.
    const days = status?.trial?.daysLeft
    const line = days === undefined ? '' : t.planLines.trial(days)
    return { name, line, usage, button: t.seePlans, emphasized: true }
  }
  const quiet = { name, usage, emphasized: false }
  const subscription = status?.subscription ?? null
  // 결제에 문제가 있으면 갱신일보다 그것이 먼저다 — 고치지 않으면 갱신되지 않는다.
  if (subscription?.billingIssue) {
    return { ...quiet, line: t.planLines.issue, button: t.manageSubscription }
  }
  const expiresAt = subscription?.expiresAt ?? null
  if (subscription === null || expiresAt === null) {
    return { ...quiet, line: t.planLines.paid, button: t.manageSubscription }
  }
  // 마이페이지의 날짜는 해까지 적는다 (디자인 RebomiAccount). 요금제 화면의 짧은 날짜와 다르다.
  const day = strings.saved.date(new Date(expiresAt))
  return subscription.willRenew
    ? { ...quiet, line: t.planLines.renews(day), button: t.manageSubscription }
    : { ...quiet, line: t.planLines.ends(day), button: t.resumeSubscription }
}

export type PlanSummaryClient = Pick<ApiClient, 'getPlanStatus'>

export type PlanSummaryStore = {
  /** 받은 요금제 상태. 아직 받지 못했거나 받지 못했으면 null. */
  getState(): PlanStatus | null
  subscribe(listener: () => void): () => void
  /**
   * 요금제 상태를 다시 받는다. 마이페이지가 앞에 올 때마다 부른다 — 요금제 화면에서 결제하고
   * 돌아오면 바뀐 요금제가 보인다. 받지 못하면 전에 받은 것을 그대로 둔다.
   */
  refresh(): Promise<void>
}

/** 마이페이지의 구독 카드가 쓰는 요금제 상태. 화면과 무관하다 — React Native 없이 테스트한다. */
export function createPlanSummaryStore({
  client,
}: {
  client: PlanSummaryClient
}): PlanSummaryStore {
  let state: PlanStatus | null = null
  /** 늦게 온 옛 응답이 새 응답을 덮지 않게 한다. */
  let latest = 0
  const listeners = new Set<() => void>()

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async refresh() {
      const request = ++latest
      try {
        const status = await client.getPlanStatus()
        if (request !== latest) return
        state = status
        for (const listener of listeners) listener()
      } catch {
        // 계정 정보의 요금제 이름으로 그린다.
      }
    },
  }
}
