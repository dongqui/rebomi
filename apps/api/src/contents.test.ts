import { randomUUID } from 'node:crypto'
import {
  CONTENT_SAVE_LIMITS,
  contentSchema,
  bulkTrashResponseSchema,
  createContentResponseSchema,
  emptyTrashResponseSchema,
  listContentsResponseSchema,
  type Content,
} from '@rebomi/api-contract'
import { createDb, eq, inArray, schema, sql, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from './app.js'
import { signAccessToken } from './auth/tokens.js'
import { startJobQueue, type JobQueue, type StartedJobQueue } from './jobs.js'

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'test-secret-test-secret-test-secret-0123'

let db: Db
/** 이 파일만 쓰는 큐. 다른 테스트나 개발용 워커의 잡과 섞이지 않는다. */
let jobs: StartedJobQueue

const createdUserIds: string[] = []
let apps: FastifyInstance[] = []

beforeAll(async () => {
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL이 없습니다. `cp .env.example .env` 후 docker compose로 DB를 띄우세요.',
    )
  }
  db = createDb(connectionString)
  jobs = await startJobQueue({
    connectionString,
    queue: `content-process-test-${randomUUID()}`,
  })
}, 60_000)

afterEach(async () => {
  for (const app of apps) await app.close()
  apps = []
})

afterAll(async () => {
  // 콘텐츠는 사용자 삭제에 딸려 지워진다.
  if (createdUserIds.length > 0) {
    await db.drizzle.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
  }
  await jobs.destroy()
  await db.close()
}, 60_000)

function newApp(queue: JobQueue = jobs): FastifyInstance {
  const app = buildApp({
    db,
    corsOrigins: ['http://localhost:3000'],
    auth: { jwtSecret: JWT_SECRET, verifiers: {}, secureCookies: false },
    jobs: queue,
  })
  apps.push(app)
  return app
}

/** 사용자를 만들고 그 사용자의 액세스 토큰을 돌려준다. */
async function newUser(): Promise<{ id: string; token: string }> {
  const [user] = await db.drizzle
    .insert(schema.users)
    .values({ email: `contents-${randomUUID()}@example.com` })
    .returning()
  createdUserIds.push(user!.id)
  return { id: user!.id, token: await signAccessToken(JWT_SECRET, user!.id, new Date()) }
}

const save = (app: FastifyInstance, token: string | null, payload: unknown) =>
  app.inject({
    method: 'POST',
    url: '/contents',
    payload: payload as object,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })

const list = (app: FastifyInstance, token: string | null, query = '') =>
  app.inject({
    method: 'GET',
    url: `/contents${query}`,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })

const getOne = (app: FastifyInstance, token: string | null, id: string) =>
  app.inject({
    method: 'GET',
    url: `/contents/${id}`,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })

/** 성공해야 하는 저장. 본문을 계약으로 파싱해 돌려준다. */
async function saveOk(app: FastifyInstance, token: string, url: string) {
  const response = await save(app, token, { url, source: 'web' })
  expect([200, 201]).toContain(response.statusCode)
  return createContentResponseSchema.parse(response.json())
}

async function listOk(app: FastifyInstance, token: string, query = '') {
  const response = await list(app, token, query)
  expect(response.statusCode).toBe(200)
  return listContentsResponseSchema.parse(response.json())
}

const errorCode = (response: { json(): unknown }): string =>
  (response.json() as { error: { code: string } }).error.code

async function contentCount(userId: string): Promise<number> {
  const rows = await db.drizzle
    .select({ id: schema.contents.id })
    .from(schema.contents)
    .where(eq(schema.contents.userId, userId))
  return rows.length
}

/** 그 콘텐츠의 저장된 본문. 없으면 null. */
async function bodyOf(contentId: string): Promise<string | null> {
  const [row] = await db.drizzle
    .select({ text: schema.contentBodies.text })
    .from(schema.contentBodies)
    .where(eq(schema.contentBodies.contentId, contentId))
  return row?.text ?? null
}

/** 그 콘텐츠의 본문이 어디서 왔다고 적혀 있는가. 본문이 없으면 null. */
async function bodyOriginOf(contentId: string): Promise<string | null> {
  const [row] = await db.drizzle
    .select({ origin: schema.contentBodies.origin })
    .from(schema.contentBodies)
    .where(eq(schema.contentBodies.contentId, contentId))
  return row?.origin ?? null
}

/** 그 사용자의 콘텐츠에 딸린 본문 행의 수. */
async function bodyCount(userId: string): Promise<number> {
  const rows = await db.drizzle
    .select({ id: schema.contentBodies.contentId })
    .from(schema.contentBodies)
    .innerJoin(schema.contents, eq(schema.contents.id, schema.contentBodies.contentId))
    .where(eq(schema.contents.userId, userId))
  return rows.length
}

/** 이 테스트의 큐에 들어 있는, 그 콘텐츠를 가리키는 잡들. */
async function queuedJobsFor(contentId: string): Promise<Array<{ state: string }>> {
  const result = await db.drizzle.execute(
    sql`select state from pgboss.job where name = ${jobs.queue} and data->>'contentId' = ${contentId}`,
  )
  return result.rows as Array<{ state: string }>
}

/** 저장일을 직접 정해 콘텐츠를 넣는다. 순서와 페이지 경계를 고정하려고 쓴다. */
async function insertContent(
  userId: string,
  path: string,
  values: Partial<typeof schema.contents.$inferInsert> = {},
): Promise<string> {
  const [row] = await db.drizzle
    .insert(schema.contents)
    .values({
      userId,
      url: `https://example.com/${path}`,
      normalizedUrl: `https://example.com/${path}`,
      domain: 'example.com',
      source: 'web',
      resurfacingIncluded: true,
      // 휴지통의 행은 삭제 시각이 있어야 한다 (DB 제약).
      ...(values.archiveState === 'trashed' ? { trashedAt: new Date() } : {}),
      ...values,
    })
    .returning()
  return row!.id
}

type ContentAction = 'trash' | 'restore' | 'link-check'

const act = (app: FastifyInstance, token: string | null, id: string, action: ContentAction) =>
  app.inject({
    method: 'POST',
    url: `/contents/${id}/${action}`,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })

/** 성공해야 하는 동작. 본문을 계약으로 파싱해 돌려준다. */
async function actOk(
  app: FastifyInstance,
  token: string,
  id: string,
  action: ContentAction,
): Promise<Content> {
  const response = await act(app, token, id, action)
  expect(response.statusCode).toBe(200)
  return contentSchema.parse(response.json())
}

async function rowOf(id: string) {
  const [row] = await db.drizzle.select().from(schema.contents).where(eq(schema.contents.id, id))
  return row!
}

const idsOf = (body: { items: Content[] }): string[] => body.items.map((item) => item.id)

/** 조건을 유지한 채 끝까지 넘겨 받은 ID들과 페이지 수. */
async function listAll(
  app: FastifyInstance,
  token: string,
  query: string,
): Promise<{ ids: string[]; pages: number }> {
  const ids: string[] = []
  let cursor: string | null = null
  let pages = 0
  do {
    const next: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
    const body = await listOk(app, token, `${query}${next}`)
    ids.push(...idsOf(body))
    cursor = body.nextCursor
    pages += 1
  } while (cursor !== null && pages < 10)
  return { ids, pages }
}

