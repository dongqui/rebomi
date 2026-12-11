import type { ApiClient } from '@rebomi/api-client'
import type {
  ImportedFolder,
  ResurfacingFrequency,
  ResurfacingSettings,
  UpdateResurfacingSettingsRequest,
} from '@rebomi/api-contract'
import {
  changeFailReasonOf,
  changeFailureText,
  failReasonOf,
  type ChangeFailReason,
  type FailReason,
} from '../library/labels'
import type { Strings } from '../strings'

export type SettingsClient = Pick<
  ApiClient,
  'getResurfacingSettings' | 'updateResurfacingSettings' | 'listImportedFolders' | 'getAccount'
>

/** 화면이 바꾸는 값. 시간대는 여기서 바꾸지 않는다. */
export type SettingsValues = Pick<
  ResurfacingSettings,
  'frequency' | 'includedFolders' | 'emailEnabled'
>

export type SettingsLoad =
  { kind: 'loading' } | { kind: 'ready' } | { kind: 'failed'; reason: FailReason }

export type SettingsState = {
  load: SettingsLoad
  /** 화면에 보이는 값 — 사용자가 고른 대로다. 받기 전에는 null이다. */
  values: SettingsValues | null
  /** 가져온 폴더 전부 (`GET /contents/folders`). 없으면 폴더 묶음을 보이지 않는다. */
  folders: ImportedFolder[]
  /**
   * 방금 바꾼 것을 저장하지 못했다. 값은 되돌려 놓았다. 다시 바꾸면 지운다. `readOnly` 는 읽기
   * 전용 계정이라 서버가 거부한 것이다 (403 `PAID_PLAN_REQUIRED`, billing.md BILL-7).
   */
  failure: ChangeFailReason | null
  /** 메일이 갈 계정 이메일. 받지 못했으면 null이고, 그래도 설정은 바꿀 수 있다. */
  email: string | null
}

export type SettingsStore = {
  getState(): SettingsState
  subscribe(listener: () => void): () => void
  /** 설정과 폴더를 받기 시작한다. 여러 번 불러도 한 번만 한다. */
  start(): void
  /** 받지 못했을 때 다시 받는다. */
  retry(): void
  setFrequency(frequency: ResurfacingFrequency): void
  /** 가져온 폴더 하나를 재노출에 넣거나 뺀다. */
  toggleFolder(path: string): void
  setEmailEnabled(enabled: boolean): void
}

const pick = (settings: ResurfacingSettings): SettingsValues => ({
  frequency: settings.frequency,
  includedFolders: settings.includedFolders,
  emailEnabled: settings.emailEnabled,
})

const sameFolders = (a: string[], b: string[]) =>
  a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n')

/** 서버가 아는 값과 화면의 값이 다른 항목만 고른다. */
function diff(
  confirmed: SettingsValues,
  desired: SettingsValues,
): UpdateResurfacingSettingsRequest | null {
  const patch: UpdateResurfacingSettingsRequest = {}
  if (desired.frequency !== confirmed.frequency) patch.frequency = desired.frequency
  if (!sameFolders(desired.includedFolders, confirmed.includedFolders)) {
    patch.includedFolders = desired.includedFolders
  }
  if (desired.emailEnabled !== confirmed.emailEnabled) patch.emailEnabled = desired.emailEnabled
  return Object.keys(patch).length > 0 ? patch : null
}

/**
 * 재노출 설정 화면의 상태 (resurfacing.md RES-3, RES-6, RES-8). 화면과 무관한 상태 기계다 —
 * React Native 없이 테스트한다. 웹의 `settings-store` 와 같은 규칙이다. 화면을 열 때마다 새로
 * 만든다 — 다른 기기에서 바꾼 것이 이때 들어온다.
 *
 * 저장 버튼이 없다 — 바꾸면 화면에 먼저 반영하고 서버에 보낸다. 서버가 받지 못하면 그 항목을
 * 서버가 아는 값으로 되돌리고 실패를 알린다. 보내는 동안 또 바꾼 것은 앞의 요청이 끝난 뒤에
 * 이어서 보낸다 — 요청이 겹쳐 순서가 뒤바뀌지 않는다.
 */
