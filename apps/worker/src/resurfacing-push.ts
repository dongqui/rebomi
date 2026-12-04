import type { Locale } from '@rebomi/core'
import { and, eq, gt, inArray, isNull, schema, sql, type Db } from '@rebomi/db'
import {
  PUSH_DEVICE_NOT_REGISTERED,
  PUSH_MAX_BATCH,
  PushSendError,
  type PushMessage,
  type PushSender,
} from './push/sender.js'

const {
  contents,
  pushDevices,
  resurfacingRoundItems,
  resurfacingRoundPushes,
  resurfacingRounds,
  users,
} = schema

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * 한 회차의 푸시를 한 기기에 보내 보는 횟수의 상한. 발송 서비스가 계속 거절해도 15분마다
 * 끝없이 두드리지 않는다. 메일과 같은 수다.
 */
export const RESURFACING_PUSH_MAX_ATTEMPTS = 3

/** 앱이 받는 값. 앱은 푸시가 무엇을 싣든 홈을 연다 — 이 값은 어떤 푸시인지 가르는 표시다. */
export const RESURFACING_PUSH_TYPE = 'resurfacing_round'

/** 앱이 만들어 두는 Android 알림 채널 (`apps/mobile/src/push/notifications.ts`). */
const ANDROID_CHANNEL_ID = 'default'

const COPY = {
  ko: {
    title: '오늘의 재발견',
    body: (count: number) => `저장해 둔 콘텐츠 ${count}개를 다시 꺼내 왔어요.`,
  },
  en: {
    title: 'Today’s finds',
    body: (count: number) =>
      count === 1
        ? 'Here is something you saved a while ago.'
        : `Here are ${count} things you saved a while ago.`,
  },
} as const

/**
 * 재노출 회차를 알리는 푸시의 문구를 짓는다 (resurfacing.md RES-7).
 *
 * **개수만 싣는다.** 콘텐츠의 제목·출처·요약은 받지 않는다 — 잠금 화면에 저장한 것이 드러나지
 * 않는다. 누르면 앱의 홈이 열린다.
 */
export function composeResurfacingPush(input: {
  locale: Locale
  /** 회차에서 아직 알릴 콘텐츠의 수. 하나 이상이어야 한다. */
  count: number
}): Omit<PushMessage, 'to'> {
  const copy = COPY[input.locale]
  return {
    title: copy.title,
    body: copy.body(input.count),
    data: { type: RESURFACING_PUSH_TYPE },
    sound: 'default',
    channelId: ANDROID_CHANNEL_ID,
  }
}

export type ResurfacingPushRunDeps = {
  db: Db
  sender: PushSender
  log: (message: string, context?: unknown) => void
}

/** 맡아 둔(`sending`) 푸시 하나. */
type Claimed = { id: string; deviceId: string; attempts: number; message: PushMessage }

const describeError = (error: unknown) =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error)

/**
 * 오늘의 회차를 그 사용자의 기기에 푸시로 보낸다. 보낸(발송 서비스가 받은) 수를 돌려준다.
 *
 * `today` 는 이번 실행에서 오늘이 회차의 날인 사용자와 그 날짜다 — 재노출을 끈 사용자는 없다.
 * 이번에 만든 회차뿐 아니라, 앞선 실행이 만들고 보내지 못한 오늘의 회차도 본다.
 *
 * **한 회차의 푸시는 한 기기에 한 번만 간다.** 보낼 것은 회차를 만들 때 기기마다 한 행으로
 * 적어 두었다(`resurfacing_round_pushes`, `pending`). 보내기 전에 `pending` 을 `sending` 으로
 * 바꾸는데, 이 한 문장이 성공한 실행만 보낸다 — 잡이 다시 돌아도, 워커 둘이 동시에 돌아도 같다.
 *
 * 기기마다 결과가 따로다. 한 기기가 실패해도 다른 기기는 `sent` 다.
 *
 * - 발송 서비스가 받았으면 `sent`.
 * - 더 쓸 수 없는 토큰이라고 답하면(`DeviceNotRegistered`) 그 기기 등록을 지운다.
 * - 발송 서비스가 받지 않았다고 분명히 답했으면(그 푸시의 오류 답, 요청의 4xx) `pending` 으로
 *   되돌려 다음 실행(15분 뒤)이 다시 보낸다. `RESURFACING_PUSH_MAX_ATTEMPTS` 번까지고 다 쓰면
 *   `failed` 다.
 * - **갔는지 알 수 없으면(시간 초과, 연결 끊김, 5xx) 다시 보내지 않고 `failed` 로 닫는다.**
 *   Expo에는 같은 요청을 한 번만 처리하게 하는 중복 방지 키가 없다. 두 번 보내느니 한 번
 *   빠뜨리는 쪽을 골랐다. 그 회차는 홈에 그대로 있다.
 * - 보내는 도중에 프로세스가 죽으면 `sending` 에 남고 다시 보내지 않는다(같은 이유).
 *
 * 토큰은 로그에 남기지 않는다.
 */
