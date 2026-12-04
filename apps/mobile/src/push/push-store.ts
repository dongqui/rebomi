import type { ApiClient } from '@rebomi/api-client'
import type { PushPlatform } from '@rebomi/api-contract'
import type { SessionStatus } from '../auth/session-store'

export type PushClient = Pick<ApiClient, 'registerPushDevice' | 'removePushDevice'>

/** 기기의 알림 권한. `undetermined` 는 아직 시스템 권한 창을 띄운 적이 없는 것이다. */
export type PushPermission = 'granted' | 'denied' | 'undetermined'

/** 시스템의 알림 권한. 기기에서는 `./notifications.ts` 이고 테스트에서는 가짜다. */
export type PushPermissionAdapter = {
  get(): Promise<PushPermission>
  /** 시스템 권한 창을 띄운다. 이미 답한 기기에서는 창 없이 그 답을 돌려준다. */
  request(): Promise<PushPermission>
}

/** 이 기기의 Expo 푸시 토큰을 받는 곳. 받지 못하면 던진다 (오프라인, 프로젝트 설정 없음). */
export type PushTokenAdapter = { get(): Promise<string> }

/** 이 기기에 남기는 것. 계정이 아니라 기기에 남는다 — 로그아웃해도 지우지 않는다. */
export type PushMemory = {
  /** 권한 설명을 보인 적이 있다. 무엇을 골랐든 다시 묻지 않는다. */
  asked: boolean
  /** '알림 받기'를 고르고 시스템 권한도 허용했다. 이것이 있어야 기기를 등록한다. */
  accepted: boolean
  /** 서버에 등록해 둔 토큰. 로그아웃하거나 권한을 거두면 이 토큰의 등록을 지운다. */
  token: string | null
}

export type PushStorage = {
  read(): Promise<PushMemory>
  write(memory: PushMemory): Promise<void>
}

export type PushState = {
  /** 권한 설명을 보이는 중. */
  asking: boolean
  /** 답한 뒤 잠깐 보이는 알림: 켰다 / 나중에 설정에서 켤 수 있다. */
  notice: 'allowed' | 'deferred' | null
}

export type PushStore = {
  getState(): PushState
  subscribe(listener: () => void): () => void
  /**
   * 로그인해 있다 (앱을 켰거나 방금 로그인했다). 이 기기에서 동의했고 권한이 있으면 기기를
   * 다시 등록하고, 권한을 거뒀으면 등록을 지운다. 실패해도 던지지 않는다.
   */
  start(): Promise<void>
  /**
   * 앱에서 저장했다. 이 기기에서 아직 묻지 않았으면 설명을 보이고 true를 돌려준다.
   * 시스템 권한 창은 띄우지 않는다 — `accept()` 가 띄운다.
   */
  saved(): Promise<boolean>
  /** 알림 받기 — 시스템 권한 창을 띄우고, 허용하면 기기를 등록한다. */
  accept(): Promise<void>
  /** 나중에 — 시스템 권한 창을 띄우지 않고 닫는다. */
  later(): void
  closeNotice(): void
  /**
   * 로그아웃하기 전에 부른다. 등록해 둔 기기를 지운다. 실패해도 던지지 않고, 서버가 답하지
   * 않으면 정해 둔 시간만 기다린다 — 로그아웃을 막지 않는다.
   */
  signOut(): Promise<void>
}

/** 로그아웃이 기기 등록을 지우느라 기다리는 최대 시간. */
const SIGN_OUT_LIMIT_MS = 3000

/**
 * 푸시 권한 동의와 기기 등록 (resurfacing.md RES-7, §5 알림). 화면과 무관한 상태 기계다 —
 * React Native 없이 테스트한다.
 *
 * - 앱에서 처음 저장한 직후에 한 번, 왜 필요한지 설명한다. '알림 받기'를 눌렀을 때만 시스템
 *   권한 창을 띄운다. "한 번"은 이 기기에 남긴다 — 설명을 보인 순간 남기므로 '나중에'도, 답 없이
 *   앱을 끈 것도 물은 것이다. 저장소를 읽지 못하면 묻지 않는다.
 * - 기기 등록은 이 기기에서 동의했을 때만 한다. 시스템 권한이 처음부터 허용인 기기(Android
 *   12 이하)도 묻기 전에는 등록하지 않는다.
 * - 토큰은 바뀔 수 있어 앱을 켤 때마다 다시 등록한다. 등록에 실패하면 조용히 넘어가고 다음에
 *   켤 때 다시 한다.
 */
