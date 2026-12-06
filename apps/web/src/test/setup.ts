import { cleanup, configure } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

/*
 * `findBy…`·`waitFor` 의 기본 대기는 1초다. 화면이 타이머(카드가 날아가는 280ms 등)와 여러 번의
 * 요청을 거치는 테스트는 CI가 바쁠 때 1초를 넘긴다(2026-12-04 가져오기 화면, 2026-12-05 재노출
 * 카드). 통과하는 테스트는 기다리지 않으므로 느려지지 않는다.
 */
configure({ asyncUtilTimeout: 5000 })

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
