/**
 * YouTube 동영상 주소 (capture.md CAP-9, summary.md SUM-8).
 *
 * YouTube 영상은 글이 아니라 영상 주소를 요약 모델에 넘겨 요약한다. 어느 콘텐츠가 그
 * 경로를 타는지는 여기서만 정한다.
 */

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
])
const SHORT_HOSTS = new Set(['youtu.be', 'www.youtu.be'])

/** 영상 ID가 경로에 오는 주소: `/shorts/<id>`, `/live/<id>`, `/embed/<id>`. */
const PATH_FORMS = new Set(['shorts', 'live', 'embed'])

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/

/**
 * YouTube 동영상 주소면 영상 ID, 아니면 null이다. 채널·재생목록·검색 주소는 동영상이 아니다.
 * 해석할 수 없는 입력에도 던지지 않는다.
 */
export function youtubeVideoIdOf(input: string): string | null {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null

  const host = url.hostname.toLowerCase()
  const segments = url.pathname.split('/').filter((segment) => segment !== '')

  let id: string | null | undefined = null
  if (SHORT_HOSTS.has(host)) {
    id = segments[0]
  } else if (YOUTUBE_HOSTS.has(host)) {
    if (segments.length === 1 && segments[0] === 'watch') id = url.searchParams.get('v')
    else if (segments.length >= 2 && PATH_FORMS.has(segments[0]!)) id = segments[1]
  }
  return id && VIDEO_ID.test(id) ? id : null
}

/**
 * 요약 모델에 넘기는 주소. 저장된 주소의 다른 쿼리(재생 위치, 재생목록, 공유 추적 값)를
 * 싣지 않고 영상만 가리킨다.
 */
export function youtubeWatchUrlOf(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`
}