export function createSettingsStore({ client }: { client: SettingsClient }): SettingsStore {
  let state: SettingsState = {
    load: { kind: 'loading' },
    values: null,
    folders: [],
    failure: null,
    email: null,
  }
  /** 서버가 아는 값. */
  let confirmed: SettingsValues | null = null
  let started = false
  let syncing = false
  const listeners = new Set<() => void>()

  const set = (next: SettingsState) => {
    state = next
    for (const listener of listeners) listener()
  }

  async function load() {
    set({ ...state, load: { kind: 'loading' } })
    try {
      const [settings, { folders }] = await Promise.all([
        client.getResurfacingSettings(),
        client.listImportedFolders(),
      ])
      confirmed = pick(settings)
      set({ ...state, load: { kind: 'ready' }, values: confirmed, folders, failure: null })
    } catch (error) {
      set({ ...state, load: { kind: 'failed', reason: failReasonOf(error) } })
    }
  }

  async function sync() {
    if (syncing) return
    syncing = true
    try {
      while (confirmed !== null && state.values !== null) {
        const patch = diff(confirmed, state.values)
        if (patch === null) break
        try {
          confirmed = pick(await client.updateResurfacingSettings(patch))
        } catch (error) {
          // 보낸 항목만 되돌린다. 보내는 동안 바꾼 다른 항목은 다음 바퀴에 보낸다.
          const rolledBack = { ...state.values }
          if (patch.frequency !== undefined) rolledBack.frequency = confirmed.frequency
          if (patch.includedFolders !== undefined) {
            rolledBack.includedFolders = confirmed.includedFolders
          }
          if (patch.emailEnabled !== undefined) rolledBack.emailEnabled = confirmed.emailEnabled
          set({ ...state, values: rolledBack, failure: changeFailReasonOf(error) })
        }
      }
    } finally {
      syncing = false
    }
  }

  function change(next: Partial<SettingsValues>) {
    if (state.values === null) return
    set({ ...state, values: { ...state.values, ...next }, failure: null })
    void sync()
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    start() {
      if (started) return
      started = true
      void load()
      client.getAccount().then(
        (account) => set({ ...state, email: account.email }),
        () => {},
      )
    },
    retry() {
      if (state.load.kind === 'failed') void load()
    },
    setFrequency(frequency) {
      change({ frequency })
    },
    toggleFolder(path) {
      if (state.values === null) return
      const included = state.values.includedFolders
      change({
        includedFolders: included.includes(path)
          ? included.filter((folder) => folder !== path)
          : [...included, path],
      })
    },
    setEmailEnabled(emailEnabled) {
      change({ emailEnabled })
    },
  }
}

/** 폴더의 콘텐츠 수 (`1,212개`). */
export function folderCountText(count: number, strings: Strings): string {
  if (count === 1) return strings.settings.folderCountOne
  return strings.settings.folderCount(String(count).replace(/\B(?=(\d{3})+(?!\d))/g, ','))
}

/**
 * 저장하지 못했을 때 알릴 말. 실패가 없으면 null이다. 읽기 전용 계정이라 거부된 것은 "다시 시도해
 * 주세요" 대신 이유를 알린다.
 */
export function saveFailureText(failure: ChangeFailReason | null, strings: Strings): string | null {
  if (failure === null) return null
  return changeFailureText(failure, strings.settings.saveFailed, strings)
}

/**
 * 메일 스위치가 어떻게 보이는가. 재노출을 끄면 잠기고 꺼진 것으로 보인다 — 수신 동의 자체는
 * 서버에 남아 있어 다시 켜면 돌아온다.
 */
export function mailSwitch(values: SettingsValues): { on: boolean; disabled: boolean } {
  const off = values.frequency === 'off'
  return { on: values.emailEnabled && !off, disabled: off }
}
