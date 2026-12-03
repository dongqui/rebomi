'use client'

import { useState } from 'react'

const isHttp = (url: string) => /^https?:\/\//i.test(url)

/**
 * 콘텐츠의 대표 이미지 (summary.md §6 "요약과 함께 제목·출처·이미지").
 *
 * 꾸밈이다 — 제목이 바로 옆에 있어 대체 글을 비운다. 이미지가 없거나 받지 못했을 때
 * `placeholder` 면 빈 자리를 남겨 줄을 맞추고, 아니면 아무것도 그리지 않는다.
 *
 * 이미지는 원래 사이트에서 바로 받는다. 어느 화면에서 보는지 그 사이트에 알리지 않도록
 * 리퍼러를 보내지 않는다.
 */
export function ContentThumb({
  url,
  placeholder = false,
  onFail,
  className = '',
}: {
  url: string | null
  placeholder?: boolean
  /** 그릴 이미지가 없다고 알린다 — 이미지 자리를 뺀 배치로 바꿀 때 쓴다. */
  onFail?: () => void
  className?: string
}) {
  // 받지 못한 주소를 기억한다. 주소가 바뀌면(메타데이터 수집이 끝나면) 다시 받아 본다.
  const [failed, setFailed] = useState<string | null>(null)

  if (url === null || !isHttp(url) || failed === url) {
    return placeholder ? <div aria-hidden="true" className={`bg-thumb ${className}`} /> : null
  }

  return (
    // 저장한 사이트마다 주소가 달라 next/image 의 허용 목록에 넣을 수 없다.
    <img
      src={url}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        setFailed(url)
        onFail?.()
      }}
      className={`bg-thumb object-cover ${className}`}
    />
  )
}
