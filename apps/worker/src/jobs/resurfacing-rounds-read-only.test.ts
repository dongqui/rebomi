import { randomUUID } from 'node:crypto'
import { createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import { createFakeMailSender, type FakeMailSender, type MailSender } from '@rebomi/mail'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createFakePushSender, type FakePushSender } from '../push/fake.js'
import { PushSendError } from '../push/sender.js'
import { createResurfacingRoundsHandler } from './resurfacing-rounds.js'

/*
 * 읽기 전용 계정의 재노출 (billing.md BILL-7, resurfacing.md §5, Issue #219). 실제 Postgres와
 * 가짜 발송기를 쓴다 — 푸시도 메일도 어디로도 나가지 않는다.
 *
 * 서버 설정 `ENFORCE_READ_ONLY` 가 켜져 있을 때만 끊는다. 핸들러에는 `enforceReadOnly` 로 넘긴다.
 */

const connectionString = process.env.DATABASE_URL

const { contents, pushDevices, resurfacingRoundPushes, resurfacingRounds, users } = schema

const DAY_MS = 24 * 60 * 60 * 1000

// 2026-12-07은 월요일이다.
const seoul = (iso: string) => new Date(`${iso}+09:00`)
const MONDAY_9AM = seoul('2026-12-07T09:00:00')
const MONDAY_915AM = seoul('2026-12-07T09:15:00')
const MONDAY_930AM = seoul('2026-12-07T09:30:00')
const WEDNESDAY_9AM = seoul('2026-12-09T09:00:00')

/** 체험이 끝난 지 오래다 — 결제하지 않았으면 읽기 전용이다. */
const TRIAL_LONG_OVER = new Date(MONDAY_9AM.getTime() - 60 * DAY_MS)
/** 체험이 월요일 9시 10분에 끝난다 — 9시에는 체험이고 9시 15분에는 읽기 전용이다. */
const TRIAL_ENDS_MONDAY_910AM = new Date(seoul('2026-12-07T09:10:00').getTime() - 14 * DAY_MS)

let db: Db
let push: FakePushSender
let mail: FakeMailSender
const createdUserIds: string[] = []

beforeAll(() => {
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL이 없습니다. `cp .env.example .env` 후 docker compose로 DB를 띄우세요.',
    )
  }
  db = createDb(connectionString)
})

beforeEach(() => {
  push = createFakePushSender()
  mail = createFakeMailSender()
})

afterAll(async () => {
  if (createdUserIds.length > 0) {
    await db.drizzle.delete(users).where(inArray(users.id, createdUserIds))
  }
  await db.close()
})

/** 메일 수신에 동의했고 기기 하나를 등록한 사용자. */
async function newUser(values: { trialStartedAt?: Date; paidSince?: Date } = {}) {
  const [user] = await db.drizzle
    .insert(users)
    .values({
      email: `round-read-only-${randomUUID()}@example.com`,
      timezone: 'Asia/Seoul',
      resurfacingEmailEnabled: true,
      ...(values.trialStartedAt ? { trialStartedAt: values.trialStartedAt } : {}),
      ...(values.paidSince ? { paidSince: values.paidSince } : {}),
    })
    .returning()
  createdUserIds.push(user!.id)
  const token = `ExponentPushToken[${randomUUID().replaceAll('-', '')}]`
  await db.drizzle.insert(pushDevices).values({ userId: user!.id, token, platform: 'android' })
  return { id: user!.id, email: user!.email, token }
}

/** 30일 전에 직접 저장한 콘텐츠 — 후보다. */
async function newContent(userId: string): Promise<string> {
  const url = `https://${randomUUID()}.example.com/post`
  const [row] = await db.drizzle
    .insert(contents)
    .values({
      userId,
      url,
      normalizedUrl: url,
      domain: new URL(url).hostname,
      source: 'web',
      resurfacingIncluded: true,
      savedAt: new Date(MONDAY_9AM.getTime() - 30 * DAY_MS),
    })
    .returning()
  return row!.id
}

const run = (
  userIds: string[],
  now: Date,
  options: { enforce: boolean; mailSender?: MailSender },
) =>
  createResurfacingRoundsHandler({
    db,
    now: () => now,
    log: () => {},
    userIds,
    enforceReadOnly: options.enforce,
    push: { sender: push },
    email: {
      sender: options.mailSender ?? mail,
      webBaseUrl: 'https://rebomi.example',
      apiBaseUrl: 'https://api.rebomi.example',
      unsubscribeSecret: 'test-unsubscribe-secret-0123456789abcdef',
      intervalMs: 0,
    },
  })()

async function roundsOf(userId: string) {
  return db.drizzle.select().from(resurfacingRounds).where(eq(resurfacingRounds.userId, userId))
}

async function pushStatusesOf(userId: string) {
  const rows = await db.drizzle
    .select({ status: resurfacingRoundPushes.status })
    .from(resurfacingRoundPushes)
    .innerJoin(resurfacingRounds, eq(resurfacingRounds.id, resurfacingRoundPushes.roundId))
    .where(eq(resurfacingRounds.userId, userId))
  return rows.map((row) => row.status)
}

const pushesTo = (token: string) => push.sent.filter((message) => message.to === token)
const mailsTo = (email: string) => mail.sent.filter((message) => message.to === email)

