import { randomUUID } from 'node:crypto'
import { createDb, eq, schema, type Db } from '@rebomi/db'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { fetchPage } from '../fetch-page.js'
import { startWorker, type Worker } from '../index.js'
import {
  FIXTURE_ADDRESS,
  html,
  startFixtureServer,
  type FixtureServer,
} from '../testing/fixture-server.js'
import { ARTICLE_FIRST_SENTENCE, ARTICLE_HTML, NO_BODY_HTML } from '../testing/pages.js'
import { createContentProcessHandler } from './content-process.js'

/*
 * 워커 통합 테스트. 실제 Postgres와 pg-boss, 로컬 픽스처 서버를 쓴다 — 외부 사이트는
 * 부르지 않는다.
 */

const connectionString = process.env.DATABASE_URL

const { contents, contentBodies, users } = schema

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
  // 처음 두 번은 503, 세 번째에 성공한다.
  server.on('/flaky', (_request, response, hit) => {
    if (hit <= 2) {
      response.writeHead(503)
      response.end()
      return
    }
    html(response, ARTICLE_HTML)
  })
  server.on('/down', (_request, response) => {
    response.writeHead(503)
    response.end()
  })
  server.on('/gone', (_request, response) => {
    response.writeHead(404)
    response.end()
  })
  server.on('/to-internal', (_request, response) => {
    response.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' })
    response.end()
  })
  server.on('/moved', (_request, response) => {
    response.writeHead(301, { location: '/article' })
    response.end()
  })
  // 로그인해야 보이는 글: 로그인 화면으로 넘긴다. 그 화면은 글처럼 읽히는 HTML이다.
  server.on('/members/post', (_request, response) => {
    response.writeHead(302, { location: '/login?next=%2Fmembers%2Fpost' })
    response.end()
  })
  server.on('/login', (_request, response) => html(response, ARTICLE_HTML))
  server.on('/forbidden', (_request, response) => {
    response.writeHead(403)
    response.end()
  })
  server.on('/unauthorized', (_request, response) => {
    response.writeHead(401)
    response.end()
  })
})

afterEach(async () => {
  await worker?.destroy()
  worker = undefined
  logs = []
})

afterAll(async () => {
  // 콘텐츠와 본문은 사용자 삭제에 딸려 지워진다.
  for (const id of createdUserIds) await db.drizzle.delete(users).where(eq(users.id, id))
  await db.close()
  await server.close()
})

/** 재시도를 기다리지 않게 간격을 없앤다. 횟수는 운영과 같다. */
const FAST_RETRY = { retryLimit: 3, retryDelay: 0, retryBackoff: false }

/** 요약 잡으로 넘긴 콘텐츠. `start()` 가 비운다. */
let summaryRequests: string[] = []

async function start(): Promise<Worker> {
  const log = (message: string, context?: unknown) => void logs.push({ message, context })
  summaryRequests = []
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
        // 픽스처 서버가 루프백에 있어 그 주소만 허용한다. 다른 내부 주소는 그대로 막힌다.
        fetchPage: (url) => fetchPage(url, { allowedAddresses: [FIXTURE_ADDRESS] }),
        enqueueSummary: (contentId) => {
          summaryRequests.push(contentId)
          return Promise.resolve()
        },
        log,
      }),
    },
  })
  return worker
}

async function saveContent(
  url: string,
  values: Partial<typeof contents.$inferInsert> = {},
): Promise<string> {
  const [user] = await db.drizzle
    .insert(users)
    .values({ email: `w-${randomUUID()}@example.com` })
    .returning()
  createdUserIds.push(user!.id)

  const [row] = await db.drizzle
    .insert(contents)
    .values({
      userId: user!.id,
      url,
      normalizedUrl: url,
      domain: '127.0.0.1',
      source: 'web',
      resurfacingIncluded: true,
      ...values,
    })
    .returning()
  return row!.id
}

async function contentOf(id: string) {
  const [row] = await db.drizzle.select().from(contents).where(eq(contents.id, id))
  return row
}

async function bodyOf(id: string): Promise<string | null> {
  const [row] = await db.drizzle.select().from(contentBodies).where(eq(contentBodies.contentId, id))
  return row?.text ?? null
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 40_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('조건이 시간 안에 만족되지 않았습니다')
}

/** 잡을 넣고 처리 상태가 "처리 중"을 벗어날 때까지 기다린다. */
async function processed(id: string, retry = FAST_RETRY) {
  await worker!.sendContentProcess({ contentId: id }, retry)
  await waitFor(async () => (await contentOf(id))?.metadataStatus !== 'pending')
  return (await contentOf(id))!
}

