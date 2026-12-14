import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ConfirmDialog } from './confirm-dialog'

const open = (props: Partial<Parameters<typeof ConfirmDialog>[0]> = {}) =>
  render(
    <ConfirmDialog
      title="이 콘텐츠를 삭제할까요?"
      description="휴지통으로 옮겨요. 휴지통에서 복구할 수 있어요."
      confirmLabel="삭제하기"
      cancelLabel="취소"
      onConfirm={() => {}}
      onCancel={() => {}}
      {...props}
    />,
  )

describe('확인 창 (ConfirmDialog)', () => {
  it('디자인의 너비다 — 400px까지 넓어진다', () => {
    open()

    const dialog = screen.getByRole('alertdialog', { name: '이 콘텐츠를 삭제할까요?' })
    expect(dialog.className).toContain('max-w-[400px]')
    expect(dialog.className).not.toContain('max-w-[340px]')
  })

  it('버튼은 오른쪽에 모여 있고 취소 다음에 확인이 온다', () => {
    open()

    const buttons = within(screen.getByRole('alertdialog')).getAllByRole('button')
    expect(buttons.map((button) => button.textContent)).toEqual(['취소', '삭제하기'])
    const row = buttons[0]?.parentElement
    expect(row?.className).toContain('flex')
    expect(row?.className).toContain('justify-end')
    expect(row?.className).not.toContain('grid')
    // 격자가 아니므로 두 버튼이 너비를 나눠 갖지 않는다.
    expect(buttons[0]?.className).not.toContain('flex-1')
    expect(buttons[1]?.className).not.toContain('flex-1')
  })

  it('확인 버튼은 붉게 채운 버튼이고 취소는 옅은 보조 버튼이다', () => {
    open()

    const dialog = within(screen.getByRole('alertdialog'))
    const confirm = dialog.getByRole('button', { name: '삭제하기' })
    expect(confirm.className).toContain('bg-danger-fill')
    expect(confirm.className).toContain('text-on-brand')
    expect(dialog.getByRole('button', { name: '취소' }).className).toContain('bg-fill')
  })

  it('`fill` 을 주면 확인 버튼이 먹색 주 버튼이다', () => {
    open({ confirmVariant: 'fill' })

    const confirm = screen.getByRole('button', { name: '삭제하기' })
    expect(confirm.className).toContain('bg-brand')
    expect(confirm.className).not.toContain('bg-danger-fill')
  })

  it('열리면 초점이 취소에 가고, 두 버튼이 각자의 동작을 한다', async () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    open({ onConfirm, onCancel })

    expect(document.activeElement).toBe(screen.getByRole('button', { name: '취소' }))
    await userEvent.click(screen.getByRole('button', { name: '삭제하기' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: '취소' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})
