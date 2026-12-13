import { randomUUID } from 'node:crypto'
import {
  accountSchema,
  contentSchema,
  createContentResponseSchema,
  dataExportSchema,
  listContentsResponseSchema,
  planStatusSchema,
  searchResponseSchema,
} from '@rebomi/api-contract'
import { createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from './app.js'
import { signAccessToken } from './auth/tokens.js'
import type { JobQueue } from './jobs.js'

/**
 * 읽기 전용 계정 (billing.md BILL-1, BILL-7, Issue #218).
 *
 * 체험이나 구독이 끝나고 결제하지 않은 계정이다. 보고·찾고·지우고·내보내고·결제할 수 있지만
 * 새로 저장하거나 가져오거나 메모·재노출 설정을 바꾸지 못한다.
 *
 * 거부는 서버 설정 `ENFORCE_READ_ONLY` 가 켜져 있을 때만 한다. 이 파일의 서버는 따로 말하지
 * 않으면 켜져 있고, 꺼진 서버는 맨 아래에서 본다.
 */

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'test-secret-test-secret-test-secret-0123'

const {
  contents,
  events,
  imports,
  resurfacingRoundItems,
  resurfacingRounds,
  subscriptions,
  users,
} = schema

const okJobs: JobQueue = {
  enqueueContentProcess: () => Promise.resolve(),
  enqueueImportProcess: () => Promise.resolve(),
}

/** 체험이 오래전에 끝난 가입 시각. */
const LONG_AGO = new Date('2026-01-01T00:00:00Z')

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

/** 따로 말하지 않으면 읽기 전용을 집행하는 서버다 (`ENFORCE_READ_ONLY=true`). */
function newApp(now?: () => Date, enforceReadOnly = true): FastifyInstance {
  const app = buildApp({
    now,
    enforceReadOnly,
    db,
    corsOrigins: ['http://localhost:3000'],
    auth: { jwtSecret: JWT_SECRET, verifiers: {}, secureCookies: false },
    jobs: okJobs,
    inquiryMail: null,
  })
  apps.push(app)
  return app
}

type TestUser = { id: string; email: string; token: string }

async function newUser(plan: 'trial' | 'paid' | 'read_only'): Promise<TestUser> {
  const email = `read-only-${randomUUID()}@example.com`
  const [user] = await db.drizzle
    .insert(users)
    .values({
      email,
      trialStartedAt: plan === 'trial' ? new Date() : LONG_AGO,
      paidSince: plan === 'paid' ? new Date('2026-02-01T00:00:00Z') : null,
    })
    .returning()
  createdUserIds.push(user!.id)
  return { id: user!.id, email, token: await signAccessToken(JWT_SECRET, user!.id, new Date()) }
}

/** 콘텐츠를 DB에 바로 넣는다 — 읽기 전용이 되기 전에 저장해 둔 것이다. */
async function seed(
  userId: string,
  values: Partial<typeof contents.$inferInsert> = {},
): Promise<string> {
  const url = values.url ?? `https://example.com/${randomUUID()}`
  const [row] = await db.drizzle
    .insert(contents)
    .values({
      userId,
      url,
      normalizedUrl: url,
      domain: 'example.com',
      source: 'web',
      resurfacingIncluded: true,
      ...(values.archiveState === 'trashed' ? { trashedAt: new Date() } : {}),
      ...values,
    })
    .returning()
  return row!.id
}

const rowOf = async (id: string) =>
  (await db.drizzle.select().from(contents).where(eq(contents.id, id)))[0]

const call = (
  app: FastifyInstance,
  user: TestUser,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) =>
  app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload }),
    headers: { authorization: `Bearer ${user.token}` },
  })

const save = (app: FastifyInstance, user: TestUser, payload: object) =>
  call(app, user, 'POST', '/contents', payload)

const errorCode = (response: { json(): unknown }): string =>
  (response.json() as { error: { code: string } }).error.code

function expectBlocked(response: { statusCode: number; json(): unknown }): void {
  expect(response.statusCode).toBe(403)
  expect(errorCode(response)).toBe('PAID_PLAN_REQUIRED')
}

const eventsOf = async (userId: string, type: string) =>
  (await db.drizzle.select().from(events).where(eq(events.userId, userId)))
    .filter((row) => row.type === type)
    .map((row) => row.properties)