describe('content-process 잡', () => {
  it('저장 직후의 콘텐츠는 처리 중이다', async () => {
    const id = await saveContent(server.url('/article'))

    expect(await contentOf(id)).toMatchObject({
      metadataStatus: 'pending',
      extractionLevel: 'metadata_only',
      summaryStatus: 'pending',
    })
  })

  it('공개 기사를 처리하면 제목·도메인·이미지가 채워지고 추출 수준이 본문이 된다', async () => {
    await start()
    const id = await saveContent(server.url('/article'))

    const content = await processed(id)

    expect(content).toMatchObject({
      title: '다시 만나는 글',
      description: '저장한 글을 다시 보게 만드는 방법',
      domain: '127.0.0.1',
      imageUrl: server.url('/images/cover.png'),
      extractionLevel: 'full',
      metadataStatus: 'done',
      // 요약은 다음 Issue의 몫이다. 본문이 있으니 "생성 중"으로 둔다.
      summaryStatus: 'pending',
    })
    const body = await bodyOf(id)
    expect(body).toContain(ARTICLE_FIRST_SENTENCE)
    // 원본 HTML이 아니라 텍스트만 저장한다.
    expect(body).not.toMatch(/<\/?[a-z]/i)
  })

  it('본문이 없는 페이지는 메타데이터만으로 완료되고 콘텐츠가 유지된다', async () => {
    await start()
    const id = await saveContent(server.url('/no-body'))

    const content = await processed(id)

    expect(content).toMatchObject({
      title: '로그인이 필요한 앱',
      description: '앱 설명',
      imageUrl: 'https://cdn.example.com/app.png',
      extractionLevel: 'metadata_only',
      metadataStatus: 'done',
      summaryStatus: 'no_content',
      archiveState: 'saved',
    })
    expect(await bodyOf(id)).toBeNull()
  })

  it('일시 오류는 다시 시도해 결국 처리한다', async () => {
    await start()
    const id = await saveContent(server.url('/flaky'))

    const content = await processed(id)

    expect(content).toMatchObject({ metadataStatus: 'done', extractionLevel: 'full' })
    expect(server.hits('/flaky')).toBe(3)
    expect(logs.filter((entry) => entry.message.includes('will retry'))).toHaveLength(2)
  })

  it('재시도를 다 써도 실패하면 실패로 기록하고 콘텐츠는 남긴다', async () => {
    await start()
    const id = await saveContent(server.url('/down'))

    const content = await processed(id)

    expect(content).toMatchObject({
      metadataStatus: 'failed',
      extractionLevel: 'metadata_only',
      summaryStatus: 'no_content',
      archiveState: 'saved',
      title: null,
    })
    // 첫 시도 + 재시도 3번
    expect(server.hits('/down')).toBe(4)
  })

  it('실패한 잡 뒤에도 워커가 살아 다음 잡을 처리한다', async () => {
    await start()
    const failing = await saveContent(server.url('/down'))
    const healthy = await saveContent(server.url('/article'))

    expect((await processed(failing)).metadataStatus).toBe('failed')
    expect((await processed(healthy)).metadataStatus).toBe('done')
  })

  it('영구 오류(404)는 다시 시도하지 않고 바로 실패로 기록한다', async () => {
    await start()
    const id = await saveContent(server.url('/gone'))

    const content = await processed(id)

    expect(content).toMatchObject({ metadataStatus: 'failed', summaryStatus: 'no_content' })
    expect(server.hits('/gone')).toBe(1)
  })

  it('내부망 주소로 돌리는 페이지는 따라가지 않고 실패로 기록한다', async () => {
    await start()
    const id = await saveContent(server.url('/to-internal'))

    const content = await processed(id)

    expect(content.metadataStatus).toBe('failed')
    expect(server.hits('/to-internal')).toBe(1)
  })

  it('리다이렉트된 기사도 처리하고 이미지는 마지막 주소 기준으로 푼다', async () => {
    await start()
    const id = await saveContent(server.url('/moved'))

    const content = await processed(id)

    expect(content).toMatchObject({
      metadataStatus: 'done',
      extractionLevel: 'full',
      imageUrl: server.url('/images/cover.png'),
      // 저장한 주소는 바꾸지 않는다.
      url: server.url('/moved'),
    })
  })

  it('로그인 화면으로 넘겨지면 그 화면의 제목과 글을 쓰지 않고 본문 없음으로 둔다', async () => {
    await start()
    const id = await saveContent(server.url('/members/post'))

    const content = await processed(id)

    expect(content).toMatchObject({
      metadataStatus: 'failed',
      extractionLevel: 'metadata_only',
      summaryStatus: 'no_content',
      title: null,
      description: null,
      imageUrl: null,
    })
    expect(await bodyOf(id)).toBeNull()
    expect(summaryRequests).not.toContain(id)
    // 다시 시도하지 않는다. 링크가 사라진 것으로 보지도 않는다.
    expect(server.hits('/members/post')).toBe(1)
    expect(content.linkGoneSince).toBeNull()
    expect(logs).toContainEqual({
      message: 'worker: content-process failed',
      context: { contentId: id, reason: 'login_redirect', retryCount: 0 },
    })
  })

  it('로그인 페이지 자체를 저장했으면 그 페이지를 그대로 처리한다', async () => {
    await start()
    const id = await saveContent(server.url('/login'))

    const content = await processed(id)

    expect(content).toMatchObject({ metadataStatus: 'done', extractionLevel: 'full' })
  })

  it.each([
    ['403', '/forbidden'],
    ['401', '/unauthorized'],
  ])('권한이 없다는 응답(%s)은 다시 시도하지 않고 본문 없음으로 둔다', async (_status, path) => {
    await start()
    const id = await saveContent(server.url(path))

    const content = await processed(id)

    expect(content).toMatchObject({
      metadataStatus: 'failed',
      extractionLevel: 'metadata_only',
      summaryStatus: 'no_content',
    })
    expect(await bodyOf(id)).toBeNull()
    expect(server.hits(path)).toBe(1)
    expect(content.linkGoneSince).toBeNull()
  })

  it('저장한 쪽이 먼저 채운 제목은 덮어쓰지 않는다', async () => {
    await start()
    const id = await saveContent(server.url('/article'), { title: '사용자가 본 제목' })

    const content = await processed(id)

    expect(content).toMatchObject({ title: '사용자가 본 제목', metadataStatus: 'done' })
  })

  it('이미 처리가 끝난 콘텐츠의 잡은 아무것도 바꾸지 않는다', async () => {
    await start()
    const id = await saveContent(server.url('/article'), {
      metadataStatus: 'done',
      title: '이전 결과',
    })
    const before = server.hits('/article')

    await worker!.sendContentProcess({ contentId: id }, FAST_RETRY)
    await waitFor(() => Promise.resolve(logs.some((entry) => entry.message.includes('skipped'))))

    expect(server.hits('/article')).toBe(before)
    expect(await contentOf(id)).toMatchObject({ title: '이전 결과', metadataStatus: 'done' })
  })

  it('이미 처리가 끝났고 글이 있는데 요약이 생성 중이면 요약 잡으로 넘긴다 — 수집이 실패였어도', async () => {
    // 다시 저장하며 본문이 생기면 api가 잡을 다시 넣는다 (Issue #185). 처음 저장 때 페이지를
    // 가져오지 못했던 콘텐츠도 저장한 쪽이 보낸 본문으로 요약한다.
    await start()
    const done = await saveContent(server.url('/resaved-done'), {
      metadataStatus: 'done',
      extractionLevel: 'full',
    })
    const failed = await saveContent(server.url('/resaved-failed'), {
      metadataStatus: 'failed',
      extractionLevel: 'full',
    })
    // 글이 없으면 넘기지 않는다.
    const noText = await saveContent(server.url('/resaved-no-text'), { metadataStatus: 'failed' })

    for (const id of [done, failed, noText]) {
      await worker!.sendContentProcess({ contentId: id }, FAST_RETRY)
    }
    await waitFor(() =>
      Promise.resolve(logs.filter((entry) => entry.message.includes('skipped')).length === 3),
    )

    expect([...summaryRequests].sort()).toEqual([done, failed].sort())
    expect(server.hits('/resaved-done')).toBe(0)
  })

  it('처리 전에 지워진 콘텐츠의 잡은 조용히 끝난다', async () => {
    await start()

    await worker!.sendContentProcess({ contentId: randomUUID() }, FAST_RETRY)
    await waitFor(() => Promise.resolve(logs.some((entry) => entry.message.includes('skipped'))))

    expect(logs.some((entry) => entry.message.includes('job failed'))).toBe(false)
  })

  it('로그에 저장한 주소를 남기지 않는다', async () => {
    await start()
    const failing = await saveContent(server.url('/down'))
    const healthy = await saveContent(server.url('/article'))
    await processed(failing)
    await processed(healthy)

    expect(JSON.stringify(logs)).not.toContain(server.origin)
  })
})