describe('POST /contents', () => {
  it('유효한 URL을 저장하면 콘텐츠가 생기고 201 created로 응답한다', async () => {
    const app = newApp()
    const user = await newUser()

    const response = await save(app, user.token, {
      url: 'https://www.Example.com/article?id=7',
      source: 'web',
    })

    expect(response.statusCode).toBe(201)
    const body = createContentResponseSchema.parse(response.json())
    expect(body.status).toBe('created')
    expect(body.content).toMatchObject({
      url: 'https://www.Example.com/article?id=7',
      domain: 'example.com',
      title: null,
      description: null,
      imageUrl: null,
      source: 'web',
      archiveState: 'saved',
      linkState: 'ok',
      extractionLevel: 'metadata_only',
      resurfacingIncluded: true,
    })
    expect(await contentCount(user.id)).toBe(1)
  })

  it('처리 완료를 기다리지 않는다 — 응답한 콘텐츠의 처리 상태가 pending이다', async () => {
    // 이 큐를 소비하는 워커가 없다. 그런데도 응답이 온다는 것이 기다리지 않는다는 뜻이다.
    const app = newApp()
    const user = await newUser()

    const { content } = await saveOk(app, user.token, 'https://example.com/pending')

    expect(content.metadataStatus).toBe('pending')
    expect(content.summaryStatus).toBe('pending')
  })

  it('저장하면 처리 잡이 큐에 들어간다', async () => {
    const app = newApp()
    const user = await newUser()

    const { content } = await saveOk(app, user.token, 'https://example.com/queued')

    expect(await queuedJobsFor(content.id)).toEqual([{ state: 'created' }])
  })

  it('잡에 재시도 정책을 실어 보낸다', async () => {
    const app = newApp()
    const user = await newUser()

    const { content } = await saveOk(app, user.token, 'https://example.com/retry-policy')

    const result = await db.drizzle.execute(
      sql`select retry_limit, retry_delay, retry_backoff from pgboss.job
          where name = ${jobs.queue} and data->>'contentId' = ${content.id}`,
    )
    expect(result.rows).toEqual([{ retry_limit: 3, retry_delay: 30, retry_backoff: true }])
  })

  it('트래킹 파라미터만 다른 두 번째 저장은 중복으로 응답하고 콘텐츠가 늘지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const first = await saveOk(app, user.token, 'https://example.com/post?id=1')

    const response = await save(app, user.token, {
      url: 'https://example.com/post?utm_source=newsletter&id=1&fbclid=abc#top',
      source: 'extension',
    })

    expect(response.statusCode).toBe(200)
    const body = createContentResponseSchema.parse(response.json())
    expect(body.status).toBe('duplicate')
    // 기존 콘텐츠를 준다. 두 번째 요청의 URL과 출처로 덮어쓰지 않는다. 저장일만 바뀐다.
    expect(body.content).toEqual({ ...first.content, savedAt: body.content.savedAt })
    expect(await contentCount(user.id)).toBe(1)
  })

  it('중복 저장은 잡을 더 넣지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const { content } = await saveOk(app, user.token, 'https://example.com/once')

    await saveOk(app, user.token, 'https://example.com/once?utm_medium=x')

    expect(await queuedJobsFor(content.id)).toHaveLength(1)
  })

  it('같은 URL이 동시에 여러 번 와도 하나만 생기고 나머지는 중복이다', async () => {
    const app = newApp()
    const user = await newUser()

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        save(app, user.token, { url: 'https://example.com/race', source: 'web' }),
      ),
    )

    expect(responses.map((response) => response.statusCode).sort()).toEqual([
      200, 200, 200, 200, 201,
    ])
    const ids = new Set(
      responses.map((response) => createContentResponseSchema.parse(response.json()).content.id),
    )
    expect(ids.size).toBe(1)
    expect(await queuedJobsFor([...ids][0]!)).toHaveLength(1)
  })

  it('다른 사용자는 같은 URL을 따로 저장할 수 있다', async () => {
    const app = newApp()
    const alice = await newUser()
    const bob = await newUser()

    const first = await saveOk(app, alice.token, 'https://example.com/shared')
    const second = await saveOk(app, bob.token, 'https://example.com/shared')

    expect(second.status).toBe('created')
    expect(second.content.id).not.toBe(first.content.id)
  })

  it.each([
    'javascript:alert(1)',
    'ftp://example.com/file',
    'file:///etc/passwd',
    'example.com/no-scheme',
    'not a url',
    '   ',
  ])('http(s)가 아닌 입력 "%s" 은 400 VALIDATION_FAILED이고 저장되지 않는다', async (url) => {
    const app = newApp()
    const user = await newUser()

    const response = await save(app, user.token, { url, source: 'web' })

    expect(response.statusCode).toBe(400)
    expect(errorCode(response)).toBe('VALIDATION_FAILED')
    expect(await contentCount(user.id)).toBe(0)
  })

  it.each([
    {},
    { url: 'https://example.com' },
    { url: '', source: 'web' },
    { url: 'https://example.com', source: 'import' },
    { url: 'https://example.com', source: 'fax' },
    { url: `https://example.com/${'a'.repeat(2048)}`, source: 'web' },
  ])('계약에 맞지 않는 요청 %j 은 400 VALIDATION_FAILED다', async (payload) => {
    const app = newApp()
    const user = await newUser()

    const response = await save(app, user.token, payload)

    expect(response.statusCode).toBe(400)
    expect(errorCode(response)).toBe('VALIDATION_FAILED')
  })

  it('인증 없는 요청은 401 UNAUTHORIZED다', async () => {
    const app = newApp()

    const response = await save(app, null, { url: 'https://example.com', source: 'web' })

    expect(response.statusCode).toBe(401)
    expect(errorCode(response)).toBe('UNAUTHORIZED')
  })

  it('큐에 넣지 못하면 콘텐츠도 남지 않는다', async () => {
    // 행만 남으면 그 콘텐츠는 영원히 "처리 중"이고, 다시 저장해도 중복이라 고칠 길이 없다.
    const app = newApp({
      enqueueContentProcess: () => Promise.reject(new Error('queue down')),
      enqueueImportProcess: () => Promise.resolve(),
    })
    const user = await newUser()

    const response = await save(app, user.token, { url: 'https://example.com/x', source: 'web' })

    expect(response.statusCode).toBe(500)
    expect(errorCode(response)).toBe('INTERNAL')
    expect(await contentCount(user.id)).toBe(0)
  })

  describe('본문을 함께 받는 저장 (CAP-2)', () => {
    const BODY = '저장하는 순간과 필요한 순간이 다르다. 그래서 다시 보여 주는 장치가 필요하다.'

    it('본문과 함께 저장하면 추출 수준이 full이고 DB에 본문이 남는다', async () => {
      const app = newApp()
      const user = await newUser()

      const response = await save(app, user.token, {
        url: 'https://example.com/with-body',
        source: 'extension',
        body: BODY,
      })

      expect(response.statusCode).toBe(201)
      const { status, content } = createContentResponseSchema.parse(response.json())
      expect(status).toBe('created')
      expect(content.extractionLevel).toBe('full')
      expect(await bodyOf(content.id)).toBe(BODY)
      // 저장한 쪽이 보낸 본문이다 — 사용자 간 재사용의 대상이 아니다 (summary.md §5).
      expect(await bodyOriginOf(content.id)).toBe('client')
    })

    it('이미 저장한 주소에 본문이 와도, 공유 텍스트가 와도 저장한 쪽이 보낸 글로 적힌다', async () => {
      const app = newApp()
      const user = await newUser()

      const first = await save(app, user.token, {
        url: 'https://example.com/origin-upgrade',
        source: 'mobile',
        sharedText: '앱이 넘긴 글',
      })
      const { content } = createContentResponseSchema.parse(first.json())
      expect(await bodyOriginOf(content.id)).toBe('client')

      await save(app, user.token, {
        url: 'https://example.com/origin-upgrade',
        source: 'extension',
        body: BODY,
      })

      expect(await bodyOf(content.id)).toBe(BODY)
      expect(await bodyOriginOf(content.id)).toBe('client')
    })

    it('함께 보낸 제목·설명·대표 이미지가 응답과 목록에 나타난다', async () => {
      const app = newApp()
      const user = await newUser()
      const sent = {
        title: '다시 만나는 글',
        description: '페이지가 밝힌 설명',
        imageUrl: 'https://example.com/cover.png',
      }

      const response = await save(app, user.token, {
        url: 'https://example.com/with-meta',
        source: 'extension',
        ...sent,
      })

      expect(createContentResponseSchema.parse(response.json()).content).toMatchObject(sent)
      expect((await listOk(app, user.token)).items[0]).toMatchObject(sent)
    })

    it('본문 없이 제목만 보내면 추출 수준은 metadata_only이고 본문 행이 없다', async () => {
      const app = newApp()
      const user = await newUser()

      const response = await save(app, user.token, {
        url: 'https://example.com/title-only',
        source: 'extension',
        title: '제목만',
      })

      const { content } = createContentResponseSchema.parse(response.json())
      expect(content.title).toBe('제목만')
      expect(content.extractionLevel).toBe('metadata_only')
      expect(await bodyOf(content.id)).toBeNull()
    })

    it('공백뿐인 본문·제목·설명은 없는 것으로 본다', async () => {
      const app = newApp()
      const user = await newUser()

      const response = await save(app, user.token, {
        url: 'https://example.com/blank',
        source: 'extension',
        title: '  ',
        description: '\n\t',
        body: ' \n\t ',
      })

      expect(response.statusCode).toBe(201)
      const { content } = createContentResponseSchema.parse(response.json())
      expect(content).toMatchObject({
        title: null,
        description: null,
        extractionLevel: 'metadata_only',
      })
      expect(await bodyOf(content.id)).toBeNull()
    })

    it('앞뒤 공백을 떼고 저장한다', async () => {
      const app = newApp()
      const user = await newUser()

      const response = await save(app, user.token, {
        url: 'https://example.com/trim',
        source: 'extension',
        title: '  제목  ',
        body: `\n\n${BODY}\n`,
      })

      const { content } = createContentResponseSchema.parse(response.json())
      expect(content.title).toBe('제목')
      expect(await bodyOf(content.id)).toBe(BODY)
    })

    it('본문이 있어도 처리 잡을 넣고 처리 상태는 pending으로 시작한다', async () => {
      // 본문이 있는 콘텐츠를 가져올지 말지는 워커가 정한다 (#19).
      const app = newApp()
      const user = await newUser()

      const response = await save(app, user.token, {
        url: 'https://example.com/body-job',
        source: 'extension',
        body: BODY,
      })

      const { content } = createContentResponseSchema.parse(response.json())
      expect(content.metadataStatus).toBe('pending')
      expect(await queuedJobsFor(content.id)).toEqual([{ state: 'created' }])
    })

    it('본문은 응답에 실리지 않는다', async () => {
      const app = newApp()
      const user = await newUser()

      const response = await save(app, user.token, {
        url: 'https://example.com/body-hidden',
        source: 'extension',
        body: BODY,
      })

      expect(response.statusCode).toBe(201)
      expect(response.body).not.toContain(BODY)
      expect((await list(app, user.token)).body).not.toContain(BODY)
    })

    it('상한 길이의 본문은 JSON으로 부풀어 1MB를 넘어도 받는다', async () => {
      // 제어 문자는 JSON에서 6바이트(\u0001)가 된다. 기본 요청 크기 제한(1MB)에 걸리면
      // 상한 안의 본문이 계약과 무관한 이유로 거부된다.
      const app = newApp()
      const user = await newUser()
      const body = `가${'\u0001'.repeat(CONTENT_SAVE_LIMITS.body - 2)}나`

      const response = await save(app, user.token, {
        url: 'https://example.com/inflated',
        source: 'extension',
        body,
      })

      expect(response.statusCode).toBe(201)
      const { content } = createContentResponseSchema.parse(response.json())
      expect((await bodyOf(content.id))?.length).toBe(CONTENT_SAVE_LIMITS.body)
    })

    it.each([
      ['body', '가'.repeat(CONTENT_SAVE_LIMITS.body + 1)],
      ['title', '가'.repeat(CONTENT_SAVE_LIMITS.title + 1)],
      ['description', '가'.repeat(CONTENT_SAVE_LIMITS.description + 1)],
      ['imageUrl', `https://example.com/${'a'.repeat(CONTENT_SAVE_LIMITS.imageUrl)}`],
      ['imageUrl', '/cover.png'],
      ['imageUrl', 'data:image/png;base64,AAAA'],
      ['body', 123],
      ['title', null],
    ])(
      '%s 가 상한을 넘거나 모양이 틀리면 400 VALIDATION_FAILED이고 저장되지 않는다',
      async (field, value) => {
        const app = newApp()
        const user = await newUser()

        const response = await save(app, user.token, {
          url: 'https://example.com/rejected',
          source: 'extension',
          [field]: value,
        })

        expect(response.statusCode).toBe(400)
        expect(errorCode(response)).toBe('VALIDATION_FAILED')
        expect(await contentCount(user.id)).toBe(0)
      },
    )

    it('큐에 넣지 못하면 본문도 남지 않는다', async () => {
      const app = newApp({
        enqueueContentProcess: () => Promise.reject(new Error('queue down')),
        enqueueImportProcess: () => Promise.resolve(),
      })
      const user = await newUser()

      const response = await save(app, user.token, {
        url: 'https://example.com/body-rollback',
        source: 'extension',
        body: BODY,
      })

      expect(response.statusCode).toBe(500)
      expect(await contentCount(user.id)).toBe(0)
      expect(await bodyCount(user.id)).toBe(0)
    })
  })

  describe('다시 저장 (CAP-6, capture.md §5)', () => {
    const OLD = new Date(Date.UTC(2026, 8, 1, 9))
    const resave = (app: FastifyInstance, token: string, path: string, extra: object = {}) =>
      save(app, token, { url: `https://example.com/${path}`, source: 'web', ...extra })

    it('이미 저장한 URL을 다시 저장하면 저장일이 지금이 되어 목록 맨 위에 오고, 처음 저장한 날은 남는다', async () => {
      const app = newApp()
      const user = await newUser()
      const id = await insertContent(user.id, 'again', { savedAt: OLD, firstSavedAt: OLD })
      const newer = await insertContent(user.id, 'newer', {
        savedAt: new Date(Date.UTC(2026, 9, 1)),
      })
      expect(idsOf(await listOk(app, user.token))).toEqual([newer, id])
      const started = Date.now()

      const response = await resave(app, user.token, 'again')

      expect(response.statusCode).toBe(200)
      const body = createContentResponseSchema.parse(response.json())
      expect(body.status).toBe('duplicate')
      expect(body.content.id).toBe(id)
      expect(await contentCount(user.id)).toBe(2)
      const row = await rowOf(id)
      // DB 시계로 찍는다. 테스트를 돌리는 쪽 시계와 조금 어긋날 수 있다.
      expect(Math.abs(row.savedAt.getTime() - started)).toBeLessThan(60_000)
      expect(new Date(body.content.savedAt)).toEqual(row.savedAt)
      expect(row.firstSavedAt).toEqual(OLD)
      expect(idsOf(await listOk(app, user.token))).toEqual([id, newer])
    })

    it('새로 저장한 콘텐츠는 처음 저장한 날과 저장일이 같다', async () => {
      const app = newApp()
      const user = await newUser()

      const { content } = await saveOk(app, user.token, 'https://example.com/first-time')

      const row = await rowOf(content.id)
      expect(row.firstSavedAt).toEqual(row.savedAt)
    })

    it('응답에 처음 저장한 날을 싣지 않는다', async () => {
      const app = newApp()
      const user = await newUser()
      await insertContent(user.id, 'no-first')

      const raw = JSON.parse((await resave(app, user.token, 'no-first')).body) as {
        content: Record<string, unknown>
      }

      expect(raw.content).not.toHaveProperty('firstSavedAt')
    })

    it('휴지통에 있는 URL을 다시 저장하면 보관함으로 되살리고 restored로 응답한다', async () => {
      const app = newApp()
      const user = await newUser()
      const id = await insertContent(user.id, 'revive', {
        archiveState: 'trashed',
        savedAt: OLD,
        firstSavedAt: OLD,
        title: '되살릴 글',
        linkState: 'dead',
        extractionLevel: 'full',
        summaryStatus: 'done',
        metadataStatus: 'done',
        resurfacingIncluded: false,
      })
      const started = Date.now()

      const response = await resave(app, user.token, 'revive?utm_source=x', { title: '다른 제목' })

      expect(response.statusCode).toBe(200)
      const body = createContentResponseSchema.parse(response.json())
      expect(body.status).toBe('restored')
      expect(body.content).toMatchObject({ id, archiveState: 'saved', title: '되살릴 글' })
      expect(await contentCount(user.id)).toBe(1)
      const row = await rowOf(id)
      // 보관 상태와 저장일만 바뀐다. 요약을 비롯한 다른 축은 그대로다.
      expect(row).toMatchObject({
        archiveState: 'saved',
        trashedAt: null,
        firstSavedAt: OLD,
        linkState: 'dead',
        extractionLevel: 'full',
        summaryStatus: 'done',
        metadataStatus: 'done',
        resurfacingIncluded: false,
      })
      expect(Math.abs(row.savedAt.getTime() - started)).toBeLessThan(60_000)
      expect(idsOf(await listOk(app, user.token))).toEqual([id])
      expect((await listOk(app, user.token, '?archiveState=trashed')).items).toEqual([])
      expect((await getOne(app, user.token, id)).statusCode).toBe(200)
    })

    it('되살린 뒤 한 번 더 저장하면 duplicate다', async () => {
      const app = newApp()
      const user = await newUser()
      await insertContent(user.id, 'revive-twice', { archiveState: 'trashed' })
      await resave(app, user.token, 'revive-twice')

      const body = createContentResponseSchema.parse(
        (await resave(app, user.token, 'revive-twice')).json(),
      )

      expect(body.status).toBe('duplicate')
    })

    it('휴지통의 URL을 본문과 함께 다시 저장하면 되살리면서 본문도 받는다', async () => {
      const app = newApp()
      const user = await newUser()
      const id = await insertContent(user.id, 'revive-body', { archiveState: 'trashed' })

      const response = await resave(app, user.token, 'revive-body', { body: '함께 온 본문' })

      const body = createContentResponseSchema.parse(response.json())
      expect(body.status).toBe('restored')
      expect(body.content).toMatchObject({ id, archiveState: 'saved', extractionLevel: 'full' })
      expect(await bodyOf(id)).toBe('함께 온 본문')
    })

    it('되살리거나 다시 저장해도 잡을 더 넣지 않는다', async () => {
      const app = newApp()
      const user = await newUser()
      const id = await insertContent(user.id, 'revive-nojob', { archiveState: 'trashed' })

      await resave(app, user.token, 'revive-nojob')
      await resave(app, user.token, 'revive-nojob')

      expect(await queuedJobsFor(id)).toHaveLength(0)
    })

    it('다른 사용자가 휴지통에 둔 같은 URL은 건드리지 않고 내 것을 새로 만든다', async () => {
      const app = newApp()
      const alice = await newUser()
      const bob = await newUser()
      const aliceId = await insertContent(alice.id, 'shared-url', { archiveState: 'trashed' })
      const before = await rowOf(aliceId)

      const response = await resave(app, bob.token, 'shared-url')

      expect(response.statusCode).toBe(201)
      expect(createContentResponseSchema.parse(response.json()).status).toBe('created')
      expect(await rowOf(aliceId)).toEqual(before)
    })
  })

  describe('공유 텍스트를 함께 받는 저장 — 추출 수준 "일부" (CAP-3, CAP-4)', () => {
    const SHARED = '앱에서 공유로 넘어온 글의 일부다.'
    const BODY = '페이지에서 직접 읽은 본문 전체다.'
    const share = (app: FastifyInstance, token: string, path: string, extra: object) =>
      save(app, token, { url: `https://example.com/${path}`, source: 'mobile', ...extra })
    const levelOf = async (id: string) => (await rowOf(id))?.extractionLevel

    it('공유 텍스트와 함께 저장하면 추출 수준이 partial이고 텍스트가 저장된다', async () => {
      const app = newApp()
      const user = await newUser()

      const response = await share(app, user.token, 'shared', { sharedText: SHARED })

      expect(response.statusCode).toBe(201)
      const { status, content } = createContentResponseSchema.parse(response.json())
      expect(status).toBe('created')
      expect(content.extractionLevel).toBe('partial')
      expect(await bodyOf(content.id)).toBe(SHARED)
      // 제목·이미지를 채우려면 처리 잡이 필요하다.
      expect(await queuedJobsFor(content.id)).toHaveLength(1)
      expect(JSON.stringify(response.json())).not.toContain(SHARED)
    })

    it('본문이 함께 오면 full이고 본문이 저장된다', async () => {
      const app = newApp()
      const user = await newUser()

      const response = await share(app, user.token, 'both', { sharedText: SHARED, body: BODY })

      const { content } = createContentResponseSchema.parse(response.json())
      expect(content.extractionLevel).toBe('full')
      expect(await bodyOf(content.id)).toBe(BODY)
    })

    it('공백뿐인 공유 텍스트는 없는 것으로 본다', async () => {
      const app = newApp()
      const user = await newUser()

      const response = await share(app, user.token, 'blank-shared', { sharedText: '  \n ' })

      const { content } = createContentResponseSchema.parse(response.json())
      expect(content.extractionLevel).toBe('metadata_only')
      expect(await bodyOf(content.id)).toBeNull()
    })

    it('상한을 넘는 공유 텍스트는 400이다', async () => {
      const app = newApp()
      const user = await newUser()

      const response = await share(app, user.token, 'too-long', {
        sharedText: 'a'.repeat(CONTENT_SAVE_LIMITS.sharedText + 1),
      })

      expect(response.statusCode).toBe(400)
    })

    describe('이미 저장한 URL을 다시 저장 (capture.md §5 중복 규칙)', () => {
      it('기존이 metadata_only이면 공유 텍스트를 받아 partial로 올린다 — 응답은 duplicate다', async () => {
        const app = newApp()
        const user = await newUser()
        const first = await saveOk(app, user.token, 'https://example.com/up-partial')

        const response = await share(app, user.token, 'up-partial', { sharedText: SHARED })

        expect(response.statusCode).toBe(200)
        const { status, content } = createContentResponseSchema.parse(response.json())
        expect(status).toBe('duplicate')
        expect(content.id).toBe(first.content.id)
        expect(content.extractionLevel).toBe('partial')
        expect(await bodyOf(content.id)).toBe(SHARED)
        expect(await contentCount(user.id)).toBe(1)
        // 처음 저장의 잡과, 글이 생겨 다시 넣은 잡.
        expect(await queuedJobsFor(content.id)).toHaveLength(2)
      })

      it('기존이 partial이면 공유 텍스트로는 아무것도 바꾸지 않는다', async () => {
        const app = newApp()
        const user = await newUser()
        const first = createContentResponseSchema.parse(
          (await share(app, user.token, 'keep-partial', { sharedText: SHARED })).json(),
        )

        await share(app, user.token, 'keep-partial', { sharedText: '다른 글', title: '새 제목' })

        expect(await levelOf(first.content.id)).toBe('partial')
        expect(await bodyOf(first.content.id)).toBe(SHARED)
        expect((await rowOf(first.content.id))?.title).toBeNull()
      })

      it('기존이 partial인데 본문이 오면 본문으로 바꾸고 full로 올린다', async () => {
        const app = newApp()
        const user = await newUser()
        const first = createContentResponseSchema.parse(
          (await share(app, user.token, 'partial-to-full', { sharedText: SHARED })).json(),
        )

        const response = await share(app, user.token, 'partial-to-full', { body: BODY })

        const { status, content } = createContentResponseSchema.parse(response.json())
        expect(status).toBe('duplicate')
        expect(content.id).toBe(first.content.id)
        expect(content.extractionLevel).toBe('full')
        expect(await bodyOf(content.id)).toBe(BODY)
      })

      it('기존이 full이면 공유 텍스트로 낮추지 않는다', async () => {
        const app = newApp()
        const user = await newUser()
        const first = createContentResponseSchema.parse(
          (await share(app, user.token, 'keep-full', { body: BODY })).json(),
        )

        await share(app, user.token, 'keep-full', { sharedText: SHARED })

        expect(await levelOf(first.content.id)).toBe('full')
        expect(await bodyOf(first.content.id)).toBe(BODY)
      })

      it('휴지통의 URL을 공유 텍스트와 함께 다시 저장하면 되살리면서 텍스트도 받는다', async () => {
        const app = newApp()
        const user = await newUser()
        const first = await saveOk(app, user.token, 'https://example.com/trashed-share')
        await app.inject({
          method: 'POST',
          url: `/contents/${first.content.id}/trash`,
          headers: { authorization: `Bearer ${user.token}` },
        })

        const response = await share(app, user.token, 'trashed-share', { sharedText: SHARED })

        const { status, content } = createContentResponseSchema.parse(response.json())
        expect(status).toBe('restored')
        expect(content.extractionLevel).toBe('partial')
        expect(await bodyOf(content.id)).toBe(SHARED)
      })
    })
  })

  describe('이미 저장한 URL을 본문과 함께 다시 저장', () => {
    const BODY = '확장이 페이지에서 직접 읽은 본문이다.'
    const again = (app: FastifyInstance, token: string, path: string, extra: object) =>
      save(app, token, { url: `https://example.com/${path}`, source: 'extension', ...extra })

    it('기존이 metadata_only이면 본문을 넣고 full로 올린다 — 응답은 duplicate다', async () => {
      const app = newApp()
      const user = await newUser()
      const first = await saveOk(app, user.token, 'https://example.com/upgrade')

      const response = await again(app, user.token, 'upgrade?utm_source=x', { body: BODY })

      expect(response.statusCode).toBe(200)
      const { status, content } = createContentResponseSchema.parse(response.json())
      expect(status).toBe('duplicate')
      expect(content).toEqual({
        ...first.content,
        extractionLevel: 'full',
        savedAt: content.savedAt,
      })
      expect(await bodyOf(content.id)).toBe(BODY)
      expect(await contentCount(user.id)).toBe(1)
      // 처음 저장의 잡과, 본문이 생겨 다시 넣은 잡.
      expect(await queuedJobsFor(content.id)).toHaveLength(2)
    })

    it('본문을 넣을 때 비어 있는 제목·설명·이미지만 채운다', async () => {
      const app = newApp()
      const user = await newUser()
      const id = await insertContent(user.id, 'fill-empty', { title: '원래 제목' })

      const response = await again(app, user.token, 'fill-empty', {
        body: BODY,
        title: '새 제목',
        description: '새 설명',
        imageUrl: 'https://example.com/new.png',
      })

      const { content } = createContentResponseSchema.parse(response.json())
      expect(content).toMatchObject({
        id,
        title: '원래 제목',
        description: '새 설명',
        imageUrl: 'https://example.com/new.png',
        extractionLevel: 'full',
      })
    })

    it('본문이 이미 있으면 아무것도 바꾸지 않는다', async () => {
      const app = newApp()
      const user = await newUser()
      const first = createContentResponseSchema.parse(
        (await again(app, user.token, 'keep', { body: '먼저 저장한 본문' })).json(),
      )

      const response = await again(app, user.token, 'keep', {
        body: BODY,
        title: '나중 제목',
        description: '나중 설명',
        imageUrl: 'https://example.com/later.png',
      })

      const { status, content } = createContentResponseSchema.parse(response.json())
      expect(status).toBe('duplicate')
      expect(content).toEqual({ ...first.content, savedAt: content.savedAt })
      expect(await bodyOf(content.id)).toBe('먼저 저장한 본문')
    })

    it.each([
      ['본문 없이 제목만', { title: '나중 제목' }],
      ['공백뿐인 본문', { body: ' \n ', title: '나중 제목' }],
    ])('%s 다시 저장하면 저장일 말고는 아무것도 바꾸지 않는다', async (_name, extra) => {
      const app = newApp()
      const user = await newUser()
      const first = await saveOk(app, user.token, 'https://example.com/untouched')

      const response = await again(app, user.token, 'untouched', extra)

      const { content } = createContentResponseSchema.parse(response.json())
      expect(content).toEqual({ ...first.content, savedAt: content.savedAt })
      expect(await bodyOf(content.id)).toBeNull()
    })

    it('본문이 없어 no_content였던 요약 상태는 본문이 생기면 pending으로 돌아간다', async () => {
      // no_content는 "본문 없음"이다. 본문이 생겼는데 그대로면 두 축이 서로 어긋난다.
      const app = newApp()
      const user = await newUser()
      await insertContent(user.id, 'no-content', {
        metadataStatus: 'done',
        summaryStatus: 'no_content',
      })

      const response = await again(app, user.token, 'no-content', { body: BODY })

      const { content } = createContentResponseSchema.parse(response.json())
      expect(content).toMatchObject({
        extractionLevel: 'full',
        summaryStatus: 'pending',
        metadataStatus: 'done',
      })
      // 잡이 없으면 "생성 중"인 채로 요약이 만들어지지 않는다 (Issue #185).
      expect(await queuedJobsFor(content.id)).toEqual([{ state: 'created' }])
    })

    it('잡을 넣지 못하면 본문도 받지 않고 요약 상태도 그대로다', async () => {
      const user = await newUser()
      const id = await insertContent(user.id, 'upgrade-rollback', {
        metadataStatus: 'done',
        summaryStatus: 'no_content',
      })
      const app = newApp({
        enqueueContentProcess: () => Promise.reject(new Error('queue down')),
        enqueueImportProcess: () => Promise.resolve(),
      })

      const response = await again(app, user.token, 'upgrade-rollback', { body: BODY })

      expect(response.statusCode).toBe(500)
      expect(await rowOf(id)).toMatchObject({
        extractionLevel: 'metadata_only',
        summaryStatus: 'no_content',
      })
      expect(await bodyOf(id)).toBeNull()
    })

    it('본문이 생기면 임베딩 상태가 대기로 돌아가고, 본문을 받지 않으면 그대로다', async () => {
      // 제목만으로 만든 임베딩은 본문이 생기면 다시 만들어야 한다. 워커의 ai-backlog 잡이 보낸다.
      const app = newApp()
      const user = await newUser()
      const upgraded = await insertContent(user.id, 'embed-upgraded', {
        metadataStatus: 'done',
        embeddingStatus: 'done',
      })
      const kept = await insertContent(user.id, 'embed-kept', {
        metadataStatus: 'done',
        extractionLevel: 'full',
        embeddingStatus: 'done',
      })
      const embeddingStatusOf = async (id: string) => {
        const [row] = await db.drizzle
          .select({ embeddingStatus: schema.contents.embeddingStatus })
          .from(schema.contents)
          .where(eq(schema.contents.id, id))
        return row!.embeddingStatus
      }

      await again(app, user.token, 'embed-upgraded', { body: BODY })
      await again(app, user.token, 'embed-kept', { body: BODY })

      expect(await embeddingStatusOf(upgraded)).toBe('waiting')
      expect(await embeddingStatusOf(kept)).toBe('done')
    })

    it('다른 사용자의 같은 URL 콘텐츠는 건드리지 않는다', async () => {
      const app = newApp()
      const alice = await newUser()
      const bob = await newUser()
      const alices = await saveOk(app, alice.token, 'https://example.com/both')
      await saveOk(app, bob.token, 'https://example.com/both')

      await again(app, bob.token, 'both', { body: BODY })

      expect(await bodyOf(alices.content.id)).toBeNull()
      const mine = contentSchema.parse((await getOne(app, alice.token, alices.content.id)).json())
      expect(mine).toEqual(alices.content)
    })
  })

  it('응답에 계약에 없는 필드가 없다', async () => {
    const app = newApp()
    const user = await newUser()

    const response = await save(app, user.token, { url: 'https://example.com/raw', source: 'web' })
    const raw = JSON.parse(response.body) as { content: Record<string, unknown> }

    expect(Object.keys(raw).sort()).toEqual(['content', 'status'])
    expect(Object.keys(raw.content).sort()).toEqual([
      'archiveState',
      'description',
      'domain',
      'extractionLevel',
      'id',
      'imageUrl',
      'linkState',
      'metadataStatus',
      'note',
      'resurfacingIncluded',
      'savedAt',
      'source',
      'summary',
      'summaryPoints',
      'summaryStatus',
      'title',
      'url',
    ])
    expect(response.body).not.toContain(user.id)
  })
})

