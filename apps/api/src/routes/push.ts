import {
  registerPushDeviceRequestSchema,
  removePushDeviceRequestSchema,
} from '@rebomi/api-contract'
import { and, eq, schema, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'

const { pushDevices } = schema

/** 정상 요청은 수백 바이트다. */
const BODY_LIMIT_BYTES = 4 * 1024

export type PushRouteDeps = {
  db: Db
  /** 지금 시각. 테스트가 시간을 넘길 수 있게 주입받는다. */
  now?: () => Date
}

/**
 * 푸시를 받을 기기의 등록과 해제 (resurfacing.md RES-7). 발송은 워커가 한다.
 *
 * 토큰은 로그에 남기지 않는다 — 두 경로 모두 토큰을 본문으로 받고, 여기서 로그를 쓰지 않는다.
 */
export function registerPushRoutes(app: FastifyInstance, deps: PushRouteDeps): void {
  const { db } = deps
  const now = deps.now ?? (() => new Date())

  /**
   * `PUT /push/devices` — 이 기기를 내 푸시 수신 기기로 등록한다. 본문 없는 204.
   *
   * 토큰마다 한 행이다. 같은 토큰을 다시 보내면 등록한 때만 새로 적고, 다른 계정이 등록했던
   * 토큰이면 내 것으로 옮긴다 — 기기를 쥔 사람이 그 토큰을 보낼 수 있는 사람이다.
   */
  app.put(
    '/push/devices',
    { preHandler: app.requireAuth, bodyLimit: BODY_LIMIT_BYTES },
    async (request, reply) => {
      const device = registerPushDeviceRequestSchema.parse(request.body)
      const at = now()

      await db.drizzle
        .insert(pushDevices)
        .values({
          userId: request.userId,
          token: device.token,
          platform: device.platform,
          createdAt: at,
          updatedAt: at,
        })
        .onConflictDoUpdate({
          target: pushDevices.token,
          set: { userId: request.userId, platform: device.platform, updatedAt: at },
        })

      return reply.status(204).send()
    },
  )

  /**
   * `POST /push/devices/remove` — 이 기기의 등록을 지운다 (로그아웃, 권한 회수). 본문 없는 204.
   *
   * 내가 등록한 토큰만 지운다. 등록이 없거나 남의 것이면 아무것도 지우지 않고 같은 204다 —
   * 토큰이 등록돼 있는지를 남에게 알려 주지 않는다.
   */
  app.post(
    '/push/devices/remove',
    { preHandler: app.requireAuth, bodyLimit: BODY_LIMIT_BYTES },
    async (request, reply) => {
      const { token } = removePushDeviceRequestSchema.parse(request.body)

      await db.drizzle
        .delete(pushDevices)
        .where(and(eq(pushDevices.token, token), eq(pushDevices.userId, request.userId)))

      return reply.status(204).send()
    },
  )
}