const BOOKMARKS = (url: string) =>
  `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL><p>\n<DT><A HREF="${url}" ADD_DATE="1600000000">북마크</A>\n</DL><p>`

describe('요금제 조회 — 읽기 전용', () => {
  it('체험이 끝나고 결제하지 않은 계정은 read_only 로 조회된다', async () => {
    const app = newApp()
    const user = await newUser('read_only')

    const me = accountSchema.parse((await call(app, user, 'GET', '/me')).json())
    expect(me.plan).toBe('read_only')

    const status = planStatusSchema.parse((await call(app, user, 'GET', '/me/plan')).json())
    expect(status).toEqual({ plan: 'read_only', trial: null, ai: null, subscription: null })
  })

  it('구독이 끝난 계정도 read_only 이고 끝난 구독의 모습은 남는다', async () => {
    const app = newApp()
    const user = await newUser('read_only')
    // 구독 동기화가 권한이 끝난 것을 읽으면 `paid_since` 를 비우고 구독 행은 남긴다.
    await db.drizzle.insert(subscriptions).values({
      userId: user.id,
      store: 'paddle',
      productId: 'rebomi_monthly',
      expiresAt: new Date('2026-06-01T00:00:00Z'),
      willRenew: false,
      syncedAt: new Date('2026-06-01T00:00:01Z'),
    })

    const me = accountSchema.parse((await call(app, user, 'GET', '/me')).json())
    expect(me.plan).toBe('read_only')

    const status = planStatusSchema.parse((await call(app, user, 'GET', '/me/plan')).json())
    expect(status.plan).toBe('read_only')
    expect(status.ai).toBeNull()
    expect(status.subscription).toMatchObject({ status: 'expired', willRenew: false })
  })

  it('체험이 끝나는 시각부터 read_only 다 — 주입한 시각으로 판정한다', async () => {
    const user = await newUser('trial')
    const [row] = await db.drizzle.select().from(users).where(eq(users.id, user.id))
    const end = row!.trialStartedAt.getTime() + 14 * 24 * 60 * 60 * 1000

    const before = newApp(() => new Date(end - 1))
    const after = newApp(() => new Date(end))

    expect((await call(before, user, 'GET', '/me')).json<{ plan: string }>().plan).toBe('trial')
    expect((await call(after, user, 'GET', '/me')).json<{ plan: string }>().plan).toBe('read_only')
    expect(
      (await save(before, user, { url: 'https://example.com/last', source: 'web' })).statusCode,
    ).toBe(201)
    expectBlocked(await save(after, user, { url: 'https://example.com/late', source: 'web' }))
  })
})

