import { randomUUID } from 'node:crypto'
import {
  contentSchema,
  importSchema,
  resurfacingSettingsSchema,
  type Content,
  type ResurfacingSettings,
} from '@rebomi/api-contract'
import { and, createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildApp, signAccessToken, type JobQueue } from './index.js'

/*
 * 재노출 설정과 콘텐츠별 중단·포함 (resurfacing.md RES-3, RES-6). 실제 Postgres를 쓴다.
 */

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'test-secret-test-secret-test-secret-0123'

const { contents, events, resurfacingFolders, users } = schema

const jobs: JobQueue = {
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

function newApp(): FastifyInstance {
  const app = buildApp({
    db,
    corsOrigins: ['http://localhost:3000'],
    auth: { jwtSecret: JWT_SECRET, verifiers: {}, secureCookies: false },
    jobs,
  })
  apps.push(app)
  return app
}

async function newUser(): Promise<{ id: string; token: string }> {
  const [user] = await db.drizzle
    .insert(users)
    // 폴더 테스트가 북마크를 가져온다 — 가져오기는 유료만 한다.
    .values({ email: `resurfacing-${randomUUID()}@example.com`, paidSince: new Date() })
    .returning()
  createdUserIds.push(user!.id)
  return { id: user!.id, token: await signAccessToken(JWT_SECRET, user!.id, new Date()) }
}

const auth = (token: string | null) => (token ? { authorization: `Bearer ${token}` } : {})

const getSettings = (app: FastifyInstance, token: string | null) =>
  app.inject({ method: 'GET', url: '/resurfacing/settings', headers: auth(token) })

const putSettings = (app: FastifyInstance, token: string | null, payload: unknown) =>
  app.inject({
    method: 'PUT',
    url: '/resurfacing/settings',
    payload: payload as object,
    headers: auth(token),
  })

async function putSettingsOk(
  app: FastifyInstance,
  token: string,
  payload: unknown,
): Promise<ResurfacingSettings> {
  const response = await putSettings(app, token, payload)
  expect(response.statusCode).toBe(200)
  return resurfacingSettingsSchema.parse(response.json())
}

const setResurfacing = (app: FastifyInstance, token: string | null, id: string, payload: unknown) =>
  app.inject({
    method: 'PUT',
    url: `/contents/${id}/resurfacing`,
    payload: payload as object,
    headers: auth(token),
  })

const errorCode = (response: { json(): unknown }): string =>
  (response.json() as { error: { code: string } }).error.code

async function save(app: FastifyInstance, token: string, url: string): Promise<Content> {
  const response = await app.inject({
    method: 'POST',
    url: '/contents',
    payload: { url, source: 'web' },
    headers: auth(token),
  })
  expect(response.statusCode).toBe(201)
  return contentSchema.parse((response.json() as { content: unknown }).content)
}

const link = (url: string) => `<DT><A HREF="${url}" ADD_DATE="1600000000">${url}</A>`
const folder = (name: string, ...lines: string[]) =>
  `<DT><H3>${name}</H3>\n<DL><p>\n${lines.join('\n')}\n</DL><p>`
const file = (...lines: string[]) =>
  `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n${lines.join('\n')}\n</DL><p>`

async function importFile(app: FastifyInstance, token: string, html: string): Promise<void> {
  const response = await app.inject({
    method: 'POST',
    url: '/imports',
    payload: { html },
    headers: auth(token),
  })
  expect(response.statusCode).toBe(201)
  importSchema.parse(response.json())
}

/** 주소 → 재노출 포함 여부. */
async function includedByUrl(userId: string): Promise<Record<string, boolean>> {
  const rows = await db.drizzle.select().from(contents).where(eq(contents.userId, userId))
  return Object.fromEntries(rows.map((row) => [row.url, row.resurfacingIncluded]))
}

const eventsOf = (userId: string, type: string) =>
  db.drizzle
    .select()
    .from(events)
    .where(and(eq(events.userId, userId), eq(events.type, type)))

describe('GET /resurfacing/settings', () => {
  it('정한 적 없으면 주 3회, 포함한 폴더 없음, 시간대 없음, 이메일 수신 꺼짐이다', async () => {
    const app = newApp()
    const user = await newUser()

    const response = await getSettings(app, user.token)

    expect(response.statusCode).toBe(200)
    expect(resurfacingSettingsSchema.parse(response.json())).toEqual({
      frequency: 'thrice_weekly',
      includedFolders: [],
      timezone: null,
      emailEnabled: false,
    })
  })

  it('로그인하지 않으면 401이다', async () => {
    const response = await getSettings(newApp(), null)

    expect(response.statusCode).toBe(401)
    expect(errorCode(response)).toBe('UNAUTHORIZED')
  })
})

describe('PUT /resurfacing/settings', () => {
  it('빈도를 바꾸면 저장되고 다시 조회해도 그 값이다', async () => {
    const app = newApp()
    const user = await newUser()

    for (const frequency of ['off', 'weekly', 'daily', 'thrice_weekly'] as const) {
      expect((await putSettingsOk(app, user.token, { frequency })).frequency).toBe(frequency)
      expect(resurfacingSettingsSchema.parse((await getSettings(app, user.token)).json())).toEqual({
        frequency,
        includedFolders: [],
        timezone: null,
        emailEnabled: false,
      })
    }
  })

  it('보낸 항목만 바꾼다', async () => {
    const app = newApp()
    const user = await newUser()

    await putSettingsOk(app, user.token, {
      frequency: 'daily',
      includedFolders: ['개발'],
      timezone: 'America/New_York',
    })
    const afterTimezone = await putSettingsOk(app, user.token, { timezone: 'Asia/Seoul' })
    const afterFrequency = await putSettingsOk(app, user.token, { frequency: 'weekly' })

    expect(afterTimezone).toEqual({
      frequency: 'daily',
      includedFolders: ['개발'],
      timezone: 'Asia/Seoul',
      emailEnabled: false,
    })
    expect(afterFrequency).toEqual({
      frequency: 'weekly',
      includedFolders: ['개발'],
      timezone: 'Asia/Seoul',
      emailEnabled: false,
    })
  })

  it('이메일 수신을 켜고 끌 수 있고 다시 조회해도 그 값이다 — 다른 항목은 그대로다 (RES-8)', async () => {
    const app = newApp()
    const user = await newUser()
    const other = await newUser()
    await putSettingsOk(app, user.token, { frequency: 'weekly', includedFolders: ['개발'] })

    const on = await putSettingsOk(app, user.token, { emailEnabled: true })
    expect(on).toEqual({
      frequency: 'weekly',
      includedFolders: ['개발'],
      timezone: null,
      emailEnabled: true,
    })
    expect(resurfacingSettingsSchema.parse((await getSettings(app, user.token)).json())).toEqual(on)
    // 다른 항목을 바꿔도 수신 여부는 남는다.
    expect((await putSettingsOk(app, user.token, { frequency: 'daily' })).emailEnabled).toBe(true)
    // 다른 사용자는 꺼진 채다.
    expect(
      resurfacingSettingsSchema.parse((await getSettings(app, other.token)).json()).emailEnabled,
    ).toBe(false)

    const off = await putSettingsOk(app, user.token, { emailEnabled: false })
    expect(off.emailEnabled).toBe(false)
    expect(
      resurfacingSettingsSchema.parse((await getSettings(app, user.token)).json()).emailEnabled,
    ).toBe(false)
  })

  it('포함한 폴더는 통째로 바뀌고 글자순으로 온다 — 겹친 것은 하나로', async () => {
    const app = newApp()
    const user = await newUser()

    const first = await putSettingsOk(app, user.token, { includedFolders: ['b', 'a', 'b'] })
    const second = await putSettingsOk(app, user.token, { includedFolders: ['c'] })
    const cleared = await putSettingsOk(app, user.token, { includedFolders: [] })

    expect(first.includedFolders).toEqual(['a', 'b'])
    expect(second.includedFolders).toEqual(['c'])
    expect(cleared.includedFolders).toEqual([])
    expect(
      await db.drizzle
        .select()
        .from(resurfacingFolders)
        .where(eq(resurfacingFolders.userId, user.id)),
    ).toHaveLength(0)
  })

  it('다른 사용자의 설정은 바뀌지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const other = await newUser()

    await putSettingsOk(app, user.token, { frequency: 'off', includedFolders: ['개발'] })

    expect(resurfacingSettingsSchema.parse((await getSettings(app, other.token)).json())).toEqual({
      frequency: 'thrice_weekly',
      includedFolders: [],
      timezone: null,
      emailEnabled: false,
    })
  })

  it('빈도를 바꾸면 이전 값과 새 값이 기록되고, 같은 값이면 기록하지 않는다 (계측)', async () => {
    const app = newApp()
    const user = await newUser()

    await putSettingsOk(app, user.token, { frequency: 'daily' })
    await putSettingsOk(app, user.token, { frequency: 'daily' })
    await putSettingsOk(app, user.token, { timezone: 'Asia/Seoul' })

    const recorded = await eventsOf(user.id, 'resurfacing_frequency_changed')
    expect(recorded).toHaveLength(1)
    expect(recorded[0]!.properties).toEqual({ from: 'thrice_weekly', to: 'daily' })
  })

  it('바꿀 항목이 없거나 값이 틀리면 400이고 아무것도 바뀌지 않는다', async () => {
    const app = newApp()
    const user = await newUser()

    for (const payload of [
      {},
      { frequency: 'hourly' },
      { timezone: 'Seoul' },
      { includedFolders: [''] },
      { includedFolders: 'a' },
      { emailEnabled: 'yes' },
    ]) {
      const response = await putSettings(app, user.token, payload)
      expect(response.statusCode).toBe(400)
      expect(errorCode(response)).toBe('VALIDATION_FAILED')
    }
    expect(resurfacingSettingsSchema.parse((await getSettings(app, user.token)).json())).toEqual({
      frequency: 'thrice_weekly',
      includedFolders: [],
      timezone: null,
      emailEnabled: false,
    })
  })

  it('로그인하지 않으면 401이다', async () => {
    const response = await putSettings(newApp(), null, { frequency: 'off' })

    expect(response.statusCode).toBe(401)
  })
})

