import { nextLinkWatch, youtubeVideoIdOf, type ContentProcessPayload } from '@rebomi/core'
import { and, eq, isNull, schema, sql, type Db } from '@rebomi/db'
import { extractPage, type ExtractedPage } from '../extract.js'
import { FetchPageError, type FetchedPage } from '../fetch-page.js'
import { isLoginRedirect } from '../login-wall.js'
import { probeResultOfFailure } from '../link-probe.js'

const { contents, contentBodies } = schema

/** 이번 시도가 몇 번째이고 마지막인지. pg-boss가 알려 준다. */
export type Attempt = {
  /** 지금까지 다시 시도한 횟수. 첫 시도는 0. */
  retryCount: number
  /** 이번에 실패하면 더 시도하지 않는다. */
  isLast: boolean
}

export type ContentProcessDeps = {
  db: Db
  fetchPage: (url: string) => Promise<FetchedPage>
  /**
   * 글이 있는 콘텐츠의 요약 잡을 넣는다 (summary.md). 없으면 넣지 않는다 — 요약 없이 처리
   * 경로만 보는 테스트를 위한 것이고, 운영(`main.ts`)은 항상 넘긴다.
   */
  enqueueSummary?: (contentId: string) => Promise<void>
  /**
   * 임베딩 잡을 넣는다 (search.md SRCH-2). 없으면 넣지 않는다 — 운영(`main.ts`)은 항상 넘긴다.
   */
  enqueueEmbedding?: (contentId: string) => Promise<void>
  /** 지금 시각. 링크 생존 확인의 첫 관찰 시각으로 쓴다. */
  now?: () => Date
  log: (message: string, context?: unknown) => void
}

export type ContentProcessHandler = (
  payload: ContentProcessPayload,
  attempt: Attempt,
) => Promise<void>

/**
 * 저장된 콘텐츠의 서버 측 처리: 페이지를 가져와 제목·설명·이미지와 본문을 채운다
 * (capture.md CAP-7, CAP-8).
 *
 * 처리 상태(`metadata_status`)의 전이는 여기서만 일어난다.
 *
 * | 결과 | extraction_level | metadata_status | summary_status |
 * | --- | --- | --- | --- |
 * | 본문이 이미 있음 (가져오지 않는다) | 그대로 | done | 그대로 |
 * | 공유 텍스트만 있음 (`partial`) — 제목·설명·이미지만 가져온다 | 그대로 | done, 못 가져오면 failed | 그대로 |
 * | 본문 추출됨 | full | done | 그대로(pending) |
 * | 본문 없음 | 그대로 | done | no_content |
 * | 영구 오류·재시도 소진 | 그대로 | failed | no_content |
 * | 로그인 화면으로 넘겨짐 (제목·설명·글을 쓰지 않는다) | 그대로 | failed | no_content |
 * | YouTube 영상 — 제목·설명·이미지만 가져온다 | 그대로 | done, 못 가져오면 failed | 그대로(pending). 페이지가 사라졌으면 no_content |
 *
 * 일시 오류는 던져서 pg-boss가 다시 시도하게 한다. 마지막 시도에서는 던지지 않고
 * 실패를 기록한다 — 콘텐츠는 지우지 않는다.
 *
 * 페이지가 사라졌으면(404·410·도메인 없음) 링크 생존 확인을 시작한다 — 하루 뒤부터 세 번
 * 다시 확인하는 것은 `link-check` 잡이 한다 (import.md IMP-5).
 *
 * 처리가 끝났을 때 글(본문·공유 텍스트)이 있으면 요약 잡을 넣는다. 페이지를 가져오지 못해도
 * 공유 텍스트가 있으면 넣는다. 처리는 끝났는데 요약 잡을 넣지 못한 경우(다시 온 잡)와, 다시
 * 저장하며 본문이 생겨 api가 잡을 다시 넣은 경우에도 넣는다 — 요약 잡은 이미 끝난 요약을
 * 건너뛴다.
 *
 * 처리가 어떻게 끝났든(본문이 없거나 가져오지 못했어도) 임베딩 잡을 넣는다 — 본문이 없으면
 * 제목·설명으로 임베딩한다. 요약을 기다리지 않는다. 무엇을 임베딩할지, 할지 말지(요금제,
 * 휴지통, 링크 소멸)는 임베딩 잡이 정한다. 임베딩 잡은 `embedding_status` 가 `pending` 인
 * 콘텐츠만 처리하므로, 처리를 마치며 그 상태를 `pending` 으로 둔다(다시 처리한 콘텐츠는 다시
 * 임베딩된다).
 *
 * YouTube 영상은 글이 없어도 요약 잡을 넣는다 — 요약 잡이 영상 주소로 요약한다
 * (summary.md SUM-8). 서버가 뽑은 YouTube 페이지의 글은 영상의 내용이 아니므로 본문으로
 * 저장하지 않는다. 페이지를 가져오지 못해도 사라진 것이 아니면 요약은 해 본다.
 */
