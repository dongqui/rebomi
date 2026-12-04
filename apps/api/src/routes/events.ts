import { ERROR_CODES, recordEventRequestSchema } from '@rebomi/api-contract'
import { EVENT_TYPES } from '@rebomi/core'
import { and, eq, schema, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { errorBody } from '../errors.js'
import { recordEvents } from '../events.js'

const { contents } = schema

/** 정상 요청은 수백 바이트다. */
const BODY_LIMIT_BYTES = 4 * 1024

export type EventRouteDeps = {
  db: Db
}

export function registerEventRoutes(app: FastifyInstance, deps: EventRouteDeps): void {
  const { db } = deps

  /**
   * `POST /events` — 서버를 거치지 않는 행동을 클라이언트가 알린다 (product.md §8).
   *
   * 검색 결과에서 원문을 연 것과 정리 화면에 들어온 것이다. 콘텐츠가 있는 이벤트는 내
   * 콘텐츠가 아니면 404이고 남기지 않는다 — 남의 콘텐츠 ID로 기록을 만들 수 없다. 성공하면
   * 본문 없는 204다.
   */
  app.post(
    '/events',
    { preHandler: app.requireAuth, bodyLimit: BODY_LIMIT_BYTES },
    async (request, reply) => {
      const event = recordEventRequestSchema.parse(request.body)

      if (event.type === 'tidy_viewed') {
        await recordEvents(
          db,
          [{ userId: request.userId, type: EVENT_TYPES.TIDY_VIEWED }],
          request.log,
        )
        return reply.status(204).send()
      }

      const [mine] = await db.drizzle
        .select({ id: contents.id })
        .from(contents)
        .where(and(eq(contents.id, event.contentId), eq(contents.userId, request.userId)))
      if (!mine) {
        return reply.status(404).send(errorBody(ERROR_CODES.NOT_FOUND, '콘텐츠를 찾을 수 없습니다'))
      }

      await recordEvents(
        db,
        [
          {
            userId: request.userId,
            type: EVENT_TYPES.SEARCH_RESULT_OPENED,
            contentId: event.contentId,
            properties: { position: event.position },
          },
        ],
        request.log,
      )
      return reply.status(204).send()
    },
  )
}
