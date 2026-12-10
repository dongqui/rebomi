import { randomUUID } from 'node:crypto'
import {
  importSchema,
  listContentsResponseSchema,
  listImportedFoldersResponseSchema,
  searchResponseSchema,
  type Import,
} from '@rebomi/api-contract'
import { asc, createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from './app.js'
import { signAccessToken } from './auth/tokens.js'
import type { JobQueue } from './jobs.js'

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'test-secret-test-secret-test-secret-0123'

const { contents, events, imports, users } = schema

/** 가져오기는 직접 저장의 잡을 쓰지 않는다 — 가져온 것의 잡은 따로 넣는다. */
const noJobs: JobQueue = {
  enqueueContentProcess: () => Promise.reject(new Error('가져오기는 직접 저장의 잡을 넣지 않는다')),
  enqueueImportProcess: () => Promise.resolve(),
}
/** 직접 저장도 하는 테스트용. */
const okJobs: JobQueue = {
  enqueueContentProcess: () => Promise.resolve(),
  enqueueImportProcess: () => Promise.resolve(),
}

let db: Db
const createdUserIds: string[] = []
let apps: FastifyInstance[] = []

beforeAll(() => {
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL이 없습니다. `cp .env.example .env` 후 docker compose로 DB를 띄우세요.',
    )
  }
  db = createDb(connectionString)
})

afterEach(async () => {
  for (const app of apps) await app.close()
  apps = []
})

afterAll(async () => {
  if (createdUserIds.length > 0) {
    await db.drizzle.delete(users).where(inArray(users.id, createdUserIds))
  }
  await db.close()
})

function newApp(jobs: JobQueue = noJobs, now?: () => Date): FastifyInstance {
  const app = buildApp({
    now,
    db,
    corsOrigins: ['http://localhost:3000'],
    auth: { jwtSecret: JWT_SECRET, verifiers: {}, secureCookies: false },
    jobs,
  })
  apps.push(app)
  return app
}

async function newUser(
  plan: { trialStartedAt?: Date; paidSince?: Date | null } = {},
): Promise<{ id: string; token: string }> {
  const [user] = await db.drizzle
    .insert(users)
    .values({
      email: `imports-${randomUUID()}@example.com`,
      trialStartedAt: plan.trialStartedAt,
      // 따로 말하지 않으면 유료 사용자다. 가져오기는 체험과 유료가 한다.
      paidSince: plan.paidSince === undefined ? new Date('2026-01-01T00:00:00Z') : plan.paidSince,
    })
    .returning()
  createdUserIds.push(user!.id)
  return { id: user!.id, token: await signAccessToken(JWT_SECRET, user!.id, new Date()) }
}

const auth = (token: string | null) => (token ? { authorization: `Bearer ${token}` } : {})

const upload = (app: FastifyInstance, token: string | null, html: unknown) =>
  app.inject({ method: 'POST', url: '/imports', payload: { html } as object, headers: auth(token) })

async function uploadOk(app: FastifyInstance, token: string, html: string): Promise<Import> {
  const response = await upload(app, token, html)
  expect(response.statusCode).toBe(201)
  return importSchema.parse(response.json())
}

const getImport = (app: FastifyInstance, token: string | null, id: string) =>
  app.inject({ method: 'GET', url: `/imports/${id}`, headers: auth(token) })

const errorCode = (response: { json(): unknown }): string =>
  (response.json() as { error: { code: string } }).error.code

async function contentsOf(userId: string) {
  return db.drizzle
    .select()
    .from(contents)
    .where(eq(contents.userId, userId))
    .orderBy(asc(contents.url))
}

const link = (url: string, title: string, addDate?: number) =>
  `<DT><A HREF="${url}"${addDate === undefined ? '' : ` ADD_DATE="${addDate}"`}>${title}</A>`

const file = (...lines: string[]) =>
  `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n${lines.join('\n')}\n</DL><p>`

const folder = (name: string, ...lines: string[]) =>
  `<DT><H3 ADD_DATE="1700000000">${name}</H3>\n<DL><p>\n${lines.join('\n')}\n</DL><p>`

