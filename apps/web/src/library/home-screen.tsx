'use client'

import { useState } from 'react'
import {
  RESURFACING_SECTION_CLASS,
  ResurfacingHeading,
  ResurfacingPending,
  ResurfacingSection,
} from '@/resurfacing/resurfacing-section'
import { useResurfacingView } from '@/resurfacing/view-store'
import { IMPORT_PATH, PLAN_PATH } from '@/shell/app-shell'
import { useCopy } from '@/shell/locale-context'
import { ArrowLink, Button, ButtonLink } from '@/ui/buttons'
import { Bone, Loading, TextBone } from '@/ui/skeleton'
import { ContentMeta } from './content-meta'
import { ContentSummary } from './content-summary'
import { ContentThumb } from './content-thumb'
import { useLibraryContext } from './library-provider'
import { LIBRARY_PATH } from './library-query'

/** 홈의 최근 저장에 보이는 줄 수. 전부는 "전체 보기"로 가는 보관함에서 본다 (디자인 RebomiWeb). */
const RECENT_COUNT = 5

/** 불러오는 동안 보일 줄들의 제목·요약 너비. 줄마다 달라 진짜 목록처럼 보인다. */
const SKELETON_ROWS = [
  ['w-[52%]', 'w-[72%]'],
  ['w-[68%]', 'w-[48%]'],
  ['w-[44%]', 'w-[80%]'],
  ['w-[60%]', 'w-[56%]'],
] as const

/**
 * 최근 저장의 한 줄. 보통은 제목 | 요약 | 열기 세 칸이다. 넓은 화면(`desk`)에서는 재발견 옆의
 * 좁은 단에 놓이므로 제목과 열기를 한 줄에, 요약을 그 아래에 둔다.
 *
 * 재발견을 목록으로 볼 때는 홈이 한 단이라(`WIDE`) 넓은 화면에서도 세 칸이다 (디자인의 같은
 * 화면, Issue #209).
 */
const ROW_BASE =
  'grid items-center gap-x-6 gap-y-1 border-t border-line py-3.5 roomy:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_auto]'
const BESIDE = {
  row: `${ROW_BASE} desk:grid-cols-[minmax(0,1fr)_auto] desk:gap-y-2`,
  summary: 'desk:col-span-2 desk:row-start-2 desk:pl-14',
  open: 'desk:col-start-2 desk:row-start-1',
}
const WIDE: typeof BESIDE = { row: ROW_BASE, summary: '', open: '' }

/** 불러오는 동안의 최근 저장. 목록의 줄과 같은 상자를 쓴다: 대표 이미지, 제목과 정보, 요약 두 줄, 열기. */
function RecentSkeleton({ layout }: { layout: typeof BESIDE }) {
  return (
    <div>
      {SKELETON_ROWS.map(([title, summary]) => (
        <div key={title} className={layout.row}>
          <div className="flex min-w-0 items-center gap-3">
            <Bone className="size-11 flex-none rounded-[10px]" />
            <div className="min-w-0 flex-1">
              <div className="font-semibold">
                <TextBone className={title} />
              </div>
              <div className="text-[13px]">
                <TextBone className="w-40 max-w-full" />
              </div>
            </div>
          </div>
          <div className={`min-w-0 text-sm ${layout.summary}`}>
            <TextBone className="w-full" />
            <TextBone className={summary} />
          </div>
          <Bone
            className={`h-8 w-10 justify-self-start rounded-lg roomy:justify-self-end ${layout.open}`}
          />
        </div>
      ))}
    </div>
  )
}

/**
 * 읽기 전용 계정의 안내 (디자인 RebomiWeb의 홈, billing.md BILL-7): 체험이나 구독이 끝났다는 것과
 * 요금제 화면으로 가는 "구독하기". "오늘의 재발견"이 있던 자리에 놓인다. 모양은 메일 수신을
 * 권하는 카드와 같다.
 */
function ReadOnlyNotice() {
  const t = useCopy().readOnly

  return (
    <div
      role="group"
      aria-labelledby="read-only-heading"
      className="mt-3 max-w-[780px] rounded-3xl border border-line bg-surface p-5"
    >
      <h1 id="read-only-heading" className="text-[17px] font-semibold text-strong">
        {t.title}
      </h1>
      <p className="mt-1 text-[15px] text-sub">{t.desc}</p>
      <div className="mt-3.5 flex flex-wrap gap-2">
        <ButtonLink href={PLAN_PATH}>{t.subscribe}</ButtonLink>
      </div>
    </div>
  )
}

