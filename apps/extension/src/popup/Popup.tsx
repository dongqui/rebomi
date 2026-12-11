import { ApiError, type ApiClient } from '@rebomi/api-client'
import { ERROR_CODES, type Content, type CreateContentStatus } from '@rebomi/api-contract'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useSession } from '../auth/session.js'
import type { ObservableTokenStore } from '../auth/token-store.js'
import { toSaveRequest, type Capture } from '../capture/capture-tab.js'
import { COPY, popupLocale, type PopupLocale } from './copy.js'
import './popup.css'

type Client = Pick<ApiClient, 'refresh' | 'saveContent' | 'trashContent'>

type Props = {
  client: Client
  tokens: Pick<ObservableTokenStore, 'subscribe'>
  /** 웹 로그인 페이지를 새 탭으로 연다. */
  openLogin: () => void
  /** 웹 앱을 새 탭으로 연다. */
  openApp: () => void
  /** 웹의 요금제 화면을 새 탭으로 연다. 확장 안에서는 결제하지 않는다. */
  openPlan: () => void
  /** 지금 보고 있는 탭을 캡처한다. */
  capture: () => Promise<Capture>
  /** 글의 언어. 주지 않으면 브라우저의 언어를 따른다. */
  locale?: PopupLocale
}

/** 저장하는(한) 페이지를 한 줄로 보이는 데 필요한 것. */
type Item = { title: string; site: string; imageUrl: string | null }

function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function itemOfCapture(capture: Extract<Capture, { kind: 'page' }>): Item {
  return {
    title: capture.page?.title ?? capture.tabTitle ?? capture.url,
    site: siteOf(capture.url),
    imageUrl: capture.page?.imageUrl ?? null,
  }
}

function itemOfContent(content: Content): Item {
  return {
    title: content.title ?? content.url,
    site: content.domain,
    imageUrl: content.imageUrl,
  }
}

const codeOf = (error: unknown): string => (error instanceof ApiError ? error.code : 'UNKNOWN')

/**
 * 서버가 읽기 전용 계정이라 거부했는가 (403 `PAID_PLAN_REQUIRED`, billing.md BILL-7). 확장은
 * 요금제를 미리 묻지 않는다 — 저장 요청의 답을 따른다.
 */
const isReadOnlyRefusal = (error: unknown): boolean =>
  error instanceof ApiError && error.code === ERROR_CODES.PAID_PLAN_REQUIRED

/**
 * 확장의 팝업 (디자인 RebomiExtension). 열면 바로 지금 페이지를 저장한다 (capture.md CAP-2) —
 * 캡처 전에 안내로 막지 않고, 결과에 추출 수준을 함께 보여 본문이 저장됐음을 알린다. 잘못
 * 눌렀으면 "실행 취소"로 휴지통에 보낸다.
 *
 * 확장에는 로그인 화면이 없다(account ACC-9). 로그인돼 있지 않으면 저장하지 않고 알리며,
 * 버튼으로 웹 로그인 페이지를 연다 — 열자마자 탭을 띄우면 팝업이 닫혀 이유를 알 수 없다.
 *
 * 체험이나 구독이 끝난 읽기 전용 계정의 저장은 서버가 거부한다(billing BILL-7). 그때는
 * "저장하지 못했어요" 대신 이유를 보이고, 버튼으로 웹의 요금제 화면을 연다.
 */
