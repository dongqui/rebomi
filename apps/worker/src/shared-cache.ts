import { createHash } from 'node:crypto'

/**
 * 사용자 간에 재사용하는 요약·임베딩의 열쇠 (summary.md SUM-6, §5).
 *
 * 재사용의 규칙은 둘이다.
 *
 * 1. **서버가 로그인 없이 직접 가져온 본문에서 만든 것만** 넣고 읽는다. 저장한 쪽(확장·앱)이
 *    보낸 본문은 로그인한 페이지일 수 있다 — 그 본문에서 나온 요약·임베딩은 그 사용자의
 *    콘텐츠에만 있다. `sharedCacheKeyOf` 가 그런 본문에는 열쇠를 주지 않으므로, 열쇠 없이는
 *    넣지도 읽지도 못한다.
 * 2. **입력이 같을 때만** 재사용한다. 열쇠에 주소와 함께 제목·본문의 해시가 있다. 페이지가
 *    바뀌어 서버가 가져온 본문이 달라졌으면 맞지 않고(옛 요약이 나가지 않는다), 받는 쪽은
 *    자기 콘텐츠의 본문으로 만들었을 것과 같은 결과만 받는다. 임베딩 청크의 위치도 그 본문과
 *    맞는다.
 *
 * 열쇠는 해시뿐이다. 재사용 테이블에는 주소도 본문도 사용자·콘텐츠 ID도 남지 않는다.
 */
export type SharedCacheKey = {
  /** 정규화 URL의 SHA-256 (hex). */
  urlHash: string
  /** 모델에 넣는 제목과 본문의 SHA-256 (hex). */
  inputHash: string
}

const sha256 = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex')

/**
 * 이 본문에서 만든 결과를 재사용해도 되면 열쇠를, 아니면 null을 준다.
 *
 * 제목을 입력 해시에 넣는 이유: 제목은 요약과 임베딩의 입력이고(`embeddingInputOf`), 저장한
 * 쪽이 보낸 것일 수 있다. 제목이 다른 콘텐츠끼리는 재사용하지 않는다.
 */
export function sharedCacheKeyOf(content: {
  normalizedUrl: string
  title: string | null
  text: string | null
  /** `content_bodies.origin`. 본문이 없으면 null. */
  origin: 'client' | 'server' | null
}): SharedCacheKey | null {
  if (content.origin !== 'server' || content.text === null) return null
  return {
    urlHash: sha256(content.normalizedUrl),
    inputHash: sha256(JSON.stringify([content.title ?? '', content.text])),
  }
}
