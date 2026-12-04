import { randomUUID } from 'node:crypto'
import { Writable } from 'node:stream'
import { createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildApp, type BuildAppDeps } from './app.js'
import { signAccessToken } from './auth/tokens.js'
import type { JobQueue } from './jobs.js'

/* 푸시를 받을 기기의 등록과 해제 (resurfacing.md RES-7). 발송은 여기서 다루지 않는다. */

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'test-secret-test-secret-test-secret-0123'

const noJobs: JobQueue = {
  enqueueContentProcess: () => Promise.reject(new Error('푸시 경로는 잡을 넣지 않는다')),
  enqueueImportProcess: () => Promise.reject(new Error('푸시 경로는 잡을 넣지 않는다')),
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
  // 기기 등록은 사용자 삭제에 딸려 지워진다.
  if (createdUserIds.length > 0) {
    await db.drizzle.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
  }
  await db.close()
})

function newApp(options: Pick<BuildAppDeps, 'logger' | 'now'> = {}): FastifyInstance {
  const app = buildApp({
    db,
    corsOrigins: ['http://localhost:3000'],
    auth: { jwtSecret: JWT_SECRET, verifiers: {}, secureCookies: false },
    jobs: noJobs,
    ...options,
  })
  apps.push(app)
  return app
}

async function newUser(): Promise<{ id: string; token: string }> {
  const email = `push-${randomUUID()}@example.com`
  const [user] = await db.drizzle.insert(schema.users).values({ email }).returning()
  createdUserIds.push(user!.id)
  return { id: user!.id, token: await signAccessToken(JWT_SECRET, user!.id, new Date()) }
}

/** 테스트마다 다른 토큰. Expo 토큰의 모양이다. */
const newPushToken = () => `ExponentPushToken[${randomUUID().replaceAll('-', '')}]`

const headersOf = (token: string | null) => (token ? { authorization: `Bearer ${token}` } : {})

const register = (app: FastifyInstance, token: string | null, payload: unknown) =>
  app.inject({
    method: 'PUT',
    url: '/push/devices',
    payload: payload as object,
    headers: headersOf(token),
  })

const remove = (app: FastifyInstance, token: string | null, payload: unknown) =>
  app.inject({
    method: 'POST',
    url: '/push/devices/remove',
    payload: payload as object,
    headers: headersOf(token),
  })

const devicesOf = (userId: string) =>
  db.drizzle.select().from(schema.pushDevices).where(eq(schema.pushDevices.userId, userId))

const deviceWith = (pushToken: string) =>
  db.drizzle.select().from(schema.pushDevices).where(eq(schema.pushDevices.token, pushToken))

type ErrorBody = { error: { code: string } }

describe('PUT /push/devices', () => {
  it('로그인한 사용자의 기기를 등록하고 본문 없는 204를 준다', async () => {
    const app = newApp()
    const user = await newUser()
    const pushToken = newPushToken()

    const res = await register(app, user.token, { token: pushToken, platform: 'android' })

    expect(res.statusCode).toBe(204)
    expect(res.body).toBe('')
    expect(await devicesOf(user.id)).toMatchObject([
      { userId: user.id, token: pushToken, platform: 'android' },
    ])
  })

  it('같은 토큰을 다시 등록해도 한 행이고 등록한 때만 새로 적는다', async () => {
    let at = new Date('2026-12-01T00:00:00.000Z')
    const app = newApp({ now: () => at })
    const user = await newUser()
    const pushToken = newPushToken()

    await register(app, user.token, { token: pushToken, platform: 'ios' })
    at = new Date('2026-12-04T00:00:00.000Z')
    const again = await register(app, user.token, { token: pushToken, platform: 'ios' })

    expect(again.statusCode).toBe(204)
    const rows = await devicesOf(user.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.createdAt.toISOString()).toBe('2026-12-01T00:00:00.000Z')
    expect(rows[0]!.updatedAt.toISOString()).toBe('2026-12-04T00:00:00.000Z')
  })

  it('한 사용자가 기기를 여러 대 등록할 수 있다', async () => {
    const app = newApp()
    const user = await newUser()

    await register(app, user.token, { token: newPushToken(), platform: 'ios' })
    await register(app, user.token, { token: newPushToken(), platform: 'android' })

    expect((await devicesOf(user.id)).map((row) => row.platform).sort()).toEqual(['android', 'ios'])
  })

  it('다른 계정이 등록했던 토큰이면 마지막으로 등록한 계정의 것이 된다', async () => {
    const app = newApp()
    const first = await newUser()
    const second = await newUser()
    const pushToken = newPushToken()
    await register(app, first.token, { token: pushToken, platform: 'android' })

    const res = await register(app, second.token, { token: pushToken, platform: 'android' })

    expect(res.statusCode).toBe(204)
    expect(await devicesOf(first.id)).toEqual([])
    expect(await deviceWith(pushToken)).toMatchObject([{ userId: second.id }])
  })

  it('Expo 토큰의 모양이 아니거나 기기 종류가 없으면 400이고 등록하지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const payloads = [
      { token: 'not-a-token', platform: 'android' },
      { token: 'ExponentPushToken[]', platform: 'android' },
      { token: newPushToken(), platform: 'web' },
      { token: newPushToken() },
      { platform: 'ios' },
      {},
    ]

    for (const payload of payloads) {
      const res = await register(app, user.token, payload)
      expect(res.statusCode, JSON.stringify(payload)).toBe(400)
      expect(res.json<ErrorBody>().error.code).toBe('VALIDATION_FAILED')
    }
    expect(await devicesOf(user.id)).toEqual([])
  })

  it('로그인하지 않으면 401이고 등록하지 않는다', async () => {
    const app = newApp()
    const pushToken = newPushToken()

    const res = await register(app, null, { token: pushToken, platform: 'android' })

    expect(res.statusCode).toBe(401)
    expect(await deviceWith(pushToken)).toEqual([])
  })
})