describe('저장한 쪽이 본문을 보낸 콘텐츠 (capture.md §5 본문 추출 우선순위)', () => {
  /** 확장·모바일이 본문과 함께 저장한 것과 같은 상태를 만든다 (API의 저장 경로와 같다). */
  async function saveCaptured(
    path: string,
    values: Partial<typeof contents.$inferInsert> = {},
  ): Promise<string> {
    const id = await saveContent(server.url(path), { extractionLevel: 'full', ...values })
    await db.drizzle
      .insert(contentBodies)
      .values({ contentId: id, text: '로그인 뒤에 보이는 본문' })
    return id
  }

  it('페이지를 가져오지 않고 완료가 되며, 보낸 값이 그대로 남는다', async () => {
    await start()
    // 가져왔다면 다른 제목·이미지·본문이 나오는 주소다.
    server.on('/captured', (_request, response) => html(response, ARTICLE_HTML))
    const id = await saveCaptured('/captured', {
      title: '확장이 읽은 제목',
      description: '확장이 읽은 설명',
      imageUrl: 'https://cdn.example.com/captured.png',
    })

    const content = await processed(id)

    expect(server.hits('/captured')).toBe(0)
    expect(content).toMatchObject({
      title: '확장이 읽은 제목',
      description: '확장이 읽은 설명',
      imageUrl: 'https://cdn.example.com/captured.png',
      extractionLevel: 'full',
      metadataStatus: 'done',
      // 본문이 있으니 요약 대상이다.
      summaryStatus: 'pending',
    })
    expect(await bodyOf(id)).toBe('로그인 뒤에 보이는 본문')
  })

  it('제목·설명·이미지가 비어 있어도 가져오지 않고 빈 채로 둔다', async () => {
    await start()
    server.on('/captured-bare', (_request, response) => html(response, ARTICLE_HTML))
    const id = await saveCaptured('/captured-bare')

    const content = await processed(id)

    expect(server.hits('/captured-bare')).toBe(0)
    expect(content).toMatchObject({
      title: null,
      description: null,
      imageUrl: null,
      extractionLevel: 'full',
      metadataStatus: 'done',
    })
  })

  it('가져오면 실패할 주소여도 실패로 기록되지 않는다', async () => {
    await start()
    const id = await saveCaptured('/down')
    const before = server.hits('/down')

    const content = await processed(id)

    expect(server.hits('/down')).toBe(before)
    expect(content.metadataStatus).toBe('done')
  })

  it('URL만 저장한 콘텐츠는 지금처럼 가져온다', async () => {
    await start()
    server.on('/url-only', (_request, response) => html(response, ARTICLE_HTML))
    const id = await saveContent(server.url('/url-only'))

    const content = await processed(id)

    expect(server.hits('/url-only')).toBe(1)
    expect(content).toMatchObject({ title: '다시 만나는 글', extractionLevel: 'full' })
  })
})

