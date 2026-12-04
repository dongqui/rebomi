'use client'

import type { ApiClient } from '@rebomi/api-client'
import { CONTENT_NOTE_MAX_LENGTH, type Content } from '@rebomi/api-contract'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useCopy } from '@/shell/locale-context'
import { Button } from '@/ui/buttons'
import { noteErrorMessage } from './labels'

type Client = Pick<ApiClient, 'saveNote' | 'deleteNote'>

/**
 * 한 줄 메모를 쓰고 고치는 자리 (디자인 RebomiLibrary의 "메모 고치기", library.md LIB-5).
 *
 * Enter는 저장, Escape는 취소다. 비우고 저장하면 메모를 지운다. 저장하지 못하면 쓰던 것을
 * 그대로 둔 채 이유를 보인다. 쓰던 것은 이 자리가 닫히면 버려진다.
 */
export function MemoEditor({
  client,
  content,
  onSaved,
  onClose,
}: {
  client: Client
  content: Content
  /** 서버가 바꾼 콘텐츠를 받았다. */
  onSaved: (content: Content) => void
  onClose: () => void
}) {
  const copy = useCopy()
  const inputId = useId()
  const hintId = useId()
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState(content.note ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 열리면 입력란으로 가고, 닫히면 열었던 버튼으로 돌아간다.
  useEffect(() => {
    const previous = document.activeElement
    input.current?.focus()
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    const note = draft.trim()
    if (note === (content.note ?? '')) {
      onClose()
      return
    }

    setSaving(true)
    setError(null)
    const request = note === '' ? client.deleteNote(content.id) : client.saveNote(content.id, note)
    request.then(
      (saved) => {
        onSaved(saved)
        onClose()
      },
      (reason: unknown) => {
        setSaving(false)
        setError(noteErrorMessage(reason, copy))
      },
    )
  }

  return (
    <form
      className="mt-2.5"
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        onClose()
      }}
    >
      <label htmlFor={inputId} className="mb-1.5 block text-xs font-semibold text-muted">
        {copy.library.memo}
      </label>
      <input
        ref={input}
        id={inputId}
        type="text"
        autoComplete="off"
        maxLength={CONTENT_NOTE_MAX_LENGTH}
        placeholder={copy.library.memoPlaceholder}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        aria-invalid={error !== null}
        aria-describedby={hintId}
        className="block h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[15px] text-strong placeholder:text-muted"
      />
      {error !== null && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
      <div className="mt-2 flex items-center justify-between gap-3">
        <span id={hintId} className="text-[13px] text-muted">
          {copy.library.memoHint(CONTENT_NOTE_MAX_LENGTH)}
        </span>
        <span className="flex flex-none gap-2">
          <Button type="submit" size="S" disabled={saving}>
            {copy.library.memoSave}
          </Button>
          <Button variant="weak" size="S" disabled={saving} onClick={onClose}>
            {copy.search.cancel}
          </Button>
        </span>
      </div>
    </form>
  )
}