export function Popup({ client, tokens, openLogin, openApp, openPlan, capture, locale }: Props) {
  const session = useSession(client, tokens)
  const [language] = useState(() => locale ?? popupLocale(globalThis.navigator?.language))
  const t = COPY[language]

  return (
    <main className="rbx-pop" lang={language}>
      <div className="rbx-head">
        <h1 className="rbx-brand">Rebomi</h1>
        {/* 로그인하지 않았으면 웹 앱을 열어도 로그인 화면이다. 로그인 버튼 하나만 둔다. */}
        {session.status !== 'signed-out' && (
          <button type="button" className="rbx-text-button rbx-small" onClick={openApp}>
            {t.open}
            <Chevron />
          </button>
        )}
      </div>

      {session.status === 'checking' && <Status busy title={t.checking} />}

      {session.status === 'signed-in' && (
        <SavePage client={client} capture={capture} openPlan={openPlan} t={t} />
      )}

      {session.status === 'signed-out' && (
        <>
          <Status title={t.signin} sub={t.signinSub} />
          <div className="rbx-foot">
            <button type="button" className="rbx-button" onClick={openLogin}>
              {t.signinButton}
            </button>
          </div>
        </>
      )}

      {session.status === 'unreachable' && (
        <>
          <Status alert title={t.unreachable} sub={t.offlineSub} />
          <div className="rbx-foot">
            <button type="button" className="rbx-button" onClick={session.retry}>
              {t.retry}
            </button>
          </div>
        </>
      )}
    </main>
  )
}