describe('가져온 폴더를 재노출에 포함 (RES-3)', () => {
  const DEV = 'https://example.com/dev'
  const COOK = 'https://example.com/cook'
  const LOOSE = 'https://example.com/loose'
  const html = file(folder('개발', link(DEV)), folder('요리', link(COOK)), link(LOOSE))

  it('폴더를 포함시키면 그 폴더의 콘텐츠만 재노출 포함이 되고, 빼면 되돌아간다', async () => {
    const app = newApp()
    const user = await newUser()
    await importFile(app, user.token, html)
    expect(await includedByUrl(user.id)).toEqual({ [DEV]: false, [COOK]: false, [LOOSE]: false })

    await putSettingsOk(app, user.token, { includedFolders: ['개발'] })
    expect(await includedByUrl(user.id)).toEqual({ [DEV]: true, [COOK]: false, [LOOSE]: false })

    await putSettingsOk(app, user.token, { includedFolders: ['요리'] })
    expect(await includedByUrl(user.id)).toEqual({ [DEV]: false, [COOK]: true, [LOOSE]: false })

    await putSettingsOk(app, user.token, { includedFolders: [] })
    expect(await includedByUrl(user.id)).toEqual({ [DEV]: false, [COOK]: false, [LOOSE]: false })
  })

  it('직접 저장한 콘텐츠와 콘텐츠별로 정한 것은 폴더 설정에 바뀌지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    await importFile(app, user.token, html)
    const direct = await save(app, user.token, 'https://example.com/direct')
    const rows = await db.drizzle.select().from(contents).where(eq(contents.userId, user.id))
    const dev = rows.find((row) => row.url === DEV)!
    const cook = rows.find((row) => row.url === COOK)!

    // 포함될 폴더의 것은 중단하고, 포함되지 않을 폴더의 것은 하나만 포함시킨다.
    await setResurfacing(app, user.token, dev.id, { included: false })
    await setResurfacing(app, user.token, cook.id, { included: true })
    await putSettingsOk(app, user.token, { includedFolders: ['개발'] })
    await putSettingsOk(app, user.token, { includedFolders: [] })

    expect(await includedByUrl(user.id)).toEqual({
      [DEV]: false,
      [COOK]: true,
      [LOOSE]: false,
      [direct.url]: true,
    })
  })

  it('이미 포함시킨 폴더로 새로 가져온 콘텐츠는 포함으로 시작한다', async () => {
    const app = newApp()
    const user = await newUser()
    await putSettingsOk(app, user.token, { includedFolders: ['개발'] })

    await importFile(app, user.token, html)

    expect(await includedByUrl(user.id)).toEqual({ [DEV]: true, [COOK]: false, [LOOSE]: false })
  })
})