describe('POST /imports — Chrome 북마크 HTML 가져오기 (IMP-1~4, 7, 9)', () => {
  it('폴더가 있는 파일을 올리면 모든 유효 URL이 등록되고 가져온 폴더명이 남는다', async () => {
    const app = newApp()
    const user = await newUser()

    const result = await uploadOk(
      app,
      user.token,
      file(
        folder(
          'Bookmarks bar',
          link('https://example.com/a', '첫째', 1700000100),
          folder('개발', link('https://example.com/b', '둘째', 1700000200)),
        ),
        link('https://example.com/c', '셋째', 1700000300),
      ),
    )

    expect(result).toMatchObject({ total: 3, registered: 3, duplicates: 0, skipped: 0 })
    const rows = await contentsOf(user.id)
    expect(rows.map((row) => [row.url, row.title, row.importedFolder])).toEqual([
      ['https://example.com/a', '첫째', 'Bookmarks bar'],
      ['https://example.com/b', '둘째', 'Bookmarks bar / 개발'],
      ['https://example.com/c', '셋째', null],
    ])
    for (const row of rows) {
      expect(row).toMatchObject({
        source: 'import',
        importId: result.id,
        archiveState: 'saved',
        extractionLevel: 'metadata_only',
        metadataStatus: 'pending',
        domain: 'example.com',
      })
    }
  })

  it('가져온 콘텐츠는 재노출 포함 여부가 꺼져 있다 (IMP-7)', async () => {
    const app = newApp()
    const user = await newUser()

    await uploadOk(app, user.token, file(link('https://example.com/quiet', '조용히')))

    expect((await contentsOf(user.id)).map((row) => row.resurfacingIncluded)).toEqual([false])
  })

  it('저장일은 북마크의 추가 날짜이고, 날짜가 없거나 앞날이면 가져온 시점이다 (IMP-9)', async () => {
    const app = newApp()
    const user = await newUser()
    const before = Date.now()
    const future = Math.floor(Date.now() / 1000) + 86_400 * 30

    await uploadOk(
      app,
      user.token,
      file(
        link('https://example.com/1-dated', '날짜 있음', 1600000000),
        link('https://example.com/2-undated', '날짜 없음'),
        link('https://example.com/3-future', '앞날', future),
      ),
    )

    const [dated, undated, ahead] = await contentsOf(user.id)
    expect(dated!.savedAt.toISOString()).toBe(new Date(1600000000 * 1000).toISOString())
    expect(dated!.firstSavedAt.toISOString()).toBe(dated!.savedAt.toISOString())
    for (const row of [undated!, ahead!]) {
      expect(row.savedAt.getTime()).toBeGreaterThanOrEqual(before - 1000)
      expect(row.savedAt.getTime()).toBeLessThanOrEqual(Date.now() + 1000)
    }
  })

  it('파일 안의 중복은 먼저 나온 하나만 등록한다 — 정규화한 주소로 본다 (IMP-3)', async () => {
    const app = newApp()
    const user = await newUser()

    const result = await uploadOk(
      app,
      user.token,
      file(
        link('https://example.com/post?utm_source=x', '먼저'),
        link('https://example.com/post', '나중'),
        link('https://EXAMPLE.com/post#section', '또'),
      ),
    )

    expect(result).toMatchObject({ total: 3, registered: 1, duplicates: 2, skipped: 0 })
    expect((await contentsOf(user.id)).map((row) => row.title)).toEqual(['먼저'])
  })

  it('이미 저장된 URL은 다시 등록하지 않고 기존 콘텐츠를 바꾸지 않는다', async () => {
    const app = newApp(okJobs)
    const user = await newUser()
    const saved = await app.inject({
      method: 'POST',
      url: '/contents',
      payload: { url: 'https://example.com/mine', source: 'web', title: '내가 저장한 것' },
      headers: auth(user.token),
    })
    const savedId = (saved.json() as { content: { id: string } }).content.id
    await app.inject({
      method: 'POST',
      url: `/contents/${savedId}/trash`,
      headers: auth(user.token),
    })
    const [before] = await contentsOf(user.id)

    const result = await uploadOk(
      app,
      user.token,
      file(
        link('https://example.com/mine', '북마크의 제목', 1600000000),
        link('https://example.com/new', '새것'),
      ),
    )

    expect(result).toMatchObject({ total: 2, registered: 1, duplicates: 1 })
    const [after] = (await contentsOf(user.id)).filter((row) => row.id === savedId)
    // 휴지통에 있던 것도 되살리지 않는다. 저장일·제목·출처 그대로다.
    expect(after).toEqual(before)
  })

  it('같은 파일을 두 번 올리면 두 번째는 등록할 것이 없다', async () => {
    const app = newApp()
    const user = await newUser()
    const html = file(link('https://example.com/x', 'x'), link('https://example.com/y', 'y'))

    await uploadOk(app, user.token, html)
    const second = await uploadOk(app, user.token, html)

    expect(second).toMatchObject({ total: 2, registered: 0, duplicates: 2 })
    expect(await contentsOf(user.id)).toHaveLength(2)
  })

  it('다른 사용자가 저장한 URL은 중복이 아니다', async () => {
    const app = newApp()
    const me = await newUser()
    const other = await newUser()
    const html = file(link('https://example.com/shared', '같은 주소'))

    await uploadOk(app, other.token, html)
    const mine = await uploadOk(app, me.token, html)

    expect(mine.registered).toBe(1)
    expect(await contentsOf(me.id)).toHaveLength(1)
    expect(await contentsOf(other.id)).toHaveLength(1)
  })

  it('http(s)가 아닌 주소는 건너뛰고 센다', async () => {
    const app = newApp()
    const user = await newUser()

    const result = await uploadOk(
      app,
      user.token,
      file(
        link('javascript:void(0)', '북마클릿'),
        link('chrome://settings/', '설정'),
        link('file:///C:/notes.txt', '파일'),
        link('https://example.com/ok', '정상'),
      ),
    )

    expect(result).toMatchObject({ total: 4, registered: 1, duplicates: 0, skipped: 3 })
  })

  it('등록 직후 목록에 보이고 제목·URL로 검색된다', async () => {
    const app = newApp()
    const user = await newUser()
    await uploadOk(
      app,
      user.token,
      file(
        link('https://example.com/spaced-repetition', '망각곡선과 간격 반복', 1700000100),
        link('https://example.com/other', '다른 글', 1700000200),
      ),
    )

    const list = listContentsResponseSchema.parse(
      (await app.inject({ method: 'GET', url: '/contents', headers: auth(user.token) })).json(),
    )
    expect(list.items.map((item) => item.title)).toEqual(['다른 글', '망각곡선과 간격 반복'])
    expect(list.items.every((item) => item.source === 'import')).toBe(true)

    const search = async (query: string) =>
      searchResponseSchema
        .parse(
          (
            await app.inject({
              method: 'POST',
              url: '/search',
              payload: { query },
              headers: auth(user.token),
            })
          ).json(),
        )
        .items.map((item) => item.content.title)
    expect(await search('망각곡선')).toEqual(['망각곡선과 간격 반복'])
    expect(await search('spaced-repetition')).toEqual(['망각곡선과 간격 반복'])
  })

  it('1,000개가 넘는 파일도 한 요청으로 등록이 끝난다 — 페이지를 가져오지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const links = Array.from({ length: 1200 }, (_, i) =>
      link(`https://bulk.example.com/post/${i}`, `글 ${i}`, 1600000000 + i),
    )
    const started = Date.now()

    const result = await uploadOk(app, user.token, file(folder('많음', ...links)))

    expect(result).toMatchObject({ total: 1200, registered: 1200, processed: 0 })
    expect(await db.drizzle.$count(contents, eq(contents.userId, user.id))).toBe(1200)
    // 등록은 행만 만든다. 넉넉한 상한으로, 페이지를 가져오는 일이 섞이지 않았음을 본다.
    expect(Date.now() - started).toBeLessThan(15_000)
  }, 30_000)

  it('가져오기 실행과 가져온 수가 기록된다 (계측)', async () => {
    const app = newApp()
    const user = await newUser()

    await uploadOk(
      app,
      user.token,
      file(link('https://example.com/e1', 'a'), link('https://example.com/e1', 'b')),
    )

    const rows = await db.drizzle.select().from(events).where(eq(events.userId, user.id))
    expect(rows.map(({ type, properties }) => ({ type, properties }))).toEqual([
      {
        type: 'import_executed',
        properties: { total: 2, registered: 1, duplicates: 1, skipped: 0 },
      },
    ])
  })

  describe('거부', () => {
    it.each([
      [
        '보통의 HTML',
        '<!DOCTYPE html><html><body><a href="https://example.com">x</a></body></html>',
      ],
      ['글', '북마크가 아닌 글'],
      ['JSON', '{"roots":{"bookmark_bar":{}}}'],
    ])(
      '북마크 형식이 아닌 파일(%s)은 400 NOT_BOOKMARKS_FILE이고 아무것도 만들지 않는다',
      async (_n, html) => {
        const app = newApp()
        const user = await newUser()

        const response = await upload(app, user.token, html)

        expect(response.statusCode).toBe(400)
        expect(errorCode(response)).toBe('NOT_BOOKMARKS_FILE')
        expect(await contentsOf(user.id)).toEqual([])
        expect(await db.drizzle.$count(imports, eq(imports.userId, user.id))).toBe(0)
      },
    )

    it('형식은 맞는데 가져올 주소가 없으면 400 NO_BOOKMARKS_FOUND로 구분된다', async () => {
      const app = newApp()
      const user = await newUser()

      const empty = await upload(app, user.token, file())
      const onlyBookmarklets = await upload(app, user.token, file(link('javascript:1', 'x')))

      for (const response of [empty, onlyBookmarklets]) {
        expect(response.statusCode).toBe(400)
        expect(errorCode(response)).toBe('NO_BOOKMARKS_FOUND')
      }
      expect(await db.drizzle.$count(imports, eq(imports.userId, user.id))).toBe(0)
    })

    it('내용이 없거나 글자가 아니면 400 VALIDATION_FAILED다', async () => {
      const app = newApp()
      const user = await newUser()

      for (const html of ['', undefined, 123]) {
        const response = await upload(app, user.token, html)
        expect(response.statusCode).toBe(400)
        expect(errorCode(response)).toBe('VALIDATION_FAILED')
      }
    })

    it('로그인하지 않으면 401이다', async () => {
      const response = await upload(newApp(), null, file(link('https://example.com/x', 'x')))

      expect(response.statusCode).toBe(401)
      expect(errorCode(response)).toBe('UNAUTHORIZED')
    })
  })
})

