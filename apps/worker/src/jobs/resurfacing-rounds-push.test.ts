import { randomUUID } from 'node:crypto'
import type { Locale, ResurfacingFrequency } from '@rebomi/core'
import { createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import { createFakeMailSender } from '@rebomi/mail'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createFakePushSender, type FakePushSender } from '../push/fake.js'
import { PUSH_MAX_BATCH, PushSendError, type PushSender } from '../push/sender.js'
import { RESURFACING_PUSH_MAX_ATTEMPTS } from '../resurfacing-push.js'
import { createResurfacingRoundsHandler } from './resurfacing-rounds.js'

/*
 * 재노출 푸시 (resurfacing.md RES-7, §5 "알림"). 실제 Postgres와 가짜 발송기를 쓴다 —
 * 푸시는 어디로도 나가지 않는다.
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

let db: Db
let sender: FakePushSender
let logs: string[]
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
  sender = createFakePushSender()
  logs = []
})

afterAll(async () => {
  if (createdUserIds.length > 0) {
    await db.drizzle.delete(users).where(inArray(users.id, createdUserIds))
  }
  await db.close()
})

type UserValues = {
  frequency?: ResurfacingFrequency
  locale?: Locale
  trialStartedAt?: Date
  emailEnabled?: boolean
}

async function newUser(values: UserValues = {}): Promise<{ id: string; email: string }> {
  const [user] = await db.drizzle
    .insert(users)
    .values({
      email: `round-push-${randomUUID()}@example.com`,
      timezone: 'Asia/Seoul',
      resurfacingEmailEnabled: values.emailEnabled ?? false,
      ...(values.frequency ? { resurfacingFrequency: values.frequency } : {}),
      ...(values.locale ? { locale: values.locale } : {}),
      ...(values.trialStartedAt ? { trialStartedAt: values.trialStartedAt } : {}),
    })
    .returning()
  createdUserIds.push(user!.id)
  return { id: user!.id, email: user!.email }
}

/** 기본은 30일 전에 직접 저장한 콘텐츠 — 후보다. */
async function newContent(
  userId: string,
  values: Partial<typeof contents.$inferInsert> = {},
): Promise<string> {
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
      ...values,
    })
    .returning()
  return row!.id
}

const newToken = () => `ExponentPushToken[${randomUUID().replaceAll('-', '')}]`

/** 푸시를 받겠다고 한 기기 하나. 토큰을 돌려준다. */
async function newDevice(userId: string, platform: 'ios' | 'android' = 'android') {
  const token = newToken()
  await db.drizzle.insert(pushDevices).values({ userId, token, platform })
  return token
}

type RunOptions = { push?: PushSender | null; email?: ReturnType<typeof createFakeMailSender> }

const run = (userIds: string[], now: Date, options: RunOptions = {}) => {
  const pushSender = options.push === undefined ? sender : options.push
  return createResurfacingRoundsHandler({
    db,
    now: () => now,
    log: (message, context) => logs.push(`${message} ${JSON.stringify(context ?? '')}`),
    userIds,
    ...(pushSender ? { push: { sender: pushSender } } : {}),
    ...(options.email
      ? {
          email: {
            sender: options.email,
            webBaseUrl: 'https://rebomi.example',
            apiBaseUrl: 'https://api.rebomi.example',
            unsubscribeSecret: 'test-unsubscribe-secret-0123456789abcdef',
            intervalMs: 0,
          },
        }
      : {}),
  })()
}

const sentTo = (token: string) => sender.sent.filter((message) => message.to === token)

async function pushesOf(userId: string) {
  return db.drizzle
    .select({
      status: resurfacingRoundPushes.status,
      attempts: resurfacingRoundPushes.attempts,
      sentAt: resurfacingRoundPushes.sentAt,
      token: pushDevices.token,
    })
    .from(resurfacingRoundPushes)
    .innerJoin(resurfacingRounds, eq(resurfacingRounds.id, resurfacingRoundPushes.roundId))
    .innerJoin(pushDevices, eq(pushDevices.id, resurfacingRoundPushes.deviceId))
    .where(eq(resurfacingRounds.userId, userId))
}

