import { randomUUID } from 'node:crypto'
import {
  INQUIRY_MESSAGE_MAX_LENGTH,
  createInquiryResponseSchema,
  type CreateInquiryResponse,
} from '@rebomi/api-contract'
import { createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildApp, type BuildAppDeps } from './app.js'
import { signAccessToken } from './auth/tokens.js'
import type { JobQueue } from './jobs.js'
import { createFakeMailSender, type FakeMailSender } from './mail/fake.js'
import { INQUIRY_RATE_LIMIT } from './routes/inquiries.js'

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'test-secret-test-secret-test-secret-0123'
const OPERATOR = 'operator@example.com'

const noJobs: JobQueue = {
  enqueueContentProcess: () => Promise.reject(new Error('문의 경로는 잡을 넣지 않는다')),
  enqueueImportProcess: () => Promise.reject(new Error('문의 경로는 잡을 넣지 않는다')),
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
  // 문의는 사용자 삭제에 딸려 지워진다.
  if (createdUserIds.length > 0) {
    await db.drizzle.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
  }
  await db.close()
})

type AppOptions = {
  /** null이면 메일 설정이 없는 서버다. */
  sender?: FakeMailSender | null
  logger?: BuildAppDeps['logger']
}

function newApp(options: AppOptions = {}): { app: FastifyInstance; sender: FakeMailSender } {
  const sender = options.sender ?? createFakeMailSender()
  const app = buildApp({
    db,
    corsOrigins: ['http://localhost:3000'],
    auth: { jwtSecret: JWT_SECRET, verifiers: {}, secureCookies: false },
    jobs: noJobs,
    logger: options.logger,
    inquiryMail: options.sender === null ? null : { sender, to: OPERATOR },
  })
  apps.push(app)
  return { app, sender }
}

async function newUser(): Promise<{ id: string; email: string; token: string }> {
  const email = `inquiry-${randomUUID()}@example.com`
  const [user] = await db.drizzle.insert(schema.users).values({ email }).returning()
  createdUserIds.push(user!.id)
  return { id: user!.id, email, token: await signAccessToken(JWT_SECRET, user!.id, new Date()) }
}

const send = (app: FastifyInstance, token: string | null, payload: unknown) =>
  app.inject({
    method: 'POST',
    url: '/inquiries',
    payload: payload as object,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })

const inquiriesOf = (userId: string) =>
  db.drizzle.select().from(schema.inquiries).where(eq(schema.inquiries.userId, userId))

type ErrorBody = { error: { code: string; details?: { code: string }[] } }

const INQUIRY = {
  message: '저장한 글이 목록에 안 보여요',
  client: 'ios',
  appVersion: '1.4.0 (123)',
}

