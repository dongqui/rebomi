'use client'

import { ApiError, type ApiClient } from '@rebomi/api-client'
import {
  ERROR_CODES,
  type BillingConfig,
  type PlanStatus,
  type Subscription,
} from '@rebomi/api-contract'
import Link from 'next/link'
import { useEffect, useId, useRef, useState } from 'react'
import { ACCOUNT_PATH, CONTACT_PATH } from '@/shell/app-shell'
import { useCopy, useLocale } from '@/shell/locale-context'
import { Button } from '@/ui/buttons'
import { Bone, Loading, TextBone } from '@/ui/skeleton'
import type { CheckoutGateway, CheckoutSignal } from './checkout'
import { PageFrame } from '@/ui/page-frame'

type Client = Pick<
  ApiClient,
  'getAccount' | 'getPlanStatus' | 'getBillingConfig' | 'syncSubscription'
>

/**
 * 결제를 마친 뒤 유료가 될 때까지 다시 묻는 간격. 결제 서비스가 권한을 모으는 쪽(RevenueCat)에
 * 구매를 알리는 데 시간이 걸릴 수 있다. 처음 한 번은 바로 묻고, 그 뒤로 이 간격마다 묻는다 —
 * 모두 다섯 번, 14초쯤이다. 서버의 제한(분당 20번)보다 한참 적다.
 */
export const SYNC_RETRY_DELAYS_MS: readonly number[] = [1500, 2500, 4000, 6000]

/**
 * 결제는 끝났는데 요금제에 반영되지 않은 채 화면을 떠난 것을 이 브라우저에 적어 두는 자리.
 * 돌아왔을 때 결제 버튼을 다시 내밀어 두 번 결제하게 하지 않으려는 것이다.
 */
export const PENDING_STORAGE_KEY = 'rebomi.billing.pending'

/** 적어 둔 것을 믿는 시간. 이보다 오래 반영되지 않았으면 결제 버튼을 다시 보인다. */
const PENDING_TTL_MS = 24 * 60 * 60 * 1000

function rememberPending(userId: string | null): void {
  try {
    if (userId === null) window.localStorage.removeItem(PENDING_STORAGE_KEY)
    else
      window.localStorage.setItem(PENDING_STORAGE_KEY, JSON.stringify({ userId, at: Date.now() }))
  } catch {
    // 저장소를 쓸 수 없는 브라우저다. 떠났다 돌아오면 결제 버튼이 다시 보일 뿐이다.
  }
}

function pendingFor(userId: string): boolean {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(PENDING_STORAGE_KEY) ?? 'null')
    if (typeof stored !== 'object' || stored === null) return false
    const { userId: owner, at } = stored as { userId?: unknown; at?: unknown }
    return owner === userId && typeof at === 'number' && Date.now() - at < PENDING_TTL_MS
  } catch {
    return false
  }
}

type Load =
  | { status: 'loading' }
  | { status: 'failed'; message: string }
  | {
      status: 'ready'
      userId: string
      plan: PlanStatus
      /** 결제의 공개 설정. 받지 못했으면 `'failed'` 다 — 요금제는 그래도 보인다. */
      config: BillingConfig | 'failed'
    }

type Pay =
  | { step: 'idle'; problem: 'openFailed' | 'payFailed' | null }
  | { step: 'opening' }
  /** 결제 화면이 떠 있다. */
  | { step: 'open' }
  /** 결제가 끝났다. 유료가 됐는지 서버에 묻는 중이다. */
  | { step: 'confirming' }
  /** 결제는 끝났고 아직 유료가 아니다. `still` 은 다시 확인해도 그대로였다는 것이다. */
  | { step: 'pending'; checking: boolean; still: boolean }
  | { step: 'done' }

const IDLE: Pay = { step: 'idle', problem: null }