describe('가져온 콘텐츠의 처리 잡 (IMP-6)', () => {
  /** 넣으라고 받은 콘텐츠 ID를 순서대로 적어 두는 큐. */
  function recordingJobs(): { jobs: JobQueue; calls: string[][] } {
    const calls: string[][] = []
    return {
      calls,
      jobs: {
        enqueueContentProcess: () => Promise.resolve(),
        enqueueImportProcess: (_tx, contentIds) => {
          calls.push([...contentIds])
          return Promise.resolve()
        },
      },
    }
  }

  it('등록한 콘텐츠의 잡을 최근 북마크부터 넣는다', async () => {
    const { jobs, calls } = recordingJobs()
    const app = newApp(jobs)
    const user = await newUser()

    await uploadOk(
      app,
      user.token,
      file(
        link('https://example.com/1-oldest', '가장 오래된', 1500000000),
        link('https://example.com/2-newest', '가장 최근', 1700000000),
        link('https://example.com/3-middle', '중간', 1600000000),
      ),
    )

    const [oldest, newest, middle] = await contentsOf(user.id)
    expect(calls).toEqual([[newest!.id, middle!.id, oldest!.id]])
  })

  it('저장일이 같으면 파일에 나온 순서대로 넣는다', async () => {
    const { jobs, calls } = recordingJobs()
    const app = newApp(jobs)
    const user = await newUser()

    await uploadOk(
      app,
      user.token,
      file(
        link('https://example.com/b-first', '먼저', 1600000000),
        link('https://example.com/a-second', '나중', 1600000000),
      ),
    )

    const [second, first] = await contentsOf(user.id)
    expect(calls).toEqual([[first!.id, second!.id]])
  })

  it('이미 저장한 URL의 잡은 넣지 않는다', async () => {
    const { jobs, calls } = recordingJobs()
    const app = newApp(jobs)
    const user = await newUser()
    const html = file(link('https://example.com/once', '한 번', 1600000000))

    await uploadOk(app, user.token, html)
    await uploadOk(
      app,
      user.token,
      file(
        link('https://example.com/once', '한 번', 1600000000),
        link('https://example.com/new', '새것', 1600000001),
      ),
    )

    expect(calls).toHaveLength(2)
    expect(calls[0]).toHaveLength(1)
    expect(calls[1]).toHaveLength(1)
    expect(calls[1]![0]).not.toBe(calls[0]![0])
  })

  it('잡을 넣지 못하면 가져오기 기록도 콘텐츠도 남지 않는다', async () => {
    // 행만 남으면 그 콘텐츠는 영원히 "처리 중"이고, 다시 가져와도 중복이라 고칠 길이 없다.
    const app = newApp({
      enqueueContentProcess: () => Promise.resolve(),
      enqueueImportProcess: () => Promise.reject(new Error('queue down')),
    })
    const user = await newUser()

    const response = await upload(
      app,
      user.token,
      file(link('https://example.com/lost', '남지 않는다')),
    )

    expect(response.statusCode).toBe(500)
    expect(await contentsOf(user.id)).toHaveLength(0)
    expect(await db.drizzle.select().from(imports).where(eq(imports.userId, user.id))).toHaveLength(
      0,
    )
  })
})