describe('POST /inquiries — 문의 접수 (MY-6)', () => {
  it('문의를 DB에 저장하고 201로 ID를 돌려준다', async () => {
    const { app } = newApp()
    const user = await newUser()

    const res = await send(app, user.token, INQUIRY)

    expect(res.statusCode).toBe(201)
    const body = res.json<CreateInquiryResponse>()
    expect(createInquiryResponseSchema.parse(body)).toEqual(body)

    const rows = await inquiriesOf(user.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      id: body.id,
      userId: user.id,
      message: INQUIRY.message,
      client: 'ios',
      appVersion: '1.4.0 (123)',
    })
    expect(rows[0]!.createdAt).toBeInstanceOf(Date)
  })

  it('운영자의 메일로 내용·계정·클라이언트·앱 버전을 보내고, 답장은 계정 이메일로 간다', async () => {
    const { app, sender } = newApp()
    const user = await newUser()

    const res = await send(app, user.token, INQUIRY)

    expect(sender.sent).toHaveLength(1)
    const mail = sender.sent[0]!
    expect(mail.to).toBe(OPERATOR)
    expect(mail.subject).toBe('[Rebomi 문의] ios')
    expect(mail.replyTo).toBe(user.email)
    expect(mail.text).toContain(INQUIRY.message)
    expect(mail.text).toContain(user.email)
    expect(mail.text).toContain('ios')
    expect(mail.text).toContain('1.4.0 (123)')
    expect(mail.text).toContain(res.json<CreateInquiryResponse>().id)
  })

  it('앱 버전 없이도 받는다 — 저장은 null이고 메일에는 알 수 없다고 적는다', async () => {
    const { app, sender } = newApp()
    const user = await newUser()

    const res = await send(app, user.token, { message: '안녕하세요', client: 'web' })

    expect(res.statusCode).toBe(201)
    expect((await inquiriesOf(user.id))[0]).toMatchObject({ client: 'web', appVersion: null })
    expect(sender.sent[0]!.text).toContain('앱 버전: (알 수 없음)')
  })

  it('내용의 앞뒤 공백을 떼고 저장한다', async () => {
    const { app, sender } = newApp()
    const user = await newUser()

    await send(app, user.token, { ...INQUIRY, message: '  \n 앞뒤 공백 \n ' })

    expect((await inquiriesOf(user.id))[0]!.message).toBe('앞뒤 공백')
    expect(sender.sent[0]!.text.startsWith('앞뒤 공백\n')).toBe(true)
  })

  it('메일 발송이 실패해도 문의는 DB에 남고 201이다', async () => {
    const sender = createFakeMailSender()
    sender.failWith(new Error('resend responded 500'))
    const { app } = newApp({ sender })
    const user = await newUser()

    const res = await send(app, user.token, INQUIRY)

    expect(res.statusCode).toBe(201)
    expect(sender.sent).toHaveLength(0)
    const rows = await inquiriesOf(user.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.id).toBe(res.json<CreateInquiryResponse>().id)
    expect(rows[0]!.message).toBe(INQUIRY.message)
  })

  it('메일 설정이 없는 서버는 저장만 하고 201이다', async () => {
    const { app } = newApp({ sender: null })
    const user = await newUser()

    const res = await send(app, user.token, INQUIRY)

    expect(res.statusCode).toBe(201)
    expect(await inquiriesOf(user.id)).toHaveLength(1)
  })

  it('2000자까지 받는다', async () => {
    const { app } = newApp()
    const user = await newUser()
    const message = '가'.repeat(INQUIRY_MESSAGE_MAX_LENGTH)

    const res = await send(app, user.token, { ...INQUIRY, message })

    expect(res.statusCode).toBe(201)
    expect((await inquiriesOf(user.id))[0]!.message).toBe(message)
  })

  it.each([
    ['빈 문의', '', 'too_small'],
    ['공백뿐인 문의', '  \n\t ', 'too_small'],
    ['2000자를 넘는 문의', '가'.repeat(INQUIRY_MESSAGE_MAX_LENGTH + 1), 'too_big'],
  ])(
    '%s는 400 VALIDATION_FAILED로 거부하고 저장도 발송도 하지 않는다',
    async (_, message, code) => {
      const { app, sender } = newApp()
      const user = await newUser()

      const res = await send(app, user.token, { ...INQUIRY, message })

      expect(res.statusCode).toBe(400)
      const body = res.json<ErrorBody>()
      expect(body.error.code).toBe('VALIDATION_FAILED')
      expect(body.error.details?.[0]?.code).toBe(code)
      expect(await inquiriesOf(user.id)).toHaveLength(0)
      expect(sender.sent).toHaveLength(0)
    },
  )

  it.each([
    ['모르는 클라이언트', { ...INQUIRY, client: 'extension' }],
    ['클라이언트 없음', { message: INQUIRY.message }],
    ['너무 긴 앱 버전', { ...INQUIRY, appVersion: '1'.repeat(51) }],
    ['내용 없음', { client: 'web' }],
  ])('%s은 400 VALIDATION_FAILED다', async (_, payload) => {
    const { app } = newApp()
    const user = await newUser()

    const res = await send(app, user.token, payload)

    expect(res.statusCode).toBe(400)
    expect(res.json<ErrorBody>().error.code).toBe('VALIDATION_FAILED')
    expect(await inquiriesOf(user.id)).toHaveLength(0)
  })

  it('로그인하지 않은 요청은 401 UNAUTHORIZED이고 발송하지 않는다', async () => {
    const { app, sender } = newApp()

    const res = await send(app, null, INQUIRY)

    expect(res.statusCode).toBe(401)
    expect(res.json<ErrorBody>().error.code).toBe('UNAUTHORIZED')
    expect(sender.sent).toHaveLength(0)
  })

  it('토큰의 계정이 사라졌으면 401이고 저장하지 않는다', async () => {
    const { app, sender } = newApp()
    const user = await newUser()
    await db.drizzle.delete(schema.users).where(eq(schema.users.id, user.id))

    const res = await send(app, user.token, INQUIRY)

    expect(res.statusCode).toBe(401)
    expect(res.json<ErrorBody>().error.code).toBe('UNAUTHORIZED')
    expect(sender.sent).toHaveLength(0)
  })

  it('계정을 지우면 그 계정의 문의도 지워진다', async () => {
    const { app } = newApp()
    const user = await newUser()
    const other = await newUser()
    await send(app, user.token, INQUIRY)
    await send(app, other.token, INQUIRY)

    await db.drizzle.delete(schema.users).where(eq(schema.users.id, user.id))

    expect(await inquiriesOf(user.id)).toHaveLength(0)
    expect(await inquiriesOf(other.id)).toHaveLength(1)
  })
})