describe('POST /contents — 읽기 전용 계정의 저장은 거부된다 (BILL-7)', () => {
  it('새 URL 저장은 403 PAID_PLAN_REQUIRED 이고 아무것도 만들지 않는다', async () => {
    const app = newApp()
    const user = await newUser('read_only')

    expectBlocked(await save(app, user, { url: 'https://example.com/new', source: 'web' }))
    expectBlocked(await save(app, user, { url: 'https://example.com/ext', source: 'extension' }))

    expect(await db.drizzle.$count(contents, eq(contents.userId, user.id))).toBe(0)
  })

  it('공유 텍스트와 본문을 함께 보낸 저장도 거부된다', async () => {
    const app = newApp()
    const user = await newUser('read_only')

    expectBlocked(
      await save(app, user, {
        url: 'https://example.com/shared',
        source: 'mobile',
        sharedText: '공유한 글',
      }),
    )
    expectBlocked(
      await save(app, user, { url: 'https://example.com/body', source: 'extension', body: '본문' }),
    )

    expect(await db.drizzle.$count(contents, eq(contents.userId, user.id))).toBe(0)
  })

  it('이미 저장한 URL을 다시 저장해도 거부되고 저장일과 본문이 바뀌지 않는다', async () => {
    const app = newApp()
    const user = await newUser('read_only')
    const savedAt = new Date('2026-01-05T00:00:00Z')
    const id = await seed(user.id, { url: 'https://example.com/again', savedAt })

    expectBlocked(
      await save(app, user, { url: 'https://example.com/again', source: 'web', body: '새 본문' }),
    )

    const row = await rowOf(id)
    expect(row!.savedAt).toEqual(savedAt)
    expect(row!.extractionLevel).toBe('metadata_only')
    expect(
      await db.drizzle.$count(schema.contentBodies, eq(schema.contentBodies.contentId, id)),
    ).toBe(0)
  })

  it('휴지통에 있는 URL을 다시 저장해도 되살아나지 않는다', async () => {
    const app = newApp()
    const user = await newUser('read_only')
    const id = await seed(user.id, { url: 'https://example.com/gone', archiveState: 'trashed' })

    expectBlocked(await save(app, user, { url: 'https://example.com/gone', source: 'web' }))

    expect((await rowOf(id))!.archiveState).toBe('trashed')
  })

  it('거부는 검증보다 먼저다 — 주소가 틀려도 PAID_PLAN_REQUIRED 다', async () => {
    const app = newApp()
    const user = await newUser('read_only')

    expectBlocked(await save(app, user, { url: 'ftp://example.com', source: 'web' }))
    expectBlocked(await save(app, user, {}))
  })

  it('체험과 유료 사용자의 저장은 받아들여진다', async () => {
    const app = newApp()
    for (const plan of ['trial', 'paid'] as const) {
      const user = await newUser(plan)

      const response = await save(app, user, { url: 'https://example.com/ok', source: 'web' })

      expect(response.statusCode).toBe(201)
      expect(createContentResponseSchema.parse(response.json()).status).toBe('created')
      const again = await save(app, user, { url: 'https://example.com/ok', source: 'web' })
      expect(again.statusCode).toBe(200)
    }
  })

  it('읽기 전용 계정의 저장 시도가 save_blocked 로 기록된다 (계측)', async () => {
    const app = newApp()
    const readOnly = await newUser('read_only')
    const trial = await newUser('trial')
    const paid = await newUser('paid')

    await save(app, readOnly, { url: 'https://example.com/a', source: 'web' })
    await save(app, readOnly, { url: 'https://example.com/b', source: 'extension' })
    await save(app, trial, { url: 'https://example.com/a', source: 'web' })
    await save(app, paid, { url: 'https://example.com/a', source: 'web' })

    expect(await eventsOf(readOnly.id, 'save_blocked')).toEqual([
      { plan: 'read_only' },
      { plan: 'read_only' },
    ])
    // 시도는 그대로 남고, 완료는 남지 않는다.
    expect(await eventsOf(readOnly.id, 'save_attempted')).toHaveLength(2)
    expect(await eventsOf(readOnly.id, 'save_completed')).toEqual([])
    expect(await eventsOf(trial.id, 'save_blocked')).toEqual([])
    expect(await eventsOf(paid.id, 'save_blocked')).toEqual([])
  })
})

describe('POST /imports — 체험·유료만 (BILL-2)', () => {
  const upload = (app: FastifyInstance, user: TestUser, html: string) =>
    call(app, user, 'POST', '/imports', { html })

  it('읽기 전용 계정의 가져오기는 403 PAID_PLAN_REQUIRED 이고 아무것도 만들지 않는다', async () => {
    const app = newApp()
    const user = await newUser('read_only')

    expectBlocked(await upload(app, user, BOOKMARKS('https://example.com/bm')))

    expect(await db.drizzle.$count(contents, eq(contents.userId, user.id))).toBe(0)
    expect(await db.drizzle.$count(imports, eq(imports.userId, user.id))).toBe(0)
    expect(await eventsOf(user.id, 'import_blocked')).toEqual([{ plan: 'read_only' }])
  })

  it('체험과 유료 사용자의 가져오기는 받아들여진다', async () => {
    const app = newApp()
    for (const plan of ['trial', 'paid'] as const) {
      const user = await newUser(plan)

      const response = await upload(app, user, BOOKMARKS('https://example.com/bm'))

      expect(response.statusCode).toBe(201)
      expect(await db.drizzle.$count(contents, eq(contents.userId, user.id))).toBe(1)
      expect(await eventsOf(user.id, 'import_blocked')).toEqual([])
    }
  })
})

