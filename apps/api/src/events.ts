import { EVENT_RETENTION_DAYS, REUSE_EVENT_TYPES, type EventType } from '@rebomi/core'
import { schema, sql, type Db, type DbTransaction } from '@rebomi/db'

const { events } = schema

/** 남길 값. 본문·검색어 원문·제목·주소는 넣지 않는다 — 개수·순위·상태만 넣는다. */
export type EventProperties = Record<string, string | number | boolean | null>

export type EventInput = {
  userId: string
  type: EventType
  contentId?: string | null
  properties?: EventProperties
}

type Logger = { warn: (context: unknown, message: string) => void }

/**
 * 이벤트를 남긴다. **던지지 않는다** — 계측이 실패해도 사용자의 저장·검색·삭제는
 * 성공해야 한다. 실패는 로그로만 남는다.
 */
export async function recordEvents(
  db: Pick<Db | DbTransaction, 'drizzle'>,
  inputs: readonly EventInput[],
  log?: Logger,
): Promise<void> {
  if (inputs.length === 0) return
  try {
    await db.drizzle.insert(events).values(
      inputs.map((input) => ({
        userId: input.userId,
        type: input.type,
        contentId: input.contentId ?? null,
        properties: input.properties ?? {},
      })),
    )
  } catch (error) {
    log?.warn(
      { err: error, types: [...new Set(inputs.map((input) => input.type))] },
      'event not recorded',
    )
  }
}

/**
 * 기간 안의 재활용 수 (product.md §8 North Star의 분자).
 *
 * 한 사용자가 한 콘텐츠에 한 주 동안 여러 번, 여러 종류의 행동을 해도 1건이다. 행동은
 * 모두 그대로 기록돼 있고 여기서만 합친다. 주는 UTC 기준 월요일에 시작한다.
 * `from` 은 포함, `to` 는 제외다.
 */
export async function countReuse(db: Db, range: { from: Date; to: Date }): Promise<number> {
  const result = await db.drizzle.execute<{ count: string }>(sql`
    select count(*)::text as count
    from (
      select distinct
        ${events.userId},
        ${events.contentId},
        date_trunc('week', ${events.occurredAt} at time zone 'UTC')
      from ${events}
      where ${events.type} in (${sql.join(
        REUSE_EVENT_TYPES.map((type) => sql`${type}`),
        sql`, `,
      )})
        and ${events.contentId} is not null
        and ${events.occurredAt} >= ${range.from.toISOString()}::timestamptz
        and ${events.occurredAt} < ${range.to.toISOString()}::timestamptz
    ) reuse
  `)
  return Number(result.rows[0]?.count ?? 0)
}

/** 보관 기간(1년)이 지난 이벤트를 지우고 지운 개수를 돌려준다. */
export async function purgeExpiredEvents(db: Db, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - EVENT_RETENTION_DAYS * 24 * 60 * 60 * 1000)
  const gone = await db.drizzle
    .delete(events)
    .where(sql`${events.occurredAt} < ${cutoff.toISOString()}::timestamptz`)
    .returning({ id: events.id })
  return gone.length
}
