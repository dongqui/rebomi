import type { ApiClient } from '@rebomi/api-client'
import type { PlanName } from '@rebomi/api-contract'

/**
 * 홈이 아는 요금제. `settled` 는 한 번이라도 물어서 답을 받았거나 받지 못했다는 것이다 — 그전에는
 * 읽기 전용인지 알 수 없어 홈이 "오늘의 재발견"의 카드를 보이지 않는다.
 */
export type KnownPlan = { value: PlanName | null; settled: boolean }

export type KnownPlanClient = Pick<ApiClient, 'getAccount'>

export type KnownPlanStore = {
  getState(): KnownPlan
  subscribe(listener: () => void): () => void
  /**
   * 요금제를 다시 받는다 (`GET /me`). 홈이 앞에 올 때마다 부른다 — 요금제 화면에서 결제하고
   * 돌아오면 읽기 전용 안내가 사라진다. 받지 못하면 알던 값을 그대로 둔다. 던지지 않는다.
   */
  refresh(): Promise<void>
}

/**
 * 홈의 읽기 전용 안내를 정하는 요금제 (billing.md BILL-7). 웹의 `LibraryProvider` 가 쥔 `plan` 과
 * 같은 규칙이다. 안내를 보이고 "오늘의 재발견"을 감추는 데만 쓴다 — 저장이나 다른 동작을 이 값으로
 * 미리 막지 않는다(서버의 답을 따른다). 화면과 무관하다 — React Native 없이 테스트한다.
 */
export function createKnownPlanStore({ client }: { client: KnownPlanClient }): KnownPlanStore {
  let state: KnownPlan = { value: null, settled: false }
  /** 늦게 온 옛 응답이 새 응답을 덮지 않게 한다. */
  let latest = 0
  const listeners = new Set<() => void>()

  const set = (next: KnownPlan) => {
    if (next.value === state.value && next.settled === state.settled) return
    state = next
    for (const listener of listeners) listener()
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async refresh() {
      const request = ++latest
      try {
        const account = await client.getAccount()
        if (request === latest) set({ value: account.plan, settled: true })
      } catch {
        if (request === latest) set({ value: state.value, settled: true })
      }
    },
  }
}
