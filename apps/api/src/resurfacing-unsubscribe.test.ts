import { randomUUID } from 'node:crypto'
import { and, createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import { UNSUBSCRIBE_PATH, signUnsubscribeToken, unsubscribeUrl } from '@rebomi/mail'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildApp, signAccessToken, type JobQueue } from './index.js'
import { UNSUBSCRIBE_RATE_LIMIT } from './routes/resurfacing-unsubscribe.js'

/*
 * 재노출 메일의 수신 거부 (resurfacing.md §5 "이메일"). 실제 Postgres를 쓴다.
 */

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'test-secret-test-secret-test-secret-0123'
const UNSUBSCRIBE_SECRET = 'test-unsubscribe-secret-0123456789abcdef'
const WEB = 'https://rebomi.example'

const { events, users } = schema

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

function newApp(
  unsubscribe: { secret: string; webBaseUrl?: string } | null = {
    secret: UNSUBSCRIBE_SECRET,
    webBaseUrl: WEB,
  },
): FastifyInstance {
  const app = buildApp({
    db,
    corsOrigins: ['http://localhost:3000'],
    auth: { jwtSecret: JWT_SECRET, verifiers: {}, secureCookies: false },
    jobs,
    resurfacingUnsubscribe: unsubscribe,
  })
  apps.push(app)
  return app
}

async function newUser(emailEnabled = true): Promise<string> {
  const [user] = await db.drizzle
    .insert(users)
    .values({
      email: `unsubscribe-${randomUUID()}@example.com`,
      resurfacingEmailEnabled: emailEnabled,
    })
    .returning()
  createdUserIds.push(user!.id)
  return user!.id
}

async function emailEnabledOf(userId: string): Promise<boolean> {
  const [user] = await db.drizzle.select().from(users).where(eq(users.id, userId))
  return user!.resurfacingEmailEnabled
}

async function disabledEventsOf(userId: string) {
  return db.drizzle
    .select()
    .from(events)
    .where(and(eq(events.userId, userId), eq(events.type, 'resurfacing_email_disabled')))
}

/** 메일에 들어가는 것과 같은 주소에서 경로와 쿼리만. */
const linkOf = (userId: string, lang: 'ko' | 'en' = 'ko', secret = UNSUBSCRIBE_SECRET) => {
  const url = new URL(
    unsubscribeUrl('https://api.example', signUnsubscribeToken(secret, userId), lang),
  )
  return url.pathname + url.search
}

describe(`GET ${UNSUBSCRIBE_PATH} — 메일의 링크`, () => {
  it('로그인 없이 한 번에 수신이 꺼지고 껐다는 화면이 나온다', async () => {
    const app = newApp()
    const userId = await newUser()

    const response = await app.inject({ method: 'GET', url: linkOf(userId) })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toContain('text/html')
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.headers['referrer-policy']).toBe('no-referrer')
    expect(response.body).toContain('메일 수신을 껐어요')
    expect(response.body).toContain(`${WEB}/app/resurfacing`)
    expect(await emailEnabledOf(userId)).toBe(false)
  })

  it('영어 링크면 영어 화면이다', async () => {
    const app = newApp()
    const userId = await newUser()

    const response = await app.inject({ method: 'GET', url: linkOf(userId, 'en') })

    expect(response.statusCode).toBe(200)
    expect(response.body).toContain('Email is turned off')
    expect(response.body).toContain('<html lang="en">')
  })

  it('다른 설정은 건드리지 않는다', async () => {
    const app = newApp()
    const userId = await newUser()
    await db.drizzle
      .update(users)
      .set({ resurfacingFrequency: 'daily', timezone: 'Asia/Seoul' })
      .where(eq(users.id, userId))

    await app.inject({ method: 'GET', url: linkOf(userId) })

    const [user] = await db.drizzle.select().from(users).where(eq(users.id, userId))
    expect(user).toMatchObject({
      resurfacingEmailEnabled: false,
      resurfacingFrequency: 'daily',
      timezone: 'Asia/Seoul',
    })
  })

  it('다시 눌러도 같은 답이고, 알림 해제는 한 번만 기록된다', async () => {
    const app = newApp()
    const userId = await newUser()

    const first = await app.inject({ method: 'GET', url: linkOf(userId) })
    const second = await app.inject({ method: 'GET', url: linkOf(userId) })

    expect(second.statusCode).toBe(200)
    expect(second.body).toBe(first.body)
    expect(await emailEnabledOf(userId)).toBe(false)
    const recorded = await disabledEventsOf(userId)
    expect(recorded).toHaveLength(1)
    expect(recorded[0]!.properties).toEqual({ via: 'mail_link' })
  })

  it('끈 뒤에 설정에서 다시 켤 수 있다 — 링크는 끄기만 한다', async () => {
    const app = newApp()
    const userId = await newUser()
    await app.inject({ method: 'GET', url: linkOf(userId) })

    const token = await signAccessToken(JWT_SECRET, userId, new Date())
    const response = await app.inject({
      method: 'PUT',
      url: '/resurfacing/settings',
      headers: { authorization: `Bearer ${token}` },
      payload: { emailEnabled: true },
    })

    expect(response.statusCode).toBe(200)
    expect(await emailEnabledOf(userId)).toBe(true)
  })

  it('웹 주소를 모르면 설정 링크 없이 답한다', async () => {
    const app = newApp({ secret: UNSUBSCRIBE_SECRET })
    const userId = await newUser()

    const response = await app.inject({ method: 'GET', url: linkOf(userId) })

    expect(response.statusCode).toBe(200)
    expect(response.body).not.toContain('<a ')
  })

  it('HEAD 요청으로는 꺼지지 않는다', async () => {
    const app = newApp()
    const userId = await newUser()

    const response = await app.inject({ method: 'HEAD', url: linkOf(userId) })

    expect(response.statusCode).toBe(404)
    expect(await emailEnabledOf(userId)).toBe(true)
  })
})

