'use client'

import { useState } from 'react'
import { ResurfacingSection } from '@/resurfacing/resurfacing-section'
import { useCopy } from '@/shell/locale-context'
import { Button } from '@/ui/buttons'
import { ContentMeta } from './content-meta'
import { ContentSummary } from './content-summary'
import { ContentThumb } from './content-thumb'
import { useLibraryContext } from './library-provider'

/**
 * 홈: 오늘의 재발견과 최근 저장 (resurfacing.md RES-4, library.md LIB-1, capture.md CAP-7).
 *
 * "오늘의 재발견"이 먼저고 그 아래가 최근 저장이다. 디자인은 카드를 넘기는 동안 최근 저장을
 * 감추지만, 웹에는 아직 보관함 화면이 없어 최근 저장이 저장한 것을 보는 유일한 자리다 —
 * 그래서 늘 보인다. 저장한 것이 하나도 없으면 첫 사용 안내만 보인다.
 * "전체 보기"는 그 기능이 생길 때 붙인다. 줄마다 가운데
 * 열이 요약 자리다 (summary.md SUM-3~5). 줄 앞의 대표 이미지는 디자인에 없지만 넣기로 했다
 * (2026-12-03) — 이미지가 없는 줄도 같은 자리를 비워 제목이 한 줄로 맞는다.
 */
export function HomeScreen({ now: clock = () => new Date() }: { now?: () => Date }) {
  const copy = useCopy()
  const { library, openSaveLink } = useLibraryContext()
  // 저장일 표기의 기준 시각. 화면이 뜰 때 한 번 정한다.
  const [now] = useState(clock)

  if (library.load.kind === 'ready' && library.items.length === 0) {
    return (
      <section className="mt-3 rounded-3xl bg-surface p-8">
        <h1 className="mb-1 text-lg font-semibold text-strong">{copy.home.firstTitle}</h1>
        <p className="mb-4 text-sub">{copy.home.firstDesc}</p>
        <Button size="M" onClick={openSaveLink}>
          {copy.home.saveLinkLong}
        </Button>
      </section>
    )
  }

  return (
    <>
      <ResurfacingSection now={now} />

      <section aria-labelledby="recent-heading" className="mt-10">
        <h2 id="recent-heading" className="mb-2 text-[17px] font-semibold text-strong">
          {copy.home.recent}
        </h2>

        {library.load.kind === 'loading' && (
          <p role="status" className="border-t border-line py-3.5 text-sub">
            {copy.home.loading}
          </p>
        )}

        {/* 받지 못한 것을 빈 목록처럼 보이게 하지 않는다. */}
        {library.load.kind === 'failed' && (
          <div className="border-t border-line py-5">
            <p role="alert" className="mb-4 text-sub">
              {library.load.message}
            </p>
            <Button variant="weak" size="M" onClick={library.reload}>
              {copy.home.retry}
            </Button>
          </div>
        )}

        {library.items.length > 0 && (
          <ul>
            {library.items.map((content) => (
              <li
                key={content.id}
                className="grid items-center gap-x-6 gap-y-1 border-t border-line py-3.5 roomy:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_auto]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <ContentThumb
                    url={content.imageUrl}
                    placeholder
                    className="size-11 flex-none rounded-[10px]"
                  />
                  <ContentMeta content={content} now={now} />
                </div>
                <ContentSummary content={content} clamp={2} className="min-w-0 text-sm" />
                <a
                  href={content.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={copy.home.openLabel(content.title ?? content.url)}
                  className="-ml-2.5 inline-flex h-8 items-center justify-self-start rounded-lg px-2.5 text-sm font-medium text-link hover:bg-link-weak roomy:ml-0 roomy:justify-self-end"
                >
                  {copy.home.open}
                </a>
              </li>
            ))}
          </ul>
        )}

        {library.moreError !== null && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {library.moreError}
          </p>
        )}
        {library.hasMore && (
          <div className="mt-4">
            <Button
              variant="weak"
              size="M"
              onClick={library.loadMore}
              disabled={library.loadingMore}
            >
              {copy.home.more}
            </Button>
          </div>
        )}
      </section>
    </>
  )
}
