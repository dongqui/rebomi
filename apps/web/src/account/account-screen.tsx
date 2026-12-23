'use client'

import { ApiError, type ApiClient } from '@rebomi/api-client'
import {
  ACCOUNT_NAME_MAX_LENGTH,
  ERROR_CODES,
  type Account,
  type DataExport,
  type PlanStatus,
  type Subscription,
} from '@rebomi/api-contract'
import Link from 'next/link'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useSession } from '@/auth/session'
import { LEGAL_PATHS } from '@/legal/copy'
import { CONTACT_PATH, IMPORT_PATH, PLAN_PATH, RESURFACING_SETTINGS_PATH } from '@/shell/app-shell'
import { useCopy } from '@/shell/locale-context'
import type { AppCopy } from '@/shell/copy'
import { THEMES, useTheme } from '@/theme/theme'
import { Button } from '@/ui/buttons'
import { ConfirmDialog } from '@/ui/confirm-dialog'
import { Bone, Loading, TextBone } from '@/ui/skeleton'
import { PageFrame } from '@/ui/page-frame'

type Client = Pick<
  ApiClient,
  'getAccount' | 'getPlanStatus' | 'updateAccountName' | 'exportData' | 'deleteAccount'
>

type Load =
  | { status: 'loading' }
  | { status: 'failed'; message: string }
  | { status: 'ready'; account: Account }

/** 이름 자리에 보일 말. 이름이 없으면 이메일의 `@` 앞부분이다 (mypage.md §5). */
export function displayName(account: Pick<Account, 'name' | 'email'>): string {
  const name = account.name?.trim()
  if (name) return name
  const at = account.email.indexOf('@')
  return at > 0 ? account.email.slice(0, at) : account.email
}

type NameProblem = 'empty' | 'too_long'

