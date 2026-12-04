import { ApiError, type ApiClient } from '@rebomi/api-client'
import { ACCOUNT_NAME_MAX_LENGTH, ERROR_CODES, type Account } from '@rebomi/api-contract'
import { failReasonOf, type FailReason } from '../library/labels'
import type { Strings } from '../strings'

export type AccountClient = Pick<ApiClient, 'getAccount' | 'updateAccountName'>

/** 이름 자리에 보일 말. 이름이 없으면 이메일의 `@` 앞부분이다 (mypage.md §5). */
export function displayName(account: Pick<Account, 'name' | 'email'>): string {
  const name = account.name?.trim()
  if (name) return name
  const at = account.email.indexOf('@')
  return at > 0 ? account.email.slice(0, at) : account.email
}

/** 동그라미 안의 머리글자: 보이는 이름의 첫 글자. */
export function initialOf(name: string): string {
  return (Array.from(name)[0] ?? '').toUpperCase()
}

export type NameProblem = 'empty' | 'too_long'

/** 서버와 같은 규칙: 앞뒤 공백을 떼고 1~50자 (`updateAccountNameRequestSchema`). */
export function nameProblem(draft: string): NameProblem | null {
  const trimmed = draft.trim()
  if (trimmed === '') return 'empty'
  if (trimmed.length > ACCOUNT_NAME_MAX_LENGTH) return 'too_long'
  return null
}

/** 서버가 이름을 거부한 이유. 검증 실패가 아니면 null이다. */
function serverNameProblem(error: unknown): NameProblem | null {
  if (!(error instanceof ApiError) || error.code !== ERROR_CODES.VALIDATION_FAILED) return null
  const first: unknown = Array.isArray(error.details) ? error.details[0] : undefined
  const code =
    typeof first === 'object' && first !== null && 'code' in first ? first.code : undefined
  return code === 'too_small' ? 'empty' : 'too_long'
}

/** 저장하지 못한 이유: 서버가 이름을 거부했거나, 서버에 닿지 못했거나, 그 밖의 실패. */
export type SaveFailure = NameProblem | FailReason

export type NameEdit = {
  /** 쓰고 있는 이름. 실패해도 지우지 않는다. */
  draft: string
  saving: boolean
  /** 서버가 돌려준 실패. 입력을 고치면 지운다. */
  failure: SaveFailure | null
}

export type AccountState = {
  load: { kind: 'loading' } | { kind: 'ready' } | { kind: 'failed'; reason: FailReason }
  account: Account | null
  /** 이름을 고치는 중이면 그 상태, 아니면 null. */
  edit: NameEdit | null
}

export type AccountStore = {
  getState(): AccountState
  subscribe(listener: () => void): () => void
  /** 계정 정보를 받기 시작한다. 여러 번 불러도 한 번만 한다. */
  start(): void
  /** 받지 못했을 때 다시 받는다. */
  retry(): void
  beginEdit(): void
  setDraft(draft: string): void
  cancel(): void
  /** 쓰던 이름을 저장한다. 규칙에 맞지 않으면 서버에 보내지 않는다. */
  save(): Promise<void>
}

/**
 * 입력 아래에 보일 말. 규칙에 어긋나면 그 이유, 서버가 실패를 돌려줬으면 그 이유,
 * 아무 문제가 없으면 길이 안내다.
 */
export function nameMessage(
  edit: Pick<NameEdit, 'draft' | 'failure'>,
  strings: Strings,
): { text: string; bad: boolean } {
  const reason = nameProblem(edit.draft) ?? edit.failure
  switch (reason) {
    case null:
      return { text: strings.account.nameHint, bad: false }
    case 'empty':
      return { text: strings.account.nameEmpty, bad: true }
    case 'too_long':
      return { text: strings.account.nameHint, bad: true }
    case 'unreachable':
      return { text: strings.unreachable, bad: true }
    case 'failed':
      return { text: strings.account.saveFailed, bad: true }
  }
}

/**
 * 마이페이지의 상태 (mypage.md MY-2~5). 화면과 무관한 상태 기계다 — React Native 없이
 * 테스트한다. 화면을 열 때마다 새로 만들어 서버에서 다시 받는다: 웹에서 고친 이름이 이때 들어온다.
 */
export function createAccountStore({ client }: { client: AccountClient }): AccountStore {
  let state: AccountState = { load: { kind: 'loading' }, account: null, edit: null }
  let started = false
  const listeners = new Set<() => void>()

  const set = (patch: Partial<AccountState>) => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }

  async function load(): Promise<void> {
    try {
      const account = await client.getAccount()
      set({ load: { kind: 'ready' }, account })
    } catch (error) {
      set({ load: { kind: 'failed', reason: failReasonOf(error) } })
    }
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
    },
    retry() {
      if (state.load.kind !== 'failed') return
      set({ load: { kind: 'loading' } })
      void load()
    },
    beginEdit() {
      if (state.account === null || state.edit !== null) return
      // 이름이 비어 있으면 대신 보인 이메일 앞부분이 아니라 빈칸에서 시작한다.
      set({ edit: { draft: state.account.name ?? '', saving: false, failure: null } })
    },
    setDraft(draft) {
      if (state.edit === null) return
      set({ edit: { ...state.edit, draft, failure: null } })
    },
    cancel() {
      if (state.edit !== null) set({ edit: null })
    },
    async save() {
      const edit = state.edit
      if (edit === null || edit.saving || nameProblem(edit.draft) !== null) return

      set({ edit: { ...edit, saving: true, failure: null } })
      try {
        const account = await client.updateAccountName(edit.draft.trim())
        set({ account, edit: null })
      } catch (error) {
        // 저장을 기다리는 사이 취소했으면 편집을 다시 열지 않는다.
        if (state.edit === null) return
        set({
          edit: {
            ...state.edit,
            saving: false,
            failure: serverNameProblem(error) ?? failReasonOf(error),
          },
        })
      }
    },
  }
}