describe(`POST ${UNSUBSCRIBE_PATH} — 메일 프로그램의 원클릭 수신 거부 (RFC 8058)`, () => {
  it('폼 본문으로 와도 로그인 없이 꺼지고 204다', async () => {
    const app = newApp()
    const userId = await newUser()

    const response = await app.inject({
      method: 'POST',
      url: linkOf(userId),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'List-Unsubscribe=One-Click',
    })

    expect(response.statusCode).toBe(204)
    expect(await emailEnabledOf(userId)).toBe(false)
    expect((await disabledEventsOf(userId))[0]!.properties).toEqual({ via: 'mail_client' })
  })

  it('multipart 본문이나 본문 없는 요청도 받는다', async () => {
    const app = newApp()
    const first = await newUser()
    const second = await newUser()

    const multipart = await app.inject({
      method: 'POST',
      url: linkOf(first),
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
      payload:
        '--x\r\ncontent-disposition: form-data; name="List-Unsubscribe"\r\n\r\nOne-Click\r\n--x--\r\n',
    })
    const empty = await app.inject({ method: 'POST', url: linkOf(second) })

    expect(multipart.statusCode).toBe(204)
    expect(empty.statusCode).toBe(204)
    expect(await emailEnabledOf(first)).toBe(false)
    expect(await emailEnabledOf(second)).toBe(false)
  })

  it('틀린 토큰은 400이고 아무것도 바뀌지 않는다', async () => {
    const app = newApp()
    const userId = await newUser()

    const response = await app.inject({
      method: 'POST',
      url: linkOf(userId, 'ko', 'another-secret-0123456789abcdefghij'),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'List-Unsubscribe=One-Click',
    })

    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ error: { code: 'VALIDATION_FAILED' } })
    expect(await emailEnabledOf(userId)).toBe(true)
  })
})

describe('틀린 링크', () => {
  it('서명을 바꾼 토큰, 남의 서명을 붙인 토큰, 모양이 다른 값은 모두 같은 400 화면이다', async () => {
    const app = newApp()
    const victim = await newUser()
    const attacker = await newUser()

    const victimToken = signUnsubscribeToken(UNSUBSCRIBE_SECRET, victim)
    const attackerToken = signUnsubscribeToken(UNSUBSCRIBE_SECRET, attacker)
    const forged = `${victimToken.split('.')[0]}.${attackerToken.split('.')[1]}`
    const tampered = victimToken.slice(0, -2) + (victimToken.endsWith('AA') ? 'BB' : 'AA')

    const bodies = new Set<string>()
    for (const token of [forged, tampered, victim, 'abc', '', 'a.b']) {
      const response = await app.inject({
        method: 'GET',
        url: `${UNSUBSCRIBE_PATH}?token=${encodeURIComponent(token)}`,
      })
      expect(response.statusCode).toBe(400)
      expect(response.headers['content-type']).toContain('text/html')
      bodies.add(response.body)
    }
    const missing = await app.inject({ method: 'GET', url: UNSUBSCRIBE_PATH })
    expect(missing.statusCode).toBe(400)
    bodies.add(missing.body)

    expect(bodies.size).toBe(1)
    expect([...bodies][0]).toContain('링크를 확인할 수 없어요')
    expect(await emailEnabledOf(victim)).toBe(true)
    expect(await emailEnabledOf(attacker)).toBe(true)
  })

  it('서명이 맞으면 계정이 지워졌어도 껐다고 답한다 — 계정이 있는지 알려 주지 않는다', async () => {
    const app = newApp()
    const existing = await newUser()
    const deleted = randomUUID()

    const forExisting = await app.inject({ method: 'GET', url: linkOf(existing) })
    const forDeleted = await app.inject({ method: 'GET', url: linkOf(deleted) })

    expect(forDeleted.statusCode).toBe(200)
    expect(forDeleted.body).toBe(forExisting.body)
  })

  it('서명 키가 설정되지 않은 서버는 어떤 링크도 받지 않는다', async () => {
    const app = newApp(null)
    const userId = await newUser()

    const response = await app.inject({ method: 'GET', url: linkOf(userId) })

    expect(response.statusCode).toBe(400)
    expect(await emailEnabledOf(userId)).toBe(true)
  })

  it('요청이 몰리면 429다', async () => {
    const app = newApp()

    let last = 0
    for (let i = 0; i <= UNSUBSCRIBE_RATE_LIMIT.max; i += 1) {
      last = (await app.inject({ method: 'GET', url: `${UNSUBSCRIBE_PATH}?token=x` })).statusCode
    }

    expect(last).toBe(429)
  })
})

describe('재노출 설정에서 끄기', () => {
  it('켜져 있던 메일 수신을 끄면 알림 해제가 기록되고, 이미 꺼져 있으면 남기지 않는다', async () => {
    const app = newApp()
    const userId = await newUser(true)
    const token = await signAccessToken(JWT_SECRET, userId, new Date())
    const put = (payload: unknown) =>
      app.inject({
        method: 'PUT',
        url: '/resurfacing/settings',
        headers: { authorization: `Bearer ${token}` },
        payload: payload as Record<string, unknown>,
      })

    await put({ emailEnabled: false })
    await put({ emailEnabled: false })
    await put({ emailEnabled: true })

    const recorded = await disabledEventsOf(userId)
    expect(recorded).toHaveLength(1)
    expect(recorded[0]!.properties).toEqual({ via: 'settings' })
  })
})
