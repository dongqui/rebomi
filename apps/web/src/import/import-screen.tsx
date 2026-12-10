'use client'

import { ApiError, type ApiClient } from '@rebomi/api-client'
import { ERROR_CODES, IMPORT_HTML_MAX_LENGTH, type Import } from '@rebomi/api-contract'
import Link from 'next/link'
import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { libraryHref } from '@/library/library-query'
import { ACCOUNT_PATH, PLAN_PATH, RESURFACING_SETTINGS_PATH } from '@/shell/app-shell'
import type { AppCopy } from '@/shell/copy'
import { useCopy } from '@/shell/locale-context'
import { Button } from '@/ui/buttons'
import { Loading, TextBone } from '@/ui/skeleton'
import { PageFrame } from '@/ui/page-frame'

type Client = Pick<ApiClient, 'getAccount' | 'createImport' | 'getImport'>

/** 진행 상태를 다시 묻는 간격. */
const POLL_MS = 3000

/**
 * 읽는 중인 가져오기의 id를 이 브라우저에 적어 두는 자리. 화면을 떠났다 돌아오면 이어서
 * 보인다. 서버에는 "내 가져오기 목록"이 없어 다른 기기에서는 이어지지 않는다.
 */
export const IMPORT_STORAGE_KEY = 'rebomi.import.id'

/**
 * 읽지 않고도 너무 크다고 알 수 있는 파일 크기(바이트). 서버의 상한은 글자 수이고
 * (`IMPORT_HTML_MAX_LENGTH`), UTF-8의 한 글자는 4바이트를 넘지 않는다.
 */
const MAX_FILE_BYTES = IMPORT_HTML_MAX_LENGTH * 4

/** 올리지 못한 이유. 앞의 셋은 파일이 거부된 것이고, 뒤의 둘은 다시 시도할 수 있는 실패다. */
type Problem = 'bad' | 'empty' | 'tooLarge' | 'unreachable' | 'failed'

type Phase =
  | { step: 'loading' }
  /** 읽기 전용 계정의 안내. 화면이 아는 요금제로도, 서버의 거부로도 여기에 온다. */
  | { step: 'readOnly' }
  | { step: 'pick'; uploading: boolean; problem: Problem | null }
  /** 등록이 끝난 뒤. `stale` 은 마지막으로 물은 진행 상태를 받지 못한 것이다. */
  | { step: 'progress'; result: Import; stale: boolean }

const PICK: Phase = { step: 'pick', uploading: false, problem: null }

/** 등록한 것의 처리가 모두 끝났는가. 새로 등록한 것이 없으면 처음부터 끝난 것이다. */
function finished(result: Import): boolean {
  return result.processed >= result.registered
}

function remember(id: string | null): void {
  try {
    if (id === null) window.localStorage.removeItem(IMPORT_STORAGE_KEY)
    else window.localStorage.setItem(IMPORT_STORAGE_KEY, id)
  } catch {
    // 저장소를 쓸 수 없는 브라우저다. 이어 보기만 안 된다.
  }
}

function remembered(): string | null {
  try {
    return window.localStorage.getItem(IMPORT_STORAGE_KEY)
  } catch {
    return null
  }
}

function codeOf(error: unknown): string | null {
  return error instanceof ApiError ? error.code : null
}

/** 서버가 올린 것을 받지 않은 이유. 읽기 전용이라는 거부는 따로 다룬다. */
function uploadProblem(error: unknown): Problem {
  if (!(error instanceof ApiError)) return 'failed'
  if (error.code === ERROR_CODES.NETWORK) return 'unreachable'
  if (error.code === ERROR_CODES.NOT_BOOKMARKS_FILE) return 'bad'
  if (error.code === ERROR_CODES.NO_BOOKMARKS_FOUND) return 'empty'
  // 본문이 서버의 상한을 넘었다(413), 또는 내용이 길이 규칙에 어긋났다.
  if (error.status === 413 || error.code === ERROR_CODES.VALIDATION_FAILED) return 'tooLarge'
  return 'failed'
}

function problemMessage(problem: Problem, copy: AppCopy): string {
  switch (problem) {
    case 'bad':
      return copy.imports.badFile
    case 'empty':
      return copy.imports.noBookmarks
    case 'tooLarge':
      return copy.imports.tooLarge
    case 'unreachable':
      return copy.errors.unreachable
    case 'failed':
      return copy.imports.failed
  }
}