async function devicesOf(userId: string) {
  return db.drizzle.select().from(pushDevices).where(eq(pushDevices.userId, userId))
}

describe('회차를 푸시로 알리기', () => {
  it('기기를 등록하지 않은 사용자에게는 가지 않는다 — 회차는 만들어진다', async () => {
    const user = await newUser()
    await newContent(user.id)

    const result = await run([user.id], MONDAY_9AM)

    expect(result).toEqual({ created: 1, mailed: 0, pushed: 0 })
    expect(sender.batches).toEqual([])
    expect(await pushesOf(user.id)).toEqual([])
  })

  it('등록한 기기마다 회차에 한 번 간다', async () => {
    const user = await newUser()
    const phone = await newDevice(user.id, 'android')
    const tablet = await newDevice(user.id, 'ios')
    await newContent(user.id)

    const first = await run([user.id], MONDAY_9AM)

    expect(first).toEqual({ created: 1, mailed: 0, pushed: 2 })
    expect(sentTo(phone)).toHaveLength(1)
    expect(sentTo(tablet)).toHaveLength(1)
    const pushes = await pushesOf(user.id)
    expect(pushes).toHaveLength(2)
    for (const push of pushes) {
      expect(push).toMatchObject({ status: 'sent', attempts: 1 })
      expect(push.sentAt?.toISOString()).toBe(MONDAY_9AM.toISOString())
    }

    // 다음 회차(수요일)에는 새 후보가 있어야 한다.
    await newContent(user.id)
    const second = await run([user.id], WEDNESDAY_9AM)

    expect(second.pushed).toBe(2)
    expect(sentTo(phone)).toHaveLength(2)
    expect(sentTo(tablet)).toHaveLength(2)
  })

  it('잡이 두 번 돌아도, 동시에 돌아도 한 회차의 푸시는 기기마다 한 번이다', async () => {
    const user = await newUser()
    const phone = await newDevice(user.id)
    const tablet = await newDevice(user.id)
    for (let i = 0; i < 3; i += 1) await newContent(user.id)

    const [a, b] = await Promise.all([run([user.id], MONDAY_9AM), run([user.id], MONDAY_9AM)])
    const later = await run([user.id], MONDAY_915AM)

    expect(a.pushed + b.pushed).toBe(2)
    expect(later.pushed).toBe(0)
    expect(sentTo(phone)).toHaveLength(1)
    expect(sentTo(tablet)).toHaveLength(1)
  })

  it('재노출을 끄면 기기가 등록돼 있어도 가지 않는다', async () => {
    const user = await newUser({ frequency: 'off' })
    await newDevice(user.id)
    await newContent(user.id)

    const result = await run([user.id], MONDAY_9AM)

    expect(result).toEqual({ created: 0, mailed: 0, pushed: 0 })
    expect(sender.batches).toEqual([])
  })

  it('읽기 전용 계정도 집행이 꺼져 있으면(기본) 받는다 — 끊는 것은 `ENFORCE_READ_ONLY` 다', async () => {
    // 체험이 끝난 지 오래다.
    const user = await newUser({ trialStartedAt: new Date(MONDAY_9AM.getTime() - 60 * DAY_MS) })
    const token = await newDevice(user.id)
    await newContent(user.id)

    const result = await run([user.id], MONDAY_9AM)

    expect(result.pushed).toBe(1)
    expect(sentTo(token)).toHaveLength(1)
  })

  it('후보가 없어 회차가 없으면 푸시도 없다', async () => {
    const user = await newUser()
    await newDevice(user.id)

    const result = await run([user.id], MONDAY_9AM)

    expect(result).toEqual({ created: 0, mailed: 0, pushed: 0 })
    expect(sender.batches).toEqual([])
  })

  it('회차의 날이 아니면 보내지 않는다', async () => {
    const user = await newUser()
    await newDevice(user.id)
    await newContent(user.id)

    // 화요일. 주 3회는 월·수·금이다.
    await run([user.id], seoul('2026-12-08T09:00:00'))

    expect(sender.batches).toEqual([])
  })

  it('푸시 설정이 없으면 회차만 만든다', async () => {
    const user = await newUser()
    await newDevice(user.id)
    await newContent(user.id)

    const result = await run([user.id], MONDAY_9AM, { push: null })

    expect(result).toEqual({ created: 1, mailed: 0, pushed: 0 })
    expect(await pushesOf(user.id)).toEqual([])
  })

  it('회차가 만들어진 뒤에 등록한 기기는 그 회차를 받지 않고 다음 회차부터 받는다', async () => {
    const user = await newUser()
    const early = await newDevice(user.id)
    await newContent(user.id)
    await run([user.id], MONDAY_9AM)

    const late = await newDevice(user.id)
    await run([user.id], MONDAY_915AM)
    expect(sentTo(late)).toHaveLength(0)
    expect(sentTo(early)).toHaveLength(1)

    await newContent(user.id)
    await run([user.id], WEDNESDAY_9AM)
    expect(sentTo(late)).toHaveLength(1)
    expect(sentTo(early)).toHaveLength(2)
  })

  it('한 번에 100개까지만 묶어 보낸다', async () => {
    const user = await newUser()
    const count = PUSH_MAX_BATCH * 2 + 30
    await db.drizzle.insert(pushDevices).values(
      Array.from({ length: count }, () => ({
        userId: user.id,
        token: newToken(),
        platform: 'android' as const,
      })),
    )
    await newContent(user.id)

    const result = await run([user.id], MONDAY_9AM)

    expect(result.pushed).toBe(count)
    expect(sender.batches).toEqual([PUSH_MAX_BATCH, PUSH_MAX_BATCH, 30])
    expect(new Set(sender.sent.map((message) => message.to)).size).toBe(count)
  })

  it('여러 사용자의 푸시를 한 묶음에 싣는다', async () => {
    const one = await newUser()
    const two = await newUser()
    const first = await newDevice(one.id)
    const second = await newDevice(two.id)
    await newContent(one.id)
    await newContent(two.id)

    const result = await run([one.id, two.id], MONDAY_9AM)

    expect(result).toEqual({ created: 2, mailed: 0, pushed: 2 })
    expect(sender.batches).toEqual([2])
    expect(sentTo(first)).toHaveLength(1)
    expect(sentTo(second)).toHaveLength(1)
  })
})

