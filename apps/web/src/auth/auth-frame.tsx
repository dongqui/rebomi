import type { ReactNode } from 'react'

/**
 * 로그인 화면의 틀 (디자인 RebomiLogin의 웹 판): 위에 워드마크, 가운데 400px 한 단.
 * 좁은 화면(560px 이하)에서는 단이 위에서 시작한다.
 *
 * 로그인 여부 확인과 연결 오류도 이 틀에 놓는다 — 디자인 파일에는 그 두 상태가 없다.
 */
export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex h-14 flex-none items-center px-5 roomy:h-16 roomy:px-10">
        <div className="text-xl font-bold tracking-[-0.01em] text-strong">Rebomi</div>
      </header>
      <main className="flex flex-1 items-start justify-center px-5 py-10 roomy:items-center roomy:px-10 roomy:pt-6 roomy:pb-24">
        <div className="flex w-full max-w-[400px] flex-col gap-7">{children}</div>
      </main>
    </div>
  )
}

/** 오류 상자 (디자인의 `rbs-err`). 옅은 바탕에 붉은 글자. */
export function AuthError({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-[14px] bg-fill px-3.5 py-3 text-[15px] leading-[1.45] text-danger"
    >
      {children}
    </p>
  )
}

/**
 * 로그인 여부를 확인하는 동안의 한 줄. 디자인 파일에 없는 상태다.
 *
 * `role="status"` 를 달지 않는다 — 금방 지나가는 글이고, 바로 뒤에 뜨는 화면이 자기 진행
 * 상태를 그 역할로 알린다.
 */
export function AuthChecking({ children }: { children: ReactNode }) {
  return <p className="text-[15px] leading-[1.45] text-muted">{children}</p>
}
