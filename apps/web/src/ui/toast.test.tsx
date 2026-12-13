import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ToastProvider, useToast } from './toast'

function Trigger({ run }: { run: () => void }) {
  const toast = useToast()
  return (
    <button type="button" onClick={() => toast.show('옮겼어요', { label: '되돌리기', run })}>
      띄우기
    </button>
  )
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('알림 (Toast)', () => {
  it('글은 화면 읽기 프로그램에 알리고, 동작은 이름이 있는 버튼이다. 시간이 지나면 사라진다', async () => {
    render(
      <ToastProvider toastMs={60}>
        <Trigger run={() => {}} />
      </ToastProvider>,
    )

    await userEvent.click(screen.getByRole('button', { name: '띄우기' }))

    expect(screen.getByRole('status').textContent).toBe('옮겼어요')
    expect(screen.getByRole('button', { name: '되돌리기' })).toBeDefined()
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
  })

  it('키보드로 동작에 닿아 있는 동안에는 사라지지 않고, Enter로 누르면 동작을 하고 닫힌다', async () => {
    const run = vi.fn()
    render(
      <ToastProvider toastMs={60}>
        <Trigger run={run} />
      </ToastProvider>,
    )

    await userEvent.click(screen.getByRole('button', { name: '띄우기' }))
    await userEvent.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '되돌리기' }))

    await wait(200)
    expect(screen.getByRole('status')).toBeDefined()

    await userEvent.keyboard('{Enter}')
    expect(run).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('초점이 벗어나면 그때부터 다시 세어 사라진다. 포인터가 올라가 있는 동안에도 남는다', async () => {
    render(
      <ToastProvider toastMs={60}>
        <Trigger run={() => {}} />
      </ToastProvider>,
    )

    await userEvent.click(screen.getByRole('button', { name: '띄우기' }))
    fireEvent.pointerEnter(screen.getByRole('status').parentElement!)
    await wait(200)
    expect(screen.getByRole('status')).toBeDefined()

    fireEvent.pointerLeave(screen.getByRole('status').parentElement!)
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())

    await userEvent.click(screen.getByRole('button', { name: '띄우기' }))
    await userEvent.tab()
    await userEvent.tab({ shift: true })
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
  })
})