export async function sendResurfacingRoundPushes(
  deps: ResurfacingPushRunDeps,
  today: ReadonlyMap<string, string>,
  at: Date,
): Promise<number> {
  const { db, sender, log } = deps
  if (today.size === 0) return 0

  // 보낼 것이 남은 회차. 오늘의 회차는 만들어진 지 하루가 안 됐다 — 날이 지나 보내지 못한
  // 예전 것까지 훑지 않게 이틀로 자르고, 오늘의 것인지는 아래에서 사용자마다 맞춰 본다.
  const waiting = await db.drizzle
    .selectDistinct({
      roundId: resurfacingRounds.id,
      userId: resurfacingRounds.userId,
      roundDate: resurfacingRounds.roundDate,
      locale: users.locale,
    })
    .from(resurfacingRoundPushes)
    .innerJoin(resurfacingRounds, eq(resurfacingRounds.id, resurfacingRoundPushes.roundId))
    .innerJoin(users, eq(users.id, resurfacingRounds.userId))
    .where(
      and(
        eq(resurfacingRoundPushes.status, 'pending'),
        gt(resurfacingRounds.createdAt, new Date(at.getTime() - 2 * DAY_MS)),
      ),
    )
  const rounds = waiting.filter((round) => today.get(round.userId) === round.roundDate)

  let pushed = 0

  /** 맡은 것들을 `pending` 으로 되돌리거나, 시도를 다 썼으면 `failed` 로 닫는다. */
  async function retryLater(batch: readonly Claimed[]): Promise<void> {
    const gaveUp = batch.filter((push) => push.attempts >= RESURFACING_PUSH_MAX_ATTEMPTS)
    const again = batch.filter((push) => push.attempts < RESURFACING_PUSH_MAX_ATTEMPTS)
    await settle(gaveUp, 'failed')
    await settle(again, 'pending')
  }

  async function settle(
    batch: readonly Claimed[],
    status: 'pending' | 'failed' | 'sent',
  ): Promise<void> {
    if (batch.length === 0) return
    await db.drizzle
      .update(resurfacingRoundPushes)
      .set({ status, ...(status === 'sent' ? { sentAt: at } : {}) })
      .where(
        and(
          inArray(
            resurfacingRoundPushes.id,
            batch.map((push) => push.id),
          ),
          eq(resurfacingRoundPushes.status, 'sending'),
        ),
      )
  }

  async function flush(batch: readonly Claimed[]): Promise<void> {
    if (batch.length === 0) return

    let tickets
    try {
      tickets = await sender.send(batch.map((push) => push.message))
      // 답의 수가 다르면 어느 것이 갔는지 알 수 없다.
      if (tickets.length !== batch.length) {
        throw new PushSendError('unknown', 'push sender returned a different number of tickets')
      }
    } catch (error) {
      const rejected = error instanceof PushSendError && error.outcome === 'rejected'
      if (rejected) await retryLater(batch)
      else await settle(batch, 'failed')
      // 발송기의 오류에는 상태 코드뿐이다. 토큰과 문구는 남기지 않는다.
      log('worker: resurfacing push failed', {
        count: batch.length,
        retry: rejected,
        error: describeError(error),
      })
      return
    }

    const sent: Claimed[] = []
    const dead: Claimed[] = []
    const refused: Claimed[] = []
    const codes = new Set<string>()
    batch.forEach((push, index) => {
      const ticket = tickets[index]!
      if (ticket.status === 'ok') sent.push(push)
      else if (ticket.code === PUSH_DEVICE_NOT_REGISTERED) dead.push(push)
      else {
        refused.push(push)
        codes.add(ticket.code)
      }
    })

    await settle(sent, 'sent')
    pushed += sent.length

    if (dead.length > 0) {
      // 더 쓸 수 없는 토큰이다. 기기 등록을 지우면 딸린 발송 기록도 함께 지워진다.
      await db.drizzle.delete(pushDevices).where(
        inArray(
          pushDevices.id,
          dead.map((push) => push.deviceId),
        ),
      )
      log('worker: resurfacing push removed dead devices', { count: dead.length })
    }

    if (refused.length > 0) {
      await retryLater(refused)
      log('worker: resurfacing push refused', { count: refused.length, codes: [...codes] })
    }
  }

  /** 그 회차에서 보낼 것을 맡는다. 맡은 것이 없으면 빈 배열. */
  async function claim(round: (typeof rounds)[number]): Promise<Claimed[]> {
    const stillPending = and(
      eq(resurfacingRoundPushes.roundId, round.roundId),
      eq(resurfacingRoundPushes.status, 'pending'),
    )

    // 그 사이 처리했거나 휴지통으로 갔거나 재노출을 중단한 것은 알리지 않는다 (홈 피드와 같다).
    const [live] = await db.drizzle
      .select({ count: sql<number>`count(*)::int` })
      .from(resurfacingRoundItems)
      .innerJoin(contents, eq(contents.id, resurfacingRoundItems.contentId))
      .where(
        and(
          eq(resurfacingRoundItems.roundId, round.roundId),
          isNull(resurfacingRoundItems.handledAt),
          eq(contents.archiveState, 'saved'),
          sql`${contents.resurfacingChoice} is distinct from 'stopped'`,
        ),
      )
    const count = live?.count ?? 0
    if (count === 0) {
      // 알릴 것이 없다. 다시 보지 않게 닫아 둔다.
      await db.drizzle.update(resurfacingRoundPushes).set({ status: 'skipped' }).where(stillPending)
      return []
    }

    const claimed = await db.drizzle
      .update(resurfacingRoundPushes)
      .set({ status: 'sending', attempts: sql`${resurfacingRoundPushes.attempts} + 1` })
      .where(stillPending)
      .returning({
        id: resurfacingRoundPushes.id,
        deviceId: resurfacingRoundPushes.deviceId,
        attempts: resurfacingRoundPushes.attempts,
      })
    // 다른 실행이 먼저 맡았다.
    if (claimed.length === 0) return []

    const devices = await db.drizzle
      .select({ id: pushDevices.id, token: pushDevices.token, userId: pushDevices.userId })
      .from(pushDevices)
      .where(
        inArray(
          pushDevices.id,
          claimed.map((push) => push.deviceId),
        ),
      )
    const deviceOf = new Map(devices.map((device) => [device.id, device]))

    const content = composeResurfacingPush({ locale: round.locale ?? 'ko', count })
    const ready: Claimed[] = []
    const moved: string[] = []
    for (const push of claimed) {
      const device = deviceOf.get(push.deviceId)
      // 그 사이 등록이 지워졌다(로그아웃, 권한 거둠). 발송 기록도 함께 지워졌다.
      if (!device) continue
      // 그 사이 다른 계정이 이 기기에 로그인했다. 이 계정의 회차를 알리지 않는다.
      if (device.userId !== round.userId) moved.push(push.id)
      else ready.push({ ...push, message: { to: device.token, ...content } })
    }
    if (moved.length > 0) {
      await db.drizzle
        .update(resurfacingRoundPushes)
        .set({ status: 'skipped' })
        .where(inArray(resurfacingRoundPushes.id, moved))
    }
    return ready
  }

  /** 푸시의 실패는 여기서 삼킨다. 잡이 실패하지 않고, 회차와 메일은 그대로 간다. */
  async function flushSafely(batch: readonly Claimed[]): Promise<void> {
    try {
      await flush(batch)
    } catch (error) {
      log('worker: resurfacing push failed', { count: batch.length, error: describeError(error) })
    }
  }

  let buffer: Claimed[] = []
  for (const round of rounds) {
    try {
      buffer.push(...(await claim(round)))
    } catch (error) {
      log('worker: resurfacing push failed for user', {
        userId: round.userId,
        error: describeError(error),
      })
    }
    while (buffer.length >= PUSH_MAX_BATCH) {
      await flushSafely(buffer.slice(0, PUSH_MAX_BATCH))
      buffer = buffer.slice(PUSH_MAX_BATCH)
    }
  }
  await flushSafely(buffer)

  return pushed
}