describe('읽기 전용 계정이 바꾸지 못하는 것 (billing.md §5)', () => {
  it('메모를 달거나 고치거나 지우지 못한다', async () => {
    const app = newApp()
    const user = await newUser('read_only')
    const id = await seed(user.id, { note: '전에 단 메모' })

    expectBlocked(await call(app, user, 'PUT', `/contents/${id}/note`, { note: '고친 메모' }))
    expectBlocked(await call(app, user, 'DELETE', `/contents/${id}/note`))

    expect((await rowOf(id))!.note).toBe('전에 단 메모')
  })

  it('재노출 설정을 바꾸지 못하고, 조회는 된다', async () => {
    const app = newApp()
    const user = await newUser('read_only')

    for (const patch of [
      { frequency: 'off' },
      { emailEnabled: true },
      { includedFolders: ['개발'] },
      { timezone: 'Asia/Seoul' },
    ]) {
      expectBlocked(await call(app, user, 'PUT', '/resurfacing/settings', patch))
    }

    const settings = await call(app, user, 'GET', '/resurfacing/settings')
    expect(settings.statusCode).toBe(200)
    expect(settings.json()).toMatchObject({ emailEnabled: false, includedFolders: [] })
    const [row] = await db.drizzle.select().from(users).where(eq(users.id, user.id))
    expect(row!.resurfacingFrequency).not.toBe('off')
  })

  it('콘텐츠의 재노출을 중단하거나 포함시키지 못한다', async () => {
    const app = newApp()
    const user = await newUser('read_only')
    const id = await seed(user.id)

    expectBlocked(await call(app, user, 'PUT', `/contents/${id}/resurfacing`, { included: false }))
    expectBlocked(await call(app, user, 'PUT', `/contents/${id}/resurfacing`, { included: true }))

    const row = await rowOf(id)
    expect(row!.resurfacingIncluded).toBe(true)
    expect(row!.resurfacingChoice).toBeNull()
  })

  it('남아 있는 재노출 카드에서는 삭제만 된다', async () => {
    const app = newApp()
    const user = await newUser('read_only')
    const kept = await seed(user.id)
    const trashed = await seed(user.id)
    const [round] = await db.drizzle
      .insert(resurfacingRounds)
      .values({ userId: user.id, roundDate: '2026-01-10' })
      .returning()
    await db.drizzle.insert(resurfacingRoundItems).values([
      { roundId: round!.id, contentId: kept, position: 0 },
      { roundId: round!.id, contentId: trashed, position: 1 },
    ])

    for (const action of ['open', 'view', 'snooze', 'stop']) {
      expectBlocked(await call(app, user, 'POST', `/resurfacing/cards/${kept}/${action}`))
    }
    const row = await rowOf(kept)
    expect(row!.resurfacingChoice).toBeNull()
    expect(row!.resurfacingSnoozedAt).toBeNull()
    expect(row!.resurfacingConfirmedAt).toBeNull()

    const gone = await call(app, user, 'POST', `/resurfacing/cards/${trashed}/trash`)
    expect(gone.statusCode).toBe(200)
    expect(contentSchema.parse(gone.json()).archiveState).toBe('trashed')

    // 피드 조회는 오류가 아니다.
    expect((await call(app, user, 'GET', '/resurfacing/feed')).statusCode).toBe(200)
  })

  it('처리해 둔 재노출 카드는 되돌릴 수 있다 — 삭제·복구와 같은 정리 동작이다', async () => {
    const app = newApp()
    const user = await newUser('read_only')
    const id = await seed(user.id, { resurfacingChoice: 'stopped', resurfacingIncluded: false })
    const [round] = await db.drizzle
      .insert(resurfacingRounds)
      .values({ userId: user.id, roundDate: '2026-01-10' })
      .returning()
    // 읽기 전용이 되기 전에 "재노출 중단"으로 처리해 둔 카드다.
    await db.drizzle.insert(resurfacingRoundItems).values({
      roundId: round!.id,
      contentId: id,
      position: 0,
      handledAt: new Date(),
      handledAction: 'stopped',
      prevIncluded: true,
    })

    const undone = await call(app, user, 'DELETE', `/resurfacing/cards/${id}/action`)

    expect(undone.statusCode).toBe(200)
    const row = await rowOf(id)
    expect(row!.resurfacingChoice).toBeNull()
    expect(row!.resurfacingIncluded).toBe(true)
  })

  it('체험과 유료 사용자는 메모와 재노출 설정을 바꾼다', async () => {
    const app = newApp()
    for (const plan of ['trial', 'paid'] as const) {
      const user = await newUser(plan)
      const id = await seed(user.id)

      expect(
        (await call(app, user, 'PUT', `/contents/${id}/note`, { note: '메모' })).statusCode,
      ).toBe(200)
      expect((await call(app, user, 'DELETE', `/contents/${id}/note`)).statusCode).toBe(200)
      expect(
        (await call(app, user, 'PUT', '/resurfacing/settings', { frequency: 'off' })).statusCode,
      ).toBe(200)
      expect(
        (await call(app, user, 'PUT', `/contents/${id}/resurfacing`, { included: false }))
          .statusCode,
      ).toBe(200)
    }
  })
})

