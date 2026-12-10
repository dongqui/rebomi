import { randomUUID } from 'node:crypto'
import {
  SUMMARY_INPUT_MAX_CHARS,
  SUMMARY_POINTS_MIN_CHARS,
  VIDEO_SUMMARY_FPS,
  VIDEO_SUMMARY_MAX_SECONDS,
} from '@rebomi/core'
import { createDb, eq, schema, type Db } from '@rebomi/db'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { FetchPageError, fetchPage, type FetchedPage } from '../fetch-page.js'
import { startWorker, type Worker } from '../index.js'
import {
  SummarizerError,
  type SummarizeInput,
  type SummarizeResult,
  type SummarizeVideoInput,
  type Summarizer,
} from '../summarizer/types.js'
import {
  FIXTURE_ADDRESS,
  html,
  startFixtureServer,
  type FixtureServer,
} from '../testing/fixture-server.js'
import { ARTICLE_HTML, NO_BODY_HTML } from '../testing/pages.js'
import { createAiBacklogHandler } from './ai-backlog.js'
import { createContentProcessHandler } from './content-process.js'
import { createContentSummarizeHandler } from './content-summarize.js'

/*
 * 요약 잡의 통합 테스트. 실제 Postgres와 pg-boss를 쓰고 LLM은 가짜다 — 외부를 부르지 않는다.
 */

const connectionString = process.env.DATABASE_URL

const { aiUsage, contents, contentBodies, llmCalls, users } = schema

let db: Db
let server: FixtureServer
let worker: Worker | undefined
const createdUserIds: string[] = []
let logs: Array<{ message: string; context?: unknown }> = []

beforeAll(async () => {
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL이 없습니다. `cp .env.example .env` 후 docker compose로 DB를 띄우세요.',
    )
  }
  db = createDb(connectionString)
  server = await startFixtureServer()
  server.on('/article', (_request, response) => html(response, ARTICLE_HTML))
  server.on('/no-body', (_request, response) => html(response, NO_BODY_HTML))
})

afterEach(async () => {
  await worker?.destroy()
  worker = undefined
  logs = []
  fetchYoutubePage = defaultYoutubePage
})

afterAll(async () => {
  for (const id of createdUserIds) await db.drizzle.delete(users).where(eq(users.id, id))
  await db.close()
  await server.close()
})

const FAST_RETRY = { retryLimit: 3, retryDelay: 0, retryBackoff: false }

const RESULT: SummarizeResult = {
  summary: '이 글은 테스트를 설명한다.',
  points: ['첫째 포인트', '둘째 포인트', '셋째 포인트'],
  model: 'fake-model',
  inputTokens: 900,
  outputTokens: 120,
  costMicroUsd: 570,
}

const VIDEO_RESULT: SummarizeResult = {
  summary: '이 영상은 테스트를 보여 준다.',
  points: ['영상 첫째 포인트', '영상 둘째 포인트', '영상 셋째 포인트'],
  model: 'fake-model',
  inputTokens: 34_000,
  outputTokens: 150,
  costMicroUsd: 10_575,
}

type FakeSummarizer = Summarizer & { calls: SummarizeInput[]; videoCalls: SummarizeVideoInput[] }

/**
 * 부른 입력을 적어 두는 가짜 LLM. `respond` 가 글 요약의, `respondVideo` 가 영상 요약의 답이나
 * 오류를 정한다.
 */
function fakeSummarizer(
  respond: (input: SummarizeInput, call: number) => SummarizeResult = () => RESULT,
  respondVideo: (input: SummarizeVideoInput, call: number) => SummarizeResult = () => VIDEO_RESULT,
): FakeSummarizer {
  const calls: SummarizeInput[] = []
  const videoCalls: SummarizeVideoInput[] = []
  const answer = <T>(run: () => T): Promise<T> => {
    try {
      return Promise.resolve(run())
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)))
    }
  }
  return {
    calls,
    videoCalls,
    summarize: (input) => {
      calls.push(input)
      return answer(() => respond(input, calls.length))
    },
    summarizeVideo: (input) => {
      videoCalls.push(input)
      return answer(() => respondVideo(input, videoCalls.length))
    },
  }
}

/** 영상 요약만 정하는 가짜 LLM. */
const fakeVideoSummarizer = (
  respondVideo: (input: SummarizeVideoInput, call: number) => SummarizeResult,
) => fakeSummarizer(undefined, respondVideo)

const VIDEO_ID = 'jNQXAC9IVRw'
const VIDEO_URL = `https://www.youtube.com/watch?v=${VIDEO_ID}`

/**
 * YouTube 페이지를 가져오는 자리. 테스트는 youtube.com 으로 나가지 않는다 — 처리 잡이
 * YouTube 주소를 가져오려 하면 이것이 답한다. 기본은 본문이 있는 페이지다(서버가 뽑은
 * 글이 저장되지 않는 것을 보려는 것이다).
 */
const defaultYoutubePage = (url: string): Promise<FetchedPage> =>
  Promise.resolve({ url, html: ARTICLE_HTML })
let fetchYoutubePage = defaultYoutubePage