/** 서버와 같은 규칙: 앞뒤 공백을 떼고 1~50자 (`updateAccountNameRequestSchema`). */
function nameProblem(draft: string): NameProblem | null {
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

function isUnreachable(error: unknown): boolean {
  return error instanceof ApiError && error.code === ERROR_CODES.NETWORK
}

function problemMessage(problem: NameProblem, copy: AppCopy): string {
  return problem === 'empty' ? copy.account.nameEmpty : copy.account.nameHint
}

const Section = ({ title, children }: { title: string; children: (id: string) => ReactNode }) => {
  const id = useId()
  return (
    <section className="mt-8">
      <h2 id={id} className="mb-2.5 text-sm leading-[1.4] font-semibold text-muted">
        {title}
      </h2>
      {children(id)}
    </section>
  )
}

/**
 * 받은 데이터를 브라우저가 파일로 저장하게 한다. 파일 이름의 날짜는 서버가 내보낸 날이다
 * (`GET /me/export` 의 `Content-Disposition` 과 같은 이름).
 */
function saveExportFile(data: DataExport): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  )
  const link = document.createElement('a')
  link.href = url
  link.download = `rebomi-export-${data.exportedAt.slice(0, 10)}.json`
  document.body.append(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

const cardClass = 'overflow-hidden rounded-[20px] border border-line bg-surface'

/**
 * 마이페이지 (디자인 RebomiAccount, mypage.md MY-1~5, MY-7).
 *
 * 디자인의 화면은 워드마크와 "홈으로"만 있는 상단 바를 따로 갖지만, 여기서는 `/app` 의 다른
 * 화면처럼 앱 틀 안에 놓는다 — 홈으로 가는 길은 틀의 내비게이션에 이미 있다.
 *
 * 구독 카드는 지금 요금제의 이름과 한 줄 설명, 요금제 화면(`/app/plan`)으로 가는 링크다
 * (billing.md BILL-4). 디자인의 버튼은 결제한 곳의 관리 화면으로 바로 보내지만, 여기서는 어느
 * 요금제든 요금제 화면으로 간다 — 결제와 구독 관리가 그 화면에 있다. 디자인의 "구독 계속하기"
 * (해지 예약을 되돌리기)는 없다. 요금제 이름은 mypage.md MY-5의 이름(체험·유료·읽기 전용)이고
 * 디자인과 같다. 체험은 남은 날만 보이고 사용량은 보이지 않는다.
 *
 * 묶음은 디자인과 같은 순서다: 구독, 재노출(재노출 설정으로 가는 줄), 화면(테마), 내 데이터
 * (북마크 가져오기, 데이터 내보내기 — account.md ACC-4), 고객센터(문의하기 — MY-6, 이용약관,
 * 개인정보 처리방침). 디자인의 고객센터 묶음에 있는 "도움말" 줄은 만들지 않는다 (mypage.md §2).
 * 로그아웃 아래에 조용한 붉은 글자의 계정 삭제가 있고, 확인 대화상자에서 계정 이메일을 써야
 * 한다 (account.md ACC-5).
 *
 * 이메일 아래에 로그인 수단 줄("Google로 로그인함")이 있다 (mypage.md MY-8). 버전 표기는 디자인
 * 에서도 앱 화면에만 있다.
 */
export function AccountScreen({ client }: { client: Client }) {
  const copy = useCopy()
  const { signOut } = useSession()
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [signingOut, setSigningOut] = useState(false)
  // 구독 카드의 설명 줄에 쓴다. 받지 못해도 요금제 이름과 링크는 보인다.
  const [planStatus, setPlanStatus] = useState<PlanStatus | null>(null)
  // 받는 중에는 설명 줄의 자리를 잡아 둔다. 받았거나 받지 못했으면 true다.
  const [planSettled, setPlanSettled] = useState(false)

  useEffect(() => {
    let cancelled = false
    client.getPlanStatus().then(
      (status) => {
        if (cancelled) return
        setPlanStatus(status)
        setPlanSettled(true)
      },
      () => {
        if (!cancelled) setPlanSettled(true)
      },
    )
    return () => {
      cancelled = true
    }
  }, [client, attempt])

  useEffect(() => {
    let cancelled = false
    client.getAccount().then(
      (account) => {
        if (!cancelled) setLoad({ status: 'ready', account })
      },
      (error: unknown) => {
        if (cancelled) return
        setLoad({
          status: 'failed',
          message: isUnreachable(error) ? copy.errors.unreachable : copy.account.loadFailed,
        })
      },
    )
    return () => {
      cancelled = true
    }
  }, [client, attempt, copy])

  return (
    <PageFrame
      head={
        <>
          <h1 className="mb-[22px] text-[30px] leading-[1.15] font-bold tracking-[-0.015em] text-strong roomy:mb-7 roomy:text-[40px] desk:text-[32px]">
            {copy.account.title}
          </h1>
        </>
      }
    >
      {load.status === 'loading' && (
        <Loading label={copy.home.loading}>
          <IdentitySkeleton />
          <section className="mt-8">
            <h2 className="mb-2.5 text-sm leading-[1.4] font-semibold text-muted">
              {copy.account.subTitle}
            </h2>
            <PlanCardSkeleton />
          </section>
        </Loading>
      )}

      {load.status === 'failed' && (
        <div>
          <p role="alert" className="text-danger">
            {load.message}
          </p>
          <div className="mt-3">
            <Button
              variant="weak"
              size="M"
              onClick={() => {
                setLoad({ status: 'loading' })
                setAttempt((current) => current + 1)
              }}
            >
              {copy.home.retry}
            </Button>
          </div>
        </div>
      )}

      {load.status === 'ready' && (
        <>
          <Identity
            account={load.account}
            onSave={async (name) => {
              const account = await client.updateAccountName(name)
              setLoad({ status: 'ready', account })
            }}
          />

          <Section title={copy.account.subTitle}>
            {() => (
              <PlanCard
                plan={planStatus?.plan ?? load.account.plan}
                status={planStatus}
                pending={!planSettled}
              />
            )}
          </Section>
        </>
      )}

      <Section title={copy.account.resurfacing}>
        {() => (
          <div className={cardClass}>
            <LinkRow href={RESURFACING_SETTINGS_PATH} label={copy.account.resurfacingSettings} />
          </div>
        )}
      </Section>

      <Section title={copy.account.appearance}>{(id) => <ThemeCard labelledBy={id} />}</Section>

      <Section title={copy.account.data}>{() => <DataCard client={client} />}</Section>

      <Section title={copy.account.support}>
        {() => (
          <div className={cardClass}>
            <LinkRow href={CONTACT_PATH} label={copy.account.contact} />
            <LinkRow href={LEGAL_PATHS.terms} label={copy.account.terms} />
            <LinkRow href={LEGAL_PATHS.privacy} label={copy.account.privacy} />
          </div>
        )}
      </Section>

      <div className="mt-8 flex flex-col items-start gap-1.5">
        <Button
          variant="weak"
          disabled={signingOut}
          onClick={() => {
            setSigningOut(true)
            void signOut()
          }}
        >
          {copy.account.signOut}
        </Button>
        {/* 확인할 이메일을 알아야 하므로 계정 정보를 받은 뒤에만 있다. */}
        {load.status === 'ready' && (
          <DeleteAccount
            client={client}
            email={load.account.email}
            subscription={planStatus?.subscription ?? null}
          />
        )}
      </div>
    </PageFrame>
  )
}

/**
 * 구독 카드의 설명 줄. 알 수 없으면(요금제 상태를 받지 못했다) null이다. 읽기 전용의 줄은
 * 요금제 상태가 없어도 계정 정보만으로 정해진다.
 */
function planLine(plan: Account['plan'], status: PlanStatus | null, copy: AppCopy): string | null {
  const lines = copy.account.planLines
  if ((status?.plan ?? plan) === 'read_only') return lines.readOnly
  if (status === null) return null
  if (status.plan === 'trial') return status.trial ? lines.trial(status.trial.daysLeft) : null
  const subscription = status.subscription
  if (subscription === null) return null
  if (subscription.billingIssue) return lines.billingIssue
  if (subscription.expiresAt === null) return null
  const until = new Date(subscription.expiresAt)
  return subscription.willRenew ? lines.renews(until) : lines.ends(until)
}

/**
 * 구독 카드 (디자인 RebomiAccount): 요금제 이름, 한 줄 설명, 요금제 화면으로 가는 링크.
 * 유료가 아니면 링크를 채워서 강조하고, 유료면 조용한 모양으로 둔다. 링크의 이름은 읽기 전용이면
 * "구독하기", 체험이면 "플랜 보기", 유료면 "구독 관리"다.
 */
function PlanCard({
  plan,
  status,
  pending = false,
}: {
  plan: Account['plan']
  status: PlanStatus | null
  /** 요금제 상태를 아직 받는 중이다. 설명 줄의 자리를 잡아 둔다. */
  pending?: boolean
}) {
  const copy = useCopy()
  const line = planLine(plan, status, copy)
  const paid = plan === 'paid'
  const linkLabel = paid
    ? copy.account.manageSub
    : plan === 'read_only'
      ? copy.account.subscribe
      : copy.account.seePlans

  return (
    <div className={cardClass}>
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3.5 px-5 py-[18px]">
        <div className="min-w-0 flex-[1_1_220px]">
          <div data-testid="account-plan" className="text-xl leading-[1.3] font-bold text-strong">
            {copy.account.plans[plan]}
          </div>
          {line !== null && (
            <div
              data-testid="account-plan-line"
              className="mt-0.5 text-[15px] leading-[1.45] text-sub"
            >
              {line}
            </div>
          )}
          {line === null && pending && (
            <div aria-hidden="true" className="mt-0.5 text-[15px] leading-[1.45]">
              <TextBone className="w-44 max-w-full" />
            </div>
          )}
        </div>
        <Link
          href={PLAN_PATH}
          className={`inline-flex h-[38px] flex-none items-center justify-center rounded-xl px-3.5 text-[15px] leading-[1.252] font-semibold transition-[background-color,opacity] duration-[120ms] ${
            paid
              ? 'bg-fill text-sub hover:bg-fill-pressed'
              : 'bg-brand text-on-brand hover:opacity-90'
          }`}
        >
          {linkLabel}
        </Link>
      </div>
    </div>
  )
}

/** 불러오는 동안의 구독 카드. 설명 줄이 있는 카드와 같은 높이다. */
function PlanCardSkeleton() {
  return (
    <div className={cardClass}>
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3.5 px-5 py-[18px]">
        <div className="min-w-0 flex-[1_1_220px]">
          <div className="text-xl leading-[1.3] font-bold">
            <TextBone className="w-20" />
          </div>
          <div className="mt-0.5 text-[15px] leading-[1.45]">
            <TextBone className="w-44 max-w-full" />
          </div>
        </div>
        <Bone className="h-[38px] w-24 flex-none rounded-xl" />
      </div>
    </div>
  )
}

/** 불러오는 동안의 머리글자·이름·이메일·로그인 수단. `Identity` 와 같은 상자를 쓴다. */
function IdentitySkeleton() {
  return (
    <div className="flex items-start gap-4">
      <Bone className="size-[60px] flex-none rounded-full" />
      <div className="min-w-0 flex-1">
        <div className="flex min-h-8 items-center text-[22px] leading-[1.3] font-bold">
          <TextBone className="w-32" />
        </div>
        <div className="text-base">
          <TextBone className="w-48 max-w-full" />
        </div>
        <div className="mt-0.5 text-[13px]">
          <TextBone className="w-28 max-w-full" />
        </div>
      </div>
    </div>
  )
}

/** 다른 화면으로 가는 줄 (문의하기, 재노출 설정). */
function LinkRow({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="flex min-h-14 items-center justify-between gap-3 border-t border-line py-2 pr-4 pl-5 text-strong transition-[background-color] duration-[120ms] first:border-t-0 hover:bg-fill"
    >
      <span>{label}</span>
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="flex-none text-muted"
      >
        <path d="M9 6l6 6-6 6" />
      </svg>
    </Link>
  )
}

/** 머리글자, 이름(고치기), 이메일. 이메일은 글자일 뿐이고 고칠 수 없다 (MY-4). */
function Identity({
  account,
  onSave,
}: {
  account: Account
  onSave: (name: string) => Promise<void>
}) {
  const copy = useCopy()
  const inputId = useId()
  const hintId = useId()
  const editButton = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // 서버가 돌려준 실패. 입력을 고치면 지운다.
  const [failure, setFailure] = useState<string | null>(null)

  const name = displayName(account)
  const editing = draft !== null

  // 편집을 닫으면 초점을 "고치기"로 돌려준다.
  useEffect(() => {
    if (!editing && restoreFocus.current) {
      restoreFocus.current = false
      editButton.current?.focus()
    }
  }, [editing])

  function close() {
    restoreFocus.current = true
    setDraft(null)
    setFailure(null)
  }

  const problem = editing ? nameProblem(draft) : null
  const hint = problem ? problemMessage(problem, copy) : (failure ?? copy.account.nameHint)
  const bad = problem !== null || failure !== null

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (draft === null || saving || nameProblem(draft)) return

    setSaving(true)
    setFailure(null)
    try {
      await onSave(draft.trim())
      close()
    } catch (error) {
      const rejected = serverNameProblem(error)
      setFailure(
        rejected
          ? problemMessage(rejected, copy)
          : isUnreachable(error)
            ? copy.errors.unreachable
            : copy.account.saveFailed,
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex items-start gap-4">
      <div
        aria-hidden="true"
        className="flex size-[60px] flex-none items-center justify-center rounded-full bg-fill-pressed text-2xl font-bold text-strong"
      >
        {(Array.from(name)[0] ?? '').toUpperCase()}
      </div>

      <div className="min-w-0 flex-1">
        {editing ? (
          <form noValidate onSubmit={(event) => void submit(event)} className="mb-1.5">
            <label
              htmlFor={inputId}
              className="mb-1.5 block text-sm leading-[1.4] font-semibold text-muted"
            >
              {copy.account.nameLabel}
            </label>
            <input
              id={inputId}
              type="text"
              autoComplete="name"
              autoFocus
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value)
                setFailure(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') close()
              }}
              aria-invalid={bad}
              aria-describedby={hintId}
              className={`block h-12 w-full max-w-80 rounded-[14px] border bg-surface px-3.5 text-[17px] text-strong ${
                bad ? 'border-danger' : 'border-line'
              }`}
            />
            <p
              id={hintId}
              role={bad ? 'alert' : undefined}
              className={`mt-1.5 text-[13px] leading-normal ${bad ? 'text-danger' : 'text-muted'}`}
            >
              {hint}
            </p>
            <div className="mt-2.5 flex gap-2">
              <Button type="submit" size="M" disabled={problem !== null || saving}>
                {copy.account.save}
              </Button>
              <Button variant="weak" size="M" onClick={close}>
                {copy.account.cancel}
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
            <div
              data-testid="account-name"
              className="text-[22px] leading-[1.3] font-bold [overflow-wrap:anywhere] text-strong"
            >
              {name}
            </div>
            <button
              ref={editButton}
              type="button"
              // 이름이 비어 있으면 대신 보인 이메일 앞부분이 아니라 빈칸에서 시작한다.
              onClick={() => setDraft(account.name ?? '')}
              className="min-h-8 cursor-pointer px-1 text-[15px] text-link hover:underline"
            >
              {copy.account.edit}
            </button>
          </div>
        )}
        <div data-testid="account-email" className="text-base [overflow-wrap:anywhere] text-sub">
          {account.email}
        </div>
        {/* 로그인 수단 (MY-8). 수단이 없는 계정은 없지만, 없으면 줄도 없다. */}
        {account.loginProviders.length > 0 && (
          <div data-testid="account-signed-with" className="mt-0.5 text-[13px] text-muted">
            {copy.account.signedWith(account.loginProviders)}
          </div>
        )}
      </div>
    </div>
  )
}

