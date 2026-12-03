import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { buildApp, signAccessToken, type JobQueue } from '@rebomi/api'
import { createApiClient, type ApiClient } from '@rebomi/api-client'
import { createDb, eq, schema, type Db } from '@rebomi/db'
import { createResurfacingRoundsHandler } from '@rebomi/worker'
import { afterAll, beforeAll, expect, it } from 'vitest'

/*
 * 회차 생성 → 홈 피드 → 카드 액션 → 다음 선정의 연결 검증 (resurfacing.md RES-1·4·5).
 *
 * 워커의 회차 잡과 api를 같은 Postgres에 붙여, 클라이언트가 쓰는 경로(`@rebomi/api-client`
 * → HTTP)로 부른다. 워커의 잡은 큐를 거치지 않고 직접 부른다 — 시각을 주입해야 며칠 뒤를
 * 볼 수 있다. 각 부분의 세부는 각 패키지의 테스트가 본다.
 */

const connectionString = process.env.DATABASE_URL

const JWT_SECRET = 'e2e-secret-e2e-secret-e2e-secret-0123456'
const DAY_MS = 24 * 60 * 60 * 1000

/** 가져오기도 저장 처리도 이 테스트의 대상이 아니다. */
const jobs: JobQueue = {
  enqueueContentProcess: () => Promise.resolve(),
  enqueueImportProcess: () => Promise.resolve(),
}

let db: Db
let app: ReturnType<typeof buildApp>
let client: ApiClient
let userId: string

/** 오늘에서 `days` 일 떨어진 날의 UTC 정오. 사용자의 시간대를 UTC로 두므로 늘 8시 뒤다. */
function noonUtc(days: number): Date {
  const today = new Date()
  return new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + days, 12),
  )
}

const runRounds = (now: Date) =>
  createResurfacingRoundsHandler({ db, now: () => now, log: () => {}, userIds: [userId] })()

beforeAll(async () => {
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL이 없습니다. `cp .env.example .env` 후 docker compose로 DB를 띄우세요.',
    )
  }
  db = createDb(connectionString)

  app = buildApp({
    db,
    corsOrigins: [],
    auth: { jwtSecret: JWT_SECRET, verifiers: {}, secureCookies: false },
    jobs,
  })
  await app.listen({ port: 0, host: '127.0.0.1' })
  const { port } = app.server.address() as AddressInfo

  const [user] = await db.drizzle
    .insert(schema.users)
    .values({ email: `e2e-${randomUUID()}@example.com` })
    .returning()
  userId = user!.id
  const accessToken = await signAccessToken(JWT_SECRET, userId, new Date())

  client = createApiClient({
    baseUrl: `http://127.0.0.1:${port}`,
    tokenStore: { get: () => ({ accessToken, refreshToken: null }), set: () => {} },
  })
})

afterAll(async () => {
  await app?.close()
  if (userId) await db.drizzle.delete(schema.users).where(eq(schema.users.id, userId))
  await db?.close()
})

it('회차의 카드가 홈 피드에 나오고, 카드에서 한 일이 다음 선정에 반영된다', async () => {
  // 매일, UTC 기준으로 회차를 받는 사용자.
  await client.updateResurfacingSettings({ frequency: 'daily', timezone: 'UTC' })

  // 한 달 전에 저장한 것처럼 저장일을 옮긴다 — 저장한 지 7일이 지나야 후보다.
  const saved = []
  for (const path of ['snooze', 'stop', 'open']) {
    const { content } = await client.saveContent({
      url: `https://e2e-${randomUUID()}.example.com/${path}`,
      source: 'web',
    })
    saved.push(content)
  }
  await db.drizzle
    .update(schema.contents)
    .set({ savedAt: new Date(Date.now() - 30 * DAY_MS) })
    .where(eq(schema.contents.userId, userId))
  const [toSnooze, toStop, toOpen] = saved as [
    (typeof saved)[number],
    (typeof saved)[number],
    (typeof saved)[number],
  ]

  // 회차가 만들어지기 전의 홈.
  expect(await client.getResurfacingFeed()).toEqual({ round: null, cards: [] })

  // 어제의 회차가 만들어진다.
  expect((await runRounds(noonUtc(-1))).created).toBe(1)
  const feed = await client.getResurfacingFeed()
  expect(feed.round?.total).toBe(3)
  expect(feed.cards.map((card) => card.content.id).sort()).toEqual(
    saved.map((content) => content.id).sort(),
  )

  // 카드에서 처리한다.
  await client.actOnResurfacingCard(toOpen.id, 'open')
  await client.actOnResurfacingCard(toSnooze.id, 'snooze')
  await client.actOnResurfacingCard(toStop.id, 'stop')

  // 원문을 연 카드만 남는다.
  const afterActions = await client.getResurfacingFeed()
  expect(afterActions.cards.map((card) => card.content.id)).toEqual([toOpen.id])
  expect(afterActions.cards[0]!.openedAt).not.toBeNull()

  // 6일 뒤: "나중에 다시 보기"한 것은 아직 7일이 안 됐다. 새 회차가 없다.
  expect((await runRounds(noonUtc(6))).created).toBe(0)

  // 8일 뒤: "나중에 다시 보기"한 것만 다시 나온다. 중단한 것은 나오지 않고, 원문을 연 것은
  // 재노출된 지 14일이 안 됐다.
  expect((await runRounds(noonUtc(8))).created).toBe(1)
  const later = await client.getResurfacingFeed()
  expect(later.cards.map((card) => card.content.id)).toEqual([toSnooze.id])

  // 20일 뒤: 원문을 연 것은 풀에 남아 있어 다시 나온다. 중단한 것은 여전히 나오지 않는다.
  expect((await runRounds(noonUtc(20))).created).toBe(1)
  const muchLater = await client.getResurfacingFeed()
  expect(muchLater.cards.map((card) => card.content.id)).toEqual([toOpen.id])
}, 60_000)
