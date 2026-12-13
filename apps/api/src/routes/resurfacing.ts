import {
  ERROR_CODES,
  contentJsonSchema,
  resurfacingCardActionSchema,
  resurfacingCardJsonSchema,
  resurfacingFeedJsonSchema,
  resurfacingSettingsJsonSchema,
  setContentResurfacingRequestSchema,
  updateResurfacingSettingsRequestSchema,
  type ResurfacingCard,
  type ResurfacingFeed,
  type ResurfacingSettings,
} from '@rebomi/api-contract'
import { EVENT_TYPES } from '@rebomi/core'
import { and, asc, desc, eq, inArray, isNull, ne, schema, sql, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { errorBody } from '../errors.js'
import { recordEvents } from '../events.js'
import { blockReadOnly } from '../plan-gate.js'
import { toContent } from './contents.js'

const { contents, resurfacingFolders, resurfacingRoundItems, resurfacingRounds, users } = schema

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type ResurfacingRouteDeps = {
  db: Db
  /** 지금 시각. 테스트가 갈아끼운다. */
  now?: () => Date
  /**
   * 읽기 전용 계정의 요청을 거부할지 (`ENFORCE_READ_ONLY`). 없으면 거부하지 않는다 — 운영에서
   * 결제가 열릴 때 켠다.
   */
  enforceReadOnly?: boolean
}

/**
 * 재노출 설정과 콘텐츠별 중단·포함 (resurfacing.md RES-3, RES-6).
 *
 * 회차를 만드는 것은 워커다 (architecture.md §6). 여기서는 워커가 읽을 설정만 바꾼다 —
 * 바꾼 것은 다음 회차부터 반영된다.
 */
export function registerResurfacingRoutes(app: FastifyInstance, deps: ResurfacingRouteDeps): void {
  const { db } = deps
  const now = deps.now ?? (() => new Date())
  const enforce = deps.enforceReadOnly ?? false
  const settingsRoute = {
    preHandler: app.requireAuth,
    schema: { response: { 200: resurfacingSettingsJsonSchema } as Record<number, unknown> },
  }

  /** 토큰은 유효한데 계정이 없다 — 그 사이에 계정이 삭제됐다. */
  const gone = () => errorBody(ERROR_CODES.UNAUTHORIZED, '인증이 필요합니다')

  async function readSettings(userId: string): Promise<ResurfacingSettings | undefined> {
    const [user] = await db.drizzle
      .select({
        frequency: users.resurfacingFrequency,
        timezone: users.timezone,
        emailEnabled: users.resurfacingEmailEnabled,
      })
      .from(users)
      .where(eq(users.id, userId))
    if (!user) return undefined

    const folders = await db.drizzle
      .select({ folder: resurfacingFolders.folder })
      .from(resurfacingFolders)
      .where(eq(resurfacingFolders.userId, userId))
      .orderBy(asc(sql`${resurfacingFolders.folder} collate "C"`))

    return {
      frequency: user.frequency,
      includedFolders: folders.map((row) => row.folder),
      timezone: user.timezone,
      emailEnabled: user.emailEnabled,
    }
  }

  /** `GET /resurfacing/settings` — 빈도, 포함한 가져온 폴더, 시간대, 이메일 수신 여부. */
  app.get('/resurfacing/settings', settingsRoute, async (request, reply) => {
    const settings = await readSettings(request.userId)
    if (!settings) return reply.status(401).send(gone())
    return reply.status(200).send(settings)
  })

  /**
   * `PUT /resurfacing/settings` — 보낸 항목만 바꾸고 바뀐 설정 전체를 돌려준다.
   *
   * - `frequency`: 끄면 회차가 더 만들어지지 않는다. 이미 만들어진 회차는 그대로다.
   * - `includedFolders`: 통째로 바꾼다. 가져온 콘텐츠의 재노출 포함 여부
   *   (`contents.resurfacing_included`)도 함께 맞춘다 — 콘텐츠별로 직접 정한 것은 건드리지
   *   않는다 (resurfacing.md §5 우선순위 ②가 ③보다 먼저다).
   * - `timezone`: 기기가 알려 준 시간대. 앱을 열 때마다 보내도 된다.
   * - `emailEnabled`: 회차를 이메일로도 받는다 (RES-8). 기본은 꺼짐이다. 빈도와 따로 남는다 —
   *   재노출을 꺼도 이 값은 지우지 않는다. 메일을 보내는 것은 워커다.
   *
   * 읽기 전용 계정은 설정을 바꾸지 못한다 — 403 `PAID_PLAN_REQUIRED` (billing.md §5). 조회는
   * 된다. 메일의 수신 거부 링크는 요금제와 무관하게 된다(다른 경로다).
   */
  app.put('/resurfacing/settings', settingsRoute, async (request, reply) => {
    const blocked = await blockReadOnly(db, request.userId, now(), { enforce })
    if (blocked) return reply.status(blocked.status).send(blocked.body)

    const patch = updateResurfacingSettingsRequestSchema.parse(request.body)
    const userId = request.userId

    const previous = await db.transaction(async (tx) => {
      // 같은 사용자의 설정 변경이 겹치지 않게 사용자 행을 잠근다.
      const [user] = await tx.drizzle
        .select({
          frequency: users.resurfacingFrequency,
          emailEnabled: users.resurfacingEmailEnabled,
        })
        .from(users)
        .where(eq(users.id, userId))
        .for('update')
      if (!user) return undefined

      if (
        patch.frequency !== undefined ||
        patch.timezone !== undefined ||
        patch.emailEnabled !== undefined
      ) {
        await tx.drizzle
          .update(users)
          .set({
            ...(patch.frequency !== undefined ? { resurfacingFrequency: patch.frequency } : {}),
            ...(patch.timezone !== undefined ? { timezone: patch.timezone } : {}),
            ...(patch.emailEnabled !== undefined
              ? { resurfacingEmailEnabled: patch.emailEnabled }
              : {}),
          })
          .where(eq(users.id, userId))
      }

      if (patch.includedFolders !== undefined) {
        const folders = [...new Set(patch.includedFolders)]

        await tx.drizzle.delete(resurfacingFolders).where(eq(resurfacingFolders.userId, userId))
        if (folders.length > 0) {
          await tx.drizzle
            .insert(resurfacingFolders)
            .values(folders.map((folder) => ({ userId, folder })))
        }

        // 직접 정한 적 없는 가져온 콘텐츠는 폴더 설정을 따른다.
        await tx.drizzle
          .update(contents)
          .set({
            resurfacingIncluded:
              folders.length > 0
                ? sql`coalesce(${inArray(contents.importedFolder, folders)}, false)`
                : false,
          })
          .where(
            and(
              eq(contents.userId, userId),
              eq(contents.source, 'import'),
              isNull(contents.resurfacingChoice),
            ),
          )
      }

      return user
    })
    if (!previous) return reply.status(401).send(gone())

    // 계측: 빈도 변경 (resurfacing.md §6). 같은 값으로 "바꾼" 것은 남기지 않는다.
    if (patch.frequency !== undefined && patch.frequency !== previous.frequency) {
      await recordEvents(
        db,
        [
          {
            userId,
            type: EVENT_TYPES.RESURFACING_FREQUENCY_CHANGED,
            properties: { from: previous.frequency, to: patch.frequency },
          },
        ],
        request.log,
      )
    }

    // 계측: 알림 해제 (resurfacing.md §6). 켜져 있던 메일 수신을 껐을 때만 남긴다. 메일의
    // 수신 거부 링크로 끈 것은 `routes/resurfacing-unsubscribe.ts` 가 남긴다.
    if (patch.emailEnabled === false && previous.emailEnabled) {
      await recordEvents(
        db,
        [
          {
            userId,
            type: EVENT_TYPES.RESURFACING_EMAIL_DISABLED,
            properties: { via: 'settings' },
          },
        ],
        request.log,
      )
    }

    const settings = await readSettings(userId)
    if (!settings) return reply.status(401).send(gone())
    return reply.status(200).send(settings)
  })

  /**
   * `PUT /contents/:id/resurfacing` — 콘텐츠 하나의 재노출을 중단하거나(`included: false`)
   * 포함시킨다(`true`). 바뀐 콘텐츠를 돌려준다.
   *
   * 직접 정한 것은 폴더 설정과 출처 기본값보다 먼저다. 다만 링크 소멸인 콘텐츠는 포함시켜도
   * 재노출되지 않는다 (resurfacing.md §5 우선순위 ①). 같은 요청을 다시 보내도 오류가 아니다.
   * 휴지통의 콘텐츠는 단건 조회와 같게 없는 것으로 본다. 남의 콘텐츠와 없는 콘텐츠는
   * 구분하지 않고 404다.
   *
   * 읽기 전용 계정은 바꾸지 못한다 — 403 `PAID_PLAN_REQUIRED` (billing.md §5).
   */
  app.put<{ Params: { id: string } }>(
    '/contents/:id/resurfacing',
    {
      preHandler: app.requireAuth,
      schema: { response: { 200: contentJsonSchema } as Record<number, unknown> },
    },
    async (request, reply) => {
      const blocked = await blockReadOnly(db, request.userId, now(), { enforce })
      if (blocked) return reply.status(blocked.status).send(blocked.body)

      const { included } = setContentResurfacingRequestSchema.parse(request.body)
      const { id } = request.params
      const notFound = () =>
        reply.status(404).send(errorBody(ERROR_CODES.NOT_FOUND, '콘텐츠를 찾을 수 없습니다'))
      if (!UUID.test(id)) return notFound()

      const choice = included ? ('included' as const) : ('stopped' as const)
      const mine = and(
        eq(contents.id, id),
        eq(contents.userId, request.userId),
        ne(contents.archiveState, 'trashed'),
      )

      const result = await db.transaction(async (tx) => {
        const [before] = await tx.drizzle
          .select({ choice: contents.resurfacingChoice })
          .from(contents)
          .where(mine)
          .for('update')
        if (!before) return undefined

        const [row] = await tx.drizzle
          .update(contents)
          .set({ resurfacingChoice: choice, resurfacingIncluded: included })
          .where(mine)
          .returning()
        return { row: row!, changed: before.choice !== choice }
      })
      if (!result) return notFound()

      // 계측: 재노출 중단 (resurfacing.md §6). 이미 중단한 것을 다시 보내면 남기지 않는다.
      if (!included && result.changed) {
        await recordEvents(
          db,
          [{ userId: request.userId, type: EVENT_TYPES.RESURFACING_STOPPED, contentId: id }],
          request.log,
        )
      }

      return reply.status(200).send(toContent(result.row))
    },
  )

  /**
   * `GET /resurfacing/feed` — 홈의 "오늘의 재노출" (resurfacing.md RES-4).
   *
   * 가장 최근 회차에서 아직 처리하지 않은 카드를 회차의 순서대로 준다. 회차가 없으면
   * `round` 가 null이고, 모두 처리했으면 `cards` 가 빈 배열이다.
   *
   * 카드에서 처리하지 않았더라도 그 사이 휴지통으로 갔거나 재노출을 중단한 콘텐츠는 주지
   * 않는다 — 다른 화면에서 한 일도 홈에 바로 반영된다.
   */
  app.get(
    '/resurfacing/feed',
    {
      preHandler: app.requireAuth,
      schema: { response: { 200: resurfacingFeedJsonSchema } as Record<number, unknown> },
    },
    async (request, reply) => {
      const [round] = await db.drizzle
        .select()
        .from(resurfacingRounds)
        .where(eq(resurfacingRounds.userId, request.userId))
        .orderBy(desc(resurfacingRounds.roundDate))
        .limit(1)
      if (!round) {
        return reply.status(200).send({ round: null, cards: [] } satisfies ResurfacingFeed)
      }

      const total = await db.drizzle.$count(
        resurfacingRoundItems,
        eq(resurfacingRoundItems.roundId, round.id),
      )
      const rows = await db.drizzle
        .select({ content: contents, openedAt: resurfacingRoundItems.openedAt })
        .from(resurfacingRoundItems)
        .innerJoin(contents, eq(contents.id, resurfacingRoundItems.contentId))
        .where(
          and(
            eq(resurfacingRoundItems.roundId, round.id),
            isNull(resurfacingRoundItems.handledAt),
            eq(contents.archiveState, 'saved'),
            sql`${contents.resurfacingChoice} is distinct from 'stopped'`,
          ),
        )
        .orderBy(asc(resurfacingRoundItems.position))

      const feed: ResurfacingFeed = {
        round: {
          id: round.id,
          date: round.roundDate,
          createdAt: round.createdAt.toISOString(),
          total,
        },
        cards: rows.map((row) => ({
          content: toContent(row.content),
          openedAt: row.openedAt?.toISOString() ?? null,
        })),
      }
      return reply.status(200).send(feed)
    },
  )

  /**
   * `POST /resurfacing/cards/:contentId/:action` — 재노출 카드에서 하는 일 (RES-5). 본문 없이
   * 부르고 바뀐 콘텐츠를 받는다.
   *
   * 대상은 그 콘텐츠가 들어간 **가장 최근 회차의 카드**다. 회차에 들어간 적 없는 콘텐츠,
   * 남의 콘텐츠, 없는 콘텐츠는 구분하지 않고 404다.
   *
   * - `open`·`view` 는 확인만 적는다. 카드는 피드에 남고 콘텐츠는 재노출 대상에서 빠지지
   *   않는다 — 원문을 열었다고 다 읽었다고 보지 않는다.
   * - `snooze`·`stop`·`trash` 는 카드를 처리한다. 이미 처리한 카드에 다시 보내면 아무것도
   *   바꾸지 않고 지금의 콘텐츠를 준다 — 응답을 받지 못해 다시 보내도 안전하다.
   * - 모든 액션은 "확인"이다: 그 뒤 7일은 다시 고르지 않는다 (resurfacing.md §5).
   * - 읽기 전용 계정은 `trash`(삭제)만 한다 — 자기 데이터는 지울 수 있어야 한다. 나머지는 403
   *   `PAID_PLAN_REQUIRED` 다 (billing.md §5). 읽기 전용 계정에는 재노출이 없어 카드도 더
   *   생기지 않는다.
   * - `snooze`·`stop` 은 바꾸기 전의 값을 카드에 남긴다 — 되돌릴 때 그 값으로 돌린다(아래의
   *   `DELETE`).
   */
  app.post<{ Params: { contentId: string; action: string } }>(
    '/resurfacing/cards/:contentId/:action',
    {
      preHandler: app.requireAuth,
      schema: { response: { 200: contentJsonSchema } as Record<number, unknown> },
    },
    async (request, reply) => {
      const { contentId } = request.params
      const userId = request.userId
      const notFound = () =>
        reply.status(404).send(errorBody(ERROR_CODES.NOT_FOUND, '재노출 카드를 찾을 수 없습니다'))

      const parsedAction = resurfacingCardActionSchema.safeParse(request.params.action)
      if (!parsedAction.success || !UUID.test(contentId)) return notFound()
      const action = parsedAction.data
      const at = now()

      if (action !== 'trash') {
        const blocked = await blockReadOnly(db, userId, at, { enforce })
        if (blocked) return reply.status(blocked.status).send(blocked.body)
      }

      const result = await db.transaction(async (tx) => {
        // 그 콘텐츠의 가장 최근 카드. 동시에 온 같은 요청이 두 번 처리하지 않게 잠근다.
        const [card] = await tx.drizzle
          .select({
            roundId: resurfacingRoundItems.roundId,
            openedAt: resurfacingRoundItems.openedAt,
            handledAt: resurfacingRoundItems.handledAt,
          })
          .from(resurfacingRoundItems)
          .innerJoin(resurfacingRounds, eq(resurfacingRounds.id, resurfacingRoundItems.roundId))
          .where(
            and(
              eq(resurfacingRoundItems.contentId, contentId),
              eq(resurfacingRounds.userId, userId),
            ),
          )
          .orderBy(desc(resurfacingRounds.roundDate))
          .limit(1)
          .for('update', { of: resurfacingRoundItems })
        if (!card) return undefined

        const thisCard = and(
          eq(resurfacingRoundItems.roundId, card.roundId),
          eq(resurfacingRoundItems.contentId, contentId),
        )
        const mine = and(eq(contents.id, contentId), eq(contents.userId, userId))
        const current = async () => {
          const [row] = await tx.drizzle.select().from(contents).where(mine)
          return row!
        }

        if (action === 'open' || action === 'view') {
          const firstOpen = action === 'open' && card.openedAt === null
          if (firstOpen) {
            await tx.drizzle.update(resurfacingRoundItems).set({ openedAt: at }).where(thisCard)
          }
          const [row] = await tx.drizzle
            .update(contents)
            .set({ resurfacingConfirmedAt: at })
            .where(mine)
            .returning()
          return { row: row!, applied: action === 'open' }
        }

        // 이미 처리한 카드다. 바꾸지 않는다.
        if (card.handledAt !== null) return { row: await current(), applied: false }

        const handledAction =
          action === 'snooze' ? 'snoozed' : action === 'stop' ? 'stopped' : 'trashed'
        // 되돌릴 때 쓸 처리 전의 값. 삭제하기는 콘텐츠를 복구하면 되므로 남길 것이 없다.
        const before = await current()
        await tx.drizzle
          .update(resurfacingRoundItems)
          .set({
            handledAt: at,
            handledAction,
            prevSnoozedAt: action === 'snooze' ? before.resurfacingSnoozedAt : null,
            prevChoice: action === 'stop' ? before.resurfacingChoice : null,
            prevIncluded: action === 'stop' ? before.resurfacingIncluded : null,
          })
          .where(thisCard)

        if (action === 'snooze') {
          const [row] = await tx.drizzle
            .update(contents)
            .set({ resurfacingSnoozedAt: at, resurfacingConfirmedAt: at })
            .where(mine)
            .returning()
          return { row: row!, applied: true }
        }

        if (action === 'stop') {
          const [row] = await tx.drizzle
            .update(contents)
            .set({
              resurfacingChoice: 'stopped',
              resurfacingIncluded: false,
              resurfacingConfirmedAt: at,
            })
            .where(mine)
            .returning()
          // 다른 화면에서 이미 중단한 것이면 다시 세지 않는다.
          return { row: row!, applied: before.resurfacingChoice !== 'stopped' }
        }

        // 삭제하기. 이미 휴지통에 있으면 삭제 시각을 그대로 둔다.
        const moved = await tx.drizzle
          .update(contents)
          .set({ archiveState: 'trashed', trashedAt: at, resurfacingConfirmedAt: at })
          .where(and(mine, eq(contents.archiveState, 'saved')))
          .returning()
        return { row: moved[0] ?? (await current()), applied: moved.length > 0 }
      })
      if (!result) return notFound()

      // 계측 (resurfacing.md §6). 실제로 일어난 것만 남긴다 — `view` 의 펼침·체류는 클라이언트가
      // 따로 알린다.
      if (result.applied) {
        const type =
          action === 'open'
            ? EVENT_TYPES.RESURFACING_ORIGINAL_OPENED
            : action === 'snooze'
              ? EVENT_TYPES.RESURFACING_SNOOZED
              : action === 'stop'
                ? EVENT_TYPES.RESURFACING_STOPPED
                : EVENT_TYPES.CONTENT_TRASHED
        await recordEvents(
          db,
          [
            {
              userId,
              type,
              contentId,
              properties:
                action === 'trash'
                  ? { bulk: false, fromResurfacing: true }
                  : { fromResurfacing: true },
            },
          ],
          request.log,
        )
      }

      return reply.status(200).send(toContent(result.row))
    },
  )

  /**
   * `DELETE /resurfacing/cards/:contentId/action` — 카드 처리를 되돌린다 (RES-5, Issue #206).
   * 본문 없이 부르고 되돌린 뒤의 그 카드를 피드의 카드와 같은 모양으로 받는다.
   *
   * 대상은 카드 액션과 같게 그 콘텐츠가 들어간 가장 최근 회차의 카드다. `snooze`·`stop`·`trash`
   * 로 적은 처리 기록을 지워 카드가 피드에 다시 나오게 하고, 처리하며 바꾼 것을 처리 전으로
   * 돌린다:
   *
   * - `snooze`: 다시 볼 날(`resurfacing_snoozed_at`)을 처리 전 값으로.
   * - `stop`: 직접 정한 것(`resurfacing_choice`)과 재노출 포함 여부를 처리 전 값으로. 처리 전이
   *   "정한 적 없음"인 가져온 콘텐츠는 포함 여부를 지금의 폴더 설정에서 다시 정한다 — 중단해
   *   둔 사이에 바뀐 폴더 설정을 따라가지 못했기 때문이다.
   * - `trash`: 콘텐츠는 사용자가 복구한다. 여기서는 처리 기록만 지운다.
   *
   * 처리한 뒤에 그 값이 따로 바뀌었으면(다른 화면에서 다시 포함시켰다 등) 그 값은 건드리지
   * 않고 카드만 되돌린다. 처리 전 값을 남기기 전(#206 이전)에 처리한 카드는 다시 볼 날을
   * 비우고 "정한 적 없음"으로 돌린다. 확인한 시각(`resurfacing_confirmed_at`)과 연 시각은
   * 되돌리지 않는다 — 카드를 본 것은 사실이다.
   *
   * - 처리한 적 없는 카드면 아무것도 바꾸지 않고 그 카드를 준다. 같은 요청을 두 번 보내도
   *   결과가 같다.
   * - 가장 최근 회차의 카드가 아니면 409 `RESURFACING_ROUND_PASSED`.
   * - 콘텐츠가 휴지통에 있으면 409 `RESURFACING_CARD_IN_TRASH` — 어느 액션으로 처리했든 같다.
   * - 회차에 들어간 적 없는 콘텐츠, 남의 콘텐츠, 없는 콘텐츠는 구분하지 않고 404다.
   *
   * 읽기 전용 계정도 되돌린다 — 삭제·복구와 같은 정리 동작으로 본다 (billing.md §5).
   */
  app.delete<{ Params: { contentId: string } }>(
    '/resurfacing/cards/:contentId/action',
    {
      preHandler: app.requireAuth,
      schema: { response: { 200: resurfacingCardJsonSchema } as Record<number, unknown> },
    },
    async (request, reply) => {
      const { contentId } = request.params
      const userId = request.userId
      const notFound = () =>
        reply.status(404).send(errorBody(ERROR_CODES.NOT_FOUND, '재노출 카드를 찾을 수 없습니다'))
      if (!UUID.test(contentId)) return notFound()

      const result = await db.transaction(async (tx) => {
        // 그 콘텐츠의 가장 최근 카드. 처리와 되돌리기가 겹치지 않게 잠근다.
        const [card] = await tx.drizzle
          .select({
            roundId: resurfacingRoundItems.roundId,
            openedAt: resurfacingRoundItems.openedAt,
            handledAt: resurfacingRoundItems.handledAt,
            handledAction: resurfacingRoundItems.handledAction,
            prevSnoozedAt: resurfacingRoundItems.prevSnoozedAt,
            prevChoice: resurfacingRoundItems.prevChoice,
            prevIncluded: resurfacingRoundItems.prevIncluded,
          })
          .from(resurfacingRoundItems)
          .innerJoin(resurfacingRounds, eq(resurfacingRounds.id, resurfacingRoundItems.roundId))
          .where(
            and(
              eq(resurfacingRoundItems.contentId, contentId),
              eq(resurfacingRounds.userId, userId),
            ),
          )
          .orderBy(desc(resurfacingRounds.roundDate))
          .limit(1)
          .for('update', { of: resurfacingRoundItems })
        if (!card) return { kind: 'not_found' as const }

        // 피드가 보여 주는 회차 — 사용자의 가장 최근 회차 — 의 카드만 되돌린다.
        const [latest] = await tx.drizzle
          .select({ id: resurfacingRounds.id })
          .from(resurfacingRounds)
          .where(eq(resurfacingRounds.userId, userId))
          .orderBy(desc(resurfacingRounds.roundDate))
          .limit(1)
        if (latest?.id !== card.roundId) return { kind: 'round_passed' as const }

        const mine = and(eq(contents.id, contentId), eq(contents.userId, userId))
        const [content] = await tx.drizzle.select().from(contents).where(mine).for('update')
        if (!content) return { kind: 'not_found' as const }

        const done = (row: typeof content) => ({
          kind: 'ok' as const,
          card: {
            content: toContent(row),
            openedAt: card.openedAt?.toISOString() ?? null,
          } satisfies ResurfacingCard,
        })

        // 처리한 적 없는 카드다(이미 되돌린 것 포함). 바꾸지 않는다.
        if (card.handledAt === null) return done(content)
        if (content.archiveState === 'trashed') return { kind: 'in_trash' as const }

        await tx.drizzle
          .update(resurfacingRoundItems)
          .set({
            handledAt: null,
            handledAction: null,
            prevSnoozedAt: null,
            prevChoice: null,
            prevIncluded: null,
          })
          .where(
            and(
              eq(resurfacingRoundItems.roundId, card.roundId),
              eq(resurfacingRoundItems.contentId, contentId),
            ),
          )

        // 다시 볼 날이 이 카드가 정한 그대로일 때만 돌린다.
        if (
          card.handledAction === 'snoozed' &&
          content.resurfacingSnoozedAt?.getTime() === card.handledAt.getTime()
        ) {
          const [row] = await tx.drizzle
            .update(contents)
            .set({ resurfacingSnoozedAt: card.prevSnoozedAt })
            .where(mine)
            .returning()
          return done(row!)
        }

        // 여전히 중단일 때만 돌린다. 그 사이 다시 포함시켰으면 그대로 둔다.
        if (card.handledAction === 'stopped' && content.resurfacingChoice === 'stopped') {
          let included = card.prevIncluded ?? true
          if (card.prevChoice === null && content.source === 'import') {
            // 정한 적 없는 가져온 콘텐츠는 폴더 설정을 따른다 (resurfacing.md §5).
            included =
              content.importedFolder !== null &&
              (await tx.drizzle.$count(
                resurfacingFolders,
                and(
                  eq(resurfacingFolders.userId, userId),
                  eq(resurfacingFolders.folder, content.importedFolder),
                ),
              )) > 0
          }
          const [row] = await tx.drizzle
            .update(contents)
            .set({ resurfacingChoice: card.prevChoice, resurfacingIncluded: included })
            .where(mine)
            .returning()
          return done(row!)
        }

        return done(content)
      })

      if (result.kind === 'not_found') return notFound()
      if (result.kind === 'round_passed') {
        return reply
          .status(409)
          .send(
            errorBody(
              ERROR_CODES.RESURFACING_ROUND_PASSED,
              '지나간 회차의 카드는 되돌릴 수 없습니다',
            ),
          )
      }
      if (result.kind === 'in_trash') {
        return reply
          .status(409)
          .send(
            errorBody(
              ERROR_CODES.RESURFACING_CARD_IN_TRASH,
              '휴지통에 있는 콘텐츠의 카드는 되돌릴 수 없습니다. 먼저 복구하세요',
            ),
          )
      }
      return reply.status(200).send(result.card)
    },
  )
}
