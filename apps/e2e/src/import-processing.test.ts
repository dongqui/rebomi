import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { buildApp, signAccessToken, startJobQueue, type StartedJobQueue } from '@rebomi/api'
import { createApiClient, type ApiClient } from '@rebomi/api-client'
import { createDb, eq, schema, type Db } from '@rebomi/db'
import { createContentProcessHandler, fetchPage, startWorker, type Worker } from '@rebomi/worker'
import { afterAll, beforeAll, expect, it } from 'vitest'

/*
 * 북마크 가져오기 → 워커 처리의 연결 검증 (import.md IMP-6, §6 완료 조건 6).
 *
 * 실제 Postgres와 같은 큐를 사이에 두고 api와 worker를 함께 띄운다. 워커는 잡이 다 쌓인
 * 뒤에 띄운다 — 그래야 "무엇을 먼저 꺼내는가"를 경주 없이 볼 수 있다.
 *
 * 외부 사이트는 부르지 않는다. 북마크의 주소는 이 파일이 띄운 로컬 서버다.
 */

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'e2e-secret-e2e-secret-e2e-secret-0123456'
const PAGE_ADDRESS = '127.0.0.1'

const pageHtml = (path: string) => `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><title>페이지 ${path}</title></head>
<body><main><article><h1>페이지 ${path}</h1>
<p>가져온 북마크의 본문이다. 워커가 이 페이지를 요청한 순서를 서버가 적어 둔다. 추출기가 본문으로 볼 만큼 글이 충분히 길어야 하므로 문장을 몇 개 더 적는다.</p>
<p>저장하는 순간과 필요한 순간은 다르다. 그래서 다시 보여 주는 장치가 필요하고, 가져온 북마크도 그 대상이 될 수 있게 본문을 읽어 둔다.</p>
</article></main></body></html>`

type PageServer = {
  urlFor(path: string): string
  /** 요청이 온 경로를 온 순서대로. */
  order(): string[]
  close(): Promise<void>
}

async function startPageServer(): Promise<PageServer> {
  const order: string[] = []
  const server: Server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://page').pathname
    order.push(path)
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(pageHtml(path))
  })
  await new Promise<void>((resolve) => server.listen(0, PAGE_ADDRESS, resolve))
  const { port } = server.address() as AddressInfo

  return {
    urlFor: (path) => `http://${PAGE_ADDRESS}:${port}${path}`,
    order: () => [...order],
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections()
        server.close((error) => (error ? reject(error) : resolve()))
      }),
  }
}

async function waitFor<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  timeoutMs: number,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (done(value)) return value
    if (Date.now() >= deadline) {
      throw new Error(`시간 안에 처리가 끝나지 않았습니다. 마지막 상태: ${JSON.stringify(value)}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

let db: Db
let jobs: StartedJobQueue
let worker: Worker | undefined
let app: ReturnType<typeof buildApp>
let page: PageServer
let client: ApiClient
let userId: string
let queue: string

beforeAll(async () => {
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL이 없습니다. `cp .env.example .env` 후 docker compose로 DB를 띄우세요.',
    )
  }
  db = createDb(connectionString)
  page = await startPageServer()

  // 이 테스트만 쓰는 큐. 기본 큐를 쓰면 로컬에 떠 있는 개발용 워커가 잡을 가져간다.
  queue = `content-process-e2e-${randomUUID()}`
  jobs = await startJobQueue({ connectionString, queue })

  app = buildApp({
    db,
    corsOrigins: [],
    auth: { jwtSecret: JWT_SECRET, verifiers: {}, secureCookies: false },
    jobs,
  })
  await app.listen({ port: 0, host: '127.0.0.1' })
  const { port } = app.server.address() as AddressInfo

  const [user] = await db.drizzle
    .insert(schema.users)
    .values({ email: `e2e-${randomUUID()}@example.com`, paidSince: new Date() })
    .returning()
  userId = user!.id
  const accessToken = await signAccessToken(JWT_SECRET, userId, new Date())

  client = createApiClient({
    baseUrl: `http://127.0.0.1:${port}`,
    tokenStore: { get: () => ({ accessToken, refreshToken: null }), set: () => {} },
  })
})

afterAll(async () => {
  await app?.close()
  if (worker) await worker.destroy()
  else await jobs?.destroy()
  if (worker) await jobs?.stop()
  // 콘텐츠와 가져오기 기록은 사용자 삭제에 딸려 지워진다.
  if (userId) await db.drizzle.delete(schema.users).where(eq(schema.users.id, userId))
  await db?.close()
  await page?.close()
})

it('가져온 북마크는 최근 것부터 처리되고, 그 사이 직접 저장한 콘텐츠가 먼저 처리되며, 진행 상태가 오른다', async () => {
  const bookmark = (path: string, addDate: number) =>
    `<DT><A HREF="${page.urlFor(path)}" ADD_DATE="${addDate}">북마크 ${path}</A>`
  const html = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
    // 파일의 순서와 날짜의 순서를 일부러 다르게 둔다.
    bookmark('/oldest', 1500000000),
    bookmark('/newest', 1700000000),
    bookmark('/middle', 1600000000),
    '</DL><p>',
  ].join('\n')

  const created = await client.createImport(html)
  expect(created).toMatchObject({ registered: 3, processed: 0 })

  // 가져오기가 쌓인 뒤에 직접 저장한다. 늦게 왔지만 먼저 처리돼야 한다.
  const direct = await client.saveContent({ url: page.urlFor('/direct'), source: 'web' })
  expect(direct.status).toBe('created')

  // 워커가 아직 없으니 아무것도 처리되지 않았다.
  expect(page.order()).toEqual([])
  expect((await client.getImport(created.id)).processed).toBe(0)

  worker = await startWorker({
    connectionString: connectionString!,
    queue: `noop-e2e-${randomUUID()}`,
    schedule: false,
    log: () => {},
    contentProcess: {
      queue,
      handler: createContentProcessHandler({
        db,
        // 페이지 서버가 루프백에 있어 그 주소만 허용한다. 다른 내부 주소는 그대로 막힌다.
        fetchPage: (url) => fetchPage(url, { allowedAddresses: [PAGE_ADDRESS] }),
        log: () => {},
      }),
    },
  })

  const finished = await waitFor(
    () => client.getImport(created.id),
    (current) => current.processed === current.registered,
    60_000,
  )
  expect(finished).toMatchObject({ registered: 3, processed: 3 })

  expect(page.order()).toEqual(['/direct', '/newest', '/middle', '/oldest'])

  const directAfter = await client.getContent(direct.content.id)
  expect(directAfter).toMatchObject({ metadataStatus: 'done', extractionLevel: 'full' })

  // 가져온 것도 본문까지 채워졌다.
  const list = await client.listContents()
  expect(list.items).toHaveLength(4)
  for (const item of list.items) {
    expect(item).toMatchObject({ metadataStatus: 'done', extractionLevel: 'full' })
  }
}, 90_000)
