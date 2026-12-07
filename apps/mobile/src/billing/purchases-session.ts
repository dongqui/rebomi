import type { ApiClient } from '@rebomi/api-client'
import type { SessionStore } from '../auth/session-store'

/** 구매를 눌렀을 때 스토어가 돌려준 것. 실패는 던진다. */
export type PurchaseOutcome =
  /** 결제가 끝났다. */
  | 'purchased'
  /** 사용자가 스토어의 결제 창을 닫았다. 아무 일도 일어나지 않았다. */
  | 'cancelled'
  /** 스토어가 결제를 아직 승인하지 않았다 (보호자 승인, 현금 결제 등). 끝나면 스토어가 알린다. */
  | 'pending'
  /** 이 스토어 계정이 이미 이 구독을 갖고 있다. 구매 복원으로 이어 간다. */
  | 'owned'

/**
 * 기기의 앱 내 결제(RevenueCat SDK). 기기에서는 `./purchases.ts` 이고 테스트에서는 가짜다 —
 * 판단은 `purchases-session.ts` 와 `plan-store.ts` 가 한다.
 */
export type PurchasesAdapter = {
  /**
   * 이 앱에 SDK의 네이티브 모듈이 들어 있는가. Expo Go, 웹, 모듈을 넣기 전에 만든 빌드에서는
   * false이고, 그때는 아래의 어느 것도 부르지 않는다.
   */
  supported: boolean
  /** SDK를 켜고 이 사용자의 것으로 한다. 앱을 켠 뒤 한 번 부른다. */
  configure(apiKey: string, appUserId: string): Promise<void>
  /** 켜 둔 SDK의 사용자를 바꾼다. */
  logIn(appUserId: string): Promise<void>
  /** SDK의 사용자를 지운다 (이름 없는 사용자가 된다). */
  logOut(): Promise<void>
  /**
   * 월 구독 상품의 가격 — 스토어가 주는 현지 가격 문자열 그대로다("₩6,900"). 상품이 없거나 한 달
   * 단위가 아니면 null이고, 읽지 못하면 던진다. 이때 읽은 상품을 `purchaseMonthly` 가 산다.
   */
  monthlyPrice(): Promise<string | null>
  /** 방금 가격을 읽은 월 구독을 산다. 스토어의 결제 창이 뜬다. */
  purchaseMonthly(): Promise<PurchaseOutcome>
  /** 이 스토어 계정의 구매를 지금 사용자에게 잇는다. 스토어의 로그인 창이 뜰 수 있다. */
  restore(): Promise<void>
  /** SDK가 아는 지금 사용자의 권한이 유효한가. 스토어의 창을 띄우지 않는다. */
  entitled(entitlementId: string): Promise<boolean>
}

/** 앱 내 결제를 쓸 수 있는가. */
export type Readiness =
  | { kind: 'ready'; entitlementId: string }
  /**
   * 쓸 수 없다 — 화면은 결제 버튼 대신 준비 중이라고 안내한다.
   * - `unsupported`: 네이티브 모듈이 없다.
   * - `disabled`: 서버가 결제를 받을 준비가 되지 않았다 (`enabled: false`).
   * - `no_key`: 이 플랫폼의 SDK 키가 없다.
   */
  | { kind: 'unavailable'; reason: 'unsupported' | 'disabled' | 'no_key' }

export type PurchasesSession = {
  /**
   * SDK가 켜져 있고 **지금 로그인한 계정의 것**이게 한다. 구매·복원 직전에도 부른다 — 다른
   * 사용자나 이름 없는 사용자로 결제되면 서버가 그 구매를 이 계정의 것으로 읽지 못한다.
   *
   * 설정이나 계정을 받지 못했거나 SDK가 실패하면 던진다.
   */
  ready(): Promise<Readiness>
  /** 로그인해 있다 (앱을 켰거나 방금 로그인했다). 실패해도 던지지 않는다 — 요금제 화면이 다시 한다. */
  signedIn(): Promise<void>
  /** 로그아웃했다 (로그아웃, 계정 삭제, 갱신 거부). SDK의 사용자를 지운다. 던지지 않는다. */
  signedOut(): Promise<void>
}