describe('공유 텍스트와 함께 저장한 콘텐츠 — 추출 수준 "일부" (capture.md §5 2순위)', () => {
  const SHARED = '앱에서 공유로 넘어온 글'

  /** 모바일 앱 공유가 공유 텍스트와 함께 저장한 것과 같은 상태를 만든다. */
  async function saveShared(
    path: string,
    values: Partial<typeof contents.$inferInsert> = {},
  ): Promise<string> {
    const id = await saveContent(server.url(path), { extractionLevel: 'partial', ...values })
    await db.drizzle.insert(contentBodies).values({ contentId: id, text: SHARED })
    return id
  }

  it('제목·설명·이미지는 가져와 채우고, 글과 추출 수준은 그대로 둔다', async () => {
    await start()
    server.on('/shared', (_request, response) => html(response, ARTICLE_HTML))
    const id = await saveShared('/shared')

    const content = await processed(id)

    expect(server.hits('/shared')).toBe(1)
    expect(content).toMatchObject({
      title: '다시 만나는 글',
      extractionLevel: 'partial',
      metadataStatus: 'done',
      // 공유 텍스트가 있으니 요약 대상이다.
      summaryStatus: 'pending',
    })
    expect(content.imageUrl).not.toBeNull()
    expect(await bodyOf(id)).toBe(SHARED)
  })

  it('저장한 쪽이 보낸 제목은 덮어쓰지 않는다', async () => {
    await start()
    server.on('/shared-titled', (_request, response) => html(response, ARTICLE_HTML))
    const id = await saveShared('/shared-titled', { title: '공유할 때 온 제목' })

    expect((await processed(id)).title).toBe('공유할 때 온 제목')
  })

  it('페이지를 가져오지 못해도 글과 추출 수준, 요약 대상 여부는 그대로다', async () => {
    await start()
    const id = await saveShared('/missing')

    const content = await processed(id)

    expect(content).toMatchObject({
      extractionLevel: 'partial',
      metadataStatus: 'failed',
      summaryStatus: 'pending',
    })
    expect(await bodyOf(id)).toBe(SHARED)
    // 요약 잡을 넣지 않으면 "생성 중"에 멈춘다 (Issue #185). 핸들러는 상태를 쓴 뒤에 잡을
    // 넣으므로(그 사이에 링크 확인 예약도 쓴다) 상태가 바뀐 순간에는 아직일 수 있다.
    await waitFor(() => Promise.resolve(summaryRequests.length > 0))
    expect(summaryRequests).toEqual([id])
  })
})