const cardClass = 'rounded-[20px] border border-line bg-surface px-[22px] py-5'
const sectionTitleClass = 'mb-2.5 text-sm leading-[1.4] font-semibold text-muted'
const bigClass = 'text-[22px] leading-[1.3] font-bold text-strong'
const lineClass = 'mt-1 text-[15px] leading-normal text-sub'
const backLinkClass = 'inline-flex min-h-8 items-center text-[15px] text-link hover:underline'
/** `Button` 의 weak·L과 같은 모양의 링크. */
const weakLinkClass =
  'inline-flex h-12 items-center justify-center rounded-[14px] bg-fill px-4 text-[17px] leading-[1.252] font-semibold text-sub transition-[background-color] duration-[120ms] hover:bg-fill-pressed'
/** `Button` 의 fill·L과 같은 모양의 링크. */
const fillLinkClass =
  'inline-flex h-12 items-center justify-center rounded-[14px] bg-brand px-4 text-[17px] leading-[1.252] font-semibold text-on-brand transition-opacity duration-[120ms] hover:opacity-90'

/**
 * 북마크 가져오기 (디자인 RebomiImport, import.md IMP-1·IMP-4, billing.md BILL-2).
 *
 * Chrome이 내보낸 북마크 HTML 파일 하나를 읽어 내용을 그대로 올린다. 형식을 가리는 것은
 * 서버다 — 여기서는 빈 파일과 서버의 상한을 넘는 것이 분명한 파일만 미리 돌려보낸다.
 * 등록은 올리는 요청 안에서 끝나고, 그 뒤 페이지를 읽는 진행 상태를 `pollMs` 마다 묻는다.
 * 다 읽었거나 화면을 떠나면 묻기를 멈춘다. 읽는 중에 떠났다 돌아오면 이어서 보인다.
 *
 * 체험과 유료 사용자가 개수 제한 없이 올린다. 막는 것은 읽기 전용 계정(체험이나 구독이 끝남)
 * 뿐이다 — 화면이 아는 요금제가 읽기 전용이면 파일을 받지 않고 이유와 "구독하기"만 보인다.
 * 그것은 편의일 뿐이고 판정은 서버가 한다 — 요금제를 모르거나 잘못 알아도 서버가 403
 * `PAID_PLAN_REQUIRED` 로 거부하면 같은 안내로 간다.
 *
 * 가져온 것의 요약은 바로 만들지 않고 시간을 두고 만든다 (billing.md BILL-6). 읽는 중과 다 읽은
 * 화면에 그렇게 적는다.
 *
 * 디자인과 다른 것: 디자인의 화면은 워드마크와 "마이페이지로"만 있는 상단 바를 따로 갖지만
 * 여기서는 `/app` 의 다른 화면처럼 앱 틀 안에 놓고 돌아가는 링크를 제목 위에 둔다. 안내의
 * "구독하기"는 요금제 화면(`/app/plan`)으로 간다 — 결제하고 돌아오면 이 화면이 요금제를
 * 다시 받아 파일을 받는다.
 */