/**
 * 홈: 오늘의 재발견과 최근 저장 (resurfacing.md RES-4, library.md LIB-1, capture.md CAP-7).
 *
 * "오늘의 재발견"이 먼저고 그 아래(넓은 화면에서는 옆)가 최근 저장이다 — 디자인의 웹 홈과
 * 같다. 최근 저장은 가장 최근 것 몇 줄만 보이고, 전부는 "전체 보기"로 가는 보관함
 * 화면(`library-screen.tsx`)에서 본다. 저장한 것이 하나도 없으면 "오늘의 재발견" 머리 아래에
 * 첫 사용 안내만 보인다. 줄마다 가운데 열이 요약 자리다 (summary.md SUM-3~5). 줄 앞의 대표
 * 이미지는 디자인에 없지만 넣기로 했다 (2026-12-03) — 이미지가 없는 줄도 같은 자리를 비워
 * 제목이 한 줄로 맞는다.
 *
 * 읽기 전용 계정(체험이나 구독이 끝남)에게는 "오늘의 재발견"을 통째로 감추고 그 자리에 안내와
 * "구독하기"를 둔다. 최근 저장은 그대로다 — 저장한 것이 없어도 첫 사용 안내 대신 이 안내를
 * 보인다(새로 저장할 수 없다). 요금제를 아직 모르는 동안에는 재발견의 뼈대만 둔다.
 *
 * 재발견을 목록으로 보는 동안에는(resurfacing.md RES-10, `view-store.ts`) 넓은 화면에서도 한
 * 단이다 — 목록이 위, 최근 저장이 그 아래다 (디자인 RebomiWeb의 "목록으로 보기").
 */
export function HomeScreen({ now: clock = () => new Date() }: { now?: () => Date }) {
  const copy = useCopy()
  const { library, openSaveLink, plan } = useLibraryContext()
  const readOnly = plan.value === 'read_only'
  // 저장일 표기의 기준 시각. 화면이 뜰 때 한 번 정한다.
  const [now] = useState(clock)
  const listView = useResurfacingView()[0] === 'list' && !readOnly
  const layout = listView ? WIDE : BESIDE

  if (!readOnly && library.load.kind === 'ready' && library.items.length === 0) {
    return (
      <section aria-labelledby="resurfacing-heading" className={RESURFACING_SECTION_CLASS}>
        <ResurfacingHeading />
        <div className="rounded-3xl bg-surface p-8">
          <h2 className="mb-1 text-lg font-semibold text-strong">{copy.home.firstTitle}</h2>
          <p className="mb-4 text-sub">{copy.home.firstDesc}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="M" onClick={openSaveLink}>
              {copy.home.saveLinkLong}
            </Button>
            <ButtonLink href={IMPORT_PATH} variant="weak">
              {copy.home.importBookmarks}
            </ButtonLink>
          </div>
        </div>
      </section>
    )
  }

  return (
    <div
      className={
        // 읽기 전용이면 재발견이 없어 한 단이다 (디자인의 같은 화면). 목록으로 볼 때도 한 단이다.
        readOnly || listView
          ? undefined
          : 'desk:grid desk:grid-cols-[minmax(0,560px)_minmax(0,1fr)] desk:items-start desk:gap-x-12'
      }
    >
      {readOnly ? (
        <ReadOnlyNotice />
      ) : plan.settled ? (
        <ResurfacingSection now={now} />
      ) : (
        <ResurfacingPending />
      )}

      <section
        aria-labelledby="recent-heading"
        className={readOnly || listView ? 'mt-10' : 'mt-10 desk:mt-3'}
      >
        <div className="mb-2 flex items-center justify-between gap-3">
          <h2 id="recent-heading" className="text-[17px] font-semibold text-strong">
            {copy.home.recent}
          </h2>
          <ArrowLink href={LIBRARY_PATH}>{copy.home.seeAll}</ArrowLink>
        </div>

        {/* 처음 받는 동안에는 줄의 자리를 잡아 둔다. 보이던 목록을 다시 받는 동안에는 한 줄로 알린다. */}
        {library.load.kind === 'loading' &&
          (library.items.length === 0 ? (
            <Loading label={copy.home.loading}>
              <RecentSkeleton layout={layout} />
            </Loading>
          ) : (
            <p role="status" className="border-t border-line py-3.5 text-sub">
              {copy.home.loading}
            </p>
          ))}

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
            {library.items.slice(0, RECENT_COUNT).map((content) => (
              <li key={content.id} className={layout.row}>
                <div className="flex min-w-0 items-center gap-3">
                  <ContentThumb
                    url={content.imageUrl}
                    placeholder
                    className="size-11 flex-none rounded-[10px]"
                  />
                  <ContentMeta content={content} now={now} />
                </div>
                <ContentSummary
                  content={content}
                  clamp={2}
                  className={`min-w-0 text-sm ${layout.summary}`}
                />
                <a
                  href={content.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={copy.home.openLabel(content.title ?? content.url)}
                  className={`-ml-2.5 inline-flex h-8 items-center justify-self-start rounded-lg px-2.5 text-sm font-medium text-link hover:bg-link-weak roomy:ml-0 roomy:justify-self-end ${layout.open}`}
                >
                  {copy.home.open}
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
