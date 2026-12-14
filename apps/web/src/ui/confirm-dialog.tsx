'use client'

import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Button } from './buttons'

type Props = {
  title: string
  description: string
  confirmLabel: string
  cancelLabel: string
  onConfirm: () => void
  onCancel: () => void
  /** 설명과 버튼 사이에 놓을 것 (확인용 입력 등). 입력이 있으면 열릴 때 초점이 거기 간다. */
  children?: ReactNode
  /** 확인 버튼을 끈다 (확인용 입력이 아직 맞지 않을 때). */
  confirmDisabled?: boolean
  /**
   * 확인 버튼의 모양. 기본인 `danger` 는 붉게 채운 버튼이다 — 이 창은 삭제 앞에서만 쓴다.
   * `fill` 은 먹색 주 버튼이다.
   */
  confirmVariant?: 'fill' | 'danger'
  /** 확인한 동작이 진행 중이다. 두 버튼이 꺼지고 Esc와 바깥을 눌러도 닫히지 않는다. */
  busy?: boolean
}

/**
 * 되돌리기 어려운 동작 앞의 확인 (디자인의 Dialog `confirm`, RebomiAccount의 계정 삭제 확인).
 *
 * 모양은 디자인대로다: 너비는 400px까지, 버튼은 오른쪽에 모아 취소 다음에 확인을 둔다.
 *
 * 열리면 초점이 취소에 간다 — Enter를 잘못 눌러도 실행되지 않는다. Esc와 바깥을 누르는
 * 것은 취소다.
 *
 * `children` 에 입력을 두면 초점은 그 입력에 가고, 입력에서 Enter를 누르면 확인 버튼이
 * 켜져 있을 때만 확인이다.
 */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  children,
  confirmDisabled = false,
  confirmVariant = 'danger',
  busy = false,
}: Props) {
  const titleId = useId()
  const descriptionId = useId()
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const previous = document.activeElement
    panel.current?.querySelector<HTMLElement>('input, button')?.focus()
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [])

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-dim px-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        if (!busy) onCancel()
      }}
    >
      <div
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="w-full max-w-[400px] rounded-3xl bg-floating px-[22px] pt-6 pb-5 shadow-[0_12px_40px_rgba(0,0,0,0.18)]"
      >
        <h2 id={titleId} className="text-xl leading-[1.4] font-bold text-strong">
          {title}
        </h2>
        <p id={descriptionId} className="mt-2 text-[15px] text-sub">
          {description}
        </p>
        {children !== undefined && (
          <form
            noValidate
            className="mt-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (!confirmDisabled && !busy) onConfirm()
            }}
          >
            {children}
          </form>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="weak" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button
            variant={confirmVariant === 'danger' ? 'dangerFill' : 'fill'}
            disabled={confirmDisabled || busy}
            aria-busy={busy}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}
