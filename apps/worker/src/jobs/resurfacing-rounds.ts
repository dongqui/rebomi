import {
  RESURFACING_MIN_AGE_DAYS,
  resurfacingRoundDateFor,
  selectResurfacingRound,
  type ResurfacingCandidate,
} from '@rebomi/core'
import { and, eq, inArray, lt, ne, schema, type Db } from '@rebomi/db'

const { contents, resurfacingFolders, resurfacingRoundItems, resurfacingRounds, users } = schema

const DAY_MS = 24 * 60 * 60 * 1000

export type ResurfacingRoundsDeps = {
  db: Db
  /** 지금 시각. 테스트가 갈아끼운다. */
  now?: () => Date
  log: (message: string, context?: unknown) => void
  /**
   * 이 사용자들만 본다. 생략하면 재노출을 켠 모든 사용자다. 테스트와 수동 실행을 위한 것이고
   * 운영(`main.ts`)은 넘기지 않는다.
   */
  userIds?: readonly string[]
}

export type ResurfacingRoundsResult = {
  /** 이번 실행에서 만든 회차 수. */
  created: number
}

export type ResurfacingRoundsHandler = () => Promise<ResurfacingRoundsResult>

/**
 * 재노출 회차를 만든다 (resurfacing.md RES-1, RES-6).
 *
 * 주기적으로(15분마다) 불린다. 부를 때마다 재노출을 켠 사용자를 훑어, 그 사용자의 시간대로
 * 오늘이 회차를 만드는 요일이고 오전 8시가 지났으며 오늘의 회차가 아직 없으면 만든다.
 * 무엇을 고를지는 `core.selectResurfacingRound` 가 정한다 — 여기서는 사실을 채워 넘기고
 * 결과를 저장한다.
 *
 * - 후보가 하나도 없으면 회차를 만들지 않는다. 같은 날 뒤의 실행에서 다시 본다.
 * - 회차·노출 기록·`last_resurfaced_at` 이 한 트랜잭션이다. `(user_id, round_date)` 유일
 *   제약이 같은 회차가 두 번 만들어지는 것을 막는다 — 워커가 여럿이어도, 같은 실행이 두 번
 *   돌아도.
 * - 한 사용자에서 실패해도 다른 사용자는 계속한다.
 */
export function createResurfacingRoundsHandler(
  deps: ResurfacingRoundsDeps,
): ResurfacingRoundsHandler {
  const { db, log } = deps
  const now = deps.now ?? (() => new Date())

  /** 회차를 만들었으면 true. 후보가 없거나 이미 있으면 false. */
  async function createRound(userId: string, roundDate: string, at: Date): Promise<boolean> {
    const [existing] = await db.drizzle
      .select({ id: resurfacingRounds.id })
      .from(resurfacingRounds)
      .where(and(eq(resurfacingRounds.userId, userId), eq(resurfacingRounds.roundDate, roundDate)))
    if (existing) return false

    const folders = await db.drizzle
      .select({ folder: resurfacingFolders.folder })
      .from(resurfacingFolders)
      .where(eq(resurfacingFolders.userId, userId))

    // 휴지통과 저장한 지 7일이 안 된 것은 어차피 후보가 아니다. 미리 걸러 읽는 양을 줄인다 —
    // 판정 자체는 core가 한다.
    const rows = await db.drizzle
      .select({
        id: contents.id,
        domain: contents.domain,
        source: contents.source,
        importedFolder: contents.importedFolder,
        resurfacingChoice: contents.resurfacingChoice,
        linkState: contents.linkState,
        savedAt: contents.savedAt,
        lastResurfacedAt: contents.lastResurfacedAt,
        confirmedAt: contents.resurfacingConfirmedAt,
        snoozedAt: contents.resurfacingSnoozedAt,
      })
      .from(contents)
      .where(
        and(
          eq(contents.userId, userId),
          eq(contents.archiveState, 'saved'),
          lt(contents.savedAt, new Date(at.getTime() - (RESURFACING_MIN_AGE_DAYS - 1) * DAY_MS)),
        ),
      )

    const candidates: ResurfacingCandidate[] = rows.map((row) => ({
      id: row.id,
      domain: row.domain,
      imported: row.source === 'import',
      folder: row.importedFolder,
      choice: row.resurfacingChoice,
      trashed: false,
      linkDead: row.linkState === 'dead',
      savedAt: row.savedAt,
      lastResurfacedAt: row.lastResurfacedAt,
      lastConfirmedAt: row.confirmedAt,
      snoozedAt: row.snoozedAt,
    }))

    const selected = selectResurfacingRound(candidates, {
      now: at,
      includedFolders: new Set(folders.map((row) => row.folder)),
    })
    if (selected.length === 0) return false

    return db.transaction(async (tx) => {
      const [round] = await tx.drizzle
        .insert(resurfacingRounds)
        .values({ userId, roundDate, createdAt: at })
        .onConflictDoNothing({
          target: [resurfacingRounds.userId, resurfacingRounds.roundDate],
        })
        .returning({ id: resurfacingRounds.id })
      // 그 사이 다른 실행이 만들었다.
      if (!round) return false

      await tx.drizzle.insert(resurfacingRoundItems).values(
        selected.map((candidate, position) => ({
          roundId: round.id,
          contentId: candidate.id,
          position,
        })),
      )
      await tx.drizzle
        .update(contents)
        .set({ lastResurfacedAt: at })
        .where(
          inArray(
            contents.id,
            selected.map((candidate) => candidate.id),
          ),
        )
      return true
    })
  }

  return async () => {
    const at = now()

    const enabled = await db.drizzle
      .select({
        id: users.id,
        timezone: users.timezone,
        frequency: users.resurfacingFrequency,
      })
      .from(users)
      .where(
        and(
          ne(users.resurfacingFrequency, 'off'),
          deps.userIds ? inArray(users.id, [...deps.userIds]) : undefined,
        ),
      )

    let created = 0
    for (const user of enabled) {
      const roundDate = resurfacingRoundDateFor(user.frequency, user.timezone, at)
      if (roundDate === null) continue

      try {
        if (await createRound(user.id, roundDate, at)) created += 1
      } catch (error) {
        // 무엇을 골랐는지(콘텐츠)는 로그에 남기지 않는다.
        log('worker: resurfacing-rounds failed for user', {
          userId: user.id,
          error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        })
      }
    }

    if (created > 0) log('worker: resurfacing-rounds created', { created })
    return { created }
  }
}