export type PurchasesSessionClient = Pick<ApiClient, 'getBillingConfig' | 'getAccount'>

/**
 * 앱 내 결제 SDK의 사용자를 로그인한 계정에 맞춘다 (billing.md BILL-4). 화면과 무관한 상태
 * 기계다 — React Native 없이 테스트한다.
 *
 * - RevenueCat의 사용자 ID(app user id)는 우리 계정 ID(`GET /me` 의 `id`)다. 서버가 이 ID로
 *   권한을 읽으므로(architecture §7 "구독 상태") 다른 값으로 결제하면 유료가 되지 않는다.
 * - SDK 키와 권한 식별자는 서버의 공개 설정(`GET /billing/config`)에서 온다. 앱에 박아 두지 않는다.
 * - 처음에는 사용자 ID와 함께 켜고(`configure`), 그 뒤로 계정이 바뀌면 `logIn`, 로그아웃하면
 *   `logOut` 이다. 일은 차례로 한다 — 로그아웃과 다음 로그인이 엇갈리지 않게.
 */
export function createPurchasesSession({
  client,
  purchases,
  platform,
}: {
  client: PurchasesSessionClient
  purchases: PurchasesAdapter
  /** 기기의 플랫폼 (`Platform.OS`). `ios` 와 `android` 만 SDK 키가 있다. */
  platform: string
}): PurchasesSession {
  let configured = false
  /** SDK가 지금 누구의 것인가. 이름 없는 사용자거나 켜지 않았으면 null. */
  let identified: string | null = null
  let entitlementId: string | null = null
  let queue: Promise<unknown> = Promise.resolve()

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task)
    queue = next.catch(() => {})
    return next
  }

  async function prepare(): Promise<Readiness> {
    if (!purchases.supported) return { kind: 'unavailable', reason: 'unsupported' }
    if (identified !== null && entitlementId !== null) return { kind: 'ready', entitlementId }

    const config = await client.getBillingConfig()
    if (!config.enabled) return { kind: 'unavailable', reason: 'disabled' }
    const apiKey =
      platform === 'ios'
        ? config.revenueCat.iosApiKey
        : platform === 'android'
          ? config.revenueCat.androidApiKey
          : null
    if (apiKey === null || apiKey.trim() === '') return { kind: 'unavailable', reason: 'no_key' }

    const { id } = await client.getAccount()
    if (configured) {
      await purchases.logIn(id)
    } else {
      await purchases.configure(apiKey, id)
      configured = true
    }
    identified = id
    entitlementId = config.revenueCat.entitlementId
    return { kind: 'ready', entitlementId }
  }

  return {
    ready: () => enqueue(prepare),
    signedIn: () =>
      enqueue(prepare).then(
        () => {},
        () => {},
      ),
    signedOut: () =>
      enqueue(async () => {
        const wasIdentified = identified !== null
        // 지우지 못해도 이 계정의 것으로 여기지 않는다 — 다음 로그인이 사용자를 바꾼다.
        identified = null
        if (!configured || !wasIdentified) return
        // 이미 이름 없는 사용자면 SDK가 던진다. 로그아웃을 막을 일이 아니다.
        await purchases.logOut().catch(() => {})
      }),
  }
}

/**
 * 세션이 바뀔 때마다 SDK의 사용자를 맞춘다. 로그아웃은 버튼만이 아니다 — 계정 삭제와 갱신
 * 거부도 세션을 `signed-out` 으로 만들고, 그 모두에서 SDK의 사용자를 지운다. 돌려주는 함수로
 * 그만 듣는다.
 */
export function followSession(
  session: Pick<SessionStore, 'getStatus' | 'subscribe'>,
  purchases: Pick<PurchasesSession, 'signedIn' | 'signedOut'>,
): () => void {
  let last = session.getStatus()
  const react = (status: typeof last) => {
    if (status === 'signed-in') void purchases.signedIn()
    if (status === 'signed-out') void purchases.signedOut()
  }
  react(last)
  return session.subscribe(() => {
    const status = session.getStatus()
    if (status === last) return
    last = status
    react(status)
  })
}
