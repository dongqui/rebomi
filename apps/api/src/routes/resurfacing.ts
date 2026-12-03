import {
  ERROR_CODES,
  contentJsonSchema,
  resurfacingSettingsJsonSchema,
  setContentResurfacingRequestSchema,
  updateResurfacingSettingsRequestSchema,
  type ResurfacingSettings,
} from '@rebomi/api-contract'
import { EVENT_TYPES } from '@rebomi/core'
import { and, asc, eq, inArray, isNull, ne, schema, sql, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { errorBody } from '../errors.js'
import { recordEvents } from '../events.js'
import { toContent } from './contents.js'

const { contents, resurfacingFolders, users } = schema

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type ResurfacingRouteDeps = {
  db: Db
}

/**
 * 재노출 설정과 콘텐츠별 중단·포함 (resurfacing.md RES-3, RES-6).
 *
 * 회차를 만드는 것은 워커다 (architecture.md §6). 여기서는 워커가 읽을 설정만 바꾼다 —
 * 바꾼 것은 다음 회차부터 반영된다.
 */
export function registerResurfacingRoutes(app: FastifyInstance, deps: ResurfacingRouteDeps): void {
  const { db } = deps
  const settingsRoute = {
    preHandler: app.requireAuth,
    schema: { response: { 200: resurfacingSettingsJsonSchema } as Record<number, unknown> },
  }

  /** 토큰은 유효한데 계정이 없다 — 그 사이에 계정이 삭제됐다. */
  const gone = () => errorBody(ERROR_CODES.UNAUTHORIZED, '인증이 필요합니다')

  async function readSettings(userId: string): Promise<ResurfacingSettings | undefined> {
    const [user] = await db.drizzle
      .select({ frequency: users.resurfacingFrequency, timezone: users.timezone })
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
    }
  }

  /** `GET /resurfacing/settings` — 빈도, 포함한 가져온 폴더, 시간대. */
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
   */
  app.put('/resurfacing/settings', settingsRoute, async (request, reply) => {
    const patch = updateResurfacingSettingsRequestSchema.parse(request.body)
    const userId = request.userId

    const previous = await db.transaction(async (tx) => {
      // 같은 사용자의 설정 변경이 겹치지 않게 사용자 행을 잠근다.
      const [user] = await tx.drizzle
        .select({ frequency: users.resurfacingFrequency })
        .from(users)
        .where(eq(users.id, userId))
        .for('update')
      if (!user) return undefined

      if (patch.frequency !== undefined || patch.timezone !== undefined) {
        await tx.drizzle
          .update(users)
          .set({
            ...(patch.frequency !== undefined ? { resurfacingFrequency: patch.frequency } : {}),
            ...(patch.timezone !== undefined ? { timezone: patch.timezone } : {}),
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
   */
  app.put<{ Params: { id: string } }>(
    '/contents/:id/resurfacing',
    {
      preHandler: app.requireAuth,
      schema: { response: { 200: contentJsonSchema } as Record<number, unknown> },
    },
    async (request, reply) => {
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
}
