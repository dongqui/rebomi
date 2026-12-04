import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { buildApp, type JobQueue } from '@rebomi/api'
import { createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import { createFakeMailSender, type FakeMailSender } from '@rebomi/mail'
import { createResurfacingRoundsHandler } from '@rebomi/worker'
import { afterAll, beforeAll, expect, it } from 'vitest'

/*
 * 회차 메일 → 메일의 수신 거부 링크 → 다음 회차의 연결 검증 (resurfacing.md RES-8,
 * §5 "이메일").
 *
 * 워커가 지은 메일에서 링크를 꺼내 실제 HTTP로 api를 부른다 — 워커가 서명한 토큰을 api가
 * 받아들이는지, 그 뒤 워커가 정말 보내지 않는지를 본다. 메일은 가짜 발송기가 받아 어디로도
 * 나가지 않는다. 로그인(토큰)은 어디에도 쓰지 않는다.
 */

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'e2e-secret-e2e-secret-e2e-secret-0123456'
const UNSUBSCRIBE_SECRET = 'e2e-unsubscribe-secret-0123456789abcdef'
const WEB = 'https://rebomi.example'
const DAY_MS = 24 * 60 * 60 * 1000

const jobs: JobQueue = {
  enqueueContentProcess: () => Promise.resolve(),
  enqueueImportProcess: () => Promise.resolve(),
}

let db: Db
let app: ReturnType<typeof buildApp>
let apiBaseUrl: string
let sender: FakeMailSender
const userIds: string[] = []

/** 오늘에서 `days` 일 떨어진 날의 UTC 정오. 사용자의 시간대를 UTC로 두므로 늘 8시 뒤다. */
function noonUtc(days: number): Date {
  const today = new Date()
  return new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + days, 12),
  )
}

const runRounds = (now: Date) =>
  createResurfacingRoundsHandler({
    db,
    now: () => now,
    log: () => {},
    userIds,
    email: {
      sender,
      webBaseUrl: WEB,
      apiBaseUrl,
      unsubscribeSecret: UNSUBSCRIBE_SECRET,
      intervalMs: 0,
    },
  })()

/** 매일 회차를 받고 메일 수신을 켠 사용자. */
async function newUser(): Promise<{ id: string; email: string }> {
  const [user] = await db.drizzle
    .insert(schema.users)
    .values({
      email: `e2e-mail-${randomUUID()}@example.com`,
      timezone: 'UTC',
      resurfacingFrequency: 'daily',
      resurfacingEmailEnabled: true,
    })
    .returning()
  userIds.push(user!.id)
  return { id: user!.id, email: user!.email }
}

/** 한 달 전에 저장한 콘텐츠 — 후보다. */
async function newContent(userId: string, title: string): Promise<void> {
  const url = `https://e2e-${randomUUID()}.example.com/post`
  await db.drizzle.insert(schema.contents).values({
    userId,
    url,
    normalizedUrl: url,
    domain: new URL(url).hostname,
    title,
    source: 'web',
    resurfacingIncluded: true,
    savedAt: new Date(noonUtc(-1).getTime() - 30 * DAY_MS),
  })
}

const mailsTo = (email: string) => sender.sent.filter((message) => message.to === email)

async function emailEnabledOf(userId: string): Promise<boolean> {
  const [user] = await db.drizzle.select().from(schema.users).where(eq(schema.users.id, userId))
  return user!.resurfacingEmailEnabled
}

beforeAll(async () => {
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL이 없습니다. `cp .env.example .env` 후 docker compose로 DB를 띄우세요.',
    )
  }
  db = createDb(connectionString)
  sender = createFakeMailSender()

  app = buildApp({
    db,
    corsOrigins: [],
    auth: { jwtSecret: JWT_SECRET, verifiers: {}, secureCookies: false },
    jobs,
    resurfacingUnsubscribe: { secret: UNSUBSCRIBE_SECRET, webBaseUrl: WEB },
  })
  await app.listen({ port: 0, host: '127.0.0.1' })
  const { port } = app.server.address() as AddressInfo
  apiBaseUrl = `http://127.0.0.1:${port}`
})

afterAll(async () => {
  await app?.close()
  if (userIds.length > 0) {
    await db.drizzle.delete(schema.users).where(inArray(schema.users.id, userIds))
  }
  await db?.close()
})

it('메일의 수신 거부 링크를 누르면 로그인 없이 꺼지고 다음 회차부터 메일이 가지 않는다', async () => {
  const user = await newUser()
  await newContent(user.id, '어제의 글')

  // 어제의 회차가 메일로 간다.
  expect(await runRounds(noonUtc(-1))).toEqual({ created: 1, mailed: 1, pushed: 0 })
  const [mail] = mailsTo(user.email)
  expect(mail!.text).toContain('어제의 글')

  // 메일 맨 아래의 링크를 누른다. 쿠키도 토큰도 없다.
  const link = mail!.text.match(/http:\/\/127\.0\.0\.1:\d+\S+/)?.[0]
  expect(link).toBeDefined()
  const response = await fetch(link!)
  expect(response.status).toBe(200)
  expect(await response.text()).toContain('메일 수신을 껐어요')
  expect(await emailEnabledOf(user.id)).toBe(false)

  // 오늘의 회차는 만들어지지만 메일은 가지 않는다.
  await newContent(user.id, '오늘의 글')
  expect(await runRounds(noonUtc(0))).toEqual({ created: 1, mailed: 0, pushed: 0 })
  expect(mailsTo(user.email)).toHaveLength(1)
}, 60_000)

it('메일 프로그램의 원클릭 수신 거부(List-Unsubscribe-Post)로도 꺼진다', async () => {
  const user = await newUser()
  await newContent(user.id, '어제의 글')
  await runRounds(noonUtc(-1))
  const [mail] = mailsTo(user.email)

  // RFC 8058: List-Unsubscribe 의 주소로 이 본문을 POST한다.
  expect(mail!.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
  const target = mail!.headers!['List-Unsubscribe']!.replace(/^<|>$/g, '')
  const response = await fetch(target, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'List-Unsubscribe=One-Click',
  })

  expect(response.status).toBe(204)
  expect(await emailEnabledOf(user.id)).toBe(false)

  await newContent(user.id, '오늘의 글')
  expect((await runRounds(noonUtc(0))).mailed).toBe(0)
  expect(mailsTo(user.email)).toHaveLength(1)
}, 60_000)