type StartOptions = { now?: () => Date; limits?: { paid: number } }

async function start(summarizer: Summarizer, options: StartOptions = {}): Promise<Worker> {
  const log = (message: string, context?: unknown) => void logs.push({ message, context })
  worker = await startWorker({
    connectionString: connectionString!,
    queue: `noop-test-${randomUUID()}`,
    schedule: false,
    pollingIntervalSeconds: 0.5,
    log,
    contentProcess: {
      queue: `content-process-test-${randomUUID()}`,
      handler: createContentProcessHandler({
        db,
        fetchPage: (url) =>
          new URL(url).hostname.endsWith('youtube.com')
            ? fetchYoutubePage(url)
            : fetchPage(url, { allowedAddresses: [FIXTURE_ADDRESS] }),
        enqueueSummary: async (contentId) => {
          await worker!.sendContentSummarize({ contentId }, FAST_RETRY)
        },
        log,
      }),
    },
    contentSummarize: {
      queue: `content-summarize-test-${randomUUID()}`,
      handler: createContentSummarizeHandler({ db, summarizer, log, ...options }),
    },
    aiBacklog: {
      queue: `ai-backlog-test-${randomUUID()}`,
      schedule: false,
      handler: createAiBacklogHandler({
        db,
        enqueueSummary: async (contentId) => {
          await worker!.sendContentSummarize({ contentId }, FAST_RETRY)
        },
        log,
        // 다른 테스트 파일의 사용자를 건드리지 않게 이 파일이 만든 사용자만 본다.
        userIds: createdUserIds,
        ...options,
      }),
    },
  })
  return worker
}

const LONG_TEXT = '긴 본문이다. '.repeat(SUMMARY_POINTS_MIN_CHARS)
const SHORT_TEXT = '짧은 글이다.'

async function saveContent(
  options: {
    text?: string | null
    locale?: 'ko' | 'en'
    values?: Partial<typeof contents.$inferInsert>
  } = {},
): Promise<{ id: string; userId: string }> {
  const [user] = await db.drizzle
    .insert(users)
    .values({ email: `s-${randomUUID()}@example.com`, locale: options.locale })
    .returning()
  createdUserIds.push(user!.id)

  const url = `https://example.com/${randomUUID()}`
  const text = options.text === undefined ? LONG_TEXT : options.text
  const [row] = await db.drizzle
    .insert(contents)
    .values({
      userId: user!.id,
      url,
      normalizedUrl: url,
      title: '제목',
      domain: 'example.com',
      source: 'extension',
      resurfacingIncluded: true,
      metadataStatus: 'done',
      extractionLevel: text === null ? 'metadata_only' : 'full',
      ...options.values,
    })
    .returning()
  if (text !== null) await db.drizzle.insert(contentBodies).values({ contentId: row!.id, text })
  return { id: row!.id, userId: user!.id }
}

async function contentOf(id: string) {
  const [row] = await db.drizzle.select().from(contents).where(eq(contents.id, id))
  return row!
}

