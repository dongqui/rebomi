import { randomUUID } from 'node:crypto'
import { QUEUES } from '@rebomi/core'
import { createDb, eq, inArray, schema, sql, type Db } from '@rebomi/db'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { INQUIRY_RETENTION_CRON, startWorker, type Worker } from '../index.js'
import { createInquiryRetentionHandler } from './inquiry-retention.js'

/*
 * 1년 지난 문의의 정리 (mypage.md §5, D-21). 실제 Postgres를 쓰고 시각은 주입한다.
 * 다른 테스트 파일이 같은 DB에 문의를 넣을 수 있어, 핸들러는 이 파일이 만든 사용자만 본다.
 */

const connectionString = process.env.DATABASE_URL

const { inquiries, users } = schema

const NOW = new Date('2026-12-04T03:20:00.000Z')
const ONE_YEAR_AGO = new Date('2025-12-04T03:20:00.000Z')
const DAY_MS = 24 * 60 * 60 * 1000
const before = (base: Date, ms: number) => new Date(base.getTime() - ms)

let db: Db
let worker: Worker | undefined
const createdUserIds: string[] = []

beforeAll(() => {
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL이 없습니다. `cp .env.example .env` 후 docker compose로 DB를 띄우세요.',
    )
  }
  db = createDb(connectionString)
})

afterEach(async () => {
  await worker?.destroy()
  worker = undefined
})

afterAll(async () => {
  for (const id of createdUserIds) await db.drizzle.delete(users).where(eq(users.id, id))
  await db.close()
})

async function newUser(): Promise<string> {
  const [user] = await db.drizzle
    .insert(users)
    .values({ email: `inquiry-retention-${randomUUID()}@example.com` })
    .returning()
  createdUserIds.push(user!.id)
  return user!.id
}

async function newInquiry(userId: string, createdAt: Date): Promise<string> {
  const [row] = await db.drizzle
    .insert(inquiries)
    .values({ userId, message: '문의 내용', client: 'web', createdAt })
    .returning()
  return row!.id
}

/** 그 가운데 아직 남아 있는 문의. */
async function remaining(ids: string[]): Promise<string[]> {
  const rows = await db.drizzle
    .select({ id: inquiries.id })
    .from(inquiries)
    .where(inArray(inquiries.id, ids))
  return rows.map((row) => row.id)
}

function run(
  userIds: string[],
  now = NOW,
  log: (message: string, context?: unknown) => void = () => {},
) {
  return createInquiryRetentionHandler({ db, now: () => now, log, userIds })()
}

