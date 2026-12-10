import { randomUUID } from 'node:crypto'
import type { Locale, ResurfacingFrequency } from '@rebomi/core'
import { createDb, eq, inArray, schema, type Db } from '@rebomi/db'
import {
  UNSUBSCRIBE_PATH,
  createFakeMailSender,
  verifyUnsubscribeToken,
  type FakeMailSender,
  type MailSender,
} from '@rebomi/mail'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  RESURFACING_EMAIL_MAX_ATTEMPTS,
  createResurfacingRoundsHandler,
} from './resurfacing-rounds.js'

/*
 * 재노출 이메일 (resurfacing.md RES-8, §5 "이메일"). 실제 Postgres와 가짜 발송기를 쓴다 —
 * 메일은 어디로도 나가지 않는다.
 */

const connectionString = process.env.DATABASE_URL

const { contents, resurfacingRoundItems, resurfacingRounds, users } = schema

const DAY_MS = 24 * 60 * 60 * 1000
const SECRET = 'test-unsubscribe-secret-0123456789abcdef'
const WEB = 'https://rebomi.example'
const API = 'https://api.rebomi.example'

// 2026-12-07은 월요일이다.
const seoul = (iso: string) => new Date(`${iso}+09:00`)
const MONDAY_9AM = seoul('2026-12-07T09:00:00')
const MONDAY_915AM = seoul('2026-12-07T09:15:00')
const WEDNESDAY_9AM = seoul('2026-12-09T09:00:00')

let db: Db
let sender: FakeMailSender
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
  sender = createFakeMailSender()
})

afterAll(async () => {
  if (createdUserIds.length > 0) {
    await db.drizzle.delete(users).where(inArray(users.id, createdUserIds))
  }
  await db.close()
})

type UserValues = {
  emailEnabled?: boolean
  frequency?: ResurfacingFrequency
  locale?: Locale
  trialStartedAt?: Date
}