describe('POST /inquiries — 요청 제한', () => {
  it('한 사용자가 10분 한도를 넘겨 보내면 429 RATE_LIMITED이고 저장도 발송도 하지 않는다', async () => {
    const { app, sender } = newApp()
    const user = await newUser()
    for (let n = 0; n < INQUIRY_RATE_LIMIT.max; n += 1) {
      expect((await send(app, user.token, INQUIRY)).statusCode).toBe(201)
    }

    const res = await send(app, user.token, INQUIRY)

    expect(res.statusCode).toBe(429)
    expect(res.json<ErrorBody>().error.code).toBe('RATE_LIMITED')
    expect(await inquiriesOf(user.id)).toHaveLength(INQUIRY_RATE_LIMIT.max)
    expect(sender.sent).toHaveLength(INQUIRY_RATE_LIMIT.max)
  })

  it('사용자별로 센다 — 같은 주소의 다른 사용자는 막히지 않는다', async () => {
    const { app } = newApp()
    const busy = await newUser()
    const other = await newUser()
    for (let n = 0; n < INQUIRY_RATE_LIMIT.max + 1; n += 1) await send(app, busy.token, INQUIRY)

    const res = await send(app, other.token, INQUIRY)

    expect(res.statusCode).toBe(201)
  })

  it('로그인하지 않은 요청은 한도를 넘겨도 401이다 — 세기 전에 거부한다', async () => {
    const { app } = newApp()
    for (let n = 0; n < INQUIRY_RATE_LIMIT.max + 1; n += 1) {
      expect((await send(app, null, INQUIRY)).statusCode).toBe(401)
    }
  })

  it('한도는 이 경로에만 걸린다', async () => {
    const { app } = newApp()
    const user = await newUser()
    for (let n = 0; n < INQUIRY_RATE_LIMIT.max + 1; n += 1) await send(app, user.token, INQUIRY)

    const res = await app.inject({
      method: 'GET',
      url: '/me',
      headers: { authorization: `Bearer ${user.token}` },
    })

    expect(res.statusCode).toBe(200)
  })
})

describe('POST /inquiries — 로그', () => {
  /** 로그에서 찾을 수 있게 다른 데 없는 글자를 넣는다. */
  const MARKER = `문의표식-${randomUUID()}`

  function loggingApp(sender?: FakeMailSender | null) {
    const lines: string[] = []
    const made = newApp({
      sender,
      logger: { level: 'trace', stream: { write: (line: string) => lines.push(line) } },
    })
    return { ...made, lines }
  }

  it('문의 내용과 이메일이 로그에 남지 않는다 — 성공, 발송 실패, 설정 없음, 거부 모두', async () => {
    const failing = createFakeMailSender()
    // 발송기가 오류에 주소를 넣더라도 로그로 새지 않아야 한다.
    failing.failWith(new Error(`cannot deliver to ${OPERATOR}`))
    const ok = loggingApp()
    const failed = loggingApp(failing)
    const unconfigured = loggingApp(null)
    const user = await newUser()
    const message = `${MARKER} 로그인이 안 돼요`

    expect((await send(ok.app, user.token, { ...INQUIRY, message })).statusCode).toBe(201)
    expect((await send(failed.app, user.token, { ...INQUIRY, message })).statusCode).toBe(201)
    expect((await send(unconfigured.app, user.token, { ...INQUIRY, message })).statusCode).toBe(201)
    // 거부되는 요청: 너무 긴 내용, 모르는 클라이언트.
    const tooLong = MARKER + '가'.repeat(INQUIRY_MESSAGE_MAX_LENGTH)
    expect((await send(ok.app, user.token, { ...INQUIRY, message: tooLong })).statusCode).toBe(400)
    expect((await send(ok.app, user.token, { message, client: 'tv' })).statusCode).toBe(400)

    for (const { lines } of [ok, failed, unconfigured]) {
      const log = lines.join('')
      expect(lines.length).toBeGreaterThan(0)
      expect(log).not.toContain(MARKER)
      expect(log).not.toContain(user.email)
      expect(log).not.toContain(OPERATOR)
    }
  })

  it('발송 실패는 문의 ID만 실어 `api: inquiry mail failed` 로 남긴다', async () => {
    const failing = createFakeMailSender()
    failing.failWith(new Error('resend responded 500'))
    const { app, lines } = loggingApp(failing)
    const user = await newUser()

    const res = await send(app, user.token, INQUIRY)

    const entries = lines.map((line) => JSON.parse(line) as Record<string, unknown>)
    const entry = entries.find((item) => item.msg === 'api: inquiry mail failed')
    expect(entry).toBeDefined()
    expect(entry!.inquiryId).toBe(res.json<CreateInquiryResponse>().id)
    expect(entry).not.toHaveProperty('err')
  })

  it('메일 설정이 없어 건너뛴 것을 문의 ID와 함께 남긴다', async () => {
    const { app, lines } = loggingApp(null)
    const user = await newUser()

    const res = await send(app, user.token, INQUIRY)

    const entries = lines.map((line) => JSON.parse(line) as Record<string, unknown>)
    const entry = entries.find((item) => item.msg === 'api: inquiry mail skipped (not configured)')
    expect(entry?.inquiryId).toBe(res.json<CreateInquiryResponse>().id)
  })
})
