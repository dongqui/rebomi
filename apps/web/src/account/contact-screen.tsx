'use client'

import { ApiError, type ApiClient } from '@rebomi/api-client'
import { ERROR_CODES, INQUIRY_MESSAGE_MAX_LENGTH } from '@rebomi/api-contract'
import Link from 'next/link'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { ACCOUNT_PATH } from '@/shell/app-shell'
import type { AppCopy } from '@/shell/copy'
import { useCopy } from '@/shell/locale-context'
import { Button } from '@/ui/buttons'
import { PageFrame } from '@/ui/page-frame'

type Client = Pick<ApiClient, 'sendInquiry' | 'getAccount'>

/** 보내지 못한 이유를 사용자에게 보일 말로 옮긴다. */
function failureMessage(error: unknown, copy: AppCopy): string {
  if (error instanceof ApiError) {
    if (error.code === ERROR_CODES.NETWORK) return copy.errors.unreachable
    if (error.code === ERROR_CODES.RATE_LIMITED) return copy.contact.rateLimited
    if (error.code === ERROR_CODES.VALIDATION_FAILED) {
      const first: unknown = Array.isArray(error.details) ? error.details[0] : undefined
      const code =
        typeof first === 'object' && first !== null && 'code' in first ? first.code : undefined
      if (code === 'too_small') return copy.contact.empty
      if (code === 'too_big') return copy.contact.tooLong
    }
  }
  return copy.contact.failed
}

const backLinkClass = 'inline-flex min-h-8 items-center text-[15px] text-link hover:underline'

/**
 * 문의 폼 (디자인 RebomiContact의 웹 판, mypage.md MY-6).
 *
 * 내용은 서버와 같은 규칙으로 본다: 앞뒤 공백을 떼고 1~2000자 (`createInquiryRequestSchema`).
 * 입력을 자르지 않는다 — 넘으면 안내가 줄이라는 말로 바뀌어 글자 수와 함께 붉어지고 보내기가
 * 꺼진다. 보낸 문의의 목록과 답은 앱 안에 두지 않는다 (mypage.md §5, 2026-11-30).
 *
 * 답이 갈 주소는 계정 이메일이다. 받기 전이나 받지 못했을 때는 주소 없이 "계정 이메일"이라고
 * 적는다 — 그래도 문의는 보낼 수 있다.
 *
 * 디자인과 다른 것: 보낸 뒤의 확인에 "다른 문의 쓰기"가 더 있다. 실패한 이유를 나눠 알린다
 * (서버에 닿지 못함, 너무 자주 보냄, 서버가 거부한 길이) — 디자인의 문구는 그 밖의 실패다.
 *
 * `appVersion` 은 웹의 버전이다. 모르면 보내지 않는다.
 */
export function ContactScreen({
  client,
  appVersion,
}: {
  client: Client
  appVersion: string | undefined
}) {
  const copy = useCopy()
  const fieldId = useId()
  const hintId = useId()
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  // 상태는 다음 그리기에야 바뀐다. 같은 순간에 두 번 온 제출은 이것으로 막는다.
  const inFlight = useRef(false)
  // 답이 갈 주소. 받지 못해도 문의는 보낼 수 있다.
  const [email, setEmail] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    client.getAccount().then(
      (account) => {
        if (!cancelled) setEmail(account.email)
      },
      () => {},
    )
    return () => {
      cancelled = true
    }
  }, [client])

  const trimmed = message.trim()
  const tooLong = trimmed.length > INQUIRY_MESSAGE_MAX_LENGTH
  const sendable = trimmed !== '' && !tooLong

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!sendable || inFlight.current) return

    inFlight.current = true
    setSending(true)
    setFailure(null)
    try {
      await client.sendInquiry({ message: trimmed, client: 'web', appVersion })
      setMessage('')
      setSent(true)
    } catch (error) {
      setFailure(failureMessage(error, copy))
    } finally {
      inFlight.current = false
      setSending(false)
    }
  }

  return (
    <PageFrame
      head={
        <>
          {/* 보낸 뒤에는 확인 카드에 같은 링크가 있다. */}
          {!sent && (
            <Link href={ACCOUNT_PATH} className={`${backLinkClass} mb-2`}>
              {copy.contact.back}
            </Link>
          )}
          <h1 className="mb-[22px] text-[30px] leading-[1.15] font-bold tracking-[-0.015em] text-strong roomy:mb-7 roomy:text-[40px] desk:text-[32px]">
            {copy.contact.title}
          </h1>
        </>
      }
    >
      {sent ? (
        <div role="status" className="rounded-[20px] border border-line bg-surface px-5 py-6">
          <div className="text-xl leading-[1.3] font-bold text-strong">
            {copy.contact.sentTitle}
          </div>
          <p className="mt-1.5 text-sub">{copy.contact.sentDesc(email)}</p>
          <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button variant="weak" size="M" onClick={() => setSent(false)}>
              {copy.contact.again}
            </Button>
            <Link href={ACCOUNT_PATH} className={backLinkClass}>
              {copy.contact.back}
            </Link>
          </div>
        </div>
      ) : (
        <form noValidate onSubmit={(event) => void submit(event)}>
          <p className="text-sub">{copy.contact.sub}</p>
          <p className="text-[15px] [overflow-wrap:anywhere] text-muted">
            {copy.contact.replyNote(email)}
          </p>

          <label
            htmlFor={fieldId}
            className="mt-6 mb-1.5 block text-sm leading-[1.4] font-semibold text-muted"
          >
            {copy.contact.label}
          </label>
          <textarea
            id={fieldId}
            value={message}
            placeholder={copy.contact.placeholder}
            onChange={(event) => {
              setMessage(event.target.value)
              setFailure(null)
            }}
            aria-invalid={tooLong}
            aria-describedby={hintId}
            className={`block min-h-[200px] w-full resize-y rounded-[14px] border bg-surface px-3.5 py-3 text-[17px] leading-[1.55] text-strong ${
              tooLong ? 'border-danger' : 'border-line'
            }`}
          />
          <div className="mt-1.5 flex items-start justify-between gap-3 text-[13px] leading-normal">
            <p
              id={hintId}
              role={tooLong ? 'alert' : undefined}
              className={tooLong ? 'text-danger' : 'text-muted'}
            >
              {tooLong ? copy.contact.tooLong : copy.contact.hint}
            </p>
            <p
              data-testid="contact-count"
              className={`flex-none tabular-nums ${tooLong ? 'text-danger' : 'text-muted'}`}
            >
              {copy.contact.count(trimmed.length, INQUIRY_MESSAGE_MAX_LENGTH)}
            </p>
          </div>

          {failure && (
            <p
              role="alert"
              className="mt-4 rounded-[14px] border border-danger px-3.5 py-3 text-[15px] text-danger"
            >
              {failure}
            </p>
          )}

          <div className="mt-5 flex">
            <Button type="submit" disabled={!sendable || sending} aria-busy={sending}>
              {sending ? copy.contact.sending : copy.contact.send}
            </Button>
          </div>
        </form>
      )}
    </PageFrame>
  )
}