/** 계속 결제되는 구독인가 — 끝나지 않았고 해지를 예약하지 않았다. */
function isRenewing(subscription: Subscription): boolean {
  return subscription.status === 'active' && subscription.willRenew
}

/** 확인 입력과 계정의 이메일이 같은가. 서버처럼 앞뒤 공백과 대소문자를 가리지 않는다. */
function sameEmail(typed: string, email: string): boolean {
  return typed.trim().toLowerCase() === email.trim().toLowerCase()
}

/**
 * 계정 삭제 (account.md ACC-5). 조용한 붉은 글자 버튼이 확인 대화상자를 열고, 계정 이메일을
 * 똑같이 써야 삭제 버튼이 켜진다. 바로 지워지고 되돌릴 수 없다.
 *
 * 성공하면 `api-client` 가 토큰을 지우고, 세션이 그것을 보고 `signed-out` 이 되어 로그인
 * 화면으로 간다 — 여기서 따로 로그아웃하지 않는다.
 *
 * 자동 갱신 중인 구독이 있으면 구독은 저절로 해지되지 않는다고 알린다 (billing.md BILL-11) —
 * 서버는 결제한 곳의 구독을 해지하지 못한다. 삭제는 막지 않는다. 요금제 정보를 받지 못했으면
 * (`subscription` 이 null) 안내 없이 지울 수 있다.
 */
