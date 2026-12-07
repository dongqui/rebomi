import type { ApiClient } from '@rebomi/api-client'
import type { PlanStatus } from '@rebomi/api-contract'
import { failReasonOf, type FailReason } from '../library/labels'
import type { PurchaseOutcome, PurchasesAdapter, PurchasesSession } from './purchases-session'

export type PlanClient = Pick<ApiClient, 'getPlanStatus' | 'syncSubscription'>

/** 구독 카드에 무엇을 보일지. */
export type Offer =
  /** 결제를 쓸 수 있는지, 가격이 얼마인지 확인하는 중. */
  | { kind: 'checking' }
  /** 앱 내 결제를 쓸 수 없다 (SDK 키 없음, 네이티브 모듈 없음). 버튼 대신 준비 중이라고 안내한다. */
  | { kind: 'unavailable' }
  /** 스토어에서 상품을 읽지 못했다. 가격을 지어내지 않고, 다시 시도할 수 있다. */
  | { kind: 'unreadable' }
  /** 살 수 있다. `price` 는 스토어가 준 현지 가격 문자열 그대로다. */
  | { kind: 'ready'; price: string }

/**
 * 한 일의 결과로 보이는 안내.
 * - `purchased` / `restored`: 서버의 요금제가 유료가 됐다.
 * - `failed` / `restore_failed`: 하지 못했다. 요금제는 그대로다.
 * - `pending`: 스토어가 결제를 아직 승인하지 않았다.
 * - `nothing_to_restore`: 이 스토어 계정에 되살릴 구독이 없다.
 */
export type PlanNotice =
  'purchased' | 'restored' | 'failed' | 'restore_failed' | 'pending' | 'nothing_to_restore'

export type PlanState = {
  load: { kind: 'loading' } | { kind: 'ready' } | { kind: 'failed'; reason: FailReason }
  /** 서버가 아는 요금제. 한도와 구독 정보가 여기 있다. */
  status: PlanStatus | null
  offer: Offer
  /** 진행 중인 일. `confirming` 은 결제 뒤에 서버의 요금제를 맞추는 중이다. */
  busy: 'purchasing' | 'restoring' | 'confirming' | null
  /**
   * 스토어에서는 결제됐는데 서버의 요금제가 아직 유료가 아니다. "결제는 됐고 반영 중"이라고
   * 안내하고 다시 확인할 수 있게 한다. 이 동안에는 다시 결제하지 못한다.
   */
  reflecting: boolean
  notice: PlanNotice | null
}

export type PlanStore = {
  getState(): PlanState
  subscribe(listener: () => void): () => void
  /** 요금제와 상품을 받기 시작한다. 여러 번 불러도 한 번만 한다. */
  start(): void
  /** 화면이 사라졌다. 진행 중이던 확인을 그만둔다. */
  stop(): void
  /** 요금제를 받지 못했을 때 다시 받는다. */
  retry(): void
  /** 상품을 읽지 못했을 때 다시 읽는다. */
  retryOffer(): void
  /** 월 구독을 산다. 스토어의 결제 창이 뜬다. */
  purchase(): Promise<void>
  /** 구매 복원. 이 스토어 계정의 구독을 지금 계정에 잇는다. */
  restore(): Promise<void>
  /** "반영 중"일 때 서버의 요금제를 다시 확인한다. */
  recheck(): Promise<void>
}

/**
 * SDK가 구매를 거부하며 던진 것을 결과로 옮긴다. 사용자가 닫은 것, 승인을 기다리는 것, 이미
 * 가진 것은 실패가 아니다 — 그 밖은 null이고 부른 쪽이 실패로 다룬다.
 *
 * `codes` 는 SDK의 오류 코드다 (`PURCHASES_ERROR_CODE`). 이 파일이 SDK를 불러오지 않게 받는다.
 * 옛 SDK와 공식 문서의 예시는 취소를 `userCancelled` 로 알린다 — 둘 다 본다.
 */
export function outcomeOfPurchaseError(
  error: unknown,
  codes: { cancelled: string; pending: string; owned: string },
): Exclude<PurchaseOutcome, 'purchased'> | null {
  if (typeof error !== 'object' || error === null) return null
  const { code, userCancelled } = error as { code?: unknown; userCancelled?: unknown }
  if (userCancelled === true || code === codes.cancelled) return 'cancelled'
  if (code === codes.pending) return 'pending'
  if (code === codes.owned) return 'owned'
  return null
}

/** 결제 뒤에 서버의 요금제를 확인하는 횟수와 간격. 서버의 제한(1분에 20번)보다 한참 적다. */
const CONFIRM_ATTEMPTS = 5
const CONFIRM_INTERVAL_MS = 2000

/**
 * 요금제 화면의 상태 (billing.md BILL-4, §6). 화면과 무관한 상태 기계다 — React Native 없이
 * 테스트한다. 화면을 열 때마다 새로 만들어 서버에서 다시 받는다.
 *
 * - 요금제·한도·구독 정보는 서버가 준 것을 보일 뿐이다 (`GET /me/plan`). 유료인지는 서버가 정한다.
 * - 결제는 스토어가 하고(RevenueCat SDK), 끝나면 서버에 동기화를 요청한다(`POST /billing/sync`).
 *   서버가 RevenueCat에서 그 구매를 읽어야 유료가 된다 — SDK가 "결제됐다"고 해도 화면이 스스로
 *   유료로 바꾸지 않는다.
 * - RevenueCat이 방금 끝난 결제를 아직 모를 수 있어 몇 번 다시 묻는다. 끝내 유료가 아니면
 *   "결제는 됐고 반영 중"으로 두고 사용자가 다시 확인할 수 있게 한다 (서버는 웹훅으로도 맞춘다).
 * - 사용자가 결제 창을 닫으면 아무 일도 없다. 실패하면 요금제는 그대로이고 알린다.
 */