async function newUser(values: UserValues = {}): Promise<{ id: string; email: string }> {
  const [user] = await db.drizzle
    .insert(users)
    .values({
      email: `round-mail-${randomUUID()}@example.com`,
      timezone: 'Asia/Seoul',
      resurfacingEmailEnabled: values.emailEnabled ?? true,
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

const run = (userIds: string[], now: Date, mailSender: MailSender | null = sender) =>
  createResurfacingRoundsHandler({
    db,
    now: () => now,
    log: () => {},
    userIds,
    ...(mailSender
      ? {
          email: {
            sender: mailSender,
            webBaseUrl: WEB,
            apiBaseUrl: API,
            unsubscribeSecret: SECRET,
            intervalMs: 0,
          },
        }
      : {}),
  })()

async function roundsOf(userId: string) {
  return db.drizzle.select().from(resurfacingRounds).where(eq(resurfacingRounds.userId, userId))
}

const sentTo = (email: string) => sender.sent.filter((message) => message.to === email)

describe('회차를 메일로 보내기', () => {
  it('수신에 동의한 사용자에게 회차마다 한 통이 간다', async () => {
    const user = await newUser()
    await newContent(user.id, { title: '첫 번째 글' })

    const first = await run([user.id], MONDAY_9AM)

    expect(first).toEqual({ created: 1, mailed: 1, pushed: 0 })
    expect(sentTo(user.email)).toHaveLength(1)
    const [round] = await roundsOf(user.id)
    expect(round).toMatchObject({ emailStatus: 'sent', emailAttempts: 1 })
    expect(round!.emailSentAt?.toISOString()).toBe(MONDAY_9AM.toISOString())

    // 다음 회차(수요일)에는 새 후보가 있어야 한다.
    await newContent(user.id, { title: '두 번째 글' })
    const second = await run([user.id], WEDNESDAY_9AM)

    expect(second).toEqual({ created: 1, mailed: 1, pushed: 0 })
    expect(sentTo(user.email)).toHaveLength(2)
    expect(sentTo(user.email)[1]!.text).toContain('두 번째 글')
    expect(sentTo(user.email)[1]!.text).not.toContain('첫 번째 글')
  })

  it('동의하지 않은 사용자에게는 가지 않는다 — 회차는 만들어진다', async () => {
    const user = await newUser({ emailEnabled: false })
    await newContent(user.id)

    const result = await run([user.id], MONDAY_9AM)

    expect(result).toEqual({ created: 1, mailed: 0, pushed: 0 })
    expect(sender.sent).toHaveLength(0)
    expect((await roundsOf(user.id))[0]).toMatchObject({ emailStatus: 'none', emailAttempts: 0 })
  })

  it('재노출을 끄면 수신 동의가 남아 있어도 가지 않는다', async () => {
    const user = await newUser({ emailEnabled: true, frequency: 'off' })
    await newContent(user.id)

    const result = await run([user.id], MONDAY_9AM)

    expect(result).toEqual({ created: 0, mailed: 0, pushed: 0 })
    expect(sender.sent).toHaveLength(0)
  })

  it('잡이 두 번 돌아도, 동시에 돌아도 한 회차의 메일은 한 통이다', async () => {
    const user = await newUser()
    for (let i = 0; i < 3; i += 1) await newContent(user.id)

    const [a, b] = await Promise.all([run([user.id], MONDAY_9AM), run([user.id], MONDAY_9AM)])
    const later = await run([user.id], MONDAY_915AM)

    expect(a.mailed + b.mailed).toBe(1)
    expect(later.mailed).toBe(0)
    expect(sentTo(user.email)).toHaveLength(1)
    expect(await roundsOf(user.id)).toHaveLength(1)
  })

  it('읽기 전용 계정도 집행이 꺼져 있으면(기본) 받는다 — 끊는 것은 `ENFORCE_READ_ONLY` 다', async () => {
    // 체험이 끝난 지 오래다.
    const user = await newUser({ trialStartedAt: new Date(MONDAY_9AM.getTime() - 60 * DAY_MS) })
    await newContent(user.id)

    const result = await run([user.id], MONDAY_9AM)

    expect(result.mailed).toBe(1)
    expect(sentTo(user.email)).toHaveLength(1)
  })

  it('후보가 없어 회차가 없으면 메일도 없다', async () => {
    const user = await newUser()

    const result = await run([user.id], MONDAY_9AM)

    expect(result).toEqual({ created: 0, mailed: 0, pushed: 0 })
    expect(sender.sent).toHaveLength(0)
  })

  it('회차의 날이 아니면 보내지 않는다', async () => {
    const user = await newUser()
    await newContent(user.id)

    // 화요일. 주 3회는 월·수·금이다.
    await run([user.id], seoul('2026-12-08T09:00:00'))

    expect(sender.sent).toHaveLength(0)
  })

  it('메일 설정이 없으면 회차만 만든다', async () => {
    const user = await newUser()
    await newContent(user.id)

    const result = await run([user.id], MONDAY_9AM, null)

    expect(result).toEqual({ created: 1, mailed: 0, pushed: 0 })
    expect((await roundsOf(user.id))[0]).toMatchObject({ emailStatus: 'none' })
  })

  it('회차가 만들어진 뒤에 수신을 켜면 그 회차는 가지 않고 다음 회차부터 간다', async () => {
    const user = await newUser({ emailEnabled: false })
    await newContent(user.id)
    await run([user.id], MONDAY_9AM)

    await db.drizzle
      .update(users)
      .set({ resurfacingEmailEnabled: true })
      .where(eq(users.id, user.id))
    await run([user.id], MONDAY_915AM)
    expect(sender.sent).toHaveLength(0)

    await newContent(user.id)
    await run([user.id], WEDNESDAY_9AM)
    expect(sentTo(user.email)).toHaveLength(1)
  })
})

describe('메일의 내용', () => {
  it('회차 콘텐츠의 제목·출처와 Rebomi를 여는 링크가 있고, 요약·설명·원문 주소는 없다', async () => {
    const user = await newUser()
    await newContent(user.id, {
      title: '느린 생각의 기술',
      domain: 'slow.example.com',
      url: 'https://slow.example.com/secret-path',
      normalizedUrl: 'https://slow.example.com/secret-path',
      description: '페이지가 밝힌 설명입니다',
      summary: '한 줄 요약입니다',
      summaryPoints: ['핵심 내용 하나'],
      note: '내 메모',
    })
    await newContent(user.id, { title: 'Postgres 인덱스', domain: 'db.example.org' })

    await run([user.id], MONDAY_9AM)

    const [mail] = sentTo(user.email)
    expect(mail!.subject).toBe('오늘의 재발견 2개')
    for (const body of [mail!.text, mail!.html!]) {
      expect(body).toContain('느린 생각의 기술')
      expect(body).toContain('slow.example.com')
      expect(body).toContain('Postgres 인덱스')
      expect(body).toContain('db.example.org')
      expect(body).toContain(`${WEB}/app`)
      expect(body).not.toContain('한 줄 요약입니다')
      expect(body).not.toContain('핵심 내용 하나')
      expect(body).not.toContain('페이지가 밝힌 설명입니다')
      expect(body).not.toContain('내 메모')
      expect(body).not.toContain('secret-path')
    }
  })

  it('계정의 언어가 영어면 영어로 간다', async () => {
    const user = await newUser({ locale: 'en' })
    await newContent(user.id, { title: 'Thinking slowly' })

    await run([user.id], MONDAY_9AM)

    const [mail] = sentTo(user.email)
    expect(mail!.subject).toBe('Today’s finds: 1 saved item')
    expect(mail!.text).toContain('Open Rebomi')
    expect(mail!.text).toContain('Unsubscribe')
    expect(mail!.text).toContain('lang=en')
  })

  it('수신 거부 링크와 원클릭 수신 거부 헤더에 그 사용자의 서명된 토큰이 있다', async () => {
    const user = await newUser()
    await newContent(user.id)

    await run([user.id], MONDAY_9AM)

    const [mail] = sentTo(user.email)
    const link = mail!.text.match(/https:\/\/api\.rebomi\.example\S+/)?.[0]
    expect(link).toBeDefined()
    const url = new URL(link!)
    expect(url.pathname).toBe(UNSUBSCRIBE_PATH)
    expect(verifyUnsubscribeToken(SECRET, url.searchParams.get('token')!)).toBe(user.id)
    expect(link).not.toContain(user.id)

    expect(mail!.headers).toEqual({
      'List-Unsubscribe': `<${link}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    })
  })

  it('회차마다 같은 중복 방지 키를 싣는다', async () => {
    const user = await newUser()
    await newContent(user.id)

    await run([user.id], MONDAY_9AM)

    const [round] = await roundsOf(user.id)
    expect(sentTo(user.email)[0]!.idempotencyKey).toBe(`resurfacing-round/${round!.id}`)
  })
})

describe('발송 실패', () => {
  it('메일이 실패해도 회차는 만들어지고 잡은 실패하지 않는다', async () => {
    const user = await newUser()
    const contentId = await newContent(user.id)
    sender.failWith(new Error('resend responded 500'))

    const result = await run([user.id], MONDAY_9AM)

    expect(result).toEqual({ created: 1, mailed: 0, pushed: 0 })
    const [round] = await roundsOf(user.id)
    expect(round).toMatchObject({ emailStatus: 'pending', emailAttempts: 1, emailSentAt: null })
    const items = await db.drizzle
      .select()
      .from(resurfacingRoundItems)
      .where(eq(resurfacingRoundItems.roundId, round!.id))
    expect(items.map((item) => item.contentId)).toEqual([contentId])
  })

  it('한 사용자의 메일이 실패해도 다른 사용자에게는 간다', async () => {
    const failing = await newUser()
    const fine = await newUser()
    await newContent(failing.id)
    await newContent(fine.id)
    const picky: MailSender = {
      send: (message) =>
        message.to === failing.email
          ? Promise.reject(new Error('resend responded 422'))
          : sender.send(message),
    }

    const result = await run([failing.id, fine.id], MONDAY_9AM, picky)

    expect(result).toEqual({ created: 2, mailed: 1, pushed: 0 })
    expect(sentTo(fine.email)).toHaveLength(1)
  })

  it('실패한 메일은 다음 실행이 같은 키로 다시 보내고, 그래도 한 통이다', async () => {
    const user = await newUser()
    await newContent(user.id)
    sender.failWith(new Error('resend responded 503'))
    await run([user.id], MONDAY_9AM)

    sender.failWith(null)
    const retry = await run([user.id], MONDAY_915AM)
    const after = await run([user.id], seoul('2026-12-07T09:30:00'))

    expect(retry.mailed).toBe(1)
    expect(after.mailed).toBe(0)
    expect(sentTo(user.email)).toHaveLength(1)
    const [round] = await roundsOf(user.id)
    expect(round).toMatchObject({ emailStatus: 'sent', emailAttempts: 2 })
    expect(sentTo(user.email)[0]!.idempotencyKey).toBe(`resurfacing-round/${round!.id}`)
  })

  it('정한 횟수만큼 실패하면 그만둔다', async () => {
    const user = await newUser()
    await newContent(user.id)
    sender.failWith(new Error('resend responded 401'))

    for (let i = 0; i < RESURFACING_EMAIL_MAX_ATTEMPTS + 2; i += 1) {
      await run([user.id], new Date(MONDAY_9AM.getTime() + i * 15 * 60 * 1000))
    }
    sender.failWith(null)
    await run([user.id], seoul('2026-12-07T12:00:00'))

    expect(sender.sent).toHaveLength(0)
    expect((await roundsOf(user.id))[0]).toMatchObject({
      emailStatus: 'failed',
      emailAttempts: RESURFACING_EMAIL_MAX_ATTEMPTS,
    })
  })

  it('보내는 도중에 멈춘 회차(sending)는 다시 보내지 않는다', async () => {
    const user = await newUser()
    await newContent(user.id)
    await run([user.id], MONDAY_9AM, null)
    await db.drizzle
      .update(resurfacingRounds)
      .set({ emailStatus: 'sending', emailAttempts: 1 })
      .where(eq(resurfacingRounds.userId, user.id))

    const result = await run([user.id], MONDAY_915AM)

    expect(result.mailed).toBe(0)
    expect(sender.sent).toHaveLength(0)
  })

  it('다시 보내기 전에 수신을 껐으면 보내지 않는다', async () => {
    const user = await newUser()
    await newContent(user.id)
    sender.failWith(new Error('resend responded 503'))
    await run([user.id], MONDAY_9AM)
    sender.failWith(null)

    await db.drizzle
      .update(users)
      .set({ resurfacingEmailEnabled: false })
      .where(eq(users.id, user.id))
    await run([user.id], MONDAY_915AM)

    expect(sender.sent).toHaveLength(0)
  })

  it('다시 보낼 때 그 사이 휴지통으로 간 콘텐츠는 싣지 않고, 남은 것이 없으면 보내지 않는다', async () => {
    const user = await newUser()
    const kept = await newContent(user.id, { title: '남은 글' })
    const trashed = await newContent(user.id, { title: '버린 글' })
    sender.failWith(new Error('resend responded 503'))
    await run([user.id], MONDAY_9AM)
    sender.failWith(null)

    await db.drizzle
      .update(contents)
      .set({ archiveState: 'trashed', trashedAt: MONDAY_9AM })
      .where(eq(contents.id, trashed))
    await run([user.id], MONDAY_915AM)

    expect(sentTo(user.email)).toHaveLength(1)
    expect(sentTo(user.email)[0]!.text).toContain('남은 글')
    expect(sentTo(user.email)[0]!.text).not.toContain('버린 글')

    // 모두 사라진 경우.
    const other = await newUser()
    const only = await newContent(other.id)
    sender.failWith(new Error('resend responded 503'))
    await run([other.id], MONDAY_9AM)
    sender.failWith(null)
    await db.drizzle
      .update(contents)
      .set({ archiveState: 'trashed', trashedAt: MONDAY_9AM })
      .where(eq(contents.id, only))
    await run([other.id], MONDAY_915AM)

    expect(sentTo(other.email)).toHaveLength(0)
    expect(kept).toBeDefined()
  })
})
