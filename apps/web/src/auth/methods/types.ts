import type { ComponentType } from 'react'

/**
 * 로그인 수단 하나가 받는 것. 수단은 자기 버튼(또는 폼)을 그리고, 자격을 얻으면 `attempt`
 * 로 로그인을 실행한다. 오류 상자·화면 이동은 로그인 화면이 맡고, 진행 표시는 누른
 * 수단의 버튼이 한다 (`loading`).
 *
 * 수단이 서버에 무엇을 보내는지는 로그인 화면이 모른다 — Google·Apple은 신원 토큰을
 * 보내지만, 나중에 이메일 로그인이 생기면 다른 요청을 같은 `attempt` 로 실행하면 된다.
 */
export type LoginMethodProps = {
  /** 로그인이 진행 중이다 (어느 수단이든). 누를 수 없게 한다. */
  disabled: boolean
  /** 이 수단으로 로그인하는 중이다. 자기 버튼에 진행 표시를 한다. */
  loading: boolean
  /** 로그인을 실행한다. `run` 이 던지면 로그인 화면이 이유를 보인다. */
  attempt(run: () => Promise<void>): void
  /** 서버에 보내기 전에 제공자 쪽에서 실패했다. 사용자에게 보일 문구를 넘긴다. 취소는 알리지 않는다. */
  fail(message: string): void
}

/** 로그인 화면에 나열되는 수단. 새 수단은 이 모양으로 만들어 목록에 넣는다. */
export type LoginMethod = {
  id: string
  Component: ComponentType<LoginMethodProps>
}
