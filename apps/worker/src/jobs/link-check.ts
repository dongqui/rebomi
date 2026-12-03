import { nextLinkWatch, type LinkProbeResult } from '@rebomi/core'
import { and, asc, eq, inArray, lte, schema, type Db } from '@rebomi/db'
import type { FetchedPage } from '../fetch-page.js'
import { probeLink } from '../link-probe.js'

const { contents } = schema

/** 한 번의 실행에서 확인하는 최대 수. 나머지는 다음 실행에서 본다. */
const DEFAULT_BATCH_SIZE = 50

export type LinkCheckDeps = {
  db: Db
  fetchPage: (url: string) => Promise<FetchedPage>
  /** 되살아난 콘텐츠의 처리 잡을 다시 넣는다 (제목·본문을 가져온 적이 없는 경우). */
  enqueueProcess: (contentId: string) => Promise<void>
  /** 되살아난 콘텐츠의 요약 잡을 넣는다 (글은 있는데 소멸이라 요약을 건너뛴 경우). */
  enqueueSummary: (contentId: string) => Promise<void>
  /** 지금 시각. 테스트가 하루·3일·7일을 건너뛸 수 있게 주입받는다. */
  now?: () => Date
  batchSize?: number
  log: (message: string, context?: unknown) => void
  /** 이 콘텐츠들만 본다. 테스트를 위한 것이다. */
  contentIds?: readonly string[]
}

export type LinkCheckResult = {
  /** 이번 실행에서 확인한 수. */
  checked: number
  /** 그 가운데 링크 소멸로 판정된 수. */
  dead: number
  /** 그 가운데 되살아난 수. */
  revived: number
}

export type LinkCheckHandler = () => Promise<LinkCheckResult>

/**
 * 확인할 때가 된 링크의 생존을 확인한다 (import.md IMP-5, §5).
 *
 * 주기적으로(10분마다) 불린다. `link_next_check_at` 이 지난 보관함의 콘텐츠를 오래 기다린
 * 것부터 가져와 주소를 한 번씩 확인하고, 판정(`core.nextLinkWatch`)을 반영한다.
 *
 * - 처음 사라진 것을 보는 것은 콘텐츠 처리 잡이다. 여기서는 그 뒤의 세 번(하루·3일·7일째)을
 *   확인한다. 세 번 모두 사라져 있으면 링크 소멸이 된다.
 * - 링크 소멸인 콘텐츠는 사용자가 다시 확인을 청했을 때만 여기 온다. 살아 있으면 되살리고,
 *   처음부터 가져오지 못했던 것은 처리 잡을, 글이 있던 것은 요약 잡을 다시 넣는다.
 *
 * 한 콘텐츠에서 실패해도 다른 콘텐츠는 계속한다. 그 콘텐츠는 다음 실행에서 다시 본다.
 */
export function createLinkCheckHandler(deps: LinkCheckDeps): LinkCheckHandler {
  const { db, fetchPage, enqueueProcess, enqueueSummary, log } = deps
  const now = deps.now ?? (() => new Date())
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE

  return async () => {
    const at = now()
    const due = await db.drizzle
      .select({
        id: contents.id,
        url: contents.url,
        linkState: contents.linkState,
        linkGoneSince: contents.linkGoneSince,
        linkGoneChecks: contents.linkGoneChecks,
        metadataStatus: contents.metadataStatus,
        summaryStatus: contents.summaryStatus,
        summary: contents.summary,
        extractionLevel: contents.extractionLevel,
      })
      .from(contents)
      .where(
        and(
          lte(contents.linkNextCheckAt, at),
          eq(contents.archiveState, 'saved'),
          deps.contentIds ? inArray(contents.id, [...deps.contentIds]) : undefined,
        ),
      )
      .orderBy(asc(contents.linkNextCheckAt))
      .limit(batchSize)

    const result: LinkCheckResult = { checked: 0, dead: 0, revived: 0 }

    for (const row of due) {
      try {
        const probe: LinkProbeResult = await probeLink(fetchPage, row.url)
        const next = nextLinkWatch(
          {
            linkState: row.linkState,
            goneSince: row.linkGoneSince,
            goneChecks: row.linkGoneChecks,
            nextCheckAt: null,
          },
          probe,
          at,
        )

        const revived = row.linkState === 'dead' && next.linkState === 'ok'
        // 되살아났는데 처음부터 가져오지 못했던 콘텐츠는 처리부터 다시 한다.
        const reprocess = revived && row.metadataStatus === 'failed'
        // 글은 있는데 소멸이라 요약을 건너뛴 콘텐츠는 요약만 다시 한다.
        const resummarize =
          revived &&
          !reprocess &&
          row.summaryStatus === 'no_content' &&
          row.summary === null &&
          row.extractionLevel !== 'metadata_only'
        const summaryPending =
          (reprocess && row.summaryStatus === 'no_content' && row.summary === null) || resummarize

        await db.drizzle
          .update(contents)
          .set({
            linkState: next.linkState,
            linkGoneSince: next.goneSince,
            linkGoneChecks: next.goneChecks,
            linkNextCheckAt: next.nextCheckAt,
            linkCheckedAt: at,
            ...(reprocess ? { metadataStatus: 'pending' as const } : {}),
            ...(summaryPending ? { summaryStatus: 'pending' as const } : {}),
          })
          .where(eq(contents.id, row.id))

        if (reprocess) await enqueueProcess(row.id)
        if (resummarize) await enqueueSummary(row.id)

        result.checked += 1
        if (row.linkState === 'ok' && next.linkState === 'dead') result.dead += 1
        if (revived) result.revived += 1
        // 주소는 로그에 남기지 않는다.
        log('worker: link-check checked', { contentId: row.id, probe, linkState: next.linkState })
      } catch (error) {
        log('worker: link-check failed', {
          contentId: row.id,
          error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        })
      }
    }

    return result
  }
}
