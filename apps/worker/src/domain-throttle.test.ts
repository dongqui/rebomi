import { describe, expect, it } from 'vitest'
import { throttleByDomain } from './domain-throttle.js'

/** 시계와 잠을 손으로 돌린다. `sleep` 은 그만큼 시계를 민다. */
function harness(minIntervalMs: number) {
  let time = 1_000_000
  const sleeps: number[] = []
  const requested: { url: string; at: number }[] = []
  const fetch = throttleByDomain(
    (url: string) => {
      requested.push({ url, at: time })
      return Promise.resolve(url)
    },
    {
      minIntervalMs,
      now: () => time,
      sleep: (ms) => {
        sleeps.push(ms)
        time += ms
        return Promise.resolve()
      },
    },
  )
  return {
    fetch,
    sleeps,
    requested,
    advance: (ms: number) => {
      time += ms
    },
  }
}

describe('throttleByDomain — 같은 도메인으로의 요청 제한', () => {
  it('처음 가는 도메인은 기다리지 않는다', async () => {
    const h = harness(1_000)

    await h.fetch('https://example.com/a')

    expect(h.sleeps).toEqual([])
    expect(h.requested).toHaveLength(1)
  })

  it('같은 도메인에 곧바로 다시 가면 간격만큼 기다린다', async () => {
    const h = harness(1_000)

    await h.fetch('https://example.com/a')
    h.advance(300)
    await h.fetch('https://example.com/b')

    expect(h.sleeps).toEqual([700])
    expect(h.requested[1]!.at - h.requested[0]!.at).toBe(1_000)
  })

  it('간격이 이미 지났으면 기다리지 않는다', async () => {
    const h = harness(1_000)

    await h.fetch('https://example.com/a')
    h.advance(1_500)
    await h.fetch('https://example.com/b')

    expect(h.sleeps).toEqual([])
  })

  it('다른 도메인은 서로 기다리지 않는다', async () => {
    const h = harness(1_000)

    await h.fetch('https://example.com/a')
    await h.fetch('https://other.example.org/a')

    expect(h.sleeps).toEqual([])
  })

  it('도메인은 대소문자와 경로·포트 표기를 가리지 않고 호스트로 본다', async () => {
    const h = harness(1_000)

    await h.fetch('https://Example.com/a')
    await h.fetch('https://example.com:443/b?x=1')

    expect(h.sleeps).toEqual([1_000])
  })

  it('같은 도메인의 요청이 한꺼번에 와도 간격을 두고 차례로 나간다', async () => {
    // 세 요청이 같은 순간에 온다 — 시계가 멈춰 있는 동안 각자 얼마나 기다리는지 본다.
    const sleeps: number[] = []
    const fetch = throttleByDomain((url: string) => Promise.resolve(url), {
      minIntervalMs: 1_000,
      now: () => 1_000_000,
      sleep: (ms) => {
        sleeps.push(ms)
        return Promise.resolve()
      },
    })

    await Promise.all([
      fetch('https://example.com/1'),
      fetch('https://example.com/2'),
      fetch('https://example.com/3'),
    ])

    expect(sleeps).toEqual([1_000, 2_000])
  })

  it('간격이 0이면 기다리지 않는다', async () => {
    const h = harness(0)

    await h.fetch('https://example.com/a')
    await h.fetch('https://example.com/b')

    expect(h.sleeps).toEqual([])
  })

  it('요청의 결과와 오류를 그대로 돌려준다', async () => {
    const ok = throttleByDomain((url: string) => Promise.resolve(`page:${url}`), {
      minIntervalMs: 0,
    })
    const fail = throttleByDomain(() => Promise.reject(new Error('boom')), { minIntervalMs: 0 })

    await expect(ok('https://example.com/a')).resolves.toBe('page:https://example.com/a')
    await expect(fail('https://example.com/a')).rejects.toThrow('boom')
  })

  it('주소가 틀려도 막지 않고 요청하는 쪽에 넘긴다', async () => {
    const h = harness(1_000)

    await expect(h.fetch('not a url')).resolves.toBe('not a url')
    expect(h.sleeps).toEqual([])
  })
})