const callsOf = (contentId: string) =>
  db.drizzle.select().from(llmCalls).where(eq(llmCalls.contentId, contentId))

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 15_000
  for (;;) {
    const value = await read()
    if (done(value)) return value
    if (Date.now() > deadline) throw new Error('기다리던 상태가 오지 않았다')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

const settled = (id: string) =>
  waitFor(
    () => contentOf(id),
    (row) => row.summaryStatus !== 'pending',
  )

const logged = (message: string) =>
  waitFor(
    () => Promise.resolve(logs.filter((entry) => entry.message === message)),
    (found) => found.length > 0,
  )

describe('요약 잡', () => {
  it('본문이 있는 콘텐츠는 요약과 핵심 포인트가 저장되고 상태가 완료다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const content = await saveContent()

    await running.sendContentSummarize({ contentId: content.id }, FAST_RETRY)

    expect(await settled(content.id)).toMatchObject({
      summaryStatus: 'done',
      summary: RESULT.summary,
      summaryPoints: RESULT.points,
      summaryLanguage: 'ko',
    })
    expect(llm.calls).toHaveLength(1)
    expect(llm.calls[0]).toMatchObject({ title: '제목', language: 'ko', withPoints: true })
  })

  it('짧은 본문에는 핵심 포인트를 청하지 않고 빈 배열로 남긴다', async () => {
    const llm = fakeSummarizer((input) => ({
      ...RESULT,
      points: input.withPoints ? RESULT.points : [],
    }))
    const running = await start(llm)
    const content = await saveContent({ text: SHORT_TEXT })

    await running.sendContentSummarize({ contentId: content.id }, FAST_RETRY)

    expect(await settled(content.id)).toMatchObject({ summaryStatus: 'done', summaryPoints: [] })
    expect(llm.calls[0]!.withPoints).toBe(false)
  })

  it('모델이 포인트를 두 개만 주면 좀 더 보기를 만들지 않는다', async () => {
    const running = await start(fakeSummarizer(() => ({ ...RESULT, points: ['하나', '둘'] })))
    const content = await saveContent()

    await running.sendContentSummarize({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).summaryPoints).toEqual([])
  })

  it('요약은 사용자의 화면 언어로 청한다 — 글의 언어와 무관하다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const english = await saveContent({ locale: 'en', text: LONG_TEXT })
    const korean = await saveContent({ locale: 'ko', text: 'An English article. '.repeat(200) })

    await running.sendContentSummarize({ contentId: english.id }, FAST_RETRY)
    await running.sendContentSummarize({ contentId: korean.id }, FAST_RETRY)

    expect((await settled(english.id)).summaryLanguage).toBe('en')
    expect((await settled(korean.id)).summaryLanguage).toBe('ko')
    const languageOf = (start: string) =>
      llm.calls.find((call) => call.text.startsWith(start))?.language
    expect(languageOf('긴 본문')).toBe('en')
    expect(languageOf('An English')).toBe('ko')
  })

  it('상한을 넘는 본문은 잘려 입력되고 실패하지 않는다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const content = await saveContent({ text: '가'.repeat(SUMMARY_INPUT_MAX_CHARS * 3) })

    await running.sendContentSummarize({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).summaryStatus).toBe('done')
    expect(llm.calls[0]!.text).toHaveLength(SUMMARY_INPUT_MAX_CHARS)
  })

  it('글이 없는 콘텐츠는 LLM 호출 없이 "본문 없음"이다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const none = await saveContent({ text: null })
    const blank = await saveContent({ text: '   \n  ' })

    await running.sendContentSummarize({ contentId: none.id }, FAST_RETRY)
    await running.sendContentSummarize({ contentId: blank.id }, FAST_RETRY)

    expect((await settled(none.id)).summaryStatus).toBe('no_content')
    expect((await settled(blank.id)).summaryStatus).toBe('no_content')
    expect(llm.calls).toHaveLength(0)
  })

  it('링크 소멸 콘텐츠는 LLM을 부르지 않는다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const content = await saveContent({ values: { linkState: 'dead' } })

    await running.sendContentSummarize({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).summaryStatus).toBe('no_content')
    expect(llm.calls).toHaveLength(0)
    expect(await callsOf(content.id)).toEqual([])
  })

  it('일시적 LLM 오류는 다시 시도해 요약한다', async () => {
    const llm = fakeSummarizer((_input, call) => {
      if (call <= 2) throw new SummarizerError('transient', 'http_503')
      return RESULT
    })
    const running = await start(llm)
    const content = await saveContent()

    await running.sendContentSummarize({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).summaryStatus).toBe('done')
    expect(llm.calls).toHaveLength(3)
    // 실패한 호출은 비용으로 남지 않는다.
    expect(await callsOf(content.id)).toHaveLength(1)
  })

  it('재시도가 소진되면 "실패"다', async () => {
    const llm = fakeSummarizer(() => {
      throw new SummarizerError('transient', 'http_429')
    })
    const running = await start(llm)
    const content = await saveContent()

    await running.sendContentSummarize({ contentId: content.id }, FAST_RETRY)

    expect(await settled(content.id)).toMatchObject({ summaryStatus: 'failed', summary: null })
    expect(llm.calls).toHaveLength(4)
  })

  it('다시 해도 같은 오류는 재시도 없이 "실패"다', async () => {
    const llm = fakeSummarizer(() => {
      throw new SummarizerError('permanent', 'blocked_SAFETY')
    })
    const running = await start(llm)
    const content = await saveContent()

    await running.sendContentSummarize({ contentId: content.id }, FAST_RETRY)

    expect((await settled(content.id)).summaryStatus).toBe('failed')
    expect(llm.calls).toHaveLength(1)
  })

  it('요약 1건의 모델·토큰 수·비용이 기록된다', async () => {
    const running = await start(fakeSummarizer())
    const content = await saveContent()

    await running.sendContentSummarize({ contentId: content.id }, FAST_RETRY)
    await settled(content.id)

    const rows = await callsOf(content.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      userId: content.userId,
      purpose: 'summary',
      model: 'fake-model',
      inputTokens: 900,
      outputTokens: 120,
      costMicroUsd: 570,
    })
  })

  it('이미 요약된 콘텐츠는 다시 부르지 않는다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const content = await saveContent({
      values: { summaryStatus: 'done', summary: '이전 요약', summaryPoints: [] },
    })

    await running.sendContentSummarize({ contentId: content.id }, FAST_RETRY)
    await logged('worker: content-summarize skipped')

    expect((await contentOf(content.id)).summary).toBe('이전 요약')
    expect(llm.calls).toHaveLength(0)
  })

  it('계정이 삭제돼 콘텐츠가 사라진 잡은 모델을 부르지 않고 조용히 끝난다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const content = await saveContent()
    // 계정 삭제(`POST /me/delete`)는 `users` 행을 지운다 — 콘텐츠와 본문이 딸려 지워진다.
    await db.drizzle.delete(users).where(eq(users.id, content.userId))

    await running.sendContentSummarize({ contentId: content.id }, FAST_RETRY)
    const [skipped] = await logged('worker: content-summarize skipped')

    expect(skipped?.context).toMatchObject({ contentId: content.id, found: false })
    expect(llm.calls).toHaveLength(0)
    expect(await callsOf(content.id)).toHaveLength(0)
    expect(logs.some((entry) => entry.message.includes('job failed'))).toBe(false)
  })

  it('로그에 글과 요약이 남지 않는다', async () => {
    const running = await start(fakeSummarizer())
    const content = await saveContent()

    await running.sendContentSummarize({ contentId: content.id }, FAST_RETRY)
    await settled(content.id)
    await logged('worker: content-summarize done')

    const dumped = JSON.stringify(logs)
    expect(dumped).not.toContain('긴 본문이다')
    expect(dumped).not.toContain(RESULT.summary)
  })
})