describe('읽기 전용 계정이 할 수 있는 것 (BILL-7)', () => {
  it('목록과 상세를 보고, 이전에 만든 요약이 보인다', async () => {
    const app = newApp()
    const user = await newUser('read_only')
    const id = await seed(user.id, {
      title: '읽기 전용에서도 보이는 글',
      summaryStatus: 'done',
      summary: '전에 만든 요약',
    })

    const list = await call(app, user, 'GET', '/contents')
    expect(list.statusCode).toBe(200)
    expect(listContentsResponseSchema.parse(list.json()).items.map((item) => item.id)).toEqual([id])

    const detail = await call(app, user, 'GET', `/contents/${id}`)
    expect(detail.statusCode).toBe(200)
    expect(contentSchema.parse(detail.json())).toMatchObject({
      id,
      summaryStatus: 'done',
      summary: '전에 만든 요약',
    })
  })

  it('검색은 오류 없이 키워드 결과만 온다', async () => {
    const app = newApp()
    const user = await newUser('read_only')
    const id = await seed(user.id, { title: '수면 습관을 바꾸는 법' })
    await seed(user.id, { title: '다른 글' })

    const response = await call(app, user, 'POST', '/search', { query: '수면 습관' })

    expect(response.statusCode).toBe(200)
    const found = searchResponseSchema.parse(response.json())
    expect(found.mode).toBe('keyword')
    expect(found.items.map((item) => item.content.id)).toEqual([id])
  })

  it('삭제하고 복구한다', async () => {
    const app = newApp()
    const user = await newUser('read_only')
    const id = await seed(user.id)

    const trashed = await call(app, user, 'POST', `/contents/${id}/trash`)
    expect(trashed.statusCode).toBe(200)
    expect(contentSchema.parse(trashed.json()).archiveState).toBe('trashed')

    const restored = await call(app, user, 'POST', `/contents/${id}/restore`)
    expect(restored.statusCode).toBe(200)
    expect(contentSchema.parse(restored.json()).archiveState).toBe('saved')
  })

  it('여러 개를 한 번에 삭제하고, 완전히 지우고, 휴지통을 비운다', async () => {
    const app = newApp()
    const user = await newUser('read_only')
    const [a, b, c] = [await seed(user.id), await seed(user.id), await seed(user.id)]

    const bulk = await call(app, user, 'POST', '/contents/bulk-trash', { ids: [a, b, c] })
    expect(bulk.statusCode).toBe(200)

    expect((await call(app, user, 'DELETE', `/contents/${a}`)).statusCode).toBe(204)
    const emptied = await call(app, user, 'DELETE', '/contents/trash')
    expect(emptied.statusCode).toBe(200)
    expect(emptied.json()).toEqual({ deleted: 2 })
    expect(await db.drizzle.$count(contents, eq(contents.userId, user.id))).toBe(0)
  })

  it('데이터를 내보낸다', async () => {
    const app = newApp()
    const user = await newUser('read_only')
    await seed(user.id, { url: 'https://example.com/export-me', note: '메모' })

    const response = await call(app, user, 'GET', '/me/export')

    expect(response.statusCode).toBe(200)
    const file = dataExportSchema.parse(response.json())
    expect(file.contents.map((item) => item.url)).toEqual(['https://example.com/export-me'])
  })

  it('이름을 고치고 문의를 보낸다', async () => {
    const app = newApp()
    const user = await newUser('read_only')

    const renamed = await call(app, user, 'PUT', '/me/name', { name: '새 이름' })
    expect(renamed.statusCode).toBe(200)
    expect(accountSchema.parse(renamed.json()).name).toBe('새 이름')

    const inquiry = await call(app, user, 'POST', '/inquiries', {
      message: '결제하고 싶어요',
      client: 'web',
    })
    expect(inquiry.statusCode).toBe(201)
  })

  it('계정을 지운다', async () => {
    const app = newApp()
    const user = await newUser('read_only')
    await seed(user.id)

    const response = await call(app, user, 'POST', '/me/delete', { email: user.email })

    expect(response.statusCode).toBe(204)
    expect(await db.drizzle.$count(users, eq(users.id, user.id))).toBe(0)
  })
})

