import type { ReactNode } from 'react'

/**
 * 불러오는 동안 실제 내용의 자리를 잡아 두는 뼈대 (Issue #197).
 *
 * 글 한 줄("불러오는 중이에요")을 보였다가 내용으로 바꾸면 높이가 달라 그 아래가 밀린다.
 * 뼈대는 내용과 같은 상자·같은 줄 높이를 쓴다 — 크기는 쓰는 쪽이 `className` 으로 준다.
 * 모양은 검색 화면의 것을 따랐다: 채움색 막대, 움직임 없음.
 */
export function Bone({ className = '' }: { className?: string }) {
  return <div className={`rounded-md bg-fill ${className}`} />
}

/**
 * 글 한 줄의 자리. 글이 들어갈 요소(같은 글자 크기·줄 높이) 안에 넣으면 그 줄의 높이가 실제
 * 글이 있을 때와 같다 — 막대는 줄보다 낮고, 줄의 높이는 요소의 줄 높이가 정한다.
 */
export function TextBone({ className = '' }: { className?: string }) {
  return <span className={`inline-block h-[0.72em] rounded-md bg-fill align-middle ${className}`} />
}

/**
 * 뼈대를 감싼다. 화면 읽기 프로그램에는 `label`("불러오는 중이에요")만 전하고 뼈대는 감춘다.
 */
export function Loading({
  label,
  className,
  children,
}: {
  label: string
  className?: string
  children: ReactNode
}) {
  return (
    <div role="status" className={className}>
      <span className="sr-only">{label}</span>
      <div aria-hidden="true">{children}</div>
    </div>
  )
}