describe('콘텐츠 처리에서 요약까지', () => {
  async function savePending(path: string, values: Partial<typeof contents.$inferInsert> = {}) {
    const [user] = await db.drizzle
      .insert(users)
      .values({ email: `s-${randomUUID()}@example.com` })
      .returning()
    createdUserIds.push(user!.id)
    const url = `${server.origin}${path}`
    const [row] = await db.drizzle
      .insert(contents)
      .values({
        userId: user!.id,
        url,
        normalizedUrl: `${url}#${randomUUID()}`,
        domain: '127.0.0.1',
        source: 'web',
        resurfacingIncluded: true,
        ...values,
      })
      .returning()
    return row!.id
  }

  it('서버가 본문을 추출하면 이어서 요약된다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const id = await savePending('/article')

    await running.sendContentProcess({ contentId: id })

    expect(await settled(id)).toMatchObject({
      metadataStatus: 'done',
      extractionLevel: 'full',
      summaryStatus: 'done',
      summary: RESULT.summary,
    })
  })

  it('메타데이터만 있는 콘텐츠는 요약 잡도 LLM 호출도 없이 "본문 없음"이다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const id = await savePending('/no-body')

    await running.sendContentProcess({ contentId: id })

    expect((await settled(id)).summaryStatus).toBe('no_content')
    expect(llm.calls).toHaveLength(0)
    expect(logs.some((entry) => entry.message.startsWith('worker: content-summarize'))).toBe(false)
  })

  it('저장한 쪽이 본문을 보낸 콘텐츠도 요약된다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const id = await savePending('/article', { extractionLevel: 'full' })
    await db.drizzle.insert(contentBodies).values({ contentId: id, text: LONG_TEXT })

    await running.sendContentProcess({ contentId: id })

    expect((await settled(id)).summaryStatus).toBe('done')
    expect(llm.calls[0]!.text.startsWith('긴 본문이다')).toBe(true)
  })

  it('공유 텍스트만 있는 콘텐츠는 그 글로 요약된다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const id = await savePending('/article', { extractionLevel: 'partial' })
    await db.drizzle.insert(contentBodies).values({ contentId: id, text: '공유한 게시물의 글' })

    await running.sendContentProcess({ contentId: id })

    expect((await settled(id)).summaryStatus).toBe('done')
    expect(llm.calls[0]).toMatchObject({ text: '공유한 게시물의 글', withPoints: false })
  })

  it('처리는 끝났는데 요약 잡이 빠진 콘텐츠는 처리 잡이 다시 오면 요약된다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const id = await savePending('/article', { extractionLevel: 'full', metadataStatus: 'done' })
    await db.drizzle.insert(contentBodies).values({ contentId: id, text: LONG_TEXT })

    await running.sendContentProcess({ contentId: id })

    expect((await settled(id)).summaryStatus).toBe('done')
  })
})

