import { ApiError, type ApiClient } from '@rebomi/api-client'
import { ERROR_CODES, INQUIRY_MESSAGE_MAX_LENGTH, type InquiryClient } from '@rebomi/api-contract'
import { failReasonOf, type FailReason } from '../library/labels'
import type { Strings } from '../strings'

export type ContactClient = Pick<ApiClient, 'sendInquiry' | 'getAccount'>

/** 앱이 보내는 문의의 클라이언트 종류. 웹은 여기서 보내지 않는다. */
export type AppInquiryClient = Exclude<InquiryClient, 'web'>

/** 기기의 종류(`Platform.OS`)를 문의에 남길 클라이언트 종류로 옮긴다. */
export function inquiryClientOf(os: string): AppInquiryClient {
  return os === 'ios' ? 'ios' : 'android'
}

export type InquiryProblem = 'empty' | 'too_long'

/** 서버와 같은 규칙: 앞뒤 공백을 떼고 1~2000자 (`createInquiryRequestSchema`). */
export function inquiryProblem(draft: string): InquiryProblem | null {
  const length = draft.trim().length
  if (length === 0) return 'empty'
  if (length > INQUIRY_MESSAGE_MAX_LENGTH) return 'too_long'
  return null
}

/**
 * 보내지 못한 이유: 서버가 내용을 거부했거나, 너무 자주 보냈거나, 서버에 닿지 못했거나,
 * 그 밖의 실패.
 */
export type ContactFailure = InquiryProblem | 'rate_limited' | FailReason

function failureOf(error: unknown): ContactFailure {
  if (error instanceof ApiError) {
    if (error.code === ERROR_CODES.RATE_LIMITED) return 'rate_limited'
    if (error.code === ERROR_CODES.VALIDATION_FAILED) {
      const first: unknown = Array.isArray(error.details) ? error.details[0] : undefined
      const code =
        typeof first === 'object' && first !== null && 'code' in first ? first.code : undefined
      if (code === 'too_small') return 'empty'
      if (code === 'too_big') return 'too_long'
    }
  }
  return failReasonOf(error)
}

export type ContactState = {
  /** 쓰고 있는 문의. 보내지 못해도 지우지 않는다. */
  draft: string
  sending: boolean
  /** 서버가 돌려준 실패. 내용을 고치면 지운다. */
  failure: ContactFailure | null
  /** 보냈다는 확인을 보이는 중. */
  sent: boolean
  /** 답을 받을 계정 이메일. 아직 받지 못했거나 받지 못했으면 null이다. */
  email: string | null
}

export type ContactStore = {
  getState(): ContactState
  subscribe(listener: () => void): () => void
  /**
   * 답을 받을 계정 이메일을 받는다 (`GET /me`). 여러 번 불러도 한 번만 한다. 받지 못해도
   * 알리지 않는다 — 문의는 그대로 보낼 수 있고, 안내는 주소 없이 적힌다.
   */
  start(): void
  /** 보내는 중에는 바꾸지 않는다. */
  setDraft(draft: string): void
  /** 쓴 문의를 보낸다. 규칙에 맞지 않으면 서버에 보내지 않는다. */
  send(): Promise<void>
  /** 보냈다는 확인에서 빈 입력란으로 돌아간다. */
  writeAnother(): void
}

const group = (count: number) => String(count).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** 입력 아래 오른쪽의 글자 수(`12 / 2,000`). 세는 것은 앞뒤 공백을 뗀 길이다 — 규칙과 같다. */
export function contactCounter(draft: string): { text: string; over: boolean } {
  const length = draft.trim().length
  return {
    text: `${group(length)} / ${group(INQUIRY_MESSAGE_MAX_LENGTH)}`,
    over: length > INQUIRY_MESSAGE_MAX_LENGTH,
  }
}

/**
 * 입력 아래 왼쪽의 안내. 평소에는 무엇을 적으면 좋은지를, 2000자를 넘으면 줄여 달라는 말을
 * 붉게 보인다. 빈 입력란은 붉지 않다.
 */
export function contactHint(draft: string, strings: Strings): { text: string; bad: boolean } {
  const tooLong = inquiryProblem(draft) === 'too_long'
  return { text: tooLong ? strings.contact.tooLong : strings.contact.hint, bad: tooLong }
}

/** 보내지 못했을 때 알릴 말. 실패가 없으면 null이다. */
export function contactFailureText(
  failure: ContactFailure | null,
  strings: Strings,
): string | null {
  switch (failure) {
    case null:
      return null
    case 'empty':
      return strings.contact.empty
    case 'too_long':
      return strings.contact.tooLong
    case 'rate_limited':
      return strings.contact.rateLimited
    case 'unreachable':
      return strings.unreachable
    case 'failed':
      return strings.contact.failed
  }
}

/**
 * 문의 폼의 상태 (mypage.md MY-6). 화면과 무관한 상태 기계다 — React Native 없이 테스트한다.
 * 화면을 열 때마다 새로 만든다 — 다시 연 폼은 빈 입력란에서 시작한다.
 *
 * `appVersion` 을 모르면 null이고, 그때는 버전 없이 보낸다.
 */
export function createContactStore({
  client,
  inquiryClient,
  appVersion,
}: {
  client: ContactClient
  inquiryClient: AppInquiryClient
  appVersion: string | null
}): ContactStore {
  const empty: ContactState = {
    draft: '',
    sending: false,
    failure: null,
    sent: false,
    email: null,
  }
  let state = empty
  let started = false
  const listeners = new Set<() => void>()

  const set = (next: ContactState) => {
    state = next
    for (const listener of listeners) listener()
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
      client.getAccount().then(
        (account) => set({ ...state, email: account.email }),
        () => {},
      )
    },
    setDraft(draft) {
      if (state.sending || state.sent) return
      set({ ...state, draft, failure: null })
    },
    async send() {
      if (state.sending || state.sent || inquiryProblem(state.draft) !== null) return

      set({ ...state, sending: true, failure: null })
      try {
        await client.sendInquiry({
          message: state.draft.trim(),
          client: inquiryClient,
          ...(appVersion ? { appVersion } : {}),
        })
        set({ ...empty, sent: true, email: state.email })
      } catch (error) {
        set({ ...state, sending: false, failure: failureOf(error) })
      }
    },
    writeAnother() {
      if (state.sent) set({ ...empty, email: state.email })
    },
  }
}
