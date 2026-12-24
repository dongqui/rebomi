'use client'

import type { Content, SearchMatch } from '@rebomi/api-contract'
import { segmentsOf } from '@/search/evidence'
import { useCopy } from '@/shell/locale-context'

/**
 * 요약 자리에 무엇을 보일지 (summary.md SUM-3~5, §5).
 *
 * 요약이 있으면 상태와 상관없이 요약이다 — 읽기 전용이 되기 전에 만든 요약은 그대로 보인다.
 * 요약 위에는 "AI 요약" 이름표를 단다 — 페이지에서 가져온 글이 아니라 AI가 본문을 읽고 만든
 * 것임을 밝힌다 (디자인 RebomiWeb·RebomiLibrary). 요약이 없으면 요약 상태가 정한다. 본문이 없는 콘텐츠는 페이지가 밝힌 설명이 그 자리에
 * 온다(요약이 아니므로 이름표를 붙인다).
 */
export type SummaryView =
  | { kind: 'summary'; text: string }
  | { kind: 'description'; text: string }
  | { kind: 'pending' | 'failed' | 'no_content' | 'plan_required' | 'limit_waiting' }

export function summaryViewOf(content: Content): SummaryView {
  if (content.summary !== null && content.summary !== '') {
    return { kind: 'summary', text: content.summary }
  }
  switch (content.summaryStatus) {
    case 'pending':
    case 'failed':
    case 'plan_required':
    case 'limit_waiting':
      return { kind: content.summaryStatus }
    default:
      return content.description !== null && content.description !== ''
        ? { kind: 'description', text: content.description }
        : { kind: 'no_content' }
  }
}

const CLAMP = { 2: 'line-clamp-2', 3: 'line-clamp-3' } as const

/**
 * 콘텐츠의 요약 자리. `ranges` 를 주면 요약 안의 그 구간을 강조한다(검색 결과). `label` 을
 * 끄면 요약 위의 "AI 요약" 이름표를 달지 않는다 — 부르는 쪽이 다른 이름표를 이미 단 경우다.
 */
export function ContentSummary({
  content,
  ranges,
  clamp,
  label = true,
  className = '',
}: {
  content: Content
  ranges?: SearchMatch['ranges']
  clamp?: keyof typeof CLAMP
  label?: boolean
  className?: string
}) {
  const copy = useCopy()
  const view = summaryViewOf(content)
  const clampClass = clamp ? CLAMP[clamp] : ''

  if (view.kind === 'summary') {
    const text = (extra: string) => (
      <p className={`text-pretty text-sub ${clampClass} ${extra}`}>
        {segmentsOf(view.text, ranges ?? []).map((segment, index) =>
          segment.hit ? (
            <mark key={index} className="rounded bg-mark px-0.5 font-semibold text-strong">
              {segment.text}
            </mark>
          ) : (
            <span key={index}>{segment.text}</span>
          ),
        )}
      </p>
    )
    if (!label) return text(className)
    return (
      <div className={className}>
        <div className="text-xs font-semibold text-muted">{copy.summary.aiSummary}</div>
        {text('')}
      </div>
    )
  }

  if (view.kind === 'description') {
    return (
      <div className={className}>
        <div className="text-xs font-semibold text-muted">{copy.summary.pageDescription}</div>
        <p className={`text-pretty text-sub ${clampClass}`}>{view.text}</p>
      </div>
    )
  }

  if (view.kind === 'pending') {
    return (
      <p className={`flex items-center gap-2 text-muted ${className}`}>
        <span aria-hidden="true" className="size-2 flex-none rounded-full bg-brand" />
        {copy.summary.pending}
      </p>
    )
  }

  return <p className={`text-muted ${className}`}>{copy.summary[view.kind]}</p>
}
