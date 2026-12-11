import { ApiError, type ApiClient } from '@rebomi/api-client'
import { ERROR_CODES, type Content, type CreateContentStatus } from '@rebomi/api-contract'
import type { Strings } from '../strings'
import { parseShared, type ParsedShare, type RawShare } from './parse-shared'

export type ShareClient = Pick<ApiClient, 'saveContent'>

/**
 * 공유 하나를 저장하는 과정.
 *
 * - `idle`: 받은 공유가 없다.
 * - `ready`: 공유를 받았고 아직 보내지 않았다 — 로그인을 확인하는 동안 여기 있다.
 * - `noLink`: 공유된 글에 저장할 주소가 없다.
 * - `failed`: 저장하지 못했다. `unreachable`·`failed` 는 다시 시도할 수 있고, `invalid` 는
 *   서버가 그 주소를 받지 않은 것이라 다시 해도 같다. `readOnly` 는 읽기 전용 계정이라 서버가
 *   거부한 것이다 (403 `PAID_PLAN_REQUIRED`, billing.md BILL-7) — 다시 해도 같고, 구독하면 된다.
 *   앱은 요금제를 보고 미리 막지 않는다.
 */
export type ShareState =
  | { kind: 'idle' }
  | { kind: 'ready' }
  | { kind: 'saving' }
  | { kind: 'saved'; status: CreateContentStatus; content: Content }
  | { kind: 'noLink' }
  | { kind: 'failed'; reason: ShareFailReason }

export type ShareFailReason = 'unreachable' | 'invalid' | 'readOnly' | 'failed'

/** 저장하지 못한 공유에 보일 것: 이유와, 그 자리에서 할 수 있는 일. */
export type ShareFailureView = {
  title: string
  /** 같은 공유를 다시 보낼 수 있다. */
  canRetry: boolean
  /** 요금제 화면으로 가는 "구독하기"를 둔다 (디자인 rebomi-kit의 저장 거부). */
  canSubscribe: boolean
}

/**
 * 저장하지 못한 이유를 화면에 보일 말로 바꾼다. 읽기 전용 계정이라 거부된 저장은 "저장하지
 * 못했어요" 대신 이유를 보이고 "구독하기"를 둔다 — 웹의 저장 거부 알림과 같은 말이다.
 */
export function shareFailureView(reason: ShareFailReason, strings: Strings): ShareFailureView {
  switch (reason) {
    case 'unreachable':
      return { title: strings.unreachable, canRetry: true, canSubscribe: false }
    case 'invalid':
      return { title: strings.share.invalid, canRetry: false, canSubscribe: false }
    case 'readOnly':
      return { title: strings.readOnly.save, canRetry: false, canSubscribe: true }
    case 'failed':
      return { title: strings.share.failed, canRetry: true, canSubscribe: false }
  }
}

export type ShareStore = {
  getState(): ShareState
  subscribe(listener: () => void): () => void
  /** 공유를 받는다. 진행 중이던 것이 있으면 새것으로 바꾼다. */
  receive(raw: RawShare): void
  /** 받은 공유를 저장한다. 실패한 뒤 다시 부르면 다시 시도한다. */
  save(): Promise<void>
  /** 받은 공유를 버리고 처음으로 돌아간다. */
  clear(): void
}

/** 공유 메뉴로 받은 것을 저장한다 (capture.md CAP-4·CAP-6). React를 모른다. */
export function createShareStore({ client }: { client: ShareClient }): ShareStore {
  let state: ShareState = { kind: 'idle' }
  let share: ParsedShare | null = null
  /** 지금 다루는 공유. 늦게 끝난 이전 공유의 응답이 화면을 덮지 않게 한다. */
  let generation = 0
  const listeners = new Set<() => void>()

  const set = (next: ShareState) => {
    state = next
    for (const listener of listeners) listener()
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    receive(raw) {
      generation += 1
      share = parseShared(raw)
      set(share ? { kind: 'ready' } : { kind: 'noLink' })
    },
    async save() {
      if (share === null || state.kind === 'saving' || state.kind === 'saved') return
      // 다시 보내도 같은 답이 올 실패다.
      if (state.kind === 'failed' && (state.reason === 'invalid' || state.reason === 'readOnly')) {
        return
      }
      const mine = generation
      set({ kind: 'saving' })
      try {
        const saved = await client.saveContent({ source: 'mobile', ...share })
        if (mine === generation)
          set({ kind: 'saved', status: saved.status, content: saved.content })
      } catch (error) {
        if (mine !== generation) return
        const code = error instanceof ApiError ? error.code : null
        set({
          kind: 'failed',
          reason:
            code === ERROR_CODES.NETWORK
              ? 'unreachable'
              : code === ERROR_CODES.VALIDATION_FAILED
                ? 'invalid'
                : code === ERROR_CODES.PAID_PLAN_REQUIRED
                  ? 'readOnly'
                  : 'failed',
        })
      }
    },
    clear() {
      generation += 1
      share = null
      set({ kind: 'idle' })
    },
  }
}
