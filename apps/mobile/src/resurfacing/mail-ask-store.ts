import type { ApiClient } from '@rebomi/api-client'
import { changeFailReasonOf, type ChangeFailReason } from '../library/labels'

export type MailAskClient = Pick<ApiClient, 'getResurfacingSettings' | 'updateResurfacingSettings'>

/** 권유에 답했다는 표시를 두는 곳. 기기에서는 `./mail-ask-storage.ts` 이고 테스트에서는 가짜다. */
export type MailAskStorage = {
  /** 답한 적이 있으면 true. */
  read(): Promise<boolean>
  write(): Promise<void>
}

export type MailAskState = {
  /**
   * - `hidden`: 권하지 않는다.
   * - `asking`: 메일로도 받을지 묻는 중.
   * - `done`: 방금 켰다 — 켰다는 확인을 보인다.
   */
  phase: 'hidden' | 'asking' | 'done'
  /** 받겠다는 답을 서버에 보내는 중. */
  busy: boolean
  /** 켜지 못했다. 권유는 그대로 둔다. `readOnly` 는 읽기 전용 계정이라 서버가 거부한 것이다. */
  failure: ChangeFailReason | null
}

export type MailAskStore = {
  getState(): MailAskState
  subscribe(listener: () => void): () => void
  /**
   * 권할 때인지 본다. 홈이 회차를 보일 때마다 불러도 된다 — 이미 답했으면 아무것도 하지
   * 않는다. `hasRound` 가 false면(아직 회차가 없다) 묻지 않는다. 권하는 중에 다시 부르면 설정을
   * 새로 받아, 그 사이 수신을 켰거나 재노출을 껐으면 권유를 거둔다.
   */
  check(hasRound: boolean): Promise<void>
  /** 홈으로 돌아왔다 — 마지막으로 안 회차 유무로 다시 본다. */
  recheck(): Promise<void>
  /** 메일로도 받는다 — 이메일 수신을 켠다. */
  accept(): Promise<void>
  /** 받지 않는다. 이 기기에서 다시 묻지 않는다. */
  dismiss(): void
  /** 켰다는 확인을 닫는다. */
  close(): void
}

/**
 * 홈에서 회차를 처음 볼 때 메일로도 받을지 한 번 권한다 (resurfacing.md §5 이메일, RES-8).
 * 화면과 무관한 상태 기계다 — React Native 없이 테스트한다. 웹의 `useMailAsk` 와 같은 규칙이다.
 *
 * "한 번"은 이 기기에 남긴다 — 서버에는 권했다는 기록이 없다. 그래서 다른 기기에서는 한 번 더
 * 물을 수 있다. 이미 수신을 켠 사용자와 재노출을 끈 사용자에게는 묻지 않는다. 설정을 받지
 * 못하면 조용히 넘어가고 다음에 다시 본다. 저장소를 읽지 못하면 묻지 않는다 — 매번 묻게 되는
 * 것보다 낫다.
 */
export function createMailAskStore({
  client,
  storage,
}: {
  client: MailAskClient
  storage: MailAskStorage
}): MailAskStore {
  let state: MailAskState = { phase: 'hidden', busy: false, failure: null }
  /** 더 볼 것이 없다: 이미 답했거나 이미 받고 있다. */
  let settled = false
  let checking = false
  let lastHasRound = false
  const listeners = new Set<() => void>()

  const set = (next: MailAskState) => {
    state = next
    for (const listener of listeners) listener()
  }

  const remember = () => {
    settled = true
    // 남기지 못해도 이번에 앱을 켠 동안에는 다시 묻지 않는다.
    storage.write().catch(() => {})
  }

  async function check(hasRound: boolean): Promise<void> {
    lastHasRound = hasRound
    if (!hasRound || settled || checking || state.busy || state.phase === 'done') return
    checking = true
    try {
      const answered = await storage.read().catch(() => true)
      if (answered) {
        settled = true
        return
      }
      const settings = await client.getResurfacingSettings()
      // 받는 동안 답했다.
      if (settled || state.busy) return
      // 이미 받고 있다. 권할 것이 없다.
      if (settings.emailEnabled) remember()
      const ask = !settings.emailEnabled && settings.frequency !== 'off'
      if (ask !== (state.phase === 'asking')) {
        set({ phase: ask ? 'asking' : 'hidden', busy: false, failure: null })
      }
    } catch {
      // 설정을 받지 못했다. 다음에 다시 본다.
    } finally {
      checking = false
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    check,
    async accept() {
      if (state.phase !== 'asking' || state.busy) return
      set({ ...state, busy: true, failure: null })
      try {
        await client.updateResurfacingSettings({ emailEnabled: true })
        remember()
        set({ phase: 'done', busy: false, failure: null })
      } catch (error) {
        set({ phase: 'asking', busy: false, failure: changeFailReasonOf(error) })
      }
    },
    recheck: () => check(lastHasRound),
    dismiss() {
      if (state.phase !== 'asking' || state.busy) return
      remember()
      set({ phase: 'hidden', busy: false, failure: null })
    },
    close() {
      if (state.phase === 'done') set({ phase: 'hidden', busy: false, failure: null })
    },
  }
}
