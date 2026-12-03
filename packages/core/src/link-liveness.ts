/**
 * 링크 생존 확인의 판정 (import.md IMP-5, §5 — 2026-11-30 결정).
 *
 * - 404·410·도메인 없음만 소멸 후보(`gone`)다.
 * - 403·봇 차단·시간 초과·5xx는 "확인하지 못함"(`unknown`)이고 소멸로 보지 않는다.
 * - 처음 사라진 것을 본 뒤 하루·3일·7일째에 세 번 다시 확인해, 세 번 모두 사라져 있으면
 *   링크 소멸이다. 한 번이라도 다르면 처음으로 돌아간다.
 *
 * DB도 시계도 모른다. 부르는 쪽(워커)이 지금의 상태와 확인 결과를 넘긴다.
 */

/** 주소를 한 번 확인한 결과. */
export type LinkProbeResult = 'alive' | 'gone' | 'unknown'

/** 처음 사라진 것을 본 때부터 세 번의 확인까지의 날 수. */
export const LINK_GONE_CHECK_DAYS = [1, 3, 7] as const

/** 확인과 확인 사이의 최소 간격. 워커가 늦게 돌아도 확인이 몰리지 않게 한다. */
export const LINK_CHECK_MIN_GAP_MS = 24 * 60 * 60 * 1000

/** 사용자가 되살리기를 다시 청할 수 있는 최소 간격. */
export const LINK_RECHECK_COOLDOWN_MS = 10 * 60 * 1000

const DAY_MS = 24 * 60 * 60 * 1000

export type LinkWatch = {
  linkState: 'ok' | 'dead'
  /** 처음 사라진 것을 본 시각. 소멸 후보가 아니면 null. */
  goneSince: Date | null
  /** 그 뒤로 사라져 있음을 확인한 횟수 (0~3). */
  goneChecks: number
  /** 다음에 확인할 시각. 확인할 것이 없으면 null. */
  nextCheckAt: Date | null
}

/** 소멸 후보가 아닌 정상 링크. */
const cleared = (linkState: LinkWatch['linkState']): LinkWatch => ({
  linkState,
  goneSince: null,
  goneChecks: 0,
  nextCheckAt: null,
})

/**
 * 확인 결과 하나를 반영한 다음 상태.
 *
 * | 지금 | 결과 | 다음 |
 * | --- | --- | --- |
 * | 정상, 후보 아님 | gone | 후보가 된다. 하루 뒤 확인 |
 * | 후보 (n번 확인) | gone | n+1번. 세 번째면 소멸, 아니면 다음 확인을 잡는다 |
 * | 후보 | alive·unknown | 후보에서 뺀다 (정상) |
 * | 소멸 | alive | 되살린다 (정상) |
 * | 소멸 | gone·unknown | 소멸 그대로. 더 확인하지 않는다 |
 */
export function nextLinkWatch(current: LinkWatch, result: LinkProbeResult, now: Date): LinkWatch {
  if (current.linkState === 'dead') {
    return result === 'alive' ? cleared('ok') : cleared('dead')
  }
  if (result !== 'gone') return cleared('ok')

  if (current.goneSince === null) {
    return {
      linkState: 'ok',
      goneSince: now,
      goneChecks: 0,
      nextCheckAt: new Date(now.getTime() + LINK_GONE_CHECK_DAYS[0] * DAY_MS),
    }
  }

  const goneChecks = current.goneChecks + 1
  const nextDays = LINK_GONE_CHECK_DAYS[goneChecks]
  if (nextDays === undefined) return cleared('dead')

  const scheduled = current.goneSince.getTime() + nextDays * DAY_MS
  return {
    linkState: 'ok',
    goneSince: current.goneSince,
    goneChecks,
    nextCheckAt: new Date(Math.max(scheduled, now.getTime() + LINK_CHECK_MIN_GAP_MS)),
  }
}

/** HTTP 응답 코드가 "사라졌다"는 뜻인가. 그 밖의 실패는 확인하지 못한 것이다. */
export function isGoneStatus(status: number): boolean {
  return status === 404 || status === 410
}
