import type { BillingProvider, EntitlementSnapshot, PaidEntitlement } from './provider.js'

export type FakeBillingProvider = BillingProvider & {
  /** 그 계정의 권한을 정한다. null이면 권한이 없다. */
  set(userId: string, entitlement: PaidEntitlement | null, asOf?: Date): void
  /** 이후의 조회를 실패하게(또는 다시 성공하게) 한다. */
  failWith(error: Error | null): void
  /** 지금까지 조회한 계정. 실패한 조회도 들어간다. */
  readonly lookups: string[]
}

/** 아무 데도 묻지 않고 정해 준 권한을 답하는 결제 서비스. 테스트용이다. */
export function createFakeBillingProvider(): FakeBillingProvider {
  const states = new Map<string, EntitlementSnapshot>()
  const lookups: string[] = []
  let failure: Error | null = null

  return {
    lookups,
    set: (userId, entitlement, asOf) => {
      states.set(userId, { asOf: asOf ?? new Date(), entitlement })
    },
    failWith: (error) => {
      failure = error
    },
    getEntitlement: (userId) => {
      lookups.push(userId)
      if (failure) return Promise.reject(failure)
      return Promise.resolve(states.get(userId) ?? { asOf: new Date(), entitlement: null })
    },
  }
}