describe('푸시의 내용', () => {
  it('개수만 알리고 콘텐츠의 제목·출처·요약·주소는 싣지 않는다', async () => {
    const user = await newUser()
    const token = await newDevice(user.id)
    await newContent(user.id, {
      title: '느린 생각의 기술',
      domain: 'slow.example.com',
      url: 'https://slow.example.com/secret-path',
      normalizedUrl: 'https://slow.example.com/secret-path',
      summary: '한 줄 요약입니다',
      note: '내 메모',
    })
    await newContent(user.id, { title: 'Postgres 인덱스', domain: 'db.example.org' })

    await run([user.id], MONDAY_9AM)

    const [push] = sentTo(token)
    expect(push).toEqual({
      to: token,
      title: '오늘의 재발견',
      body: '저장해 둔 콘텐츠 2개를 다시 꺼내 왔어요.',
      data: { type: 'resurfacing_round' },
      sound: 'default',
      channelId: 'default',
    })
    const whole = JSON.stringify(push)
    for (const secret of [
      '느린 생각',
      'slow.example.com',
      'secret-path',
      '한 줄 요약',
      '내 메모',
    ]) {
      expect(whole).not.toContain(secret)
    }
  })

  it('계정의 언어가 영어면 영어로 간다', async () => {
    const one = await newUser({ locale: 'en' })
    const many = await newUser({ locale: 'en' })
    const oneToken = await newDevice(one.id)
    const manyToken = await newDevice(many.id)
    await newContent(one.id)
    await newContent(many.id)
    await newContent(many.id)

    await run([one.id, many.id], MONDAY_9AM)

    expect(sentTo(oneToken)[0]).toMatchObject({
      title: 'Today’s finds',
      body: 'Here is something you saved a while ago.',
    })
    expect(sentTo(manyToken)[0]!.body).toBe('Here are 2 things you saved a while ago.')
  })
})