describe('GET /imports/:id — 진행 상태 (IMP-4)', () => {
  it('전체 대비 처리가 끝난 수를 돌려준다 — 성공과 실패 모두 끝난 것이다', async () => {
    const app = newApp()
    const user = await newUser()
    const created = await uploadOk(
      app,
      user.token,
      file(
        link('https://example.com/p1', '1'),
        link('https://example.com/p2', '2'),
        link('https://example.com/p3', '3'),
      ),
    )
    expect(created.processed).toBe(0)

    const rows = await contentsOf(user.id)
    await db.drizzle
      .update(contents)
      .set({ metadataStatus: 'done' })
      .where(eq(contents.id, rows[0]!.id))
    await db.drizzle
      .update(contents)
      .set({ metadataStatus: 'failed' })
      .where(eq(contents.id, rows[1]!.id))

    const response = await getImport(app, user.token, created.id)

    expect(response.statusCode).toBe(200)
    expect(importSchema.parse(response.json())).toEqual({ ...created, processed: 2 })
  })

  it('남의 가져오기, 없는 것, ID 모양이 아닌 것은 404다', async () => {
    const app = newApp()
    const me = await newUser()
    const other = await newUser()
    const theirs = await uploadOk(app, other.token, file(link('https://example.com/t', 't')))

    for (const id of [theirs.id, randomUUID(), 'not-a-uuid']) {
      const response = await getImport(app, me.token, id)
      expect(response.statusCode).toBe(404)
      expect(errorCode(response)).toBe('NOT_FOUND')
    }
  })

  it('로그인하지 않으면 401이다', async () => {
    expect((await getImport(newApp(), null, randomUUID())).statusCode).toBe(401)
  })

  it('계정을 지우면 가져오기 기록도 지워진다', async () => {
    const app = newApp()
    const [user] = await db.drizzle
      .insert(users)
      .values({ email: `imports-gone-${randomUUID()}@example.com`, paidSince: new Date() })
      .returning()
    const token = await signAccessToken(JWT_SECRET, user!.id, new Date())
    const created = await uploadOk(app, token, file(link('https://example.com/g', 'g')))

    await db.drizzle.delete(users).where(eq(users.id, user!.id))

    expect(await db.drizzle.$count(imports, eq(imports.id, created.id))).toBe(0)
  })
})

