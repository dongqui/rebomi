'use client'

import type { Content } from '@rebomi/api-contract'
import { useEffect, useRef } from 'react'
import { formatDate } from '@/library/labels'
import { useCopy, useLocale } from '@/shell/locale-context'
import { IconButton } from '@/ui/buttons'

/**
 * 자세히 보기 (디자인 RebomiWeb의 오른쪽 패널). 제목 → 요약 → 자세히 → 원문으로 이어지는
 * 세 번째 단계다: 핵심 내용, 메모, 저장한 날·출처·본문 상태.
 *
 * "원문 보기"를 누르면 원문이 새 탭에서 열리고 패널은 닫힌다. 출처는 주소에서 `https://`
 * 를 뗀 것이다. 디자인의 "분량"과 "재노출" 줄은 서버가 주는 값이 없어 싣지 않았다.
 */
export function DetailPanel({
  content,
  onOpen,
  onClose,
}: {
  content: Content
  onOpen: () => void
  onClose: () => void
}) {
  const copy = useCopy()
  const locale = useLocale()
  const t = copy.resurfacing
  const panel = useRef<HTMLElement>(null)

  useEffect(() => {
    const previous = document.activeElement
    panel.current?.querySelector('button')?.focus()
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [])

  const dead = content.linkState === 'dead'
  const title = content.title ?? content.url
  const rows: [string, string][] = [
    [t.dSavedOn, formatDate(new Date(content.savedAt), locale)],
    [t.dSource, content.url.replace(/^https?:\/\//i, '')],
    [t.dBody, dead ? t.dGone : t.extLong[content.extractionLevel]],
  ]

  return (
    <div
      className="fixed inset-0 z-40"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        onClose()
      }}
    >
      <div aria-hidden="true" onClick={onClose} className="absolute inset-0 bg-dim" />
      <aside
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={t.detailTitle}
        className="absolute inset-y-0 right-0 flex w-[420px] max-w-full flex-col gap-5 overflow-auto border-l border-line bg-floating px-7 pt-5 pb-6"
      >
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-semibold text-muted">{t.detailTitle}</span>
          <IconButton aria-label={t.close} onClick={onClose}>
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </IconButton>
        </div>

        <h2 className="text-xl leading-[1.4] font-bold [overflow-wrap:anywhere] text-strong">
          {title}
        </h2>

        {content.summaryPoints.length > 0 && (
          <div>
            <div className="text-[13px] font-semibold text-muted">{t.keyPoints}</div>
            <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-[18px] text-base leading-[1.55]">
              {content.summaryPoints.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
            <div className="mt-2 text-xs text-muted">{t.aiNote}</div>
          </div>
        )}

        {content.note !== null && content.note !== '' && (
          <div className="rounded-xl bg-fill px-3.5 py-2.5">
            <div className="text-xs font-semibold text-muted">{t.myNote}</div>
            <div className="text-strong">{content.note}</div>
          </div>
        )}

        <dl className="flex flex-col gap-2 text-sm">
          {rows.map(([key, value]) => (
            <div key={key} className="flex gap-3">
              <dt className="w-[72px] flex-none text-muted">{key}</dt>
              <dd className="min-w-0 flex-1 break-all">{value}</dd>
            </div>
          ))}
        </dl>

        {!dead && (
          <a
            href={content.url}
            target="_blank"
            rel="noreferrer"
            // 여는 것은 링크가 한다. 연 것을 알리고 패널을 닫는다 — 가운데 클릭도 같다.
            onClick={() => {
              onOpen()
              onClose()
            }}
            onAuxClick={(event) => {
              if (event.button !== 1) return
              onOpen()
              onClose()
            }}
            aria-label={copy.home.openLabel(title)}
            className="mt-auto flex h-12 flex-none items-center justify-center rounded-[14px] bg-brand text-[17px] leading-[1.252] font-semibold text-on-brand hover:opacity-90"
          >
            {copy.home.open}
          </a>
        )}
      </aside>
    </div>
  )
}