export function createPushStore({
  client,
  permission,
  token: tokenAdapter,
  storage,
  platform,
  signOutLimitMs = SIGN_OUT_LIMIT_MS,
}: {
  client: PushClient
  permission: PushPermissionAdapter
  token: PushTokenAdapter
  storage: PushStorage
  platform: PushPlatform
  signOutLimitMs?: number
}): PushStore {
  let state: PushState = { asking: false, notice: null }
  /** 기기에 남긴 것. 한 번 읽으면 쥐고 있고, 바꿀 때마다 기기에도 쓴다. */
  let memory: PushMemory | null = null
  /** 지금 저장소를 읽어 묻는 중이다 — 겹쳐 들어온 저장이 또 묻지 않게 한다. */
  let deciding = false
  /** 서버와 권한을 다루는 일은 차례로 한다 — 등록과 해제가 엇갈리지 않게. */
  let queue: Promise<void> = Promise.resolve()
  const listeners = new Set<() => void>()

  const set = (next: PushState) => {
    state = next
    for (const listener of listeners) listener()
  }

  const load = async (): Promise<PushMemory> => (memory ??= { ...(await storage.read()) })

  /** 남기지 못해도 앱을 켠 동안에는 쥐고 있는 값으로 움직인다. */
  const remember = async (change: Partial<PushMemory>) => {
    memory = { ...(await load()), ...change }
    await storage.write(memory).catch(() => {})
  }

  const enqueue = (task: () => Promise<void>): Promise<void> => {
    queue = queue.then(task).catch(() => {})
    return queue
  }

  /** 지금의 토큰으로 등록한다. 토큰이 바뀌었으면 예전 토큰의 등록은 지운다. */
  async function register(): Promise<void> {
    const { token: previous } = await load()
    const token = await tokenAdapter.get()
    await client.registerPushDevice(token, platform)
    await remember({ token })
    if (previous !== null && previous !== token) {
      await client.removePushDevice(previous).catch(() => {})
    }
  }

  /** 등록해 둔 토큰이 있으면 지운다. 지우지 못하면 토큰을 쥐고 있다가 다음에 다시 한다. */
  async function unregister(): Promise<void> {
    const { token } = await load()
    if (token === null) return
    await client.removePushDevice(token)
    await remember({ token: null })
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    start: () =>
      enqueue(async () => {
        if (!(await load()).accepted) return
        if ((await permission.get()) === 'granted') await register()
        else await unregister()
      }),
    async saved() {
      if (deciding || state.asking) return false
      deciding = true
      try {
        if ((await load()).asked) return false
        // 설명을 보이기 전에 남긴다 — 답하기 전에 앱이 꺼져도 다시 묻지 않는다.
        await remember({ asked: true })
        set({ asking: true, notice: null })
        return true
      } catch {
        return false
      } finally {
        deciding = false
      }
    },
    accept() {
      if (!state.asking) return Promise.resolve()
      set({ asking: false, notice: null })
      return enqueue(async () => {
        if ((await permission.request()) !== 'granted') {
          set({ asking: false, notice: 'deferred' })
          return
        }
        await remember({ accepted: true })
        set({ asking: false, notice: 'allowed' })
        await register()
      })
    },
    later() {
      if (!state.asking) return
      set({ asking: false, notice: 'deferred' })
    },
    closeNotice() {
      if (state.notice !== null) set({ ...state, notice: null })
    },
    async signOut() {
      if (state.asking || state.notice !== null) set({ asking: false, notice: null })
      let timer: ReturnType<typeof setTimeout> | undefined
      const limit = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, signOutLimitMs)
      })
      const done = enqueue(async () => {
        const { token } = await load()
        if (token === null) return
        // 이 기기는 이제 그 계정의 것이 아니다 — 지우지 못해도 토큰을 내려놓는다.
        await remember({ token: null })
        await client.removePushDevice(token)
      })
      await Promise.race([done, limit])
      clearTimeout(timer)
    },
  }
}

type PushRouter = {
  canDismiss(): boolean
  dismissAll(): void
  navigate(href: '/'): void
}

/**
 * 푸시를 눌러 앱에 들어왔다 — 홈을 연다 (resurfacing.md §5 알림). 푸시는 홈의 회차를 알리는
 * 것이라 어느 푸시든 홈이다. 위에 쌓인 화면(마이페이지 등)은 걷어 낸다.
 *
 * 로그인해 있지 않으면 옮기지 않는다 — 그때 보이는 것은 로그인 화면이고, 로그인하면 홈이다.
 */
export function openHomeFromPush(router: PushRouter, status: SessionStatus): void {
  if (status !== 'signed-in') return
  if (router.canDismiss()) router.dismissAll()
  router.navigate('/')
}