export function createPlanStore({
  client,
  session,
  purchases,
  confirmAttempts = CONFIRM_ATTEMPTS,
  confirmIntervalMs = CONFIRM_INTERVAL_MS,
}: {
  client: PlanClient
  session: Pick<PurchasesSession, 'ready'>
  purchases: Pick<PurchasesAdapter, 'monthlyPrice' | 'purchaseMonthly' | 'restore' | 'entitled'>
  confirmAttempts?: number
  confirmIntervalMs?: number
}): PlanStore {
  let state: PlanState = {
    load: { kind: 'loading' },
    status: null,
    offer: { kind: 'checking' },
    busy: null,
    reflecting: false,
    notice: null,
  }
  let started = false
  let stopped = false
  const listeners = new Set<() => void>()

  const set = (patch: Partial<PlanState>) => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }

  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

  async function loadStatus(): Promise<void> {
    try {
      const status = await client.getPlanStatus()
      set({ load: { kind: 'ready' }, status })
    } catch (error) {
      set({ load: { kind: 'failed', reason: failReasonOf(error) } })
    }
  }

  /** SDK를 지금 계정의 것으로 하고 권한 식별자를 받는다. 쓸 수 없으면 null, 실패하면 던진다. */
  async function entitlementId(): Promise<string | null> {
    const readiness = await session.ready()
    return readiness.kind === 'ready' ? readiness.entitlementId : null
  }

  /** 상품을 읽는다. 돌려주는 값은 SDK가 이 계정이 이미 결제했다고 하는가이다. */
  async function loadOffer(): Promise<boolean> {
    set({ offer: { kind: 'checking' } })
    try {
      const id = await entitlementId()
      if (id === null) {
        set({ offer: { kind: 'unavailable' } })
        return false
      }
      const price = await purchases.monthlyPrice()
      set({ offer: price === null ? { kind: 'unreadable' } : { kind: 'ready', price } })
      return await purchases.entitled(id).catch(() => false)
    } catch {
      set({ offer: { kind: 'unreadable' } })
      return false
    }
  }

  /**
   * 서버에 구독을 다시 읽으라고 한다. 유료가 되면 `done` 으로 알리고, 정해 둔 횟수 안에 되지
   * 않으면 "반영 중"으로 둔다. 서버가 답하지 못한 것도 한 번으로 센다.
   */
  async function confirm(done: 'purchased' | 'restored', attempts: number): Promise<void> {
    set({ busy: 'confirming', notice: null })
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (attempt > 0) await wait(confirmIntervalMs)
      if (stopped) return
      try {
        const status = await client.syncSubscription()
        if (status.plan === 'paid') {
          set({ load: { kind: 'ready' }, status, busy: null, reflecting: false, notice: done })
          return
        }
      } catch {
        // 다음 차례에 다시 묻는다.
      }
    }
    set({ busy: null, reflecting: true })
  }

  /** 결제했는데 서버가 아직 모르는 계정으로 화면을 열었다 — 조용히 한 번 맞춰 본다. */
  async function begin(): Promise<void> {
    const [, entitled] = await Promise.all([loadStatus(), loadOffer()])
    if (!entitled || stopped || state.busy !== null) return
    if (state.status === null || state.status.plan === 'paid') return
    await confirm('purchased', 1)
  }

  const canAct = () =>
    state.busy === null && state.status !== null && state.status.plan !== 'paid' && !stopped

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    start() {
      if (started) return
      started = true
      void begin()
    },
    stop() {
      stopped = true
    },
    retry() {
      if (state.load.kind !== 'failed') return
      set({ load: { kind: 'loading' } })
      void loadStatus()
    },
    retryOffer() {
      if (state.offer.kind !== 'unreadable' || state.busy !== null) return
      void loadOffer()
    },
    async purchase() {
      if (!canAct() || state.offer.kind !== 'ready' || state.reflecting) return
      set({ busy: 'purchasing', notice: null })
      let outcome: PurchaseOutcome
      try {
        // 결제 창을 띄우기 직전에 SDK의 사용자가 이 계정인지 다시 본다.
        if ((await entitlementId()) === null) throw new Error('앱 내 결제를 쓸 수 없습니다')
        outcome = await purchases.purchaseMonthly()
        // 이 스토어 계정이 이미 가진 구독이다 — 지금 계정에 이어 준다.
        if (outcome === 'owned') await purchases.restore()
      } catch {
        set({ busy: null, notice: 'failed' })
        return
      }
      if (outcome === 'cancelled') {
        set({ busy: null })
        return
      }
      if (outcome === 'pending') {
        set({ busy: null, notice: 'pending' })
        return
      }
      await confirm('purchased', confirmAttempts)
    },
    async restore() {
      if (!canAct()) return
      if (state.offer.kind !== 'ready' && state.offer.kind !== 'unreadable') return
      set({ busy: 'restoring', notice: null })
      let entitled: boolean
      try {
        const id = await entitlementId()
        if (id === null) throw new Error('앱 내 결제를 쓸 수 없습니다')
        await purchases.restore()
        entitled = await purchases.entitled(id)
      } catch {
        set({ busy: null, notice: 'restore_failed' })
        return
      }
      if (!entitled) {
        set({ busy: null, notice: 'nothing_to_restore' })
        return
      }
      await confirm('restored', confirmAttempts)
    },
    async recheck() {
      if (!canAct() || !state.reflecting) return
      await confirm('purchased', confirmAttempts)
    },
  }
}