export function ImportScreen({ client, pollMs = POLL_MS }: { client: Client; pollMs?: number }) {
  const copy = useCopy()
  const [phase, setPhase] = useState<Phase>({ step: 'loading' })
  // 다시 시도할 때 올릴 파일.
  const lastFile = useRef<File | null>(null)
  // 상태는 다음 그리기에야 바뀐다. 같은 순간에 두 번 온 올리기는 이것으로 막는다.
  const inFlight = useRef(false)

  // 처음: 읽는 중이던 가져오기가 있으면 이어서 보이고, 없으면 요금제를 보고 정한다.
  useEffect(() => {
    let cancelled = false

    async function start(): Promise<Phase> {
      const id = remembered()
      const [account, resumed] = await Promise.all([
        // 요금제를 몰라도 막지 않는다. 판정은 서버가 한다.
        client.getAccount().catch(() => null),
        id === null
          ? null
          : client.getImport(id).catch((error: unknown) => {
              // 남의 것이거나 없는 것이다(다른 계정으로 들어왔다). 잊는다.
              if (codeOf(error) === ERROR_CODES.NOT_FOUND) remember(null)
              return null
            }),
      ])
      if (resumed) return { step: 'progress', result: resumed, stale: false }
      if (account?.plan === 'read_only') return { step: 'readOnly' }
      return PICK
    }

    void start().then((next) => {
      if (!cancelled) setPhase(next)
    })
    return () => {
      cancelled = true
    }
  }, [client])

  const running = phase.step === 'progress' && !finished(phase.result)
  const importId = phase.step === 'progress' ? phase.result.id : null

  // 다 읽었으면 이어 볼 것이 없다.
  useEffect(() => {
    if (importId !== null) remember(running ? importId : null)
  }, [importId, running])

  // 읽는 동안 진행 상태를 묻는다. 상태가 바뀔 때마다 다음 한 번을 예약한다.
  useEffect(() => {
    if (phase.step !== 'progress' || finished(phase.result)) return
    const current = phase.result
    let cancelled = false

    const timer = setTimeout(() => {
      client.getImport(current.id).then(
        (result) => {
          if (!cancelled) setPhase({ step: 'progress', result, stale: false })
        },
        (error: unknown) => {
          if (cancelled) return
          if (codeOf(error) === ERROR_CODES.NOT_FOUND) {
            remember(null)
            setPhase(PICK)
            return
          }
          // 받지 못했다. 화면은 그대로 두고 다음에 다시 묻는다.
          setPhase({ step: 'progress', result: current, stale: true })
        },
      )
    }, pollMs)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [client, phase, pollMs])

  async function upload(file: File) {
    if (inFlight.current) return
    inFlight.current = true
    lastFile.current = file
    setPhase({ step: 'pick', uploading: true, problem: null })

    try {
      if (file.size > MAX_FILE_BYTES) {
        setPhase({ step: 'pick', uploading: false, problem: 'tooLarge' })
        return
      }
      let html: string
      try {
        html = await file.text()
      } catch {
        setPhase({ step: 'pick', uploading: false, problem: 'failed' })
        return
      }
      if (html.length === 0) {
        setPhase({ step: 'pick', uploading: false, problem: 'bad' })
        return
      }
      if (html.length > IMPORT_HTML_MAX_LENGTH) {
        setPhase({ step: 'pick', uploading: false, problem: 'tooLarge' })
        return
      }

      const result = await client.createImport(html)
      lastFile.current = null
      setPhase({ step: 'progress', result, stale: false })
    } catch (error) {
      if (codeOf(error) === ERROR_CODES.PAID_PLAN_REQUIRED) {
        lastFile.current = null
        setPhase({ step: 'readOnly' })
      } else {
        setPhase({ step: 'pick', uploading: false, problem: uploadProblem(error) })
      }
    } finally {
      inFlight.current = false
    }
  }

  return (
    <PageFrame
      head={
        <>
          <Link href={ACCOUNT_PATH} className={`${backLinkClass} mb-2`}>
            {copy.imports.back}
          </Link>
          <h1 className="mb-3 text-[30px] leading-[1.15] font-bold tracking-[-0.015em] text-strong roomy:text-[40px] desk:text-[32px]">
            {copy.imports.title}
          </h1>
          <p className="text-sub">{copy.imports.sub}</p>
        </>
      }
    >
      {phase.step === 'loading' && (
        <Loading label={copy.home.loading}>
          <PickSkeleton />
        </Loading>
      )}

      {phase.step === 'readOnly' && (
        <section className="mt-7">
          <div data-testid="import-read-only-notice" className={cardClass}>
            <h2 className={bigClass}>{copy.imports.readOnlyTitle}</h2>
            <p className={lineClass}>{copy.imports.readOnlyDesc}</p>
            <div className="mt-[18px] flex flex-wrap gap-2">
              <Link href={PLAN_PATH} className={fillLinkClass}>
                {copy.imports.subscribe}
              </Link>
            </div>
          </div>
        </section>
      )}

      {phase.step === 'pick' && (
        <Pick
          uploading={phase.uploading}
          problem={phase.problem}
          onFile={(file) => void upload(file)}
          onRetry={() => {
            if (lastFile.current) void upload(lastFile.current)
          }}
        />
      )}

      {phase.step === 'progress' &&
        (finished(phase.result) ? (
          <Done result={phase.result} onAgain={() => setPhase(PICK)} />
        ) : (
          <Running result={phase.result} stale={phase.stale} />
        ))}
    </PageFrame>
  )
}

/**
 * 불러오는 동안의 화면. 뒤에 올 수 있는 것(읽기 전용 안내, 파일 올리기, 진행 상태) 가운데 가장
 * 흔한 파일 올리기(`Pick`)와 같은 상자를 쓴다 — 체험·유료 사용자가 읽는 중인 가져오기 없이
 * 들어온 때다.
 */
function PickSkeleton() {
  const copy = useCopy()

  return (
    <div>
      <section className="mt-7">
        <h2 className={sectionTitleClass}>
          <TextBone className="w-48 max-w-full" />
        </h2>
        <div className={cardClass}>
          <ol className="pl-[22px] text-base leading-[1.6]">
            {copy.imports.steps.map((step, index) => (
              <li key={step} className="py-0.5">
                <TextBone className={index % 2 === 0 ? 'w-56 max-w-full' : 'w-72 max-w-full'} />
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mt-7">
        <h2 className={sectionTitleClass}>
          <TextBone className="w-20" />
        </h2>
        {/* 올리는 자리는 통째로 채움색이라 그 안에는 줄의 높이만 둔다: 안내 한 줄, 버튼, 작은 글 한 줄. */}
        <div className="flex flex-col items-center gap-3 rounded-[20px] border-2 border-dashed border-line bg-fill px-5 py-8">
          <div>&nbsp;</div>
          <div className="h-12" />
          <div className="text-sm leading-normal">&nbsp;</div>
        </div>
      </section>
    </div>
  )
}

/** 내보내는 방법과 파일을 올리는 자리. 버튼으로 고르거나 끌어다 놓는다. */
function Pick({
  uploading,
  problem,
  onFile,
  onRetry,
}: {
  uploading: boolean
  problem: Problem | null
  onFile: (file: File) => void
  onRetry: () => void
}) {
  const copy = useCopy()
  const howId = useId()
  const upId = useId()
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)

  const rejected = problem === 'bad' || problem === 'empty' || problem === 'tooLarge'
  const retryable = problem === 'unreachable' || problem === 'failed'

  function drop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setOver(false)
    const file = event.dataTransfer.files[0]
    if (file && !uploading) onFile(file)
  }

  return (
    <div>
      <section className="mt-7" aria-labelledby={howId}>
        <h2 id={howId} className={sectionTitleClass}>
          {copy.imports.howTitle}
        </h2>
        <div className={cardClass}>
          <ol className="list-decimal pl-[22px] text-base leading-[1.6] text-body">
            {copy.imports.steps.map((step) => (
              <li key={step} className="py-0.5">
                {step}
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mt-7" aria-labelledby={upId}>
        <h2 id={upId} className={sectionTitleClass}>
          {copy.imports.upTitle}
        </h2>
        <div
          data-testid="import-drop"
          data-bad={rejected}
          onDragOver={(event) => {
            // 이것을 막아야 브라우저가 놓기를 허락한다.
            event.preventDefault()
            setOver(true)
          }}
          onDragLeave={() => setOver(false)}
          onDrop={drop}
          className={`flex flex-col items-center gap-3 rounded-[20px] border-2 border-dashed px-5 py-8 text-center transition-[background-color] duration-[120ms] ${
            rejected ? 'border-danger' : 'border-line'
          } ${over ? 'bg-fill-pressed' : 'bg-fill'}`}
        >
          <div className="text-strong">{copy.imports.dropTitle}</div>
          {/* 버튼이 이 입력을 연다. 입력 자체는 보이지 않고 탭으로도 닿지 않는다. */}
          <input
            ref={input}
            type="file"
            accept=".html,.htm,text/html"
            aria-label={copy.imports.choose}
            tabIndex={-1}
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0]
              // 같은 파일을 다시 골라도 알 수 있게 비운다.
              event.target.value = ''
              if (file) onFile(file)
            }}
          />
          <Button disabled={uploading} aria-busy={uploading} onClick={() => input.current?.click()}>
            {uploading ? copy.imports.uploading : copy.imports.choose}
          </Button>
          <div className="text-sm leading-normal text-muted">{copy.imports.dropHint}</div>
        </div>

        {problem && (
          <p
            role="alert"
            className="mt-3.5 rounded-[14px] bg-fill px-4 py-3.5 text-[15px] leading-normal text-danger"
          >
            {problemMessage(problem, copy)}
          </p>
        )}
        {retryable && (
          <div className="mt-3">
            <Button variant="weak" size="M" onClick={onRetry}>
              {copy.imports.retry}
            </Button>
          </div>
        )}
      </section>
    </div>
  )
}

/** 등록하지 않은 것의 수. 없는 줄은 보이지 않는다. */
function Counts({ result }: { result: Import }) {
  const copy = useCopy()
  return (
    <>
      {result.duplicates > 0 && (
        <p className={lineClass}>{copy.imports.duplicates(result.duplicates)}</p>
      )}
      {result.skipped > 0 && <p className={lineClass}>{copy.imports.skipped(result.skipped)}</p>}
    </>
  )
}

/** 등록은 끝났고 페이지를 읽는 중이다. */
function Running({ result, stale }: { result: Import; stale: boolean }) {
  const copy = useCopy()
  const percent = Math.floor((result.processed / result.registered) * 100)

  return (
    <section className="mt-7">
      <div role="status" className={cardClass}>
        <h2 className={bigClass}>{copy.imports.imported(result.registered)}</h2>
        <Counts result={result} />
        <div
          role="progressbar"
          aria-label={copy.imports.reading}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="mt-[18px] h-2 overflow-hidden rounded-full bg-fill-pressed"
        >
          <div
            className="h-full rounded-full bg-brand transition-[width] duration-200"
            style={{ width: `${percent}%` }}
          />
        </div>
        <div className="mt-2 flex justify-between gap-3 text-sm leading-normal text-sub">
          <span>{copy.imports.reading}</span>
          <span className="tabular-nums">
            {copy.imports.progress(result.processed, result.registered)}
          </span>
        </div>
        {stale && (
          <p className="mt-2 text-sm leading-normal text-danger">{copy.imports.progressFailed}</p>
        )}
        <p className="mt-3.5 text-sm leading-normal text-muted">{copy.imports.leave}</p>
        <p className="mt-3.5 text-sm leading-normal text-muted">{copy.imports.summaryNote}</p>
        <div className="mt-[18px] flex flex-wrap gap-2">
          <Link href={libraryHref()} className={weakLinkClass}>
            {copy.imports.openLibrary}
          </Link>
        </div>
      </div>
    </section>
  )
}

const NextRow = ({
  href,
  label,
  children,
}: {
  href: string
  label: string
  children: ReactNode
}) => (
  <Link
    href={href}
    className="flex min-h-16 items-center justify-between gap-3 border-t border-line py-2.5 pr-4 pl-5 text-strong transition-[background-color] duration-[120ms] first:border-t-0 hover:bg-fill"
  >
    <span>
      <span className="block leading-[1.4]">{label}</span>
      <span className="mt-px block text-sm leading-[1.45] text-sub">{children}</span>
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
)

/**
 * 다 읽었다. 재노출 설정(다시 보여줄 폴더 고르기), 정리 화면, 보관함으로 이끈다
 * (import.md §4, 디자인 RebomiImport의 "이어서 할 일" 세 줄).
 */
function Done({ result, onAgain }: { result: Import; onAgain: () => void }) {
  const copy = useCopy()
  const nextId = useId()

  return (
    <section className="mt-7">
      <div role="status" className={cardClass}>
        <h2 className={bigClass}>
          {result.registered > 0
            ? copy.imports.doneTitle(result.registered)
            : copy.imports.nothingNew}
        </h2>
        {result.registered > 0 && <p className={lineClass}>{copy.imports.doneDesc}</p>}
        <Counts result={result} />
      </div>

      <h2 id={nextId} className={`${sectionTitleClass} mt-7`}>
        {copy.imports.nextTitle}
      </h2>
      <nav
        aria-labelledby={nextId}
        className="overflow-hidden rounded-[20px] border border-line bg-surface"
      >
        <NextRow href={RESURFACING_SETTINGS_PATH} label={copy.imports.folders}>
          {copy.imports.foldersDesc}
        </NextRow>
        <NextRow href={libraryHref({ view: 'tidy' })} label={copy.imports.tidy}>
          {copy.imports.tidyDesc}
        </NextRow>
        <NextRow href={libraryHref()} label={copy.imports.openLibrary}>
          {copy.imports.libraryDesc}
        </NextRow>
      </nav>

      <div className="mt-[18px] flex flex-wrap gap-2">
        <Button variant="weak" size="M" onClick={onAgain}>
          {copy.imports.again}
        </Button>
      </div>
    </section>
  )
}