describe('가져온 폴더 목록과 폴더 필터 (LIB-6)', () => {
  const folders = async (app: FastifyInstance, token: string | null) =>
    app.inject({ method: 'GET', url: '/contents/folders', headers: auth(token) })

  const foldersOk = async (app: FastifyInstance, token: string) => {
    const response = await folders(app, token)
    expect(response.statusCode).toBe(200)
    return listImportedFoldersResponseSchema.parse(response.json()).folders
  }

  const listIn = async (app: FastifyInstance, token: string, query: string) => {
    const response = await app.inject({
      method: 'GET',
      url: `/contents?${query}`,
      headers: auth(token),
    })
    expect(response.statusCode).toBe(200)
    return listContentsResponseSchema.parse(response.json())
  }

  const SAMPLE = file(
    folder(
      'Bookmarks bar',
      link('https://example.com/bar-1', '바 1', 1700000100),
      folder(
        '개발',
        link('https://example.com/dev-1', '개발 1', 1700000200),
        link('https://example.com/dev-2', '개발 2', 1700000300),
        link('https://example.com/dev-3', '개발 3', 1700000400),
      ),
    ),
    folder('읽을 것', link('https://example.com/read-1', '읽을 것 1', 1700000500)),
    link('https://example.com/loose', '폴더 밖', 1700000600),
  )

  it('가져온 폴더의 목록이 경로와 개수로, 글자순으로 나온다', async () => {
    const app = newApp()
    const user = await newUser()
    await uploadOk(app, user.token, SAMPLE)

    expect(await foldersOk(app, user.token)).toEqual([
      { path: 'Bookmarks bar', count: 1 },
      { path: 'Bookmarks bar / 개발', count: 3 },
      { path: '읽을 것', count: 1 },
    ])
  })

  it('가져온 것이 없으면 빈 목록이고, 직접 저장한 콘텐츠는 폴더가 없다', async () => {
    const app = newApp(okJobs)
    const user = await newUser()
    await app.inject({
      method: 'POST',
      url: '/contents',
      payload: { url: 'https://example.com/direct', source: 'web' },
      headers: auth(user.token),
    })

    expect(await foldersOk(app, user.token)).toEqual([])
  })

  it('휴지통의 콘텐츠는 세지 않고, 휴지통에만 남은 폴더는 나오지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    await uploadOk(app, user.token, SAMPLE)
    const rows = await contentsOf(user.id)
    const trash = (title: string) =>
      app.inject({
        method: 'POST',
        url: `/contents/${rows.find((row) => row.title === title)!.id}/trash`,
        headers: auth(user.token),
      })
    await trash('개발 1')
    await trash('읽을 것 1')

    expect(await foldersOk(app, user.token)).toEqual([
      { path: 'Bookmarks bar', count: 1 },
      { path: 'Bookmarks bar / 개발', count: 2 },
    ])
  })

  it('다른 사용자의 폴더는 보이지 않는다', async () => {
    const app = newApp()
    const me = await newUser()
    const other = await newUser()
    await uploadOk(app, other.token, SAMPLE)

    expect(await foldersOk(app, me.token)).toEqual([])
    expect((await listIn(app, me.token, 'folder=Bookmarks%20bar')).items).toEqual([])
  })

  it('폴더를 지정하면 그 폴더의 콘텐츠만 나온다 — 하위 폴더의 것은 오지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    await uploadOk(app, user.token, SAMPLE)

    const dev = await listIn(
      app,
      user.token,
      `folder=${encodeURIComponent('Bookmarks bar / 개발')}`,
    )
    const bar = await listIn(app, user.token, `folder=${encodeURIComponent('Bookmarks bar')}`)
    const none = await listIn(app, user.token, `folder=${encodeURIComponent('없는 폴더')}`)

    expect(dev.items.map((item) => item.title)).toEqual(['개발 3', '개발 2', '개발 1'])
    expect(bar.items.map((item) => item.title)).toEqual(['바 1'])
    expect(none.items).toEqual([])
  })

  it('폴더 필터는 정렬·쪽 나눔과 함께 쓴다', async () => {
    const app = newApp()
    const user = await newUser()
    await uploadOk(app, user.token, SAMPLE)
    const query = `folder=${encodeURIComponent('Bookmarks bar / 개발')}&sort=oldest&limit=2`

    const first = await listIn(app, user.token, query)
    const second = await listIn(
      app,
      user.token,
      `${query}&cursor=${encodeURIComponent(first.nextCursor!)}`,
    )

    expect(first.items.map((item) => item.title)).toEqual(['개발 1', '개발 2'])
    expect(second.items.map((item) => item.title)).toEqual(['개발 3'])
    expect(second.nextCursor).toBeNull()
  })

  it('폴더를 지정하지 않으면 폴더 밖의 것까지 전부 나온다', async () => {
    const app = newApp()
    const user = await newUser()
    await uploadOk(app, user.token, SAMPLE)

    expect((await listIn(app, user.token, 'limit=100')).items).toHaveLength(6)
  })

  it('빈 folder 는 400이고, 로그인하지 않으면 401이다', async () => {
    const app = newApp()
    const user = await newUser()

    const empty = await app.inject({
      method: 'GET',
      url: '/contents?folder=',
      headers: auth(user.token),
    })
    expect(empty.statusCode).toBe(400)
    expect((await folders(app, null)).statusCode).toBe(401)
  })
})

