import { cleanup, configure } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

/*
 * `findBy…`·`waitFor` 의 기본 대기는 1초다. 화면이 타이머(카드가 날아가는 280ms 등)와 여러 번의
 * 요청을 거치는 테스트는 CI가 바쁠 때 1초를 넘긴다(2026-12-04 가져오기 화면, 2026-12-05 재노출
 * 카드). 통과하는 테스트는 기다리지 않으므로 느려지지 않는다.
 */
configure({ asyncUtilTimeout: 5000 })

/*
 * 저장소는 화면을 내린 뒤에 비운다. 테스트 파일의 `afterEach` 는 여기 것보다 먼저 돈다(vitest는
 * 훅을 등록한 역순으로 부른다). 거기서 비우면 아직 떠 있는 화면의 이펙트가 그 뒤에 다시 쓸 수
 * 있고, 그 값이 다음 테스트로 넘어간다 — 가져오기 화면이 직전 테스트의 가져오기를 "이어서"
 * 보인 적이 있다(Issue #193).
 */
afterEach(() => {
  cleanup()
  // `@vitest-environment node` 인 테스트에는 window 가 없다.
  if (typeof window !== 'undefined') {
    window.localStorage.clear()
    window.sessionStorage.clear()
  }
  vi.unstubAllGlobals()
})