function Chevron() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M9 6l6 6l-6 6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** 지금 무슨 상태인지 한 줄과, 있으면 설명 한 줄. 실패는 `alert` 으로 읽힌다. */
function Status({
  title,
  sub,
  busy = false,
  done = false,
  alert = false,
}: {
  title: string
  sub?: string
  busy?: boolean
  done?: boolean
  alert?: boolean
}) {
  return (
    <div role={alert ? 'alert' : 'status'}>
      <p className="rbx-status">
        {busy && <span className="rbx-spin" aria-hidden="true" />}
        {done && (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M5 12.5l4.5 4.5L19 7.5"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
        <span>{title}</span>
      </p>
      {sub && <p className="rbx-sub">{sub}</p>}
    </div>
  )
}

function ItemRow({ item, meta }: { item: Item; meta?: string }) {
  return (
    <div className="rbx-item">
      {item.imageUrl ? (
        <img className="rbx-thumb" src={item.imageUrl} alt="" />
      ) : (
        <div className="rbx-thumb" aria-hidden="true" />
      )}
      <div className="rbx-item-text">
        <div className="rbx-title">{item.title}</div>
        <div className="rbx-meta">{meta ? `${item.site} · ${meta}` : item.site}</div>
      </div>
    </div>
  )
}

function Foot({ children }: { children: ReactNode }) {
  return <div className="rbx-foot">{children}</div>
}

type SaveOutcome =
  | { kind: 'saved'; status: CreateContentStatus; content: Content }
  | { kind: 'blocked' }
  | { kind: 'read-only' }
  | { kind: 'failed'; code: string; item: Item | null }

/** 한 번의 저장 시도. 캡처가 끝나면 무엇을 저장하는지부터 알 수 있다. */
type Attempt = {
  number: number
  item: Promise<Item | null>
  outcome: Promise<SaveOutcome>
}

function startSave(client: Client, capture: () => Promise<Capture>, number: number): Attempt {
  const captured = capture()
  const item = captured.then(
    (result) => (result.kind === 'page' ? itemOfCapture(result) : null),
    () => null,
  )
  const outcome = (async (): Promise<SaveOutcome> => {
    try {
      const result = await captured
      if (result.kind === 'unsupported') return { kind: 'blocked' }
      const response = await client.saveContent(toSaveRequest(result))
      return { kind: 'saved', status: response.status, content: response.content }
    } catch (error) {
      if (isReadOnlyRefusal(error)) return { kind: 'read-only' }
      return { kind: 'failed', code: codeOf(error), item: await item }
    }
  })()
  return { number, item, outcome }
}

type View =
  | { kind: 'saving'; item: Item | null }
  | SaveOutcome
  | { kind: 'removing'; content: Content }
  | { kind: 'removed' }
  | { kind: 'remove-failed'; code: string; content: Content }

/**
 * 지금 페이지를 한 번 저장하고 결과를 보인다.
 *
 * 갱신이 거부돼 실패한 경우는 여기서 다루지 않는다 — 그때는 토큰이 지워져 팝업이
 * 로그인이 필요한 상태로 바뀌고 이 컴포넌트는 사라진다.
 */
function SavePage({
  client,
  capture,
  openPlan,
  t,
}: Pick<Props, 'client' | 'capture' | 'openPlan'> & { t: (typeof COPY)[PopupLocale] }) {
  const [view, setView] = useState<View>({ kind: 'saving', item: null })
  const [attempt, setAttempt] = useState(0)
  // 저장은 되돌릴 수 없는 요청이다. 개발 모드가 효과를 두 번 돌려도 시도마다 한 번만 보낸다.
  const running = useRef<Attempt | null>(null)

  useEffect(() => {
    let active = true
    let settled = false

    if (running.current?.number !== attempt) {
      running.current = startSave(client, capture, attempt)
    }
    const current = running.current
    void current.item.then((item) => {
      if (active && !settled && item) setView({ kind: 'saving', item })
    })
    void current.outcome.then((outcome) => {
      settled = true
      if (active) setView(outcome)
    })

    return () => {
      active = false
    }
  }, [client, capture, attempt])

  const saveAgain = () => {
    setView({ kind: 'saving', item: null })
    setAttempt((current) => current + 1)
  }

  /** 되돌리기: 방금 저장한(또는 이미 있던) 콘텐츠를 휴지통으로 보낸다. */
  const remove = (content: Content) => {
    setView({ kind: 'removing', content })
    client.trashContent(content.id).then(
      () => setView({ kind: 'removed' }),
      (error: unknown) => setView({ kind: 'remove-failed', code: codeOf(error), content }),
    )
  }

  const failureSub = (code: string) =>
    code === ERROR_CODES.NETWORK ? t.offlineSub : t.rejectedSub(code)

  switch (view.kind) {
    case 'saving':
      return (
        <>
          <Status busy title={t.saving} />
          {view.item && <ItemRow item={view.item} />}
        </>
      )

    case 'blocked':
      return <Status title={t.blocked} sub={t.blockedSub} />

    // 다시 시도해도 같은 답이다. 페이지 정보 줄도 다시 시도도 두지 않고 결제로 가는 길만 둔다.
    case 'read-only':
      return (
        <>
          <Status alert title={t.readOnly} sub={t.readOnlySub} />
          <Foot>
            <button type="button" className="rbx-button" onClick={openPlan}>
              {t.readOnlyButton}
            </button>
          </Foot>
        </>
      )

    case 'failed':
      return (
        <>
          <Status alert title={t.failed} sub={failureSub(view.code)} />
          {view.item && <ItemRow item={view.item} />}
          <Foot>
            <button type="button" className="rbx-button" onClick={saveAgain}>
              {t.retry}
            </button>
          </Foot>
        </>
      )

    case 'saved': {
      const copy = t.saved[view.status]
      const { content } = view
      return (
        <>
          <Status done={view.status === 'created'} title={copy.title} sub={copy.sub} />
          <ItemRow item={itemOfContent(content)} meta={t.extraction[content.extractionLevel]} />
          <Foot>
            <button type="button" className="rbx-text-button" onClick={() => remove(content)}>
              {copy.undo}
            </button>
          </Foot>
        </>
      )
    }

    case 'removing':
      return (
        <>
          <Status busy title={t.removing} />
          <ItemRow item={itemOfContent(view.content)} />
        </>
      )

    case 'remove-failed': {
      const { content } = view
      return (
        <>
          <Status alert title={t.removeFailed} sub={failureSub(view.code)} />
          <ItemRow item={itemOfContent(content)} />
          <Foot>
            <button type="button" className="rbx-button" onClick={() => remove(content)}>
              {t.retry}
            </button>
          </Foot>
        </>
      )
    }

    case 'removed':
      return (
        <>
          <Status title={t.removed} sub={t.removedSub} />
          <Foot>
            <button type="button" className="rbx-text-button" onClick={saveAgain}>
              {t.saveAgain}
            </button>
          </Foot>
        </>
      )
  }
}
