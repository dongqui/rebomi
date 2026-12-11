import type { PlanName } from '@rebomi/api-contract'
import type { Strings } from '../strings'

/** 입력 전 화면의 안내. `example` 은 눌러서 바로 찾아볼 수 있는 예시 검색어이고, 없으면 null. */
export type IdleGuide = { desc: string; example: string | null }

/**
 * 입력 전 화면에 무엇을 보일지 (search.md, 2026-12-10 결정). 뜻으로 찾는 검색은 체험·유료에만
 * 있다 — 그때만 문장으로 적어 보라고 권하고 예시 검색어를 보인다. 읽기 전용 계정(체험이나 구독이
 * 끝남, billing.md BILL-7)은 키워드로만 찾으므로 글자로 찾는다고 알린다. 요금제를 아직 모르면
 * (`null`) 읽기 전용의 것을 보인다 — 못 하는 일을 권하지 않는다.
 */
export function idleGuideOf(plan: PlanName | null, strings: Strings): IdleGuide {
  const t = strings.search
  return plan === 'trial' || plan === 'paid'
    ? { desc: t.idleDesc, example: t.exampleQuery }
    : { desc: t.idleDescReadOnly, example: null }
}