describe('GET /contents', () => {
  it('요청한 사용자의 콘텐츠만 준다', async () => {
    const app = newApp()
    const alice = await newUser()
    const bob = await newUser()
    const mine = await saveOk(app, alice.token, 'https://example.com/alice')
    await saveOk(app, bob.token, 'https://example.com/bob')

    const body = await listOk(app, alice.token)

    expect(body.items.map((item) => item.id)).toEqual([mine.content.id])
    expect(body.nextCursor).toBeNull()
  })

  it('저장한 순서의 역순(최근순)으로 준다', async () => {
    const app = newApp()
    const user = await newUser()
    const first = await saveOk(app, user.token, 'https://example.com/1')
    const second = await saveOk(app, user.token, 'https://example.com/2')
    const third = await saveOk(app, user.token, 'https://example.com/3')

    const body = await listOk(app, user.token)

    expect(body.items.map((item) => item.id)).toEqual([
      third.content.id,
      second.content.id,
      first.content.id,
    ])
  })

  it('저장한 것이 없으면 빈 목록이다', async () => {
    const app = newApp()
    const user = await newUser()

    expect(await listOk(app, user.token)).toEqual({ items: [], nextCursor: null })
  })

  it('휴지통의 콘텐츠는 나오지 않고 보관함의 콘텐츠는 나온다', async () => {
    const app = newApp()
    const user = await newUser()
    const first = await insertContent(user.id, 'saved-1')
    const second = await insertContent(user.id, 'saved-2')
    await insertContent(user.id, 'trashed', { archiveState: 'trashed' })

    const body = await listOk(app, user.token)

    expect(body.items.map((item) => item.id).sort()).toEqual([first, second].sort())
  })

  it('limit만큼 주고 nextCursor로 이어서 빠짐없이, 겹치지 않게 받는다', async () => {
    const app = newApp()
    const user = await newUser()
    const expected: string[] = []
    for (let minute = 0; minute < 5; minute += 1) {
      const id = await insertContent(user.id, `page-${minute}`, {
        savedAt: new Date(Date.UTC(2026, 0, 1, 0, minute)),
      })
      expected.unshift(id)
    }

    const seen: Content[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const query: string = `?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
      const body = await listOk(app, user.token, query)
      expect(body.items.length).toBeLessThanOrEqual(2)
      seen.push(...body.items)
      cursor = body.nextCursor
      pages += 1
    } while (cursor !== null && pages < 10)

    expect(pages).toBe(3)
    expect(seen.map((item) => item.id)).toEqual(expected)
  })

  it('마지막 페이지가 limit과 딱 맞으면 nextCursor는 null이다', async () => {
    const app = newApp()
    const user = await newUser()
    await insertContent(user.id, 'a')
    await insertContent(user.id, 'b')

    const body = await listOk(app, user.token, '?limit=2')

    expect(body.items).toHaveLength(2)
    expect(body.nextCursor).toBeNull()
  })

  it('저장일이 같은 콘텐츠도 페이지 사이에서 빠지거나 겹치지 않는다', async () => {
    // 가져오기처럼 한 번에 넣으면 저장일이 같다. 저장일만으로 자르면 경계에서 사라진다.
    const app = newApp()
    const user = await newUser()
    const savedAt = new Date(Date.UTC(2026, 0, 2))
    const ids: string[] = []
    for (let n = 0; n < 5; n += 1) ids.push(await insertContent(user.id, `same-${n}`, { savedAt }))

    const seen: string[] = []
    let cursor: string | null = null
    do {
      const query: string = `?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
      const body = await listOk(app, user.token, query)
      seen.push(...body.items.map((item) => item.id))
      cursor = body.nextCursor
    } while (cursor !== null && seen.length < 20)

    expect([...seen].sort()).toEqual([...ids].sort())
    expect(new Set(seen).size).toBe(5)
  })

  it('같은 밀리초 안에서 마이크로초만 다른 콘텐츠도 빠지지 않는다', async () => {
    // DB의 now()는 마이크로초까지 찍는다. 커서가 밀리초로 잘리면 여기서 행을 잃는다.
    const app = newApp()
    const user = await newUser()
    const ids: string[] = []
    for (const micros of ['000100', '000200', '000300']) {
      const id = await insertContent(user.id, `micro-${micros}`)
      await db.drizzle.execute(
        sql`update contents set saved_at = ${`2026-01-03T00:00:00.${micros}Z`}::timestamptz where id = ${id}::uuid`,
      )
      ids.unshift(id)
    }

    const seen: string[] = []
    let cursor: string | null = null
    do {
      const query: string = `?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
      const body = await listOk(app, user.token, query)
      seen.push(...body.items.map((item) => item.id))
      cursor = body.nextCursor
    } while (cursor !== null && seen.length < 20)

    expect(seen).toEqual(ids)
  })

  it('다른 사용자의 커서로 그 사용자의 콘텐츠를 볼 수 없다', async () => {
    const app = newApp()
    const alice = await newUser()
    const bob = await newUser()
    for (let n = 0; n < 3; n += 1) await insertContent(alice.id, `a-${n}`)
    await insertContent(bob.id, 'b-0', { savedAt: new Date(Date.UTC(2020, 0, 1)) })
    const alicePage = await listOk(app, alice.token, '?limit=1')

    const body = await listOk(
      app,
      bob.token,
      `?cursor=${encodeURIComponent(alicePage.nextCursor!)}`,
    )

    expect(body.items.every((item) => item.url === 'https://example.com/b-0')).toBe(true)
  })

  it.each(['?limit=0', '?limit=101', '?limit=abc', '?cursor=', '?cursor=not-a-cursor'])(
    '잘못된 쿼리 "%s" 는 400 VALIDATION_FAILED다',
    async (query) => {
      const app = newApp()
      const user = await newUser()

      const response = await list(app, user.token, query)

      expect(response.statusCode).toBe(400)
      expect(errorCode(response)).toBe('VALIDATION_FAILED')
    },
  )

  it('커서에 SQL을 넣어도 400으로 거부한다', async () => {
    const app = newApp()
    const user = await newUser()
    const forged = Buffer.from(
      JSON.stringify([
        'recent',
        "2026-01-01T00:00:00.000000Z'); drop table contents; --",
        randomUUID(),
      ]),
    ).toString('base64url')

    const response = await list(app, user.token, `?cursor=${forged}`)

    expect(response.statusCode).toBe(400)
    expect(errorCode(response)).toBe('VALIDATION_FAILED')
  })

  it('인증 없는 요청은 401 UNAUTHORIZED다', async () => {
    const app = newApp()

    const response = await list(app, null)

    expect(response.statusCode).toBe(401)
    expect(errorCode(response)).toBe('UNAUTHORIZED')
  })

  it('응답에 계약에 없는 필드가 없다', async () => {
    const app = newApp()
    const user = await newUser()
    await saveOk(app, user.token, 'https://example.com/raw-list')

    const response = await list(app, user.token)
    const raw = JSON.parse(response.body) as { items: Array<Record<string, unknown>> }

    expect(Object.keys(raw).sort()).toEqual(['items', 'nextCursor'])
    expect(raw.items[0]).not.toHaveProperty('normalizedUrl')
    expect(raw.items[0]).not.toHaveProperty('userId')
    expect(response.body).not.toContain(user.id)
  })
})

describe('GET /contents/:id', () => {
  it('내 콘텐츠 하나를 준다', async () => {
    const app = newApp()
    const user = await newUser()
    const saved = await saveOk(app, user.token, 'https://example.com/one')

    const response = await getOne(app, user.token, saved.content.id)

    expect(response.statusCode).toBe(200)
    expect(contentSchema.parse(response.json())).toEqual(saved.content)
  })

  it('처리가 끝난 뒤에는 바뀐 제목과 처리 상태를 준다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'processed')
    await db.drizzle
      .update(schema.contents)
      .set({ title: '처리된 제목', metadataStatus: 'done' })
      .where(eq(schema.contents.id, id))

    const body = contentSchema.parse((await getOne(app, user.token, id)).json())

    expect(body.title).toBe('처리된 제목')
    expect(body.metadataStatus).toBe('done')
  })

  it('다른 사용자의 콘텐츠는 404 NOT_FOUND다', async () => {
    const app = newApp()
    const owner = await newUser()
    const other = await newUser()
    const id = await insertContent(owner.id, 'private')

    const response = await getOne(app, other.token, id)

    expect(response.statusCode).toBe(404)
    expect(errorCode(response)).toBe('NOT_FOUND')
  })

  it('없는 ID는 404 NOT_FOUND다', async () => {
    const app = newApp()
    const user = await newUser()

    const response = await getOne(app, user.token, randomUUID())

    expect(response.statusCode).toBe(404)
    expect(errorCode(response)).toBe('NOT_FOUND')
  })

  it('UUID 모양이 아닌 ID는 404 NOT_FOUND다', async () => {
    const app = newApp()
    const user = await newUser()

    const response = await getOne(app, user.token, 'not-a-uuid')

    expect(response.statusCode).toBe(404)
    expect(errorCode(response)).toBe('NOT_FOUND')
  })

  it('휴지통의 콘텐츠는 목록과 같게 404 NOT_FOUND다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'trashed-one', { archiveState: 'trashed' })

    const response = await getOne(app, user.token, id)

    expect(response.statusCode).toBe(404)
    expect(errorCode(response)).toBe('NOT_FOUND')
  })

  it('인증 없는 요청은 401 UNAUTHORIZED다', async () => {
    const app = newApp()

    const response = await getOne(app, null, randomUUID())

    expect(response.statusCode).toBe(401)
    expect(errorCode(response)).toBe('UNAUTHORIZED')
  })

  it('응답에 계약에 없는 필드가 없다', async () => {
    const app = newApp()
    const user = await newUser()
    const saved = await saveOk(app, user.token, 'https://example.com/raw-one')

    const response = await getOne(app, user.token, saved.content.id)
    const raw = JSON.parse(response.body) as Record<string, unknown>

    expect(raw).not.toHaveProperty('normalizedUrl')
    expect(raw).not.toHaveProperty('userId')
    expect(response.body).not.toContain(user.id)
  })
})

describe('GET /contents — 보관 상태와 정렬 (LIB-1)', () => {
  it('보관 상태를 지정하면 그 상태의 콘텐츠만 준다', async () => {
    const app = newApp()
    const user = await newUser()
    const saved = await insertContent(user.id, 'f-saved')
    const trashed = await insertContent(user.id, 'f-trashed', { archiveState: 'trashed' })

    expect(idsOf(await listOk(app, user.token, '?archiveState=saved'))).toEqual([saved])
    expect(idsOf(await listOk(app, user.token, '?archiveState=trashed'))).toEqual([trashed])
  })

  it('휴지통 목록에도 다른 사용자의 콘텐츠는 나오지 않는다', async () => {
    const app = newApp()
    const alice = await newUser()
    const bob = await newUser()
    await insertContent(alice.id, 'alice-trashed', { archiveState: 'trashed' })

    expect((await listOk(app, bob.token, '?archiveState=trashed')).items).toEqual([])
  })

  it('오래된 순으로 주고, 페이지 사이에서 빠지거나 겹치지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const expected: string[] = []
    for (let minute = 0; minute < 5; minute += 1) {
      expected.push(
        await insertContent(user.id, `old-${minute}`, {
          savedAt: new Date(Date.UTC(2026, 0, 1, 0, minute)),
        }),
      )
    }

    const { ids, pages } = await listAll(app, user.token, '?sort=oldest&limit=2')

    expect(pages).toBe(3)
    expect(ids).toEqual(expected)
  })

  it('sort=recent는 생략한 것과 같은 순서다', async () => {
    const app = newApp()
    const user = await newUser()
    for (let minute = 0; minute < 3; minute += 1) {
      await insertContent(user.id, `rec-${minute}`, {
        savedAt: new Date(Date.UTC(2026, 0, 1, 0, minute)),
      })
    }

    const explicit = await listAll(app, user.token, '?sort=recent&limit=2')

    expect(explicit.ids).toEqual(idsOf(await listOk(app, user.token)))
  })

  it('오래된 순에서 저장일이 같은 콘텐츠도 빠지거나 겹치지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const savedAt = new Date(Date.UTC(2026, 1, 1))
    const expected: string[] = []
    for (let n = 0; n < 5; n += 1) {
      expected.push(await insertContent(user.id, `tie-${n}`, { savedAt }))
    }

    const { ids } = await listAll(app, user.token, '?sort=oldest&limit=2')

    expect([...ids].sort()).toEqual([...expected].sort())
  })

  it('보관 상태 조건과 정렬을 함께 쓰면 그 상태 안에서 페이지가 이어진다', async () => {
    const app = newApp()
    const user = await newUser()
    const expected: string[] = []
    for (let minute = 0; minute < 3; minute += 1) {
      const savedAt = new Date(Date.UTC(2026, 2, 1, 0, minute))
      expected.push(
        await insertContent(user.id, `mix-t-${minute}`, { archiveState: 'trashed', savedAt }),
      )
      await insertContent(user.id, `mix-s-${minute}`, { savedAt })
    }

    const { ids, pages } = await listAll(
      app,
      user.token,
      '?archiveState=trashed&sort=oldest&limit=2',
    )

    expect(pages).toBe(2)
    expect(ids).toEqual(expected)
  })

  it('다른 정렬로 받은 커서는 400 VALIDATION_FAILED다', async () => {
    const app = newApp()
    const user = await newUser()
    for (let n = 0; n < 3; n += 1) await insertContent(user.id, `cross-${n}`)
    const recent = await listOk(app, user.token, '?limit=1')

    const response = await list(
      app,
      user.token,
      `?sort=oldest&cursor=${encodeURIComponent(recent.nextCursor!)}`,
    )

    expect(response.statusCode).toBe(400)
    expect(errorCode(response)).toBe('VALIDATION_FAILED')
  })

  // Inbox와 "보관됨"은 없어졌다 (library.md LIB-2 폐기). 예전 값은 모르는 값이다.
  it.each([
    '?archiveState=all',
    '?archiveState=',
    '?archiveState=inbox',
    '?archiveState=archived',
    '?sort=title',
  ])('잘못된 쿼리 "%s" 는 400 VALIDATION_FAILED다', async (query) => {
    const app = newApp()
    const user = await newUser()

    const response = await list(app, user.token, query)

    expect(response.statusCode).toBe(400)
    expect(errorCode(response)).toBe('VALIDATION_FAILED')
  })
})

describe('GET /contents?linkState=dead — 정리 화면의 목록 (LIB-7)', () => {
  /** 소멸 후보(확인 중): 링크 상태는 아직 `ok` 다 (architecture.md §4). */
  const watched = {
    linkGoneSince: new Date(Date.UTC(2026, 10, 1)),
    linkGoneChecks: 1,
    linkNextCheckAt: new Date(Date.UTC(2026, 10, 4)),
  }

  it('링크 소멸로 분류된 보관함 콘텐츠만 최근순으로 주고 전체 개수를 싣는다', async () => {
    const app = newApp()
    const user = await newUser()
    const other = await newUser()
    const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute))
    const older = await insertContent(user.id, 'dead-older', { linkState: 'dead', savedAt: at(1) })
    const newer = await insertContent(user.id, 'dead-newer', { linkState: 'dead', savedAt: at(3) })
    await insertContent(user.id, 'alive', { savedAt: at(2) })
    await insertContent(user.id, 'watched', { ...watched, savedAt: at(4) })
    await insertContent(user.id, 'dead-trashed', {
      linkState: 'dead',
      archiveState: 'trashed',
      savedAt: at(5),
    })
    await insertContent(other.id, 'dead-theirs', { linkState: 'dead', savedAt: at(6) })

    const body = await listOk(app, user.token, '?linkState=dead')

    expect(idsOf(body)).toEqual([newer, older])
    expect(body.items.every((item) => item.linkState === 'dead')).toBe(true)
    expect(body.total).toBe(2)
    expect(body.nextCursor).toBeNull()
  })

  it('페이지로 나눠도 빠지거나 겹치지 않고, 어느 페이지에나 전체 개수가 같다', async () => {
    const app = newApp()
    const user = await newUser()
    const expected: string[] = []
    for (let minute = 0; minute < 5; minute += 1) {
      expected.unshift(
        await insertContent(user.id, `dead-${minute}`, {
          linkState: 'dead',
          savedAt: new Date(Date.UTC(2026, 0, 1, 0, minute)),
        }),
      )
      await insertContent(user.id, `alive-${minute}`, {
        savedAt: new Date(Date.UTC(2026, 0, 1, 0, minute, 30)),
      })
    }

    const first = await listOk(app, user.token, '?linkState=dead&limit=2')
    const second = await listOk(
      app,
      user.token,
      `?linkState=dead&limit=2&cursor=${encodeURIComponent(first.nextCursor!)}`,
    )
    const { ids, pages } = await listAll(app, user.token, '?linkState=dead&limit=2')

    expect(pages).toBe(3)
    expect(ids).toEqual(expected)
    expect(first.total).toBe(5)
    expect(second.total).toBe(5)
  })

  it('휴지통으로 보내면 목록과 개수에서 빠지고, 복구하면 돌아온다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'dead-one', { linkState: 'dead' })

    await actOk(app, user.token, id, 'trash')
    const gone = await listOk(app, user.token, '?linkState=dead')
    expect(gone.items).toEqual([])
    expect(gone.total).toBe(0)
    expect(idsOf(await listOk(app, user.token, '?linkState=dead&archiveState=trashed'))).toEqual([
      id,
    ])

    await actOk(app, user.token, id, 'restore')
    expect(idsOf(await listOk(app, user.token, '?linkState=dead'))).toEqual([id])
  })

  it('링크 상태 조건이 없는 목록에는 전체 개수가 없고 소멸 콘텐츠도 그대로 나온다', async () => {
    const app = newApp()
    const user = await newUser()
    const dead = await insertContent(user.id, 'dead-in-all', { linkState: 'dead' })

    const body = await listOk(app, user.token)

    expect(idsOf(body)).toEqual([dead])
    expect(body).not.toHaveProperty('total')
  })

  it('모르는 링크 상태는 400이다 — 확인 중과 정상은 조건으로 받지 않는다', async () => {
    const app = newApp()
    const user = await newUser()

    for (const value of ['ok', 'watching']) {
      const response = await list(app, user.token, `?linkState=${value}`)
      expect(response.statusCode).toBe(400)
      expect(errorCode(response)).toBe('VALIDATION_FAILED')
    }
  })
})

describe('POST /contents/:id/archive — 없어진 경로', () => {
  it('보관하기 동작은 없다 — 404이고 콘텐츠는 바뀌지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'arc-gone')
    const before = await rowOf(id)

    const response = await app.inject({
      method: 'POST',
      url: `/contents/${id}/archive`,
      headers: { authorization: `Bearer ${user.token}` },
    })

    expect(response.statusCode).toBe(404)
    expect(await rowOf(id)).toEqual(before)
  })
})

describe('POST /contents/:id/trash (LIB-4)', () => {
  it('삭제한 콘텐츠는 기본 목록과 단건 조회에 나오지 않고 휴지통 목록에 나온다', async () => {
    const app = newApp()
    const user = await newUser()
    const kept = await insertContent(user.id, 'tr-kept')
    const id = await insertContent(user.id, 'tr-1')
    const started = Date.now()

    const after = await actOk(app, user.token, id, 'trash')

    expect(after.archiveState).toBe('trashed')
    expect(idsOf(await listOk(app, user.token))).toEqual([kept])
    expect((await getOne(app, user.token, id)).statusCode).toBe(404)
    expect(idsOf(await listOk(app, user.token, '?archiveState=trashed'))).toEqual([id])
    const row = await rowOf(id)
    // DB 시계로 찍는다. 테스트를 돌리는 쪽 시계와 조금 어긋날 수 있다.
    expect(Math.abs(row.trashedAt!.getTime() - started)).toBeLessThan(60_000)
  })

  it('삭제해도 다른 축은 그대로다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'tr-2', {
      linkState: 'dead',
      extractionLevel: 'full',
      summaryStatus: 'done',
      metadataStatus: 'done',
      resurfacingIncluded: false,
    })

    await actOk(app, user.token, id, 'trash')

    expect(await rowOf(id)).toMatchObject({
      archiveState: 'trashed',
      linkState: 'dead',
      extractionLevel: 'full',
      summaryStatus: 'done',
      metadataStatus: 'done',
      resurfacingIncluded: false,
    })
  })

  it('이미 휴지통이면 바꾸지 않고 200으로 답한다 — 삭제 시각이 그대로다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'tr-3', {
      archiveState: 'trashed',
      trashedAt: new Date(Date.UTC(2026, 0, 1)),
    })
    const before = await rowOf(id)

    expect((await actOk(app, user.token, id, 'trash')).archiveState).toBe('trashed')
    expect(await rowOf(id)).toEqual(before)
  })
})

describe('POST /contents/:id/restore (LIB-4)', () => {
  it('복구한 콘텐츠는 휴지통 목록에서 사라지고 기본 목록에 다시 나온다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 're-1')
    const before = contentSchema.parse((await getOne(app, user.token, id)).json())
    await actOk(app, user.token, id, 'trash')

    const after = await actOk(app, user.token, id, 'restore')

    expect(after).toEqual(before)
    expect((await listOk(app, user.token, '?archiveState=trashed')).items).toEqual([])
    expect(idsOf(await listOk(app, user.token))).toEqual([id])
    expect((await getOne(app, user.token, id)).statusCode).toBe(200)
    expect(await rowOf(id)).toMatchObject({ archiveState: 'saved', trashedAt: null })
  })

  it('휴지통이 아닌 콘텐츠는 바꾸지 않고 200으로 답한다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 're-noop')
    const before = await rowOf(id)

    expect((await actOk(app, user.token, id, 'restore')).archiveState).toBe('saved')
    expect(await rowOf(id)).toEqual(before)
  })
})

describe('POST /contents/:id/link-check — 링크 소멸의 재확인 요청 (IMP-5)', () => {
  it('링크 소멸인 콘텐츠는 확인할 때가 지금으로 잡힌다. 링크 상태는 워커가 확인할 때까지 그대로다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'dead-recheck', { linkState: 'dead' })

    const content = await actOk(app, user.token, id, 'link-check')

    expect(content.linkState).toBe('dead')
    const row = await rowOf(id)
    expect(row!.linkNextCheckAt).not.toBeNull()
    expect(Math.abs(row!.linkNextCheckAt!.getTime() - Date.now())).toBeLessThan(60_000)
  })

  it('링크 소멸이 아닌 콘텐츠는 아무것도 바뀌지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'alive-recheck')
    const before = await rowOf(id)

    await actOk(app, user.token, id, 'link-check')

    expect(await rowOf(id)).toEqual(before)
  })

  it('방금 확인한 콘텐츠는 다시 잡지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'dead-just-checked', {
      linkState: 'dead',
      linkCheckedAt: new Date(Date.now() - 60_000),
    })

    await actOk(app, user.token, id, 'link-check')

    expect((await rowOf(id))!.linkNextCheckAt).toBeNull()
  })

  it('확인한 지 10분이 넘었으면 다시 잡는다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'dead-checked-earlier', {
      linkState: 'dead',
      linkCheckedAt: new Date(Date.now() - 11 * 60_000),
    })

    await actOk(app, user.token, id, 'link-check')

    expect((await rowOf(id))!.linkNextCheckAt).not.toBeNull()
  })

  it('휴지통의 콘텐츠는 잡지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'dead-trashed', {
      linkState: 'dead',
      archiveState: 'trashed',
    })

    await actOk(app, user.token, id, 'link-check')

    expect((await rowOf(id))!.linkNextCheckAt).toBeNull()
  })
})

describe.each(['trash', 'restore', 'link-check'] as const)(
  'POST /contents/:id/%s — 공통',
  (action) => {
    it('다른 사용자의 콘텐츠는 404 NOT_FOUND이고 바뀌지 않는다', async () => {
      const app = newApp()
      const alice = await newUser()
      const bob = await newUser()
      const id = await insertContent(alice.id, `other-${action}`, {
        archiveState: action === 'restore' ? 'trashed' : 'saved',
      })
      const before = await rowOf(id)

      const response = await act(app, bob.token, id, action)

      expect(response.statusCode).toBe(404)
      expect(errorCode(response)).toBe('NOT_FOUND')
      expect(await rowOf(id)).toEqual(before)
    })

    it.each([randomUUID(), 'not-a-uuid'])('없는 ID "%s" 는 404 NOT_FOUND다', async (id) => {
      const app = newApp()
      const user = await newUser()

      const response = await act(app, user.token, id, action)

      expect(response.statusCode).toBe(404)
      expect(errorCode(response)).toBe('NOT_FOUND')
    })

    it('인증 없는 요청은 401 UNAUTHORIZED이고 바뀌지 않는다', async () => {
      const app = newApp()
      const user = await newUser()
      const id = await insertContent(user.id, `anon-${action}`)
      const before = await rowOf(id)

      const response = await act(app, null, id, action)

      expect(response.statusCode).toBe(401)
      expect(errorCode(response)).toBe('UNAUTHORIZED')
      expect(await rowOf(id)).toEqual(before)
    })

    it('응답에 계약에 없는 필드가 없다', async () => {
      const app = newApp()
      const user = await newUser()
      const id = await insertContent(user.id, `raw-${action}`)

      const response = await act(app, user.token, id, action)
      const raw = JSON.parse(response.body) as Record<string, unknown>

      expect(response.statusCode).toBe(200)
      expect(raw).not.toHaveProperty('trashedAt')
      expect(raw).not.toHaveProperty('userId')
      expect(response.body).not.toContain(user.id)
    })
  },
)

const destroy = (app: FastifyInstance, token: string | null, id: string) =>
  app.inject({
    method: 'DELETE',
    url: `/contents/${id}`,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })

const emptyTrash = (app: FastifyInstance, token: string | null) =>
  app.inject({
    method: 'DELETE',
    url: '/contents/trash',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })

async function exists(id: string): Promise<boolean> {
  const rows = await db.drizzle.select().from(schema.contents).where(eq(schema.contents.id, id))
  return rows.length === 1
}

async function insertBody(contentId: string, text = '본문'): Promise<void> {
  await db.drizzle.insert(schema.contentBodies).values({ contentId, text })
}

describe('DELETE /contents/:id — 완전히 지우기 (LIB-9)', () => {
  it('휴지통의 콘텐츠를 지우면 204이고 콘텐츠와 본문이 DB에 남지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const kept = await insertContent(user.id, 'del-kept')
    const id = await insertContent(user.id, 'del-1', {
      archiveState: 'trashed',
      extractionLevel: 'full',
    })
    await insertBody(id)

    const response = await destroy(app, user.token, id)

    expect(response.statusCode).toBe(204)
    expect(response.body).toBe('')
    expect(await exists(id)).toBe(false)
    expect(await bodyOf(id)).toBeNull()
    expect(await bodyCount(user.id)).toBe(0)
    expect((await listOk(app, user.token, '?archiveState=trashed')).items).toEqual([])
    expect(await exists(kept)).toBe(true)
  })

  it('휴지통에 있지 않은 콘텐츠는 409 NOT_IN_TRASH이고 지워지지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'del-saved')
    await insertBody(id)

    const response = await destroy(app, user.token, id)

    expect(response.statusCode).toBe(409)
    expect(errorCode(response)).toBe('NOT_IN_TRASH')
    expect(await exists(id)).toBe(true)
    expect(await bodyOf(id)).toBe('본문')
  })

  it('다른 사용자의 휴지통 콘텐츠는 404 NOT_FOUND이고 지워지지 않는다', async () => {
    const app = newApp()
    const alice = await newUser()
    const bob = await newUser()
    const id = await insertContent(alice.id, 'del-other', { archiveState: 'trashed' })

    const response = await destroy(app, bob.token, id)

    expect(response.statusCode).toBe(404)
    expect(errorCode(response)).toBe('NOT_FOUND')
    expect(await exists(id)).toBe(true)
  })

  it.each([randomUUID(), 'not-a-uuid'])('없는 ID "%s" 는 404 NOT_FOUND다', async (id) => {
    const app = newApp()
    const user = await newUser()

    const response = await destroy(app, user.token, id)

    expect(response.statusCode).toBe(404)
    expect(errorCode(response)).toBe('NOT_FOUND')
  })

  it('이미 지운 것을 다시 지우면 404다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'del-twice', { archiveState: 'trashed' })
    await destroy(app, user.token, id)

    expect((await destroy(app, user.token, id)).statusCode).toBe(404)
  })

  it('인증 없는 요청은 401이고 지워지지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'del-anon', { archiveState: 'trashed' })

    const response = await destroy(app, null, id)

    expect(response.statusCode).toBe(401)
    expect(await exists(id)).toBe(true)
  })

  it('완전히 지운 URL을 다시 저장하면 새 콘텐츠로 저장된다', async () => {
    const app = newApp()
    const user = await newUser()
    const first = await saveOk(app, user.token, 'https://example.com/del-resave')
    await actOk(app, user.token, first.content.id, 'trash')
    await destroy(app, user.token, first.content.id)

    const response = await save(app, user.token, {
      url: 'https://example.com/del-resave',
      source: 'web',
    })

    expect(response.statusCode).toBe(201)
    const body = createContentResponseSchema.parse(response.json())
    expect(body.status).toBe('created')
    expect(body.content.id).not.toBe(first.content.id)
    expect(body.content.archiveState).toBe('saved')
    const row = await rowOf(body.content.id)
    expect(row.firstSavedAt).toEqual(row.savedAt)
  })
})

describe('DELETE /contents/trash — 휴지통 비우기 (LIB-9)', () => {
  it('내 휴지통 전부를 지우고 지운 개수를 답한다. 보관함과 남의 휴지통은 그대로다', async () => {
    const app = newApp()
    const alice = await newUser()
    const bob = await newUser()
    const kept = await insertContent(alice.id, 'empty-kept')
    await insertBody(kept, '남는 본문')
    const gone1 = await insertContent(alice.id, 'empty-1', { archiveState: 'trashed' })
    const gone2 = await insertContent(alice.id, 'empty-2', { archiveState: 'trashed' })
    await insertBody(gone1)
    const bobs = await insertContent(bob.id, 'empty-bob', { archiveState: 'trashed' })

    const response = await emptyTrash(app, alice.token)

    expect(response.statusCode).toBe(200)
    expect(emptyTrashResponseSchema.parse(response.json())).toEqual({ deleted: 2 })
    expect(await exists(gone1)).toBe(false)
    expect(await exists(gone2)).toBe(false)
    expect(await bodyOf(gone1)).toBeNull()
    expect(await exists(kept)).toBe(true)
    expect(await bodyOf(kept)).toBe('남는 본문')
    expect(await exists(bobs)).toBe(true)
    expect(idsOf(await listOk(app, alice.token))).toEqual([kept])
  })

  it('휴지통이 비어 있으면 0을 답한다', async () => {
    const app = newApp()
    const user = await newUser()
    await insertContent(user.id, 'empty-none')

    const response = await emptyTrash(app, user.token)

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ deleted: 0 })
    expect(await contentCount(user.id)).toBe(1)
  })

  it('인증 없는 요청은 401이다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'empty-anon', { archiveState: 'trashed' })

    const response = await emptyTrash(app, null)

    expect(response.statusCode).toBe(401)
    expect(await exists(id)).toBe(true)
  })
})

describe('CORS', () => {
  it('허용된 오리진의 브라우저가 DELETE를 보낼 수 있다고 사전 요청에 답한다', async () => {
    const app = newApp()

    const response = await app.inject({
      method: 'OPTIONS',
      url: `/contents/${randomUUID()}`,
      headers: {
        origin: 'http://localhost:3000',
        'access-control-request-method': 'DELETE',
        'access-control-request-headers': 'authorization',
      },
    })

    expect(response.statusCode).toBe(204)
    expect(String(response.headers['access-control-allow-methods'])).toContain('DELETE')
  })
})

const bulkTrash = (app: FastifyInstance, token: string | null, payload: unknown) =>
  app.inject({
    method: 'POST',
    url: '/contents/bulk-trash',
    headers: token ? { authorization: `Bearer ${token}` } : {},
    payload: payload as object,
  })

describe('POST /contents/bulk-trash — 일괄 삭제 (LIB-8)', () => {
  it('고른 콘텐츠를 한 번에 휴지통으로 보내고, 고르지 않은 것은 그대로다', async () => {
    const app = newApp()
    const user = await newUser()
    const a = await insertContent(user.id, 'bulk-a', { linkState: 'dead' })
    const b = await insertContent(user.id, 'bulk-b')
    const kept = await insertContent(user.id, 'bulk-kept')
    const started = Date.now()

    const response = await bulkTrash(app, user.token, { ids: [a, b] })

    expect(response.statusCode).toBe(200)
    const body = bulkTrashResponseSchema.parse(response.json())
    expect(body.trashed.sort()).toEqual([a, b].sort())
    expect(body.notFound).toEqual([])
    expect(idsOf(await listOk(app, user.token))).toEqual([kept])
    expect(idsOf(await listOk(app, user.token, '?archiveState=trashed')).sort()).toEqual(
      [a, b].sort(),
    )
    const row = await rowOf(a)
    expect(row).toMatchObject({ archiveState: 'trashed', linkState: 'dead' })
    expect(Math.abs(row.trashedAt!.getTime() - started)).toBeLessThan(60_000)
  })

  it('일괄 삭제한 콘텐츠는 복구 API로 보관함에 돌아온다', async () => {
    const app = newApp()
    const user = await newUser()
    const a = await insertContent(user.id, 'bulk-restore')
    await bulkTrash(app, user.token, { ids: [a] })

    const restored = await actOk(app, user.token, a, 'restore')

    expect(restored.archiveState).toBe('saved')
    expect(idsOf(await listOk(app, user.token))).toEqual([a])
  })

  it('다른 사용자의 콘텐츠와 없는 ID는 바꾸지 않고 notFound로 알리며, 내 것은 삭제한다', async () => {
    const app = newApp()
    const alice = await newUser()
    const bob = await newUser()
    const mine = await insertContent(alice.id, 'bulk-mine')
    const theirs = await insertContent(bob.id, 'bulk-theirs')
    const before = await rowOf(theirs)
    const missing = randomUUID()

    const response = await bulkTrash(app, alice.token, { ids: [mine, theirs, missing] })

    expect(response.statusCode).toBe(200)
    const body = bulkTrashResponseSchema.parse(response.json())
    expect(body.trashed).toEqual([mine])
    expect(body.notFound.sort()).toEqual([theirs, missing].sort())
    expect(await rowOf(theirs)).toEqual(before)
    expect(response.body).not.toContain(bob.id)
  })

  it('이미 휴지통인 것은 삭제 시각을 바꾸지 않고 trashed에 넣는다. 같은 ID가 겹쳐도 한 번이다', async () => {
    const app = newApp()
    const user = await newUser()
    const old = await insertContent(user.id, 'bulk-old', {
      archiveState: 'trashed',
      trashedAt: new Date(Date.UTC(2026, 0, 1)),
    })
    const fresh = await insertContent(user.id, 'bulk-fresh')
    const before = await rowOf(old)

    const response = await bulkTrash(app, user.token, { ids: [old, fresh, fresh] })

    const body = bulkTrashResponseSchema.parse(response.json())
    expect(body.trashed.sort()).toEqual([old, fresh].sort())
    expect(await rowOf(old)).toEqual(before)
  })

  it.each([
    ['빈 목록', { ids: [] }],
    ['UUID가 아닌 값', { ids: ['not-a-uuid'] }],
    ['ids 없음', {}],
    ['상한 초과', { ids: Array.from({ length: 101 }, () => randomUUID()) }],
  ])('%s 은(는) 400 VALIDATION_FAILED다', async (_name, payload) => {
    const app = newApp()
    const user = await newUser()

    const response = await bulkTrash(app, user.token, payload)

    expect(response.statusCode).toBe(400)
    expect(errorCode(response)).toBe('VALIDATION_FAILED')
  })

  it('잘못된 값이 섞이면 아무것도 바꾸지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'bulk-untouched')

    await bulkTrash(app, user.token, { ids: [id, 'not-a-uuid'] })

    expect((await rowOf(id)).archiveState).toBe('saved')
  })

  it('인증 없는 요청은 401이고 바뀌지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'bulk-anon')

    const response = await bulkTrash(app, null, { ids: [id] })

    expect(response.statusCode).toBe(401)
    expect((await rowOf(id)).archiveState).toBe('saved')
  })
})

const putNote = (app: FastifyInstance, token: string | null, id: string, payload: unknown) =>
  app.inject({
    method: 'PUT',
    url: `/contents/${id}/note`,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    payload: payload as object,
  })

const deleteNote = (app: FastifyInstance, token: string | null, id: string) =>
  app.inject({
    method: 'DELETE',
    url: `/contents/${id}/note`,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })

describe('PUT·DELETE /contents/:id/note — 한 줄 메모 (LIB-5)', () => {
  it('새로 저장한 콘텐츠의 메모는 null이다', async () => {
    const app = newApp()
    const user = await newUser()

    const { content } = await saveOk(app, user.token, 'https://example.com/note-none')

    expect(content.note).toBeNull()
  })

  it('메모를 저장하면 응답과 단건 조회·목록에 나오고 다른 값은 그대로다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'note-1', { title: '글' })
    const before = contentSchema.parse((await getOne(app, user.token, id)).json())

    const response = await putNote(app, user.token, id, { note: '  이직 준비할 때 다시 보기  ' })

    expect(response.statusCode).toBe(200)
    const after = contentSchema.parse(response.json())
    expect(after).toEqual({ ...before, note: '이직 준비할 때 다시 보기' })
    expect(contentSchema.parse((await getOne(app, user.token, id)).json())).toEqual(after)
    expect((await listOk(app, user.token)).items[0]).toEqual(after)
  })

  it('다시 저장하면 메모가 바뀐다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'note-2', { note: '예전 메모' })

    const response = await putNote(app, user.token, id, { note: '새 메모' })

    expect(contentSchema.parse(response.json()).note).toBe('새 메모')
    expect((await rowOf(id)).note).toBe('새 메모')
  })

  it('메모를 삭제하면 null이 된다. 없는 메모를 삭제해도 200이다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'note-3', { note: '지울 메모' })

    const first = await deleteNote(app, user.token, id)
    const second = await deleteNote(app, user.token, id)

    expect(first.statusCode).toBe(200)
    expect(contentSchema.parse(first.json()).note).toBeNull()
    expect(second.statusCode).toBe(200)
    expect((await rowOf(id)).note).toBeNull()
  })

  it.each([
    ['빈 메모', { note: '' }],
    ['공백뿐인 메모', { note: '   ' }],
    ['200자를 넘는 메모', { note: '가'.repeat(201) }],
    ['줄바꿈이 든 메모', { note: '첫 줄\n둘째 줄' }],
    ['note 없음', {}],
  ])('%s 은(는) 400 VALIDATION_FAILED이고 메모가 바뀌지 않는다', async (_name, payload) => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'note-invalid', { note: '원래 메모' })

    const response = await putNote(app, user.token, id, payload)

    expect(response.statusCode).toBe(400)
    expect(errorCode(response)).toBe('VALIDATION_FAILED')
    expect((await rowOf(id)).note).toBe('원래 메모')
  })

  it('200자 메모는 받는다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'note-max')

    const response = await putNote(app, user.token, id, { note: '가'.repeat(200) })

    expect(response.statusCode).toBe(200)
  })

  it('다른 사용자의 콘텐츠에는 메모를 달거나 지울 수 없다 — 404이고 바뀌지 않는다', async () => {
    const app = newApp()
    const alice = await newUser()
    const bob = await newUser()
    const id = await insertContent(alice.id, 'note-other', { note: '앨리스의 메모' })

    const put = await putNote(app, bob.token, id, { note: '밥의 메모' })
    const del = await deleteNote(app, bob.token, id)

    expect(put.statusCode).toBe(404)
    expect(errorCode(put)).toBe('NOT_FOUND')
    expect(del.statusCode).toBe(404)
    expect((await rowOf(id)).note).toBe('앨리스의 메모')
  })

  it.each([randomUUID(), 'not-a-uuid'])('없는 ID "%s" 는 404다', async (id) => {
    const app = newApp()
    const user = await newUser()

    expect((await putNote(app, user.token, id, { note: '메모' })).statusCode).toBe(404)
    expect((await deleteNote(app, user.token, id)).statusCode).toBe(404)
  })

  it('휴지통의 콘텐츠는 단건 조회와 같게 404다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'note-trashed', { archiveState: 'trashed' })

    expect((await putNote(app, user.token, id, { note: '메모' })).statusCode).toBe(404)
    expect((await rowOf(id)).note).toBeNull()
  })

  it('인증 없는 요청은 401이다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'note-anon')

    expect((await putNote(app, null, id, { note: '메모' })).statusCode).toBe(401)
    expect((await deleteNote(app, null, id)).statusCode).toBe(401)
    expect((await rowOf(id)).note).toBeNull()
  })

  it('메모는 삭제·복구와 다시 저장을 거쳐도 그대로다', async () => {
    const app = newApp()
    const user = await newUser()
    const { content } = await saveOk(app, user.token, 'https://example.com/note-keeps')
    await putNote(app, user.token, content.id, { note: '남는 메모' })

    await actOk(app, user.token, content.id, 'trash')
    const revived = createContentResponseSchema.parse(
      (
        await save(app, user.token, { url: 'https://example.com/note-keeps', source: 'web' })
      ).json(),
    )

    expect(revived.status).toBe('restored')
    expect(revived.content.note).toBe('남는 메모')
  })
})

describe('요약 필드 (SUM-1, SUM-7)', () => {
  it('요약된 콘텐츠는 한눈에 보기와 핵심 포인트가 조회와 목록에 나온다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'summarized', {
      extractionLevel: 'full',
      summaryStatus: 'done',
      summary: '한눈에 보는 요약이다.',
      summaryPoints: ['하나', '둘', '셋'],
      summaryLanguage: 'ko',
    })

    const one = contentSchema.parse((await getOne(app, user.token, id)).json())
    const listed = (await listOk(app, user.token)).items.find((item) => item.id === id)

    expect(one).toMatchObject({
      summaryStatus: 'done',
      summary: '한눈에 보는 요약이다.',
      summaryPoints: ['하나', '둘', '셋'],
    })
    expect(listed?.summary).toBe('한눈에 보는 요약이다.')
  })

  it('요약이 없는 콘텐츠는 summary가 null이고 핵심 포인트가 빈 배열이다', async () => {
    const app = newApp()
    const user = await newUser()
    const id = await insertContent(user.id, 'not-summarized')

    const one = contentSchema.parse((await getOne(app, user.token, id)).json())

    expect(one.summary).toBeNull()
    expect(one.summaryPoints).toEqual([])
  })
})