describe('POST /imports — 체험과 유료 사용자만 (BILL-2)', () => {
  const FILE = file(link('https://example.com/paid-only', 'a'))
  const blockedEvents = async (userId: string) =>
    (await db.drizzle.select().from(events).where(eq(events.userId, userId)))
      .filter((row) => row.type === 'import_blocked')
      .map((row) => row.properties)

  it('체험 사용자는 개수 제한 없이 가져온다', async () => {
    const app = newApp()
    const user = await newUser({ trialStartedAt: new Date(), paidSince: null })

    for (const n of [1, 2]) {
      const result = await uploadOk(app, user.token, file(link(`https://example.com/t${n}`, 't')))
      expect(result.registered).toBe(1)
    }
    expect(await db.drizzle.$count(contents, eq(contents.userId, user.id))).toBe(2)
    expect(await db.drizzle.$count(imports, eq(imports.userId, user.id))).toBe(2)
  })

  it('체험이 끝난 읽기 전용 계정의 요청은 403 PAID_PLAN_REQUIRED이고 아무것도 만들지 않는다', async () => {
    const user = await newUser({
      trialStartedAt: new Date('2026-01-01T00:00:00Z'),
      paidSince: null,
    })

    const response = await upload(newApp(), user.token, FILE)

    expect(response.statusCode).toBe(403)
    expect(errorCode(response)).toBe('PAID_PLAN_REQUIRED')
    expect(await db.drizzle.$count(contents, eq(contents.userId, user.id))).toBe(0)
    expect(await db.drizzle.$count(imports, eq(imports.userId, user.id))).toBe(0)
  })

  it('거부는 파일보다 먼저다 — 형식이 틀린 파일이어도 PAID_PLAN_REQUIRED다', async () => {
    const user = await newUser({
      trialStartedAt: new Date('2026-01-01T00:00:00Z'),
      paidSince: null,
    })

    const response = await upload(newApp(), user.token, '<html>북마크가 아님</html>')

    expect(errorCode(response)).toBe('PAID_PLAN_REQUIRED')
  })

  it('유료 사용자는 횟수 제한 없이 가져온다', async () => {
    const app = newApp()
    const user = await newUser()

    for (const n of [1, 2, 3]) {
      const result = await uploadOk(app, user.token, file(link(`https://example.com/n${n}`, 'n')))
      expect(result.registered).toBe(1)
    }
    expect(await db.drizzle.$count(contents, eq(contents.userId, user.id))).toBe(3)
  })

  it('읽기 전용이 된 뒤에도 이미 가져온 콘텐츠와 가져오기 기록은 남는다', async () => {
    const app = newApp()
    const user = await newUser()
    const created = await uploadOk(app, user.token, FILE)

    await db.drizzle
      .update(users)
      .set({ paidSince: null, trialStartedAt: new Date('2026-01-01T00:00:00Z') })
      .where(eq(users.id, user.id))

    expect((await upload(app, user.token, FILE)).statusCode).toBe(403)
    expect(await db.drizzle.$count(contents, eq(contents.userId, user.id))).toBe(1)
    expect((await getImport(app, user.token, created.id)).statusCode).toBe(200)
  })

  it('읽기 전용 계정의 시도가 그때의 요금제와 함께 기록된다 (계측)', async () => {
    const trial = await newUser({ trialStartedAt: new Date(), paidSince: null })
    const readOnly = await newUser({
      trialStartedAt: new Date('2026-01-01T00:00:00Z'),
      paidSince: null,
    })
    const paid = await newUser()
    const app = newApp()

    await upload(app, trial.token, FILE)
    await upload(app, readOnly.token, FILE)
    await upload(app, paid.token, FILE)

    expect(await blockedEvents(trial.id)).toEqual([])
    expect(await blockedEvents(readOnly.id)).toEqual([{ plan: 'read_only' }])
    expect(await blockedEvents(paid.id)).toEqual([])
  })

  it('요금제는 주입한 시각으로 판정한다 — 체험 마지막 날에는 되고 끝난 뒤에는 거부된다', async () => {
    const user = await newUser({
      trialStartedAt: new Date('2026-06-01T00:00:00Z'),
      paidSince: null,
    })
    const lastDay = newApp(noJobs, () => new Date('2026-06-14T23:00:00Z'))
    const nextDay = newApp(noJobs, () => new Date('2026-06-15T00:00:00Z'))

    expect((await upload(lastDay, user.token, FILE)).statusCode).toBe(201)
    expect(errorCode(await upload(nextDay, user.token, FILE))).toBe('PAID_PLAN_REQUIRED')

    expect(await blockedEvents(user.id)).toEqual([{ plan: 'read_only' }])
  })
})
