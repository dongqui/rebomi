import { describe, expect, it } from 'vitest'
import { FetchPageError } from './fetch-page.js'
import { probeLink, probeResultOfFailure } from './link-probe.js'

const httpStatus = (status: number) =>
  new FetchPageError(status >= 500 ? 'transient' : 'permanent', 'http_status', 'status', { status })

describe('가져오기 실패가 링크 생존에 대해 말해 주는 것 (import.md §5)', () => {
  it.each([404, 410])('%i 은 사라진 것이다', (status) => {
    expect(probeResultOfFailure(httpStatus(status))).toBe('gone')
  })

  it.each([401, 403, 429, 500, 503])('%i 은 확인하지 못한 것이다', (status) => {
    expect(probeResultOfFailure(httpStatus(status))).toBe('unknown')
  })

  it('도메인이 없으면 사라진 것이고, 그 밖의 연결 실패는 확인하지 못한 것이다', () => {
    const notFound = new FetchPageError('transient', 'network', 'dns', { domainNotFound: true })
    const refused = new FetchPageError('transient', 'network', 'refused')

    expect(probeResultOfFailure(notFound)).toBe('gone')
    expect(probeResultOfFailure(refused)).toBe('unknown')
  })

  it('시간 초과와 차단된 주소는 확인하지 못한 것이다', () => {
    expect(probeResultOfFailure(new FetchPageError('transient', 'timeout', 't'))).toBe('unknown')
    expect(probeResultOfFailure(new FetchPageError('permanent', 'blocked_address', 'b'))).toBe(
      'unknown',
    )
  })

  it('응답은 왔는데 HTML이 아니거나 너무 크면 살아 있는 것이다', () => {
    expect(probeResultOfFailure(new FetchPageError('permanent', 'not_html', 'n'))).toBe('alive')
    expect(probeResultOfFailure(new FetchPageError('permanent', 'too_large', 'l'))).toBe('alive')
  })

  it('가져오면 살아 있는 것이고, 모르는 오류는 확인하지 못한 것이다', async () => {
    expect(await probeLink(async (url) => ({ url, html: '' }), 'https://example.com')).toBe('alive')
    expect(
      await probeLink(async () => {
        throw new Error('boom')
      }, 'https://example.com'),
    ).toBe('unknown')
  })
})