describe('죽은 토큰', () => {
  it('더 쓸 수 없는 토큰이라고 답하면 그 기기 등록을 지운다 — 다른 기기는 그대로 받는다', async () => {
    const user = await newUser()
    const dead = await newDevice(user.id)
    const alive = await newDevice(user.id)
    await newContent(user.id)
    sender.rejectToken(dead, 'DeviceNotRegistered')

    const result = await run([user.id], MONDAY_9AM)

    expect(result).toEqual({ created: 1, mailed: 0, pushed: 1 })
    expect(sentTo(alive)).toHaveLength(1)
    expect((await devicesOf(user.id)).map((device) => device.token)).toEqual([alive])
    expect(await pushesOf(user.id)).toMatchObject([{ token: alive, status: 'sent' }])

    // 다음 회차에는 지운 기기로 보내 보지도 않는다.
    await newContent(user.id)
    await run([user.id], WEDNESDAY_9AM)
    expect(sender.batches).toEqual([2, 1])
  })
})

describe('발송 실패', () => {
  it('한 기기가 거절돼도 다른 기기와 회차와 메일은 그대로다', async () => {
    const user = await newUser({ emailEnabled: true })
    const refused = await newDevice(user.id)
    const fine = await newDevice(user.id)
    await newContent(user.id)
    sender.rejectToken(refused, 'MessageRateExceeded')
    const mail = createFakeMailSender()

    const result = await run([user.id], MONDAY_9AM, { email: mail })

    expect(result).toEqual({ created: 1, mailed: 1, pushed: 1 })
    expect(sentTo(fine)).toHaveLength(1)
    expect(mail.sent).toHaveLength(1)
    const pushes = await pushesOf(user.id)
    expect(pushes.find((push) => push.token === fine)).toMatchObject({ status: 'sent' })
    expect(pushes.find((push) => push.token === refused)).toMatchObject({
      status: 'pending',
      attempts: 1,
      sentAt: null,
    })
    // 거절된 기기 등록은 지우지 않는다 — 죽은 토큰이 아니다.
    expect(await devicesOf(user.id)).toHaveLength(2)
  })

  it('거절된 기기는 다음 실행이 다시 보내고, 이미 받은 기기에는 다시 가지 않는다', async () => {
    const user = await newUser()
    const refused = await newDevice(user.id)
    const fine = await newDevice(user.id)
    await newContent(user.id)
    sender.rejectToken(refused, 'MessageRateExceeded')
    await run([user.id], MONDAY_9AM)

    sender.rejectToken(refused, null)
    const retry = await run([user.id], MONDAY_915AM)
    const after = await run([user.id], MONDAY_930AM)

    expect(retry.pushed).toBe(1)
    expect(after.pushed).toBe(0)
    expect(sentTo(refused)).toHaveLength(1)
    expect(sentTo(fine)).toHaveLength(1)
    const pushes = await pushesOf(user.id)
    expect(pushes.find((push) => push.token === refused)).toMatchObject({
      status: 'sent',
      attempts: 2,
    })
  })

  it('발송 서비스가 요청을 거절하면(4xx) 잡은 실패하지 않고 다음 실행이 다시 보낸다', async () => {
    const user = await newUser({ emailEnabled: true })
    const token = await newDevice(user.id)
    await newContent(user.id)
    sender.failWith(new PushSendError('rejected', 'expo push responded 429'))
    const mail = createFakeMailSender()

    const result = await run([user.id], MONDAY_9AM, { email: mail })

    expect(result).toEqual({ created: 1, mailed: 1, pushed: 0 })
    expect(await pushesOf(user.id)).toMatchObject([{ status: 'pending', attempts: 1 }])

    sender.failWith(null)
    const retry = await run([user.id], MONDAY_915AM)

    expect(retry.pushed).toBe(1)
    expect(sentTo(token)).toHaveLength(1)
  })

  it('정한 횟수만큼 거절되면 그만둔다', async () => {
    const user = await newUser()
    await newDevice(user.id)
    await newContent(user.id)
    sender.failWith(new PushSendError('rejected', 'expo push responded 401'))

    for (let i = 0; i < RESURFACING_PUSH_MAX_ATTEMPTS + 2; i += 1) {
      await run([user.id], new Date(MONDAY_9AM.getTime() + i * 15 * 60 * 1000))
    }
    sender.failWith(null)
    await run([user.id], seoul('2026-12-07T12:00:00'))

    expect(sender.sent).toHaveLength(0)
    expect(sender.batches).toHaveLength(RESURFACING_PUSH_MAX_ATTEMPTS)
    expect(await pushesOf(user.id)).toMatchObject([
      { status: 'failed', attempts: RESURFACING_PUSH_MAX_ATTEMPTS },
    ])
  })

  it('갔는지 알 수 없으면(시간 초과, 5xx) 다시 보내지 않는다', async () => {
    const user = await newUser()
    await newDevice(user.id)
    await newContent(user.id)

    for (const error of [
      new PushSendError('unknown', 'expo push responded 503'),
      // 발송기가 던진 것이 무엇인지 모르면 갔을 수도 있다고 본다.
      new Error('socket hang up'),
    ]) {
      sender.failWith(error)
      await db.drizzle
        .update(resurfacingRoundPushes)
        .set({ status: 'pending', attempts: 0 })
        .where(
          inArray(
            resurfacingRoundPushes.roundId,
            db.drizzle
              .select({ id: resurfacingRounds.id })
              .from(resurfacingRounds)
              .where(eq(resurfacingRounds.userId, user.id)),
          ),
        )
      const result = await run([user.id], MONDAY_9AM)
      expect(result.pushed).toBe(0)
      expect(await pushesOf(user.id)).toMatchObject([{ status: 'failed', attempts: 1 }])

      sender.failWith(null)
      await run([user.id], MONDAY_915AM)
      expect(sender.sent).toHaveLength(0)
    }
  })

  it('보내는 도중에 멈춘 것(sending)은 다시 보내지 않는다', async () => {
    const user = await newUser()
    await newDevice(user.id)
    await newContent(user.id)
    sender.failWith(new PushSendError('rejected', 'expo push responded 429'))
    await run([user.id], MONDAY_9AM)
    sender.failWith(null)
    const [round] = await db.drizzle
      .select()
      .from(resurfacingRounds)
      .where(eq(resurfacingRounds.userId, user.id))
    await db.drizzle
      .update(resurfacingRoundPushes)
      .set({ status: 'sending' })
      .where(eq(resurfacingRoundPushes.roundId, round!.id))

    const result = await run([user.id], MONDAY_915AM)

    expect(result.pushed).toBe(0)
    expect(sender.sent).toHaveLength(0)
  })

  it('다시 보내기 전에 재노출을 껐으면 보내지 않는다', async () => {
    const user = await newUser()
    await newDevice(user.id)
    await newContent(user.id)
    sender.failWith(new PushSendError('rejected', 'expo push responded 429'))
    await run([user.id], MONDAY_9AM)
    sender.failWith(null)

    await db.drizzle.update(users).set({ resurfacingFrequency: 'off' }).where(eq(users.id, user.id))
    await run([user.id], MONDAY_915AM)

    expect(sender.sent).toHaveLength(0)
  })

  it('다시 보내기 전에 기기 등록을 지웠으면(로그아웃) 보내지 않는다', async () => {
    const user = await newUser()
    const token = await newDevice(user.id)
    await newContent(user.id)
    sender.failWith(new PushSendError('rejected', 'expo push responded 429'))
    await run([user.id], MONDAY_9AM)
    sender.failWith(null)

    await db.drizzle.delete(pushDevices).where(eq(pushDevices.token, token))
    await run([user.id], MONDAY_915AM)

    expect(sender.batches).toHaveLength(1)
    expect(sender.sent).toHaveLength(0)
  })

  it('다시 보내기 전에 그 기기에 다른 계정이 로그인했으면 보내지 않는다', async () => {
    const user = await newUser()
    const other = await newUser()
    const token = await newDevice(user.id)
    await newContent(user.id)
    sender.failWith(new PushSendError('rejected', 'expo push responded 429'))
    await run([user.id], MONDAY_9AM)
    sender.failWith(null)

    // api의 `PUT /push/devices` 가 하는 일: 같은 행의 계정을 바꾼다.
    await db.drizzle
      .update(pushDevices)
      .set({ userId: other.id })
      .where(eq(pushDevices.token, token))
    await run([user.id, other.id], MONDAY_915AM)

    expect(sender.sent).toHaveLength(0)
    expect(await pushesOf(user.id)).toMatchObject([{ status: 'skipped' }])
  })

  it('다시 보낼 때 그 사이 휴지통으로 간 콘텐츠는 세지 않고, 남은 것이 없으면 보내지 않는다', async () => {
    const user = await newUser()
    const token = await newDevice(user.id)
    await newContent(user.id)
    const trashed = await newContent(user.id)
    sender.failWith(new PushSendError('rejected', 'expo push responded 429'))
    await run([user.id], MONDAY_9AM)
    sender.failWith(null)

    await db.drizzle
      .update(contents)
      .set({ archiveState: 'trashed', trashedAt: MONDAY_9AM })
      .where(eq(contents.id, trashed))
    await run([user.id], MONDAY_915AM)

    expect(sentTo(token)[0]!.body).toBe('저장해 둔 콘텐츠 1개를 다시 꺼내 왔어요.')

    // 모두 사라진 경우.
    const other = await newUser()
    const otherToken = await newDevice(other.id)
    const only = await newContent(other.id)
    sender.failWith(new PushSendError('rejected', 'expo push responded 429'))
    await run([other.id], MONDAY_9AM)
    sender.failWith(null)
    await db.drizzle
      .update(contents)
      .set({ archiveState: 'trashed', trashedAt: MONDAY_9AM })
      .where(eq(contents.id, only))
    await run([other.id], MONDAY_915AM)

    expect(sentTo(otherToken)).toHaveLength(0)
    expect(await pushesOf(other.id)).toMatchObject([{ status: 'skipped' }])
  })
})

describe('로그', () => {
  it('성공·거절·죽은 토큰·묶음 실패 어느 경우에도 토큰을 남기지 않는다', async () => {
    const user = await newUser()
    const dead = await newDevice(user.id)
    const refused = await newDevice(user.id)
    await newDevice(user.id)
    await newContent(user.id)
    sender.rejectToken(dead, 'DeviceNotRegistered')
    sender.rejectToken(refused, 'MessageTooBig')

    await run([user.id], MONDAY_9AM)
    sender.failWith(new PushSendError('unknown', 'expo push responded 502'))
    await run([user.id], MONDAY_915AM)

    expect(logs.some((line) => line.includes('removed dead devices'))).toBe(true)
    expect(logs.some((line) => line.includes('MessageTooBig'))).toBe(true)
    expect(logs.some((line) => line.includes('expo push responded 502'))).toBe(true)
    for (const line of logs) expect(line).not.toContain('ExponentPushToken')
  })
})
