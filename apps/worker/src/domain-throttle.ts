export type DomainThrottleOptions = {
  /** 같은 도메인에 대한 요청 사이의 최소 간격(밀리초). 0이면 기다리지 않는다. */
  minIntervalMs: number
  /** 지금 시각(밀리초). 테스트가 갈아끼운다. */
  now?: () => number
  /** 기다리는 방법. 테스트가 갈아끼운다. */
  sleep?: (ms: number) => Promise<void>
}

/** 이보다 많은 도메인을 기억하면 차례가 지난 것을 지운다. */
const MAX_TRACKED_DOMAINS = 1_000

/**
 * 같은 도메인으로 가는 요청 사이에 최소 간격을 둔다 (architecture.md §5 "요청 제한").
 *
 * 한 사이트의 북마크가 몰려 있는 가져오기가 그 사이트에 요청을 쏟아붓지 않게 한다. 도메인이
 * 다르면 기다리지 않는다. 간격은 요청을 시작한 시각으로 잰다 — 응답이 느린 사이트를 더
 * 기다리지 않는다.
 *
 * 기억은 이 프로세스 안에만 있다. 워커를 여러 대 띄우면 대수만큼 요청이 늘어난다.
 * 리다이렉트로 옮겨 간 도메인은 세지 않는다.
 */
export function throttleByDomain<T>(
  request: (url: string) => Promise<T>,
  options: DomainThrottleOptions,
): (url: string) => Promise<T> {
  const { minIntervalMs } = options
  const now = options.now ?? (() => Date.now())
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))

  /** 도메인별로 다음 요청을 시작해도 되는 시각. */
  const nextAllowedAt = new Map<string, number>()

  return async (url) => {
    let host: string
    try {
      host = new URL(url).hostname.toLowerCase()
    } catch {
      // 주소가 틀린 것은 요청하는 쪽이 판정한다.
      return request(url)
    }

    const current = now()
    const startAt = Math.max(current, nextAllowedAt.get(host) ?? 0)
    // 기다리기 전에 적는다 — 같은 도메인의 요청이 동시에 와도 차례로 줄을 선다.
    nextAllowedAt.set(host, startAt + minIntervalMs)

    if (nextAllowedAt.size > MAX_TRACKED_DOMAINS) {
      for (const [key, at] of nextAllowedAt) {
        if (at <= current) nextAllowedAt.delete(key)
      }
    }

    if (startAt > current) await sleep(startAt - current)
    return request(url)
  }
}
