import type { ReactNode } from 'react'

/**
 * 설정 계열 화면(마이페이지, 요금제, 가져오기, 재노출 설정, 문의)의 틀 (Issue: 넓은 화면의 배치).
 *
 * 좁을 때는 제목 아래로 내용이 이어지는 한 단이다. 넓은 화면(`desk`)에서는 제목과 설명이 왼쪽
 * 단에, 내용이 오른쪽 단에 놓인다 — 600px 한 단을 가운데 두면 양옆이 크게 비고, 머리의 검색창과
 * 왼쪽 끝이 어긋난다. 왼쪽 끝은 늘 틀의 축(`app-shell.tsx` 의 `AXIS`)에 맞는다.
 */
export function PageFrame({ head, children }: { head: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-[600px] text-[17px] leading-[1.55] wide:mx-0 desk:grid desk:max-w-none desk:grid-cols-[minmax(0,280px)_minmax(0,640px)] desk:gap-x-14">
      <div>{head}</div>
      <div className="min-w-0">{children}</div>
    </div>
  )
}
