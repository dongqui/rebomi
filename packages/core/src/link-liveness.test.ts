import { describe, expect, it } from 'vitest'
import { isGoneStatus, nextLinkWatch, type LinkProbeResult, type LinkWatch } from './link-liveness.js'

const DAY = 24 * 60 * 60 * 1000
const T0 = new Date('2026-12-01T00:00:00.000Z')
const after = (days: number) => new Date(T0.getTime() + days * DAY)

const fresh: LinkWatch = { linkState: 'ok', goneSince: null, goneChecks: 0, nextCheckAt: null }

/** 처음 본 뒤 하루·3일·7일째의 확인 결과를 차례로 반영한다. */
function run(results: LinkProbeResult[]): LinkWatch {
  let watch = nextLinkWatch(fresh, 'gone', T0)
  for (const result of results) {
    if (watch.nextCheckAt === null) break
    watch = nextLinkWatch(watch, result, watch.nextCheckAt)
  }
  return watch
}

describe('링크 생존 확인의 판정 (IMP-5)', () => {
  it('처음 사라진 것을 보면 후보가 되고 하루 뒤에 다시 확인한다', () => {
    expect(nextLinkWatch(fresh, 'gone', T0)).toEqual({
      linkState: 'ok',
      goneSince: T0,
      goneChecks: 0,
      nextCheckAt: after(1),
    })
  })

  it('하루·3일·7일째의 세 번 모두 사라져 있으면 링크 소멸이다', () => {
    const first = nextLinkWatch(nextLinkWatch(fresh, 'gone', T0), 'gone', after(1))
    expect(first).toMatchObject({ linkState: 'ok', goneChecks: 1, nextCheckAt: after(3) })

    const second = nextLinkWatch(first, 'gone', after(3))
    expect(second).toMatchObject({ linkState: 'ok', goneChecks: 2, nextCheckAt: after(7) })

    expect(nextLinkWatch(second, 'gone', after(7))).toEqual({
      linkState: 'dead',
      goneSince: null,
      goneChecks: 0,
      nextCheckAt: null,
    })
  })

  it('한 번이나 두 번만 사라져 있었으면 소멸이 아니다', () => {
    expect(run(['gone']).linkState).toBe('ok')
    expect(run(['gone', 'gone']).linkState).toBe('ok')
    expect(run(['gone', 'gone', 'gone']).linkState).toBe('dead')
  })

  it.each<LinkProbeResult>(['alive', 'unknown'])(
    '확인 중에 %s 가 나오면 후보에서 빠지고 더 확인하지 않는다',
    (result) => {
      expect(run(['gone', result])).toEqual(fresh)
      expect(run(['gone', 'gone', result])).toEqual(fresh)
    },
  )

  it('확인하지 못한 것(403·시간 초과·5xx)만으로는 후보도 되지 않는다', () => {
    expect(nextLinkWatch(fresh, 'unknown', T0)).toEqual(fresh)
  })

  it('워커가 늦게 돌아도 다음 확인은 하루 뒤보다 앞서지 않는다', () => {
    const candidate = nextLinkWatch(fresh, 'gone', T0)
    const late = nextLinkWatch(candidate, 'gone', after(5))

    expect(late.nextCheckAt).toEqual(after(6))
  })

  it('소멸로 판정된 링크가 살아 있으면 되살린다', () => {
    const dead: LinkWatch = { ...fresh, linkState: 'dead' }

    expect(nextLinkWatch(dead, 'alive', T0)).toEqual(fresh)
    expect(nextLinkWatch(dead, 'gone', T0).linkState).toBe('dead')
    expect(nextLinkWatch(dead, 'unknown', T0).linkState).toBe('dead')
  })

  it('404와 410만 사라진 것으로 본다', () => {
    expect([404, 410].map(isGoneStatus)).toEqual([true, true])
    expect([401, 403, 408, 429, 500, 503].map(isGoneStatus)).toEqual(Array(6).fill(false))
  })
})
