'use client'

import type { ResurfacingCard } from '@rebomi/api-contract'
import { useState } from 'react'
import { summaryViewOf } from '@/library/content-summary'
import { ContentThumb } from '@/library/content-thumb'
import { formatSaved } from '@/library/labels'
import { useCopy, useLocale } from '@/shell/locale-context'

const Dot = () => <span aria-hidden="true">·</span>

const TWO_LINES = 'flex flex-col'

/**
 * 재노출 카드 한 장 (디자인 RbCard).
 *
 * 제목 → 출처 → 요약 → 메모 → 자세히 보기 → 원문 보기. 이미지가 없으면 글자를 한 단계
 * 키워 카드를 채운다. `onOpen`·`onDetail` 이 없으면 뒤에 깔린 카드다 — 누를 것이 없다.
 */
export function ResurfacingCardView({
  card,
  now,
  justOpened = false,
  onOpen,
  onDetail,
}: {
  card: ResurfacingCard
  now: Date
  justOpened?: boolean
  onOpen?: () => void
  onDetail?: () => void
}) {
  const copy = useCopy()
  const locale = useLocale()
  const { content } = card
  const t = copy.resurfacing
  const [imageFailed, setImageFailed] = useState(false)

  const hasThumb = content.imageUrl !== null && !imageFailed
  const hasNote = content.note !== null && content.note !== ''
  const dead = content.linkState === 'dead'
  const view = summaryViewOf(content)
  const title = content.title ?? content.url
  const textSize = hasThumb ? 'text-base' : 'text-[17px]'
  // 이미지와 메모가 차지한 만큼 요약 줄 수를 줄인다.
  const clamp = hasThumb && hasNote ? 4 : hasThumb ? 5 : hasNote ? 6 : 8
  const label = dead
    ? t.labelDead
    : content.extractionLevel === 'partial'
      ? t.labelPartial
      : t.aiSummary
  const openedLabel = justOpened ? t.justOpened : card.openedAt !== null ? t.opened : null

  return (
    <div className="absolute inset-0 flex flex-col overflow-hidden rounded-3xl border border-line bg-surface text-[15px] leading-[1.5] text-body select-none">
      {hasThumb && (
        <ContentThumb
          url={content.imageUrl}
          onFail={() => setImageFailed(true)}
          className="min-h-[84px] w-full flex-[0_1_176px]"
        />
      )}

      <div
        className={`flex flex-[1_0_auto] flex-col gap-2 px-5 pb-5 ${hasThumb ? 'pt-4' : 'pt-6'}`}
      >
        <h2
          className={`overflow-hidden leading-[1.4] font-bold [overflow-wrap:anywhere] text-strong ${
            hasThumb ? 'line-clamp-2 text-xl' : 'line-clamp-3 text-[22px]'
          }`}
        >
          {title}
        </h2>
        <div className="flex flex-wrap gap-x-1.5 gap-y-0.5 text-[13px] text-muted">
          <span>{content.domain}</span>
          <Dot />
          <time dateTime={content.savedAt}>{formatSaved(content.savedAt, now, locale, copy)}</time>
          {openedLabel !== null && (
            <>
              <Dot />
              <span>{openedLabel}</span>
            </>
          )}
        </div>

        {(view.kind === 'summary' || view.kind === 'description') && (
          <div className="mt-1 flex flex-col gap-0.5">
            <span className="text-xs font-semibold text-muted">
              {view.kind === 'summary' ? label : copy.summary.pageDescription}
            </span>
            <p
              className={`overflow-hidden leading-[1.55] ${textSize}`}
              style={{
                display: '-webkit-box',
                WebkitBoxOrient: 'vertical',
                WebkitLineClamp: clamp,
              }}
            >
              {view.text}
            </p>
          </div>
        )}
        {view.kind === 'pending' && (
          <div role="status" className="mt-1 flex flex-col gap-2">
            <span className="text-xs font-semibold text-muted">{t.aiSummary}</span>
            <div aria-hidden="true" className="flex animate-pulse flex-col gap-2">
              <div className="h-3.5 rounded-md bg-thumb" />
              <div className="h-3.5 rounded-md bg-thumb" />
              <div className="h-3.5 w-[62%] rounded-md bg-thumb" />
            </div>
            <span className="text-sm text-sub">{t.sumPending}</span>
          </div>
        )}
        {(view.kind === 'failed' || view.kind === 'no_content') && (
          <p className={`mt-1 leading-[1.55] ${TWO_LINES} ${textSize}`}>
            {(view.kind === 'failed' ? t.sumFailed : t.noBody).map((line) => (
              <span key={line}>{line}</span>
            ))}
          </p>
        )}
        {(view.kind === 'plan_required' || view.kind === 'limit_waiting') && (
          <p className={`mt-1 leading-[1.55] text-sub ${textSize}`}>{copy.summary[view.kind]}</p>
        )}

        {hasNote && (
          <div className="mt-1 rounded-xl bg-bg px-3 py-2">
            <div className="text-xs font-semibold text-muted">{t.myNote}</div>
            <div className="line-clamp-2 text-strong">{content.note}</div>
          </div>
        )}

        <div className="mt-auto flex flex-col gap-3 pt-2">
          {onDetail && (
            <div className="flex">
              <button
                type="button"
                onClick={onDetail}
                className="inline-flex cursor-pointer items-center gap-0.5 rounded-md text-[15px] font-medium text-sub hover:text-strong"
              >
                {t.details}
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M9 6l6 6-6 6" />
                </svg>
              </button>
            </div>
          )}
          {dead ? (
            <p className="rounded-[14px] bg-bg px-3.5 py-3 text-sm">{t.deadNote}</p>
          ) : (
            <a
              href={content.url}
              target="_blank"
              rel="noreferrer"
              // 뒤에 깔린 카드의 링크는 누를 수도, 초점이 갈 수도 없다.
              tabIndex={onOpen ? undefined : -1}
              draggable={false}
              onClick={onOpen}
              // 새 탭으로 여는 가운데 클릭도 원문을 연 것이다.
              onAuxClick={(event) => {
                if (event.button === 1) onOpen?.()
              }}
              aria-label={copy.home.openLabel(title)}
              className="flex h-12 w-full items-center justify-center rounded-[14px] bg-brand text-[17px] leading-[1.252] font-semibold text-on-brand hover:opacity-90"
            >
              {copy.home.open}
            </a>
          )}
        </div>
      </div>
    </div>
  )
}
