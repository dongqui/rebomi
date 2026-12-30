import Link from 'next/link'
import type { ButtonHTMLAttributes, ReactNode } from 'react'

/*
 * 디자인이 쓰는 TDS Mobile 컴포넌트 가운데 필요한 것만 웹용으로 옮겼다.
 * 치수는 디자인 시스템의 값 그대로다 (Button L: 높이 48·모서리 14, Button M: 38·12,
 * Button S: 32·10, IconButton L: 48·16, IconButton M: 38·13, IconButton S: 32·10).
 * TDS는 누를 때 색을 바꾸지 않고 덮개를 씌운다 — `after:` 가 그 덮개다.
 */

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'> & {
  children: ReactNode
}

const pressLayer =
  'relative overflow-hidden after:pointer-events-none after:absolute after:inset-0 after:opacity-0 after:transition-opacity after:duration-[120ms] enabled:active:after:opacity-100'

const BUTTON_SIZES = {
  L: 'h-12 rounded-[14px] px-4 text-[17px]',
  M: 'h-[38px] rounded-xl px-3.5 text-[15px]',
  S: 'h-8 rounded-[10px] px-3 text-[13px]',
}

/**
 * 채운 버튼. `fill` 은 먹색 주 버튼, `weak` 는 옅은 회색 보조 버튼, `danger` 는 되돌릴 수
 * 없는 동작의 보조 버튼이다(디자인의 danger·weak — 옅은 바탕에 붉은 글자). `dangerFill` 은
 * 확인 창에서 그 동작을 실행하는 버튼이다(디자인의 danger·fill — 붉은 바탕에 주 버튼과 같은 글자색).
 */
export function Button({
  variant = 'fill',
  size = 'L',
  fullWidth = false,
  type = 'button',
  children,
  ...rest
}: ButtonProps & {
  variant?: 'fill' | 'weak' | 'danger' | 'dangerFill'
  size?: keyof typeof BUTTON_SIZES
  /** 놓인 자리의 너비를 채운다 (나란한 버튼들이 같은 너비를 나눠 가질 때). */
  fullWidth?: boolean
}) {
  const skin =
    variant === 'fill'
      ? 'bg-brand text-on-brand after:bg-black/25'
      : variant === 'dangerFill'
        ? 'bg-danger-fill text-on-brand after:bg-black/25'
        : `bg-fill after:bg-fill-pressed ${variant === 'danger' ? 'text-danger' : 'text-sub'}`
  return (
    <button
      type={type}
      className={`${pressLayer} ${skin} ${BUTTON_SIZES[size]} ${fullWidth ? 'flex-1' : ''} inline-flex min-w-0 cursor-pointer items-center justify-center leading-[1.252] font-semibold transition-opacity duration-[120ms] disabled:cursor-default disabled:opacity-30`}
      {...rest}
    >
      <span className="relative">{children}</span>
    </button>
  )
}

/** 글자만 있는 버튼 (이전). */
export function TextButton({ type = 'button', children, ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className="inline-flex cursor-pointer items-center text-[17px] leading-[1.252] font-medium text-muted disabled:cursor-default disabled:opacity-30"
      {...rest}
    >
      {children}
    </button>
  )
}

/** `Button` 과 같은 모양의 링크. 다른 화면으로 가는 버튼에 쓴다. */
export function ButtonLink({
  href,
  variant = 'fill',
  size = 'M',
  children,
}: {
  href: string
  variant?: 'fill' | 'weak'
  size?: keyof typeof BUTTON_SIZES
  children: ReactNode
}) {
  const skin =
    variant === 'fill'
      ? 'bg-brand text-on-brand hover:opacity-90'
      : 'bg-fill text-sub hover:bg-fill-pressed'
  return (
    <Link
      href={href}
      className={`${skin} ${BUTTON_SIZES[size]} inline-flex min-w-0 items-center justify-center leading-[1.252] font-semibold transition-[background-color,opacity] duration-[120ms]`}
    >
      {children}
    </Link>
  )
}

/** 글자와 오른쪽 화살표로 된 링크 (디자인의 TextButton `appearance="arrow"`). */
export function ArrowLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex flex-none items-center gap-0.5 text-sm leading-[1.5] font-medium text-link hover:underline"
    >
      {children}
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M9 6l6 6-6 6" />
      </svg>
    </Link>
  )
}

const ICON_BUTTON_SIZES = {
  L: 'size-12 rounded-2xl',
  M: 'size-[38px] rounded-[13px]',
  S: 'size-8 rounded-[10px]',
}

/** 아이콘만 있는 버튼 (닫기, 설정). 이름은 `aria-label` 로 준다. */
export function IconButton({
  type = 'button',
  size = 'M',
  children,
  ...rest
}: ButtonProps & { 'aria-label': string; size?: keyof typeof ICON_BUTTON_SIZES }) {
  return (
    <button
      type={type}
      className={`${pressLayer} ${ICON_BUTTON_SIZES[size]} flex flex-none cursor-pointer items-center justify-center text-icon after:bg-fill-pressed`}
      {...rest}
    >
      {children}
    </button>
  )
}