describe('POST /push/devices/remove', () => {
  it('내 기기의 등록을 지우고 본문 없는 204를 준다', async () => {
    const app = newApp()
    const user = await newUser()
    const pushToken = newPushToken()
    const other = newPushToken()
    await register(app, user.token, { token: pushToken, platform: 'android' })
    await register(app, user.token, { token: other, platform: 'ios' })

    const res = await remove(app, user.token, { token: pushToken })

    expect(res.statusCode).toBe(204)
    expect(res.body).toBe('')
    // 다른 기기의 등록은 그대로다.
    expect((await devicesOf(user.id)).map((row) => row.token)).toEqual([other])
  })

  it('등록한 적 없는 토큰이어도 204다', async () => {
    const app = newApp()
    const user = await newUser()

    expect((await remove(app, user.token, { token: newPushToken() })).statusCode).toBe(204)
  })

  it('다른 사용자는 내 기기의 등록을 지울 수 없다', async () => {
    const app = newApp()
    const me = await newUser()
    const other = await newUser()
    const pushToken = newPushToken()
    await register(app, me.token, { token: pushToken, platform: 'android' })

    const res = await remove(app, other.token, { token: pushToken })

    // 등록이 있는지를 알려 주지 않는다 — 없는 토큰과 같은 답이다.
    expect(res.statusCode).toBe(204)
    expect(await deviceWith(pushToken)).toMatchObject([{ userId: me.id }])
  })

  it('토큰의 모양이 아니면 400이다', async () => {
    const app = newApp()
    const user = await newUser()

    for (const payload of [{ token: 'nope' }, {}]) {
      const res = await remove(app, user.token, payload)
      expect(res.statusCode).toBe(400)
      expect(res.json<ErrorBody>().error.code).toBe('VALIDATION_FAILED')
    }
  })

  it('로그인하지 않으면 401이고 지우지 않는다', async () => {
    const app = newApp()
    const user = await newUser()
    const pushToken = newPushToken()
    await register(app, user.token, { token: pushToken, platform: 'android' })

    const res = await remove(app, null, { token: pushToken })

    expect(res.statusCode).toBe(401)
    expect(await deviceWith(pushToken)).toHaveLength(1)
  })
})

describe('푸시 기기 — 계정과 로그', () => {
  it('계정을 지우면 그 계정의 기기 등록도 지워진다', async () => {
    const app = newApp()
    const user = await newUser()
    const pushToken = newPushToken()
    await register(app, user.token, { token: pushToken, platform: 'android' })

    await db.drizzle.delete(schema.users).where(eq(schema.users.id, user.id))

    expect(await deviceWith(pushToken)).toEqual([])
  })

  it('토큰은 로그에 남지 않는다 — 등록, 해제, 거부된 요청 모두', async () => {
    const lines: string[] = []
    const stream = new Writable({
      write(chunk: Buffer, _encoding, done) {
        lines.push(chunk.toString())
        done()
      },
    })
    const app = newApp({ logger: { level: 'trace', stream } })
    const user = await newUser()
    const secret = randomUUID().replaceAll('-', '')
    const pushToken = `ExponentPushToken[${secret}]`

    await register(app, user.token, { token: pushToken, platform: 'android' })
    await register(app, user.token, { token: pushToken, platform: 'web' })
    await register(app, null, { token: pushToken, platform: 'android' })
    await remove(app, user.token, { token: pushToken })

    expect(lines.length).toBeGreaterThan(0)
    expect(lines.join('')).not.toContain(secret)
  })
})