describe('YouTube 영상 (SUM-8)', () => {
  /** 처리가 끝난 YouTube 콘텐츠. 글은 없다. */
  const saveVideo = (values: Partial<typeof contents.$inferInsert> = {}) =>
    saveContent({
      text: null,
      values: { url: VIDEO_URL, domain: 'youtube.com', description: '영상 설명', ...values },
    })

  /** 처리를 기다리는 YouTube 콘텐츠. */
  async function savePendingVideo(values: Partial<typeof contents.$inferInsert> = {}) {
    const [user] = await db.drizzle
      .insert(users)
      .values({ email: `s-${randomUUID()}@example.com` })
      .returning()
    createdUserIds.push(user!.id)
    const [row] = await db.drizzle
      .insert(contents)
      .values({
        userId: user!.id,
        url: VIDEO_URL,
        normalizedUrl: `${VIDEO_URL}#${randomUUID()}`,
        domain: 'youtube.com',
        source: 'web',
        resurfacingIncluded: true,
        ...values,
      })
      .returning()
    return row!.id
  }

  it('공개 영상은 글이 없어도 두 단계 요약이 저장되고 상태가 완료다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const { id } = await saveVideo()

    await running.sendContentSummarize({ contentId: id }, FAST_RETRY)

    expect(await settled(id)).toMatchObject({
      summaryStatus: 'done',
      summary: VIDEO_RESULT.summary,
      summaryPoints: VIDEO_RESULT.points,
      summaryLanguage: 'ko',
      // 자막을 본문으로 저장하지 않는다 — 추출 수준은 그대로다.
      extractionLevel: 'metadata_only',
    })
    expect(llm.calls).toHaveLength(0)
  })

  it('영상만 가리키는 주소와 제목·설명·언어, 비용 상한을 모델에 넘긴다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const { id } = await saveVideo({
      url: `https://youtu.be/${VIDEO_ID}?si=tracking&t=120`,
      description: '설'.repeat(5_000),
    })

    await running.sendContentSummarize({ contentId: id }, FAST_RETRY)
    await settled(id)

    expect(llm.videoCalls).toHaveLength(1)
    expect(llm.videoCalls[0]).toMatchObject({
      url: VIDEO_URL,
      title: '제목',
      language: 'ko',
      maxSeconds: VIDEO_SUMMARY_MAX_SECONDS,
      fps: VIDEO_SUMMARY_FPS,
    })
    expect(llm.videoCalls[0]!.description).toHaveLength(1_000)
  })

  it('저장한 쪽이 보낸 글이 있어도 영상으로 요약한다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const { id } = await saveContent({
      values: { url: `https://www.youtube.com/shorts/${VIDEO_ID}` },
    })

    await running.sendContentSummarize({ contentId: id }, FAST_RETRY)

    expect((await settled(id)).summary).toBe(VIDEO_RESULT.summary)
    expect(llm.calls).toHaveLength(0)
    expect(llm.videoCalls[0]!.url).toBe(VIDEO_URL)
  })

  it('모델이 포인트를 주지 않은 짧은 영상은 한눈에 보기만 남는다', async () => {
    const llm = fakeVideoSummarizer(() => ({ ...VIDEO_RESULT, points: [] }))
    const running = await start(llm)
    const { id } = await saveVideo()

    await running.sendContentSummarize({ contentId: id }, FAST_RETRY)

    expect(await settled(id)).toMatchObject({ summaryStatus: 'done', summaryPoints: [] })
  })

  it('모델이 읽지 못한 영상은 재시도 없이 "본문 없음"이고 제목·설명은 그대로다', async () => {
    const llm = fakeVideoSummarizer(() => {
      throw new SummarizerError('unreadable', 'http_403')
    })
    const running = await start(llm)
    const { id, userId } = await saveVideo()

    await running.sendContentSummarize({ contentId: id }, FAST_RETRY)

    expect(await settled(id)).toMatchObject({
      summaryStatus: 'no_content',
      summary: null,
      title: '제목',
      description: '영상 설명',
      archiveState: 'saved',
    })
    expect(llm.videoCalls).toHaveLength(1)
    expect(await callsOf(id)).toHaveLength(0)
    // 요약을 만들지 못했다 — AI 처리 한도를 쓰지 않는다.
    const usage = await db.drizzle.select().from(aiUsage).where(eq(aiUsage.userId, userId))
    expect(usage.every((row) => row.count === 0)).toBe(true)
  })

  it('일시 오류는 다시 시도하고, 소진되면 "실패"다', async () => {
    const recovering = fakeVideoSummarizer((_input, call) => {
      if (call === 1) throw new SummarizerError('transient', 'http_503')
      return VIDEO_RESULT
    })
    const running = await start(recovering)
    const first = await saveVideo()
    await running.sendContentSummarize({ contentId: first.id }, FAST_RETRY)
    expect((await settled(first.id)).summaryStatus).toBe('done')
    expect(recovering.videoCalls).toHaveLength(2)
    await running.destroy()

    const failing = fakeVideoSummarizer(() => {
      throw new SummarizerError('transient', 'http_503')
    })
    const again = await start(failing)
    const second = await saveVideo()
    await again.sendContentSummarize({ contentId: second.id }, FAST_RETRY)
    expect((await settled(second.id)).summaryStatus).toBe('failed')
  })

  it('영상 요약 1건의 모델·토큰 수·비용이 기록된다', async () => {
    const running = await start(fakeSummarizer())
    const { id, userId } = await saveVideo()

    await running.sendContentSummarize({ contentId: id }, FAST_RETRY)
    await settled(id)

    expect(await callsOf(id)).toEqual([
      expect.objectContaining({
        userId,
        purpose: 'summary',
        model: 'fake-model',
        inputTokens: 34_000,
        outputTokens: 150,
        costMicroUsd: 10_575,
      }),
    ])
  })

  it('링크 소멸 영상과 읽기 전용 계정의 영상은 모델을 부르지 않는다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm, { now: () => new Date('2099-01-01T00:00:00Z') })
    const dead = await saveVideo({ linkState: 'dead' })
    const free = await saveVideo()

    await running.sendContentSummarize({ contentId: dead.id }, FAST_RETRY)
    await running.sendContentSummarize({ contentId: free.id }, FAST_RETRY)

    expect((await settled(dead.id)).summaryStatus).toBe('no_content')
    expect((await settled(free.id)).summaryStatus).toBe('plan_required')
    expect(llm.videoCalls).toHaveLength(0)
  })

  it('저장하면 처리 잡이 제목만 채우고 본문은 저장하지 않은 채 영상 요약으로 이어진다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const id = await savePendingVideo()

    await running.sendContentProcess({ contentId: id })

    const row = await settled(id)
    expect(row).toMatchObject({
      metadataStatus: 'done',
      extractionLevel: 'metadata_only',
      summaryStatus: 'done',
      summary: VIDEO_RESULT.summary,
    })
    expect(row.title).not.toBeNull()
    expect(
      await db.drizzle.select().from(contentBodies).where(eq(contentBodies.contentId, id)),
    ).toHaveLength(0)
    expect(llm.calls).toHaveLength(0)
  })

  it('YouTube 페이지를 가져오지 못해도 영상 요약은 한다', async () => {
    fetchYoutubePage = () =>
      Promise.reject(new FetchPageError('permanent', 'http_status', '차단됨', { status: 403 }))
    const llm = fakeSummarizer()
    const running = await start(llm)
    const id = await savePendingVideo()

    await running.sendContentProcess({ contentId: id })

    expect(await settled(id)).toMatchObject({ metadataStatus: 'failed', summaryStatus: 'done' })
  })

  it('YouTube 페이지가 사라졌으면 모델을 부르지 않고 "본문 없음"이다', async () => {
    fetchYoutubePage = () =>
      Promise.reject(new FetchPageError('permanent', 'http_status', '없음', { status: 404 }))
    const llm = fakeSummarizer()
    const running = await start(llm)
    const id = await savePendingVideo()

    await running.sendContentProcess({ contentId: id })

    expect(await settled(id)).toMatchObject({
      metadataStatus: 'failed',
      summaryStatus: 'no_content',
    })
    expect(llm.videoCalls).toHaveLength(0)
  })

  it('영상이 아닌 YouTube 주소(채널)는 글이 없으면 "본문 없음"이다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const { id } = await saveVideo({ url: 'https://www.youtube.com/@channel' })

    await running.sendContentSummarize({ contentId: id }, FAST_RETRY)

    expect((await settled(id)).summaryStatus).toBe('no_content')
    expect(llm.videoCalls).toHaveLength(0)
  })

  it('로그에 영상 주소와 요약이 남지 않는다', async () => {
    const running = await start(fakeSummarizer())
    const { id } = await saveVideo()

    await running.sendContentSummarize({ contentId: id }, FAST_RETRY)
    await settled(id)
    await logged('worker: content-summarize done')

    const dumped = JSON.stringify(logs)
    expect(dumped).not.toContain(VIDEO_ID)
    expect(dumped).not.toContain(VIDEO_RESULT.summary)
  })
})

