import { isGoneStatus, type LinkProbeResult } from '@rebomi/core'
import { FetchPageError, type FetchedPage } from './fetch-page.js'

/**
 * 페이지를 가져오다 난 실패가 링크 생존에 대해 말해 주는 것 (import.md §5).
 *
 * 404·410과 "그런 도메인이 없다"만 사라진 것이다. 403·봇 차단·시간 초과·5xx·연결 실패는
 * 확인하지 못한 것이다. 응답은 왔는데 HTML이 아니거나 너무 큰 것은 살아 있는 것이다.
 */
export function probeResultOfFailure(error: FetchPageError): LinkProbeResult {
  if (error.reason === 'http_status') {
    return error.status !== undefined && isGoneStatus(error.status) ? 'gone' : 'unknown'
  }
  if (error.reason === 'network') return error.domainNotFound ? 'gone' : 'unknown'
  if (error.reason === 'not_html' || error.reason === 'too_large') return 'alive'
  return 'unknown'
}

/** 주소가 살아 있는지 한 번 확인한다. 던지지 않는다 — 알 수 없으면 `unknown` 이다. */
export async function probeLink(
  fetchPage: (url: string) => Promise<FetchedPage>,
  url: string,
): Promise<LinkProbeResult> {
  try {
    await fetchPage(url)
    return 'alive'
  } catch (error) {
    return error instanceof FetchPageError ? probeResultOfFailure(error) : 'unknown'
  }
}