/**
 * 유료의 AI 월 한도 (billing.md §2, 2026-12-07 결정 — 디자인 RebomiPlan의 "월 1,000개"). 서버는
 * 지금 요금제의 한도만 알려 주므로(`GET /me/plan`), 유료가 아닌 사용자에게 보이는 비교표에는 이
 * 수를 적는다. 서버의 값(`@rebomi/core` 의 `AI_LIMITS.paid`)이 바뀌면 같이 바꾼다.
 */
const PAID_AI_MONTHLY_LIMIT = 1000

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** 화면에 지금 적용된 밝기. 결제 화면을 같은 밝기로 연다. */
function shownTheme(): 'light' | 'dark' {
  const applied = document.documentElement.dataset.theme
  if (applied === 'light' || applied === 'dark') return applied
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

/** 서버가 준 주소를 링크로 쓰기 전에 본다. `https` 주소만 연다. */
function safeUrl(value: string | null): string | null {
  if (value === null) return null
  try {
    return new URL(value).protocol === 'https:' ? value : null
  } catch {
    return null
  }
}

const cardClass = 'rounded-[20px] border border-line bg-surface px-[22px] py-5'
const sectionTitleClass = 'mb-2.5 text-sm leading-[1.4] font-semibold text-muted'
const lineClass = 'mt-1 text-[15px] leading-normal text-sub'
const noteClass = 'mt-3 text-sm leading-normal text-muted'
const warnClass = 'mt-3.5 rounded-[14px] bg-fill px-4 py-3.5 text-[15px] leading-normal text-body'
const errClass = 'mt-3.5 rounded-[14px] bg-fill px-4 py-3.5 text-[15px] leading-normal text-danger'
/** `Button` 의 weak·M과 같은 모양의 링크. */
const weakLinkClass =
  'inline-flex h-[38px] items-center justify-center rounded-xl bg-fill px-3.5 text-[15px] leading-[1.252] font-semibold text-sub transition-[background-color] duration-[120ms] hover:bg-fill-pressed'

/**
 * 요금제 (디자인 RebomiPlan, billing.md BILL-4·§6).
 *
 * 지금 요금제와 체험의 남은 날, AI 처리 수와 한도를 보이고(`GET /me/plan`), 유료가 아니면 웹
 * 결제를 연다. 결제는 Paddle의 오버레이 결제 화면이 한다(`checkout`). 결제가 끝났다는 신호를
 * 받으면 서버에 구독 동기화를 요청해(`POST /billing/sync`) 요금제를 바로 바꾼다 — 판정은
 * 서버가 한다. 화면은 결제가 됐다고 스스로 유료로 바꾸지 않는다.
 *
 * - 결제 화면이 닫히거나 결제가 실패하면 요금제는 그대로다.
 * - 결제는 됐는데 서버가 아직 모르면(`retryDelaysMs` 만큼 다시 물은 뒤에도) "반영 중"이라고
 *   알리고 "다시 확인"을 둔다. 그동안 결제 버튼은 없다. 이 상태는 브라우저에 적어 두어
 *   떠났다 돌아와도 이어진다.
 * - 서버의 결제가 꺼져 있으면(`enabled: false` 또는 `paddle: null`) 버튼 대신 준비 중이라고
 *   알린다.
 * - 구독은 결제한 곳에서만 관리한다. 웹(Paddle)은 관리 주소로 보내고, 앱 스토어에서 결제한
 *   것은 웹에서 바꿀 수 없다고 알린다.
 *
 * 요금제를 화면들이 나눠 쥐고 있지 않아(화면마다 들어올 때 `GET /me` 를 받는다) 여기서 유료가
 * 되면 마이페이지와 가져오기 화면은 다음에 열 때 유료로 보인다.
 *
 * 요금제는 체험과 유료 둘이고 무료는 없다 (billing.md BILL-1, 2026-12-10). 체험이나 구독이 끝나고
 * 결제하지 않은 계정은 읽기 전용이다. 체험에는 한도가 없어 사용량 막대를 보이지 않는다.
 *
 * 디자인과 다른 것: 워드마크와 "마이페이지로"만 있는 상단 바 대신 `/app` 의 앱 틀 안에 놓고
 * 돌아가는 링크를 제목 위에 둔다. 가격은 서버의 설정값이고 없으면 줄을 뺀다. 유료의 월 한도는
 * 서버가 준 수를 적고, 유료가 아니라 서버가 주지 않을 때만 디자인의 수(`PAID_AI_MONTHLY_LIMIT`)를
 * 적는다. 결제 문제, 결제한 곳과 관리 안내, 준비 중, 반영 중은 코드에서 먼저 정하고 디자인에 넣었다 (#212).
 */
export function PlanScreen({
  client,
  checkout,
  retryDelaysMs = SYNC_RETRY_DELAYS_MS,
}: {
  client: Client
  checkout: CheckoutGateway
  retryDelaysMs?: readonly number[]
}) {
  const copy = useCopy()
  const locale = useLocale()
  const t = copy.plan
  const nowId = useId()
  const buyId = useId()
  const cmpId = useId()
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [pay, setPay] = useState<Pay>(IDLE)
  const alive = useRef(true)
  // 이번에 연 결제 화면에서 있었던 일. 상태는 다음 그리기에야 바뀌므로 따로 쥔다.
  const completed = useRef(false)
  const paymentFailed = useRef(false)
  const opening = useRef(false)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  /**
   * 서버에 구독을 다시 읽으라고 하고 유료가 됐는지 본다. 아니면 `delays` 만큼 다시 묻는다.
   * 실패한 요청도 "아직"으로 본다 — 결제는 이미 끝났고, 여기서 할 수 있는 것은 다시 묻는 것뿐이다.
   */
  async function confirm(userId: string, delays: readonly number[]): Promise<boolean> {
    for (let tries = 0; ; tries += 1) {
      const next = await client.syncSubscription().catch(() => null)
      if (!alive.current) return false
      if (next?.plan === 'paid') {
        rememberPending(null)
        setLoad((current) =>
          current.status === 'ready' && current.userId === userId
            ? { ...current, plan: next }
            : current,
        )
        setPay({ step: 'done' })
        return true
      }
      const delay = delays[tries]
      if (delay === undefined) return false
      await wait(delay)
      if (!alive.current) return false
    }
  }

  useEffect(() => {
    let cancelled = false

    Promise.all([
      client.getAccount(),
      client.getPlanStatus(),
      client.getBillingConfig().catch(() => 'failed' as const),
    ]).then(
      ([account, plan, config]) => {
        if (cancelled) return
        setLoad({ status: 'ready', userId: account.id, plan, config })
        if (plan.plan === 'paid') {
          rememberPending(null)
        } else if (pendingFor(account.id)) {
          // 결제를 마치고 반영되기 전에 떠났던 것이다. 한 번 더 묻는다.
          setPay({ step: 'pending', checking: true, still: false })
          void confirm(account.id, []).then((paid) => {
            if (!paid && alive.current) setPay({ step: 'pending', checking: false, still: false })
          })
        }
      },
      (error: unknown) => {
        if (cancelled) return
        const unreachable = error instanceof ApiError && error.code === ERROR_CODES.NETWORK
        setLoad({
          status: 'failed',
          message: unreachable ? copy.errors.unreachable : t.loadFailed,
        })
      },
    )

    return () => {
      cancelled = true
    }
    // `confirm` 은 그릴 때마다 새로 생기지만 쥐는 것은 `client` 와 ref뿐이다.
  }, [client, attempt, copy, t])

  function reload() {
    setLoad({ status: 'loading' })
    setAttempt((current) => current + 1)
  }

  function onSignal(userId: string, signal: CheckoutSignal) {
    if (!alive.current) {
      // 결제 화면을 띄운 채 이 화면을 떠났다. 결제가 끝났으면 적어 두고 서버에 한 번 알린다 —
      // 돌아왔을 때 결제 버튼 대신 "반영 중"으로 이어진다.
      if (signal === 'completed' && !completed.current) {
        completed.current = true
        rememberPending(userId)
        client.syncSubscription().then(
          (next) => {
            if (next.plan === 'paid') rememberPending(null)
          },
          () => {},
        )
      }
      return
    }
    if (signal === 'payment_failed') {
      paymentFailed.current = true
      return
    }
    if (signal === 'closed') {
      // 결제를 마친 뒤에 닫은 것이면 그대로 둔다. 확인은 이미 돌고 있다.
      if (!completed.current)
        setPay({ step: 'idle', problem: paymentFailed.current ? 'payFailed' : null })
      return
    }
    if (completed.current) return
    completed.current = true
    rememberPending(userId)
    setPay({ step: 'confirming' })
    void confirm(userId, retryDelaysMs).then((paid) => {
      if (!paid && alive.current) setPay({ step: 'pending', checking: false, still: false })
    })
  }

  async function subscribe(userId: string, paddle: NonNullable<BillingConfig['paddle']>) {
    if (opening.current) return
    opening.current = true
    completed.current = false
    paymentFailed.current = false
    setPay({ step: 'opening' })
    try {
      await checkout.open({
        paddle,
        userId,
        locale,
        theme: shownTheme(),
        onSignal: (signal) => onSignal(userId, signal),
      })
      if (alive.current)
        setPay((current) => (current.step === 'opening' ? { step: 'open' } : current))
    } catch {
      if (alive.current) setPay({ step: 'idle', problem: 'openFailed' })
    } finally {
      opening.current = false
    }
  }

  async function recheck(userId: string) {
    setPay({ step: 'pending', checking: true, still: false })
    const paid = await confirm(userId, [])
    if (!paid && alive.current) setPay({ step: 'pending', checking: false, still: true })
  }

  return (
    <PageFrame
      head={
        <>
          <Link
            href={ACCOUNT_PATH}
            className="mb-2 inline-flex min-h-8 items-center text-[15px] text-link hover:underline"
          >
            {t.back}
          </Link>
          <h1 className="mb-3 text-[30px] leading-[1.15] font-bold tracking-[-0.015em] text-strong roomy:text-[40px] desk:text-[32px]">
            {t.title}
          </h1>
          <p className="text-sub">{t.sub}</p>
        </>
      }
    >
      {load.status === 'loading' && (
        <Loading label={copy.home.loading}>
          <PlanSkeleton />
        </Loading>
      )}

      {load.status === 'failed' && (
        <div className="mt-7">
          <p role="alert" className="text-danger">
            {load.message}
          </p>
          <div className="mt-3">
            <Button variant="weak" size="M" onClick={reload}>
              {copy.home.retry}
            </Button>
          </div>
        </div>
      )}

      {load.status === 'ready' && (
        <>
          <section className="mt-7" aria-labelledby={nowId}>
            <h2 id={nowId} className={sectionTitleClass}>
              {t.nowTitle}
            </h2>
            <CurrentPlan plan={load.plan} started={pay.step === 'done'} />
          </section>

          {load.plan.plan !== 'paid' && (
            <section className="mt-7" aria-labelledby={buyId}>
              <h2 id={buyId} className={sectionTitleClass}>
                {t.buyTitle}
              </h2>
              <Buy
                config={load.config}
                pay={pay}
                onSubscribe={(paddle) => void subscribe(load.userId, paddle)}
                onRecheck={() => void recheck(load.userId)}
                onReload={reload}
              />
            </section>
          )}

          <section className="mt-7" aria-labelledby={cmpId}>
            <h2 id={cmpId} className={sectionTitleClass}>
              {t.cmpTitle}
            </h2>
            <Compare plan={load.plan} />
          </section>
        </>
      )}
    </PageFrame>
  )
}

/**
 * 불러오는 동안의 요금제 화면. 유료가 아닌 사용자가 보는 세 묶음(지금 요금제·구독하기·비교)과
 * 같은 상자를 쓴다 — 지금 요금제에는 이름과 설명 줄만 있고(사용량 막대는 유료에만 있다),
 * 구독하기에는 가격이 있는 모양이다. 유료면 구독하기 묶음이 없고 사용량과 구독 정보가 붙어
 * 높이가 다르다.
 */
function PlanSkeleton() {
  const t = useCopy().plan
  const cell = 'border-t border-line py-3'

  return (
    <>
      <section className="mt-7">
        <h2 className={sectionTitleClass}>{t.nowTitle}</h2>
        <div className={cardClass}>
          <p className="text-[22px] leading-[1.3] font-bold">
            <TextBone className="w-16" />
          </p>
          <p className={lineClass}>
            <TextBone className="w-72 max-w-full" />
          </p>
        </div>
      </section>

      <section className="mt-7">
        <h2 className={sectionTitleClass}>
          <TextBone className="w-16" />
        </h2>
        <div className={cardClass}>
          <p className="text-[28px] leading-[1.2] font-bold">
            <TextBone className="w-28" />
          </p>
          <p className={lineClass}>
            <TextBone className="w-56 max-w-full" />
          </p>
          <div className="mt-[18px] flex">
            <Bone className="h-12 flex-1 rounded-[14px]" />
          </div>
          <p className={noteClass}>
            <TextBone className="w-36" />
          </p>
        </div>
      </section>

      <section className="mt-7">
        <h2 className={sectionTitleClass}>{t.cmpTitle}</h2>
        <div className={cardClass}>
          <table className="w-full border-collapse text-[15px] leading-normal">
            <thead>
              <tr className="text-sm">
                <td className="pb-3" />
                <td className="pb-3">
                  <TextBone className="w-8" />
                </td>
                <td className="pb-3">
                  <TextBone className="w-8" />
                </td>
              </tr>
            </thead>
            <tbody>
              {Object.keys(t.rows).map((row) => (
                <tr key={row}>
                  <td className={`${cell} w-[44%]`}>
                    <TextBone className="w-20" />
                  </td>
                  <td className={cell}>
                    <TextBone className="w-12" />
                  </td>
                  <td className={cell}>
                    <TextBone className="w-16" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {/* 비교표 아래의 안내는 넓은 화면에서 세 줄이다. */}
          <p className={noteClass}>
            <TextBone className="w-full" />
            <TextBone className="w-full" />
            <TextBone className="w-1/2" />
          </p>
        </div>
      </section>
    </>
  )
}

/** 지금 요금제: 이름, 남은 날이나 갱신일, 유료면 이번 달 AI 처리 수와 구독 정보. */
function CurrentPlan({ plan, started }: { plan: PlanStatus; started: boolean }) {
  const copy = useCopy()
  const t = copy.plan
  const { trial } = plan
  // 사용량은 유료에만 보인다. 체험에는 한도가 없고(`limit` 이 null) 읽기 전용에는 AI 처리가 없다.
  const ai =
    plan.plan === 'paid' && plan.ai !== null && plan.ai.limit !== null
      ? { ...plan.ai, limit: plan.ai.limit }
      : null
  const subscription = plan.plan === 'paid' ? plan.subscription : null
  const until = subscription?.expiresAt ? new Date(subscription.expiresAt) : null
  const ending = subscription !== null && !subscription.willRenew && until !== null

  const side =
    plan.plan === 'trial' && trial
      ? t.trialSide(trial.daysLeft)
      : until === null
        ? ''
        : ending
          ? t.endsSide(until)
          : t.renewsSide(until)

  const percent = ai ? Math.min(100, Math.round((ai.used / ai.limit) * 100)) : 0

  return (
    <div data-testid="plan-current" className={cardClass}>
      <div className="flex items-baseline justify-between gap-3">
        <p data-testid="plan-name" className="text-[22px] leading-[1.3] font-bold text-strong">
          {copy.account.plans[plan.plan]}
        </p>
        {side !== '' && (
          <span data-testid="plan-side" className="text-[15px] text-sub">
            {side}
          </span>
        )}
      </div>
      <p className={lineClass}>{t.lines[plan.plan]}</p>

      {started && (
        <p role="status" className={warnClass}>
          {t.started}
        </p>
      )}

      {ai && (
        <div>
          <div
            role="progressbar"
            aria-label={t.usage}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="mt-4 h-2 overflow-hidden rounded-full bg-fill-pressed"
          >
            <div className="h-full rounded-full bg-brand" style={{ width: `${percent}%` }} />
          </div>
          <div className="mt-2 flex justify-between gap-3 text-sm leading-normal text-sub">
            <span>{t.usage}</span>
            <span data-testid="plan-usage" className="tabular-nums">
              {t.usageText(ai.used, ai.limit)}
            </span>
          </div>
        </div>
      )}

      {ai && ai.used >= ai.limit && <p className={warnClass}>{t.over}</p>}
      {ending && <p className={warnClass}>{t.ending(until)}</p>}
      {subscription?.billingIssue && (
        <p role="alert" className={errClass}>
          {t.billingIssue}
        </p>
      )}
      {subscription && <Manage subscription={subscription} />}
    </div>
  )
}

/**
 * 구독을 결제한 곳과 관리하는 길. 구독은 결제한 곳에서만 바꿀 수 있다 — 웹은 Paddle의 관리
 * 화면으로 보내고, 앱 스토어에서 결제한 것은 웹에서 해지할 수 없다고 알린다.
 */
function Manage({ subscription }: { subscription: Subscription }) {
  const t = useCopy().plan
  const { store } = subscription
  const url = safeUrl(subscription.managementUrl)
  const label = store === 'paddle' ? t.manage : store === 'other' ? null : t.manageStore[store]

  return (
    <div data-testid="plan-manage" className="mt-4 border-t border-line pt-4">
      <p className="text-[15px] leading-normal text-body">{t.paidVia[store]}</p>
      <p className="mt-1 text-sm leading-normal text-muted">{t.manageHint[store]}</p>
      {store === 'paddle' && url === null && (
        <p className="mt-1 text-sm leading-normal text-muted">{t.manageUnavailable}</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
        {label !== null && url !== null && (
          <a href={url} target="_blank" rel="noopener noreferrer" className={weakLinkClass}>
            {label}
          </a>
        )}
        {(store === 'other' || (store === 'paddle' && url === null)) && (
          <Link href={CONTACT_PATH} className={weakLinkClass}>
            {t.contact}
          </Link>
        )}
      </div>
    </div>
  )
}

/** 구독하기: 가격과 결제 버튼. 결제가 꺼져 있거나 반영을 기다리는 동안에는 버튼이 없다. */
function Buy({
  config,
  pay,
  onSubscribe,
  onRecheck,
  onReload,
}: {
  config: BillingConfig | 'failed'
  pay: Pay
  onSubscribe: (paddle: NonNullable<BillingConfig['paddle']>) => void
  onRecheck: () => void
  onReload: () => void
}) {
  const copy = useCopy()
  const t = copy.plan

  if (pay.step === 'confirming') {
    return (
      <div className={cardClass}>
        <p role="status" data-testid="plan-confirming" className="text-body">
          {t.confirming}
        </p>
      </div>
    )
  }

  if (pay.step === 'pending') {
    return (
      <div data-testid="plan-pending" className={cardClass}>
        <p role="status" className="text-body">
          {t.pending}
        </p>
        {pay.still && (
          <p role="alert" className={errClass}>
            {t.stillPending}
          </p>
        )}
        <div className="mt-[18px] flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button
            variant="weak"
            size="M"
            disabled={pay.checking}
            aria-busy={pay.checking}
            onClick={onRecheck}
          >
            {pay.checking ? t.rechecking : t.recheck}
          </Button>
          <Link href={CONTACT_PATH} className="text-[15px] text-link hover:underline">
            {t.contact}
          </Link>
        </div>
      </div>
    )
  }

  if (config === 'failed') {
    return (
      <div className={cardClass}>
        <p role="alert" className="text-danger">
          {t.configFailed}
        </p>
        <div className="mt-3">
          <Button variant="weak" size="M" onClick={onReload}>
            {copy.home.retry}
          </Button>
        </div>
      </div>
    )
  }

  const price = config.monthlyPriceLabel
  const paddle = config.enabled ? config.paddle : null
  const busy = pay.step === 'opening' || pay.step === 'open'
  const problem = pay.step === 'idle' ? pay.problem : null

  return (
    <div className={cardClass}>
      {/* 가격은 서버의 설정값이다. 설정이 비어 있으면 줄이 없다. */}
      {price !== null && (
        <p data-testid="plan-price" className="text-[28px] leading-[1.2] font-bold text-strong">
          {price}
        </p>
      )}

      {paddle === null ? (
        <p data-testid="plan-not-ready" className={price === null ? 'text-body' : lineClass}>
          {t.notReady}
        </p>
      ) : (
        <>
          <p className={price === null ? 'text-[15px] leading-normal text-sub' : lineClass}>
            {t.buyDesc}
          </p>
          {problem !== null && (
            <p role="alert" className={errClass}>
              {problem === 'openFailed' ? t.openFailed : t.payFailed}
            </p>
          )}
          <div className="mt-[18px] flex">
            <Button fullWidth disabled={busy} aria-busy={busy} onClick={() => onSubscribe(paddle)}>
              {pay.step === 'opening' ? t.opening : t.subscribe}
            </Button>
          </div>
          <p className={noteClass}>{t.noteWeb}</p>
        </>
      )}
    </div>
  )
}

/**
 * 체험과 유료의 차이 (디자인 RebomiPlan의 비교표). 다른 것은 AI 한도뿐이다 — 체험은 한도가
 * 없고 유료는 월 한도가 있다. 표 아래에 체험이 끝난 뒤(읽기 전용)를 적는다.
 */
function Compare({ plan }: { plan: PlanStatus }) {
  const t = useCopy().plan
  // 유료면 서버가 준 한도를, 아니면 정해진 수를 적는다 (`PAID_AI_MONTHLY_LIMIT`).
  const paidLimit = (plan.plan === 'paid' ? plan.ai?.limit : null) ?? PAID_AI_MONTHLY_LIMIT

  const rows: [string, string, string][] = [
    [t.rows.saving, t.unlimited, t.unlimited],
    [t.rows.keyword, t.yes, t.yes],
    [t.rows.resurfacing, t.yes, t.yes],
    [t.rows.ai, t.noLimit, t.paidAi(paidLimit)],
    [t.rows.importing, t.unlimited, t.unlimited],
  ]
  const cell = 'border-t border-line py-3 text-left align-top font-normal'

  return (
    <div className={cardClass}>
      <table className="w-full border-collapse text-[15px] leading-normal">
        <thead>
          <tr className="text-sm text-muted">
            <td className="pb-3" />
            <th scope="col" className="pb-3 text-left font-semibold">
              {t.trial}
            </th>
            <th scope="col" className="pb-3 text-left font-semibold">
              {t.paid}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, trial, paid]) => (
            <tr key={name}>
              <th scope="row" className={`${cell} w-[44%] text-sub`}>
                {name}
              </th>
              <td className={`${cell} text-body`}>{trial}</td>
              <td className={`${cell} text-body`}>{paid}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={noteClass}>{t.afterTrialNote(paidLimit)}</p>
    </div>
  )
}