describe('1년 지난 문의의 정리', () => {
  it('받은 지 1년이 지난 문의는 지워진다', async () => {
    const userId = await newUser()
    const justOver = await newInquiry(userId, before(ONE_YEAR_AGO, 1))
    const longAgo = await newInquiry(userId, before(ONE_YEAR_AGO, 400 * DAY_MS))

    const result = await run([userId])

    expect(result).toEqual({ deleted: 2 })
    expect(await remaining([justOver, longAgo])).toEqual([])
  })

  it('1년이 지나지 않은 문의는 남는다 — 꼭 1년째인 것도 남는다', async () => {
    const userId = await newUser()
    const exactly = await newInquiry(userId, ONE_YEAR_AGO)
    const younger = await newInquiry(userId, before(NOW, 364 * DAY_MS))
    const today = await newInquiry(userId, NOW)

    const result = await run([userId])

    expect(result).toEqual({ deleted: 0 })
    expect((await remaining([exactly, younger, today])).sort()).toEqual(
      [exactly, younger, today].sort(),
    )
  })

  it('365일이 아니라 달력의 1년이다 — 윤년에 365일 지난 문의는 아직 남는다', async () => {
    const userId = await newUser()
    // 2028-02-29가 사이에 있어 365일 전은 2028-03-02이고, 1년 전은 2028-03-01이다.
    const now = new Date('2029-03-01T00:00:00.000Z')
    const days365 = await newInquiry(userId, before(now, 365 * DAY_MS))
    const overAYear = await newInquiry(userId, before(now, 366 * DAY_MS + 1))

    expect(await run([userId], now)).toEqual({ deleted: 1 })
    expect(await remaining([days365, overAYear])).toEqual([days365])
  })

  it('한 사용자의 오래된 문의를 지워도 다른 사용자의 최근 문의는 그대로다', async () => {
    const oldUser = await newUser()
    const recentUser = await newUser()
    const old = await newInquiry(oldUser, before(ONE_YEAR_AGO, DAY_MS))
    const recent = await newInquiry(recentUser, before(NOW, DAY_MS))
    const ownRecent = await newInquiry(oldUser, before(NOW, 30 * DAY_MS))

    expect(await run([oldUser, recentUser])).toEqual({ deleted: 1 })
    expect((await remaining([old, recent, ownRecent])).sort()).toEqual([recent, ownRecent].sort())
  })

  it('문의를 지워도 계정은 남는다', async () => {
    const userId = await newUser()
    await newInquiry(userId, before(ONE_YEAR_AGO, DAY_MS))

    await run([userId])

    expect(await db.drizzle.select().from(users).where(eq(users.id, userId))).toHaveLength(1)
  })

  it('다시 돌려도 더 지우지 않는다', async () => {
    const userId = await newUser()
    await newInquiry(userId, before(ONE_YEAR_AGO, DAY_MS))
    await newInquiry(userId, NOW)

    expect(await run([userId])).toEqual({ deleted: 1 })
    expect(await run([userId])).toEqual({ deleted: 0 })
  })

  it('지운 수만 로그에 남긴다 — 문의 내용과 이메일은 남기지 않는다', async () => {
    const userId = await newUser()
    await newInquiry(userId, before(ONE_YEAR_AGO, DAY_MS))
    const logged: unknown[][] = []

    await run([userId], NOW, (...args) => void logged.push(args))

    expect(logged).toEqual([['worker: inquiry-retention done', { deleted: 1 }]])
  })
})

describe('주기 실행', () => {
  const schedulesOf = async (queue: string) => {
    const result = await db.drizzle.execute(
      sql`select name, cron from pgboss.schedule where name = ${queue}`,
    )
    return result.rows
  }

  it('기본 큐 이름은 core에 있다', () => {
    expect(QUEUES.INQUIRY_RETENTION).toBe('inquiry-retention')
  })

  it('하루에 한 번 돈다', () => {
    // 분 시 일 월 요일 — 분과 시만 고정이다.
    expect(INQUIRY_RETENTION_CRON).toMatch(/^\d{1,2} \d{1,2} \* \* \*$/)
  })

  it('워커를 띄우면 정리 잡의 스케줄이 등록되고, 큐를 지우면 함께 없어진다', async () => {
    const queue = `inquiry-retention-test-${randomUUID()}`
    worker = await startWorker({
      connectionString: connectionString!,
      queue: `noop-test-${randomUUID()}`,
      schedule: false,
      log: () => {},
      inquiryRetention: {
        queue,
        handler: createInquiryRetentionHandler({ db, now: () => NOW, log: () => {}, userIds: [] }),
      },
    })

    expect(await schedulesOf(queue)).toEqual([{ name: queue, cron: INQUIRY_RETENTION_CRON }])

    await worker.destroy()
    worker = undefined
    expect(await schedulesOf(queue)).toEqual([])
  }, 30_000)

  it('큐에 잡이 오면 워커가 오래된 문의를 지운다', async () => {
    const userId = await newUser()
    const old = await newInquiry(userId, before(ONE_YEAR_AGO, DAY_MS))
    const recent = await newInquiry(userId, NOW)

    worker = await startWorker({
      connectionString: connectionString!,
      queue: `noop-test-${randomUUID()}`,
      schedule: false,
      log: () => {},
      inquiryRetention: {
        queue: `inquiry-retention-test-${randomUUID()}`,
        schedule: false,
        handler: createInquiryRetentionHandler({
          db,
          now: () => NOW,
          log: () => {},
          userIds: [userId],
        }),
      },
    })
    await worker.sendInquiryRetention()

    const deadline = Date.now() + 20_000
    while ((await remaining([old])).length > 0) {
      if (Date.now() > deadline) throw new Error('워커가 문의를 지우지 않았습니다')
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    expect(await remaining([old, recent])).toEqual([recent])
  }, 30_000)
})