describe('요금제에 따른 집행 (BILL-3)', () => {
  const PAID_SINCE = new Date('2026-06-01T00:00:00Z')
  const DECEMBER = new Date('2026-12-10T00:00:00Z')
  const JANUARY = new Date('2027-01-01T00:05:00Z')
  const LONG_AGO = new Date('2026-01-01T00:00:00Z')

  async function newUser(values: Partial<typeof users.$inferInsert> = {}): Promise<string> {
    const [user] = await db.drizzle
      .insert(users)
      .values({ email: `p-${randomUUID()}@example.com`, ...values })
      .returning()
    createdUserIds.push(user!.id)
    return user!.id
  }

  /** `savedAt` 이 뒤일수록 최근에 저장한 것이다. */
  async function addContent(
    userId: string,
    savedAt: Date,
    values: Partial<typeof contents.$inferInsert> = {},
  ): Promise<string> {
    const url = `https://example.com/${randomUUID()}`
    const [row] = await db.drizzle
      .insert(contents)
      .values({
        userId,
        url,
        normalizedUrl: url,
        title: '제목',
        domain: 'example.com',
        // 직접 저장한 콘텐츠다. 가져온 것은 한도에 세지 않는다 (BILL-6 — ai-batch.test.ts).
        source: 'web',
        resurfacingIncluded: false,
        metadataStatus: 'done',
        extractionLevel: 'full',
        savedAt,
        firstSavedAt: savedAt,
        ...values,
      })
      .returning()
    await db.drizzle.insert(contentBodies).values({ contentId: row!.id, text: LONG_TEXT })
    return row!.id
  }

  const day = (n: number) => new Date(Date.UTC(2026, 10, n))

  const usageOf = async (userId: string, period: string) => {
    const [row] = await db.drizzle
      .select()
      .from(aiUsage)
      .where(eq(aiUsage.userId, userId))
      .then((rows) => rows.filter((usage) => usage.period === period))
    return row?.count ?? 0
  }

  const statusesOf = async (ids: string[]) =>
    Promise.all(ids.map(async (id) => (await contentOf(id)).summaryStatus))

  const allSettled = (ids: string[]) =>
    waitFor(
      () => statusesOf(ids),
      (statuses) => statuses.every((status) => status !== 'pending'),
    )

  it('읽기 전용 계정의 콘텐츠는 LLM을 부르지 않고 "유료 기능"이 된다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm)
    const userId = await newUser({ trialStartedAt: LONG_AGO })
    const id = await addContent(userId, day(1))

    await running.sendContentSummarize({ contentId: id }, FAST_RETRY)

    expect(await settled(id)).toMatchObject({ summaryStatus: 'plan_required', summary: null })
    expect(llm.calls).toHaveLength(0)
    expect(await callsOf(id)).toEqual([])
  })

  it('체험 사용자는 요약되고 체험 기간의 AI 처리 수가 오른다', async () => {
    const running = await start(fakeSummarizer())
    const userId = await newUser()
    const id = await addContent(userId, day(1))

    await running.sendContentSummarize({ contentId: id }, FAST_RETRY)

    expect((await settled(id)).summaryStatus).toBe('done')
    expect(await usageOf(userId, 'trial')).toBe(1)
  })

  it('유료 사용자의 AI 처리 수는 그 달의 집계에 오른다', async () => {
    const running = await start(fakeSummarizer(), { now: () => DECEMBER })
    const userId = await newUser({ paidSince: PAID_SINCE })
    const id = await addContent(userId, day(1))

    await running.sendContentSummarize({ contentId: id }, FAST_RETRY)
    await settled(id)

    expect(await usageOf(userId, '2026-12')).toBe(1)
    expect(await usageOf(userId, 'trial')).toBe(0)
  })

  it('체험 사용자는 예전 한도(300)를 넘겨 저장해도 "한도 초과로 대기"가 되지 않는다', async () => {
    const llm = fakeSummarizer()
    // 한도를 갈아끼우지 않는다 — 실제 `AI_LIMITS` 로 돈다.
    const running = await start(llm)
    const userId = await newUser()
    // 이미 300개를 처리한 체험 사용자다.
    await db.drizzle.insert(aiUsage).values({ userId, period: 'trial', count: 300 })
    const ids: string[] = []
    for (let n = 1; n <= 4; n += 1) ids.push(await addContent(userId, day(n)))

    for (const id of ids) await running.sendContentSummarize({ contentId: id }, FAST_RETRY)
    const statuses = await allSettled(ids)

    expect(statuses).toEqual(['done', 'done', 'done', 'done'])
    expect(llm.calls).toHaveLength(4)
    // 한도는 없지만 수는 센다.
    expect(await usageOf(userId, 'trial')).toBe(304)
  })

  it('체험 때 예전 한도로 밀려 있던 콘텐츠는 다시 볼 때 모두 처리된다', async () => {
    const running = await start(fakeSummarizer())
    const userId = await newUser()
    await db.drizzle.insert(aiUsage).values({ userId, period: 'trial', count: 300 })
    const ids = [
      await addContent(userId, day(1), { summaryStatus: 'limit_waiting' }),
      await addContent(userId, day(2), { summaryStatus: 'limit_waiting' }),
    ]

    await running.sendAiBacklog()

    const after = await waitFor(
      () => statusesOf(ids),
      (statuses) => statuses.every((status) => status === 'done'),
    )
    expect(after).toEqual(['done', 'done'])
    expect(await usageOf(userId, 'trial')).toBe(302)
  })

  it('유료의 월 1,000개 한도는 그대로다 — 다 쓰면 "한도 초과로 대기"가 된다', async () => {
    const llm = fakeSummarizer()
    // 한도를 갈아끼우지 않는다 — 실제 `AI_LIMITS` 로 돈다.
    const running = await start(llm, { now: () => DECEMBER })
    const userId = await newUser({ paidSince: PAID_SINCE })
    await db.drizzle.insert(aiUsage).values({ userId, period: '2026-12', count: 999 })
    const first = await addContent(userId, day(1))
    const second = await addContent(userId, day(2))

    await running.sendContentSummarize({ contentId: first }, FAST_RETRY)
    expect((await settled(first)).summaryStatus).toBe('done')
    await running.sendContentSummarize({ contentId: second }, FAST_RETRY)
    expect((await settled(second)).summaryStatus).toBe('limit_waiting')

    expect(llm.calls).toHaveLength(1)
    expect(await usageOf(userId, '2026-12')).toBe(1000)
  })

  it('유료 사용자가 한도를 넘으면 LLM을 부르지 않고 "한도 초과로 대기"가 된다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm, { now: () => DECEMBER, limits: { paid: 3 } })
    const userId = await newUser({ paidSince: PAID_SINCE })
    const ids: string[] = []
    for (let n = 1; n <= 8; n += 1) ids.push(await addContent(userId, day(n)))

    for (const id of ids) await running.sendContentSummarize({ contentId: id }, FAST_RETRY)
    const statuses = await allSettled(ids)

    expect(statuses.filter((status) => status === 'done')).toHaveLength(3)
    expect(statuses.filter((status) => status === 'limit_waiting')).toHaveLength(5)
    expect(llm.calls).toHaveLength(3)
    expect(await usageOf(userId, '2026-12')).toBe(3)
    // 기다리는 콘텐츠는 지워지지 않고 메타데이터와 글이 그대로다.
    const waiting = await contentOf(ids[statuses.indexOf('limit_waiting')]!)
    expect(waiting).toMatchObject({ title: '제목', metadataStatus: 'done', summary: null })
  })

  it('요약에 실패하면 AI 처리 수에서 빠진다', async () => {
    const llm = fakeSummarizer(() => {
      throw new SummarizerError('permanent', 'http_400')
    })
    const running = await start(llm)
    const userId = await newUser()
    const id = await addContent(userId, day(1))

    await running.sendContentSummarize({ contentId: id }, FAST_RETRY)

    expect((await settled(id)).summaryStatus).toBe('failed')
    expect(await usageOf(userId, 'trial')).toBe(0)
  })

  it('글이 없는 콘텐츠와 링크 소멸 콘텐츠는 한도를 쓰지 않는다', async () => {
    const running = await start(fakeSummarizer())
    const userId = await newUser()
    const dead = await addContent(userId, day(1), { linkState: 'dead' })

    await running.sendContentSummarize({ contentId: dead }, FAST_RETRY)

    expect((await settled(dead)).summaryStatus).toBe('no_content')
    expect(await usageOf(userId, 'trial')).toBe(0)
  })

  it('유료 사용자의 밀린 콘텐츠는 달이 바뀌면 최근 것부터 자동으로 처리된다', async () => {
    let at = DECEMBER
    const llm = fakeSummarizer()
    const running = await start(llm, { now: () => at, limits: { paid: 2 } })
    const userId = await newUser({ paidSince: PAID_SINCE })
    const ids: string[] = []
    for (let n = 1; n <= 5; n += 1) ids.push(await addContent(userId, day(n)))
    for (const id of ids) await running.sendContentSummarize({ contentId: id }, FAST_RETRY)
    const december = await allSettled(ids)
    expect(december.filter((status) => status === 'limit_waiting')).toHaveLength(3)

    // 같은 달에는 다시 봐도 달라지지 않는다.
    await running.sendAiBacklog()
    await logged('worker: ai-backlog done')
    expect(await statusesOf(ids)).toEqual(december)

    at = JANUARY
    logs = []
    await running.sendAiBacklog()
    await logged('worker: ai-backlog done')
    const waitingBefore = ids.filter((_, index) => december[index] === 'limit_waiting')
    const january = await waitFor(
      () => statusesOf(waitingBefore),
      (statuses) => statuses.filter((status) => status === 'done').length === 2,
    )

    // 1월 한도(2)만큼, 기다리던 것 가운데 최근에 저장한 둘이 처리된다.
    expect(january).toEqual(
      waitingBefore.map((_, index) =>
        index >= waitingBefore.length - 2 ? 'done' : 'limit_waiting',
      ),
    )
    expect(await usageOf(userId, '2027-01')).toBe(2)
    expect(await usageOf(userId, '2026-12')).toBe(2)
  })

  it('읽기 전용에서 유료가 되면 그동안 처리하지 않은 것을 최근 것부터 한도 안에서 처리한다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm, { now: () => DECEMBER, limits: { paid: 2 } })
    const userId = await newUser({ trialStartedAt: LONG_AGO })
    const ids: string[] = []
    for (let n = 1; n <= 3; n += 1) ids.push(await addContent(userId, day(n)))
    for (const id of ids) await running.sendContentSummarize({ contentId: id }, FAST_RETRY)
    expect(await allSettled(ids)).toEqual(['plan_required', 'plan_required', 'plan_required'])

    await db.drizzle.update(users).set({ paidSince: PAID_SINCE }).where(eq(users.id, userId))
    await running.sendAiBacklog()

    const after = await waitFor(
      () => statusesOf(ids),
      (statuses) => statuses.filter((status) => status === 'done').length === 2,
    )
    // 가장 오래된 하나는 한도 밖이라 "한도 초과로 대기"로 바뀐다.
    expect(after).toEqual(['limit_waiting', 'done', 'done'])
  })

  it('읽기 전용이 된 뒤에도 이전에 만든 요약은 그대로이고, 기다리던 것은 "유료 기능"이 된다', async () => {
    const running = await start(fakeSummarizer(), { now: () => DECEMBER })
    const userId = await newUser({ trialStartedAt: LONG_AGO })
    const summarized = await addContent(userId, day(1), {
      summaryStatus: 'done',
      summary: '체험 때 만든 요약',
      summaryPoints: ['하나', '둘', '셋'],
    })
    const waiting = await addContent(userId, day(2), { summaryStatus: 'limit_waiting' })

    await running.sendAiBacklog()
    await logged('worker: ai-backlog done')

    expect(await contentOf(summarized)).toMatchObject({
      summaryStatus: 'done',
      summary: '체험 때 만든 요약',
      summaryPoints: ['하나', '둘', '셋'],
    })
    expect((await contentOf(waiting)).summaryStatus).toBe('plan_required')
  })

  it('휴지통의 콘텐츠는 다시 처리하지 않는다', async () => {
    const llm = fakeSummarizer()
    const running = await start(llm, { now: () => DECEMBER })
    const userId = await newUser({ paidSince: PAID_SINCE })
    const trashed = await addContent(userId, day(1), {
      summaryStatus: 'limit_waiting',
      archiveState: 'trashed',
      trashedAt: DECEMBER,
    })

    await running.sendAiBacklog()
    await logged('worker: ai-backlog done')

    expect((await contentOf(trashed)).summaryStatus).toBe('limit_waiting')
    expect(llm.calls).toHaveLength(0)
  })
})