function DeleteAccount({
  client,
  email,
  subscription,
}: {
  client: Pick<ApiClient, 'deleteAccount'>
  email: string
  subscription: Subscription | null
}) {
  const copy = useCopy()
  const inputId = useId()
  const failureId = useId()
  const [typed, setTyped] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  async function confirm() {
    if (typed === null || deleting || !sameEmail(typed, email)) return
    setDeleting(true)
    setFailure(null)
    try {
      await client.deleteAccount(typed.trim())
    } catch (error) {
      setFailure(
        isUnreachable(error)
          ? copy.errors.unreachable
          : error instanceof ApiError && error.code === ERROR_CODES.ACCOUNT_EMAIL_MISMATCH
            ? copy.account.deleteMismatch
            : copy.account.deleteFailed,
      )
      setDeleting(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setTyped('')
          setFailure(null)
        }}
        className="min-h-11 cursor-pointer px-1 text-[15px] text-danger hover:underline"
      >
        {copy.account.deleteAccount}
      </button>

      {typed !== null && (
        <ConfirmDialog
          title={copy.account.deleteTitle}
          description={copy.account.deleteDesc}
          confirmLabel={copy.account.deleteConfirm}
          cancelLabel={copy.account.cancel}
          confirmVariant="danger"
          confirmDisabled={!sameEmail(typed, email)}
          busy={deleting}
          onCancel={() => setTyped(null)}
          onConfirm={() => void confirm()}
        >
          {subscription !== null && isRenewing(subscription) && (
            <p
              data-testid="delete-subscription"
              className="-mt-1.5 mb-[18px] rounded-[14px] bg-fill px-3.5 py-3 text-sm leading-normal text-body"
            >
              {copy.account.deleteSubscription[subscription.store]}
              {subscription.store === 'paddle' && subscription.managementUrl !== null && (
                <>
                  <br />
                  <a
                    href={subscription.managementUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-block font-semibold text-strong underline underline-offset-2"
                  >
                    {copy.account.deleteSubscriptionLink}
                  </a>
                </>
              )}
            </p>
          )}
          <label
            htmlFor={inputId}
            className="mb-1.5 block text-sm leading-[1.4] font-semibold text-muted"
          >
            {copy.account.deleteEmailLabel}
          </label>
          {/* 써야 할 이메일을 보여 준다 — 뒤의 화면은 가려져 있고, 이메일 숨기기를 쓴 계정은 외우기 어렵다. */}
          <p
            data-testid="delete-email"
            className="mb-2 text-sm leading-[1.4] [overflow-wrap:anywhere] text-sub select-text"
          >
            {email}
          </p>
          <input
            id={inputId}
            type="email"
            inputMode="email"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={typed}
            readOnly={deleting}
            onChange={(event) => {
              setTyped(event.target.value)
              setFailure(null)
            }}
            aria-invalid={failure !== null}
            aria-describedby={failure !== null ? failureId : undefined}
            className={`block h-12 w-full rounded-[14px] border bg-surface px-3.5 text-[17px] text-strong ${
              failure !== null ? 'border-danger' : 'border-line'
            }`}
          />
          {failure !== null && (
            <p
              id={failureId}
              role="alert"
              className="mt-1.5 text-[13px] leading-normal text-danger"
            >
              {failure}
            </p>
          )}
        </ConfirmDialog>
      )}
    </>
  )
}

/**
 * "내 데이터" 묶음: 북마크 가져오기 화면으로 가는 줄(import.md §3)과 데이터 내보내기
 * (account.md ACC-4). 내보내기는 누르면 서버에서 받아 JSON 파일로 내려받는다. 요금제와
 * 무관하다. 가져오기는 유료 기능이지만 줄은 누구에게나 보인다 — 안내는 그 화면이 한다.
 */
function DataCard({ client }: { client: Pick<ApiClient, 'exportData'> }) {
  const copy = useCopy()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  async function download() {
    if (busy) return
    setBusy(true)
    setFailure(null)
    try {
      saveExportFile(await client.exportData())
    } catch (error) {
      setFailure(
        isUnreachable(error)
          ? copy.errors.unreachable
          : error instanceof ApiError && error.code === ERROR_CODES.RATE_LIMITED
            ? copy.account.exportRateLimited
            : copy.account.exportFailed,
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className={cardClass}>
        <Link
          href={IMPORT_PATH}
          className="flex min-h-16 items-center justify-between gap-3 border-b border-line px-5 py-3 text-strong transition-[background-color] duration-[120ms] hover:bg-fill"
        >
          <span className="min-w-0">
            <span className="block">{copy.account.importBookmarks}</span>
            <span className="block text-sm leading-[1.4] text-muted">
              {copy.account.importDesc}
            </span>
          </span>
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="flex-none text-muted"
          >
            <path d="M9 6l6 6-6 6" />
          </svg>
        </Link>
        <button
          type="button"
          disabled={busy}
          aria-busy={busy}
          onClick={() => void download()}
          className="flex min-h-16 w-full cursor-pointer items-center justify-between gap-3 px-5 py-3 text-left text-strong transition-[background-color,opacity] duration-[120ms] hover:bg-fill disabled:cursor-default disabled:opacity-50"
        >
          <span className="min-w-0">
            <span className="block">{copy.account.exportData}</span>
            <span className="block text-sm leading-[1.4] text-muted">
              {copy.account.exportDesc}
            </span>
          </span>
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="flex-none text-muted"
          >
            <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
          </svg>
        </button>
      </div>
      {failure && (
        <p role="alert" className="mt-2 text-sm leading-normal text-danger">
          {failure}
        </p>
      )}
    </>
  )
}

/** 화면 테마. 고른 값은 이 브라우저에만 남는다 (`src/theme/theme.ts`). */
function ThemeCard({ labelledBy }: { labelledBy: string }) {
  const copy = useCopy()
  const name = useId()
  const [theme, setTheme] = useTheme()

  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className={cardClass}>
      {THEMES.map((option) => (
        <label
          key={option}
          className="flex min-h-14 cursor-pointer items-center gap-3 border-t border-line px-5 py-2 text-strong transition-[background-color] duration-[120ms] first:border-t-0 hover:bg-fill"
        >
          <input
            type="radio"
            name={name}
            checked={theme === option}
            onChange={() => setTheme(option)}
            className="size-6 flex-none cursor-pointer appearance-none rounded-full border-2 border-muted bg-surface checked:border-[7px] checked:border-brand"
          />
          <span>{copy.account.themes[option]}</span>
        </label>
      ))}
    </div>
  )
}