describe('PUT /contents/:id/resurfacing — 콘텐츠별 중단·포함 (RES-3)', () => {
  it('중단하면 재노출 포함 여부가 꺼지고, 다시 포함시키면 켜진다', async () => {
    const app = newApp()
    const user = await newUser()
    const content = await save(app, user.token, 'https://example.com/stop-me')
    expect(content.resurfacingIncluded).toBe(true)

    const stopped = await setResurfacing(app, user.token, content.id, { included: false })
    expect(stopped.statusCode).toBe(200)
    expect(contentSchema.parse(stopped.json())).toMatchObject({
      id: content.id,
      resurfacingIncluded: false,
    })
    const [row] = await db.drizzle.select().from(contents).where(eq(contents.id, content.id))
    expect(row!.resurfacingChoice).toBe('stopped')

    const included = await setResurfacing(app, user.token, content.id, { included: true })
    expect(contentSchema.parse(included.json()).resurfacingIncluded).toBe(true)
    const [again] = await db.drizzle.select().from(contents).where(eq(contents.id, content.id))
    expect(again!.resurfacingChoice).toBe('included')
  })

  it('가져온 콘텐츠를 하나만 포함시킬 수 있다', async () => {
    const app = newApp()
    const user = await newUser()
    await importFile(app, user.token, file(link('https://example.com/one')))
    const [row] = await db.drizzle.select().from(contents).where(eq(contents.userId, user.id))

    const response = await setResurfacing(app, user.token, row!.id, { included: true })

    expect(contentSchema.parse(response.json()).resurfacingIncluded).toBe(true)
  })

  it('보관 상태 같은 다른 축은 바뀌지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const content = await save(app, user.token, 'https://example.com/axes')

    const response = await setResurfacing(app, user.token, content.id, { included: false })

    expect(contentSchema.parse(response.json())).toEqual({ ...content, resurfacingIncluded: false })
  })

  it('중단은 한 번만 기록된다 — 같은 요청을 다시 보내도 오류가 아니다 (계측)', async () => {
    const app = newApp()
    const user = await newUser()
    const content = await save(app, user.token, 'https://example.com/twice')

    const first = await setResurfacing(app, user.token, content.id, { included: false })
    const second = await setResurfacing(app, user.token, content.id, { included: false })

    expect(first.statusCode).toBe(200)
    expect(second.statusCode).toBe(200)
    const recorded = await eventsOf(user.id, 'resurfacing_stopped')
    expect(recorded).toHaveLength(1)
    expect(recorded[0]!.contentId).toBe(content.id)
  })

  it('남의 콘텐츠, 없는 것, 휴지통의 것, ID 모양이 아닌 것은 404이고 바뀌지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const other = await newUser()
    const theirs = await save(app, other.token, 'https://example.com/theirs')
    const trashed = await save(app, user.token, 'https://example.com/trashed')
    await app.inject({
      method: 'POST',
      url: `/contents/${trashed.id}/trash`,
      headers: auth(user.token),
    })

    for (const id of [theirs.id, randomUUID(), trashed.id, 'not-a-uuid']) {
      const response = await setResurfacing(app, user.token, id, { included: false })
      expect(response.statusCode).toBe(404)
      expect(errorCode(response)).toBe('NOT_FOUND')
    }
    expect((await includedByUrl(other.id))[theirs.url]).toBe(true)
    expect((await includedByUrl(user.id))[trashed.url]).toBe(true)
  })

  it('값이 틀리면 400, 로그인하지 않으면 401이다', async () => {
    const app = newApp()
    const user = await newUser()
    const content = await save(app, user.token, 'https://example.com/bad')

    const bad = await setResurfacing(app, user.token, content.id, { included: 'no' })
    const anonymous = await setResurfacing(app, null, content.id, { included: false })

    expect(bad.statusCode).toBe(400)
    expect(errorCode(bad)).toBe('VALIDATION_FAILED')
    expect(anonymous.statusCode).toBe(401)
  })
})