export function createContentProcessHandler(deps: ContentProcessDeps): ContentProcessHandler {
  const { db, fetchPage, log } = deps
  const enqueueSummary = deps.enqueueSummary ?? (() => Promise.resolve())
  const enqueueEmbedding = deps.enqueueEmbedding ?? (() => Promise.resolve())
  const now = deps.now ?? (() => new Date())

  /** 처리 중인 행만 고친다. 이미 끝난 행을 늦게 온 잡이 덮어쓰지 않게 한다. */
  const pending = (contentId: string) =>
    and(eq(contents.id, contentId), eq(contents.metadataStatus, 'pending'))

  /**
   * 요약할 글이 없으면 "본문 없음"으로 둔다. 글이 있는 콘텐츠(본문·공유 텍스트)와 이미
   * 요약이 진행된 행은 건드리지 않는다.
   */
  const noContentUnlessText = sql`case when ${contents.summaryStatus} = 'pending' and ${contents.extractionLevel} = 'metadata_only' then 'no_content' else ${contents.summaryStatus} end`

  /** `keepSummary` 는 글이 없어도 요약할 수 있는 콘텐츠(YouTube 영상)라는 뜻이다. */
  async function markFailed(contentId: string, keepSummary = false): Promise<void> {
    await db.drizzle
      .update(contents)
      .set(
        keepSummary
          ? { metadataStatus: 'failed' }
          : { metadataStatus: 'failed', summaryStatus: noContentUnlessText },
      )
      .where(pending(contentId))
  }

  /**
   * 사라진 것을 처음 봤다. 소멸 후보로 두고 다음 확인을 잡는다. 이미 후보이거나 소멸인
   * 콘텐츠는 건드리지 않는다.
   */
  async function startLinkWatch(contentId: string): Promise<void> {
    const at = now()
    const watch = nextLinkWatch(
      { linkState: 'ok', goneSince: null, goneChecks: 0, nextCheckAt: null },
      'gone',
      at,
    )
    await db.drizzle
      .update(contents)
      .set({
        linkGoneSince: watch.goneSince,
        linkGoneChecks: watch.goneChecks,
        linkNextCheckAt: watch.nextCheckAt,
        linkCheckedAt: at,
      })
      .where(
        and(
          eq(contents.id, contentId),
          eq(contents.linkState, 'ok'),
          isNull(contents.linkGoneSince),
        ),
      )
  }

  /** 본문이 이미 있는 콘텐츠: 처리 상태만 완료로 바꾼다. 다른 값은 건드리지 않는다. */
  async function markCaptured(contentId: string): Promise<void> {
    await db.drizzle.update(contents).set({ metadataStatus: 'done' }).where(pending(contentId))
  }

  /**
   * `keepText` 는 저장한 쪽이 보낸 공유 텍스트가 있다는 뜻이다. 그때는 제목·설명·이미지만
   * 채우고 글과 추출 수준은 그대로 둔다. `video` 도 글과 추출 수준을 그대로 두고, 글이
   * 없어도 요약 상태를 "본문 없음"으로 바꾸지 않는다.
   */
  async function markDone(
    contentId: string,
    page: ExtractedPage,
    keepText: boolean,
    video: boolean,
  ): Promise<void> {
    const bodyText = keepText || video ? null : page.bodyText

    await db.transaction(async (tx) => {
      const base = {
        metadataStatus: 'done' as const,
        // 제목·설명·본문이 채워졌다. 임베딩을 (다시) 만든다.
        embeddingStatus: 'pending' as const,
        // 저장한 쪽(확장·모바일)이 먼저 채운 값이 있으면 그것을 둔다.
        title: sql`coalesce(${contents.title}, ${page.title})`,
        description: sql`coalesce(${contents.description}, ${page.description})`,
        imageUrl: sql`coalesce(${contents.imageUrl}, ${page.imageUrl})`,
      }

      const updated = await tx.drizzle
        .update(contents)
        .set(
          bodyText === null
            ? video
              ? base
              : { ...base, summaryStatus: noContentUnlessText }
            : { ...base, extractionLevel: 'full' as const },
        )
        .where(pending(contentId))
        .returning({ id: contents.id })

      // 그 사이 지워졌거나 다른 잡이 끝냈으면 본문을 넣지 않는다.
      if (updated.length === 0 || bodyText === null) return

      await tx.drizzle
        .insert(contentBodies)
        // 서버가 로그인 없이 직접 가져온 본문이다. 이 표시가 있는 본문에서 만든 요약·임베딩만
        // 사용자 간에 재사용한다 (summary.md §5). 이미 본문이 있으면(저장한 쪽이 그 사이
        // 보냈다) 그 본문과 출처를 그대로 둔다.
        .values({ contentId, text: bodyText, origin: 'server' })
        .onConflictDoNothing({ target: contentBodies.contentId })
    })
  }

  return async (payload, attempt) => {
    try {
      await run(payload, attempt)
    } catch (error) {
      // 예상하지 못한 오류(DB 등)로 마지막 시도까지 실패하면 "처리 중"으로 영원히 남는다.
      // 실패를 기록해 보고, 오류는 그대로 올려 잡 실패 로그에 남긴다.
      if (attempt.isLast) {
        await markFailed(payload.contentId).catch(() => {})
      }
      throw error
    }
  }

  async function run(payload: ContentProcessPayload, attempt: Attempt): Promise<void> {
    const { contentId } = payload

    const [content] = await db.drizzle
      .select({
        url: contents.url,
        metadataStatus: contents.metadataStatus,
        extractionLevel: contents.extractionLevel,
        summaryStatus: contents.summaryStatus,
        embeddingStatus: contents.embeddingStatus,
      })
      .from(contents)
      .where(eq(contents.id, contentId))

    const video = content !== undefined && youtubeVideoIdOf(content.url) !== null

    // 처리 전에 지워졌거나(휴지통 영구 삭제, 탈퇴) 이미 끝난 잡이다. 할 일이 없다.
    if (!content || content.metadataStatus !== 'pending') {
      // 처리는 끝났는데 요약이 아직이면, 지난 시도가 요약 잡을 넣지 못했을 수 있다.
      if (
        content &&
        content.metadataStatus !== 'pending' &&
        content.summaryStatus === 'pending' &&
        // 글이 있으면 메타데이터 수집이 실패했어도 요약한다 — 저장한 쪽이 보낸 글이다.
        (video || content.extractionLevel !== 'metadata_only')
      ) {
        await enqueueSummary(contentId)
      }
      // 임베딩 잡도 같다. 처리 중에 지난 시도가 죽었으면 넣지 못했을 수 있다.
      if (
        content &&
        content.metadataStatus !== 'pending' &&
        content.embeddingStatus === 'pending'
      ) {
        await enqueueEmbedding(contentId)
      }
      log('worker: content-process skipped', { contentId, found: Boolean(content) })
      return
    }

    // 저장한 쪽(확장·모바일)이 본문을 보냈다. 서버가 가져오면 로그인 화면이나 다른 내용이
    // 나올 수 있으므로 요청하지 않는다 — 제목·설명·이미지가 비어 있어도 그대로 둔다.
    if (content.extractionLevel === 'full') {
      await markCaptured(contentId)
      await enqueueSummary(contentId)
      await enqueueEmbedding(contentId)
      log('worker: content-process done', { contentId, hasBody: true, fetched: false })
      return
    }

    // 공유 텍스트만 온 콘텐츠(`partial`)는 제목·설명·이미지가 대개 비어 있다. 그것만
    // 가져오고, 서버가 뽑은 본문으로 공유 텍스트를 바꾸지 않는다 — 앱에서 공유한 글은
    // 서버가 가져오면 로그인 화면이 나오는 곳(Reddit, X)이 많다.
    const keepText = content.extractionLevel === 'partial'

    /**
     * 페이지를 쓰지 못한다. 실패로 적고, 페이지 없이도 할 수 있는 일(공유 텍스트·영상의 요약,
     * 제목·설명의 임베딩)은 넘긴다. `gone` 은 페이지가 사라졌다는 뜻이다.
     */
    const giveUp = async (context: Record<string, unknown>, gone: boolean): Promise<void> => {
      // 사라진 페이지의 영상은 모델도 읽지 못한다. 그 밖의 실패(차단, 시간 초과)는 영상과
      // 무관할 수 있어 요약은 해 본다.
      const summarize = video && !gone
      await markFailed(contentId, summarize)
      if (gone) await startLinkWatch(contentId)
      // 공유 텍스트가 있으면 페이지를 가져오지 못해도 그 글로 요약한다.
      if (summarize || keepText) await enqueueSummary(contentId)
      // 페이지를 가져오지 못해도 저장한 쪽이 보낸 제목·설명·공유 텍스트가 있을 수 있다.
      await enqueueEmbedding(contentId)
      log('worker: content-process failed', context)
    }

    let page: FetchedPage
    try {
      page = await fetchPage(content.url)
    } catch (error) {
      if (!(error instanceof FetchPageError)) throw error

      // 주소(쿼리에 토큰이 있을 수 있다)는 로그에 남기지 않는다.
      const context = { contentId, reason: error.reason, retryCount: attempt.retryCount }

      if (error.kind === 'transient' && !attempt.isLast) {
        log('worker: content-process will retry', context)
        throw error
      }
      await giveUp(context, probeResultOfFailure(error) === 'gone')
      return
    }

    // 로그인 화면으로 넘겨졌다. 그 화면의 제목과 글은 저장한 글의 것이 아니므로 쓰지 않는다 —
    // 응답이 401·403인 것과 같게 다룬다 (capture.md CAP-7, `login-wall.ts`).
    if (isLoginRedirect(content.url, page.url)) {
      await giveUp({ contentId, reason: 'login_redirect', retryCount: attempt.retryCount }, false)
      return
    }

    const extracted = extractPage(page.html, page.url)
    await markDone(contentId, extracted, keepText, video)
    const hasBody = keepText || (!video && extracted.bodyText !== null)
    if (hasBody || video) await enqueueSummary(contentId)
    await enqueueEmbedding(contentId)
    log('worker: content-process done', { contentId, hasBody, video })
  }
}