describe('ENFORCE_READ_ONLY 가 꺼진 서버 (기본) — 결제가 열리기 전', () => {
  /** 설정을 주지 않은 서버. 기본은 꺼짐이다. */
  function offApp(): FastifyInstance {
    const app = buildApp({
      db,
      corsOrigins: ['http://localhost:3000'],
      auth: { jwtSecret: JWT_SECRET, verifiers: {}, secureCookies: false },
      jobs: okJobs,
      inquiryMail: null,
    })
    apps.push(app)
    return app
  }

  it('요금제는 그대로 read_only 로 조회된다', async () => {
    const app = offApp()
    const user = await newUser('read_only')

    expect((await call(app, user, 'GET', '/me')).json<{ plan: string }>().plan).toBe('read_only')
    const status = planStatusSchema.parse((await call(app, user, 'GET', '/me/plan')).json())
    expect(status).toEqual({ plan: 'read_only', trial: null, ai: null, subscription: null })
  })

  it('읽기 전용 계정의 저장이 받아들여지고 save_blocked 는 남지 않는다', async () => {
    const app = offApp()
    const user = await newUser('read_only')

    const created = await save(app, user, { url: 'https://example.com/off', source: 'web' })
    expect(created.statusCode).toBe(201)
    const again = await save(app, user, {
      url: 'https://example.com/off',
      source: 'mobile',
      sharedText: '공유한 글',
    })
    expect(again.statusCode).toBe(200)

    expect(await db.drizzle.$count(contents, eq(contents.userId, user.id))).toBe(1)
    expect(await eventsOf(user.id, 'save_blocked')).toEqual([])
    expect(await eventsOf(user.id, 'save_completed')).toHaveLength(2)
  })

  it('명시적으로 끈 서버(false)도 같다', async () => {
    const app = newApp(undefined, false)
    const user = await newUser('read_only')

    expect(
      (await save(app, user, { url: 'https://example.com/false', source: 'web' })).statusCode,
    ).toBe(201)
  })

  it('읽기 전용 계정의 가져오기는 꺼져 있어도 거부되고 import_blocked 가 남는다', async () => {
    const app = offApp()
    const user = await newUser('read_only')

    expectBlocked(
      await call(app, user, 'POST', '/imports', { html: BOOKMARKS('https://example.com/bm') }),
    )

    expect(await db.drizzle.$count(contents, eq(contents.userId, user.id))).toBe(0)
    expect(await db.drizzle.$count(imports, eq(imports.userId, user.id))).toBe(0)
    expect(await eventsOf(user.id, 'import_blocked')).toEqual([{ plan: 'read_only' }])
  })

  it('체험과 유료 사용자의 가져오기는 받아들여진다', async () => {
    const app = offApp()
    for (const plan of ['trial', 'paid'] as const) {
      const user = await newUser(plan)

      const response = await call(app, user, 'POST', '/imports', {
        html: BOOKMARKS('https://example.com/bm'),
      })

      expect(response.statusCode).toBe(201)
    }
  })

  it('읽기 전용 계정이 메모와 재노출 설정을 바꾸고 카드에서 다른 일도 한다', async () => {
    const app = offApp()
    const user = await newUser('read_only')
    const id = await seed(user.id)
    const [round] = await db.drizzle
      .insert(resurfacingRounds)
      .values({ userId: user.id, roundDate: '2026-01-10' })
      .returning()
    await db.drizzle
      .insert(resurfacingRoundItems)
      .values({ roundId: round!.id, contentId: id, position: 0 })

    const ok = async (method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
      expect((await call(app, user, method, url, payload)).statusCode).toBe(200)

    await ok('PUT', `/contents/${id}/note`, { note: '메모' })
    await ok('DELETE', `/contents/${id}/note`)
    await ok('PUT', '/resurfacing/settings', { frequency: 'off' })
    await ok('PUT', `/contents/${id}/resurfacing`, { included: true })
    await ok('POST', `/resurfacing/cards/${id}/open`)
    await ok('POST', `/resurfacing/cards/${id}/snooze`)
  })
})