describe('집행이 켜져 있을 때 (`ENFORCE_READ_ONLY=true`)', () => {
  it('읽기 전용 계정에는 회차를 만들지 않고 푸시도 메일도 보내지 않는다', async () => {
    const user = await newUser({ trialStartedAt: TRIAL_LONG_OVER })
    const contentId = await newContent(user.id)

    const result = await run([user.id], MONDAY_9AM, { enforce: true })

    expect(result).toEqual({ created: 0, mailed: 0, pushed: 0 })
    expect(await roundsOf(user.id)).toEqual([])
    expect(push.batches).toEqual([])
    expect(mail.sent).toHaveLength(0)
    // 고르지 않았으므로 재노출 시각도 적지 않는다 — 유료가 되면 그대로 후보다.
    const [content] = await db.drizzle.select().from(contents).where(eq(contents.id, contentId))
    expect(content!.lastResurfacedAt).toBeNull()
  })

  it('유료가 되면 다음 회차부터 다시 만들어지고 푸시와 메일도 간다', async () => {
    const user = await newUser({ trialStartedAt: TRIAL_LONG_OVER })
    await newContent(user.id)

    expect(await run([user.id], MONDAY_9AM, { enforce: true })).toEqual({
      created: 0,
      mailed: 0,
      pushed: 0,
    })

    await db.drizzle
      .update(users)
      .set({ paidSince: seoul('2026-12-08T12:00:00') })
      .where(eq(users.id, user.id))
    const result = await run([user.id], WEDNESDAY_9AM, { enforce: true })

    expect(result).toEqual({ created: 1, mailed: 1, pushed: 1 })
    expect(await roundsOf(user.id)).toHaveLength(1)
    expect(pushesTo(user.token)).toHaveLength(1)
    expect(mailsTo(user.email)).toHaveLength(1)
  })

  it('체험과 유료 계정은 그대로 받는다', async () => {
    const trial = await newUser({ trialStartedAt: new Date(MONDAY_9AM.getTime() - DAY_MS) })
    const paid = await newUser({
      trialStartedAt: TRIAL_LONG_OVER,
      paidSince: new Date(MONDAY_9AM.getTime() - 10 * DAY_MS),
    })
    await newContent(trial.id)
    await newContent(paid.id)

    const result = await run([trial.id, paid.id], MONDAY_9AM, { enforce: true })

    expect(result).toEqual({ created: 2, mailed: 2, pushed: 2 })
  })

  it('읽기 전용이 되기 전에 만든 회차의 푸시·메일도 보내지 않고, 뒤에 결제해도 가지 않는다', async () => {
    const user = await newUser({ trialStartedAt: TRIAL_ENDS_MONDAY_910AM })
    await newContent(user.id)

    // 9시: 아직 체험이다. 회차는 만들어지지만 발송 서비스가 둘 다 거절해 보낼 것이 남는다.
    push.failWith(new PushSendError('rejected', 'expo push responded 429'))
    const failingMail: MailSender = { send: () => Promise.reject(new Error('resend 500')) }
    const first = await run([user.id], MONDAY_9AM, { enforce: true, mailSender: failingMail })

    expect(first).toEqual({ created: 1, mailed: 0, pushed: 0 })
    expect(await pushStatusesOf(user.id)).toEqual(['pending'])
    expect((await roundsOf(user.id))[0]!.emailStatus).toBe('pending')

    // 9시 15분: 체험이 끝나 읽기 전용이다. 발송 서비스는 돌아왔지만 보내지 않고 닫아 둔다.
    push.failWith(null)
    const second = await run([user.id], MONDAY_915AM, { enforce: true })

    expect(second).toEqual({ created: 0, mailed: 0, pushed: 0 })
    expect(pushesTo(user.token)).toHaveLength(0)
    expect(mailsTo(user.email)).toHaveLength(0)
    expect(await pushStatusesOf(user.id)).toEqual(['skipped'])
    expect((await roundsOf(user.id))[0]!.emailStatus).toBe('none')

    // 9시 30분: 그 사이 결제했다. 닫아 둔 회차는 뒤늦게 가지 않는다.
    await db.drizzle.update(users).set({ paidSince: MONDAY_915AM }).where(eq(users.id, user.id))
    const third = await run([user.id], MONDAY_930AM, { enforce: true })

    expect(third).toEqual({ created: 0, mailed: 0, pushed: 0 })
    expect(pushesTo(user.token)).toHaveLength(0)
    expect(mailsTo(user.email)).toHaveLength(0)
    // 회차 자체는 그대로다 — 홈 피드는 API가 맡는다.
    expect(await roundsOf(user.id)).toHaveLength(1)
  })
})

describe('집행이 꺼져 있을 때 (기본)', () => {
  it('읽기 전용 계정도 지금처럼 회차·푸시·메일을 받는다', async () => {
    const user = await newUser({ trialStartedAt: TRIAL_LONG_OVER })
    await newContent(user.id)

    const result = await run([user.id], MONDAY_9AM, { enforce: false })

    expect(result).toEqual({ created: 1, mailed: 1, pushed: 1 })
    expect(await roundsOf(user.id)).toHaveLength(1)
    expect(pushesTo(user.token)).toHaveLength(1)
    expect(mailsTo(user.email)).toHaveLength(1)
  })

  it('체험이 끝나기 전에 만든 회차의 남은 푸시·메일도 다시 보낸다', async () => {
    const user = await newUser({ trialStartedAt: TRIAL_ENDS_MONDAY_910AM })
    await newContent(user.id)

    push.failWith(new PushSendError('rejected', 'expo push responded 429'))
    const failingMail: MailSender = { send: () => Promise.reject(new Error('resend 500')) }
    await run([user.id], MONDAY_9AM, { enforce: false, mailSender: failingMail })

    push.failWith(null)
    const second = await run([user.id], MONDAY_915AM, { enforce: false })

    expect(second).toEqual({ created: 0, mailed: 1, pushed: 1 })
  })
})
