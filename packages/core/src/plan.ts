/**
 * 요금제: 체험 / 유료, 그리고 둘 다 아닌 읽기 전용 (billing.md §2 BILL-1). 무료 요금제는 없다 —
 * 체험이나 구독이 끝나고 결제하지 않은 계정이 읽기 전용이다.
 */
export const PLAN_NAMES = ['read_only', 'trial', 'paid'] as const
export type PlanName = (typeof PLAN_NAMES)[number]

/** 가입 후 체험 기간 (billing.md BILL-5). */
export const TRIAL_DAYS = 14

/**
 * AI 처리(요약·임베딩) 한도. 체험은 한도가 없고(null) 유료는 한 달의 수다. 읽기 전용 계정에는
 * AI 처리를 하지 않는다 (billing.md §2 BILL-3).
 */
export const AI_LIMITS = { trial: null, paid: 1000 } as const

/**
 * 읽기 전용 계정이 할 수 없는 일(새 저장, 가져오기, 메모 수정, 재노출 설정 변경)을 할 수 있는
 * 요금제인가 (billing.md BILL-7).
 */
export function canWrite(plan: PlanName): boolean {
  return plan !== 'read_only'
}

/** 체험 기간의 AI 처리 수를 세는 집계 기간의 이름. 유료는 `YYYY-MM` 이다. */
export const TRIAL_USAGE_PERIOD = 'trial'

const DAY_MS = 24 * 60 * 60 * 1000

/** 요금제를 정하는 데 필요한 계정의 사실. */
export type PlanState = {
  /** 체험이 시작된 시각 — 가입 시각이다. */
  trialStartedAt: Date
  /** 유료가 된 시각. 유료가 아니면 null. */
  paidSince: Date | null
}

/** 체험이 끝나는 시각: 시작에서 정확히 14일 뒤. 결제하지 않았으면 이 시각부터 읽기 전용이다. */
export function trialEndsAt(trialStartedAt: Date): Date {
  return new Date(trialStartedAt.getTime() + TRIAL_DAYS * DAY_MS)
}

/** 그 시각의 요금제. 유료가 체험보다 앞선다. */
export function planAt(state: PlanState, now: Date): PlanName {
  if (state.paidSince) return 'paid'
  return now.getTime() < trialEndsAt(state.trialStartedAt).getTime() ? 'trial' : 'read_only'
}

/** 체험의 남은 날. 하루가 다 남지 않아도 1로 올림한다. 끝났으면 0. */
export function trialDaysLeft(trialStartedAt: Date, now: Date): number {
  const left = trialEndsAt(trialStartedAt).getTime() - now.getTime()
  return left <= 0 ? 0 : Math.ceil(left / DAY_MS)
}

/**
 * 그 시각의 AI 처리 수를 세는 집계 기간. 체험은 기간 전체가 하나(`trial`)이고 유료는
 * UTC 기준의 달(`2026-12`)이다. 달이 바뀌면 기간 이름이 바뀌므로 새 달은 0부터 센다.
 * 체험은 한도가 없지만 수는 센다.
 * 읽기 전용 계정에는 AI 처리를 하지 않으므로 null.
 */
export function aiUsagePeriod(plan: PlanName, now: Date): string | null {
  if (plan === 'read_only') return null
  if (plan === 'trial') return TRIAL_USAGE_PERIOD
  return now.toISOString().slice(0, 7)
}

/** 유료의 월 한도가 돌아오는 시각: 다음 달 1일 0시(UTC). */
export function nextAiLimitResetAt(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
}
