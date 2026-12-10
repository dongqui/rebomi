import {
  RESURFACING_MIN_AGE_DAYS,
  nextLinkWatch,
  planAt,
  resurfacingRoundDateFor,
  selectResurfacingRound,
  type ResurfacingCandidate,
} from '@rebomi/core'
import { and, asc, eq, gt, inArray, isNull, lt, ne, schema, sql, type Db } from '@rebomi/db'
import { signUnsubscribeToken, unsubscribeUrl, type MailSender } from '@rebomi/mail'
import type { FetchedPage } from '../fetch-page.js'
import { probeLink } from '../link-probe.js'
import type { PushSender } from '../push/sender.js'
import { composeResurfacingEmail } from '../resurfacing-email.js'
import { sendResurfacingRoundPushes } from '../resurfacing-push.js'

const {
  contents,
  pushDevices,
  resurfacingFolders,
  resurfacingRoundItems,
  resurfacingRoundPushes,
  resurfacingRounds,
  users,
} = schema

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * 사라진 링크를 빼고 다시 고르는 횟수의 상한. 한 회차에 드는 요청 수를 묶는다 — 한 번에
 * 많아야 5개를 확인하므로 사용자 한 명에 15번을 넘지 않는다.
 */
const LINK_RECHECK_PASSES = 3

/**
 * 한 회차의 메일을 보내 보는 횟수의 상한. 발송 서비스가 계속 거절해도(잘못된 키 등) 15분마다
 * 끝없이 두드리지 않는다.
 */
export const RESURFACING_EMAIL_MAX_ATTEMPTS = 3

/** 읽기 전용 계정의 남은 발송을 닫을 때 한 문장에 싣는 사용자 수. */
const CLOSE_CHUNK = 1000

/** 메일 사이의 기본 간격. Resend의 기본 한도(초당 2건) 아래로 보낸다. */
const DEFAULT_EMAIL_INTERVAL_MS = 600

/** 재노출 메일을 보내는 데 필요한 것 (resurfacing.md RES-8). */
export type ResurfacingEmailDeps = {
  sender: MailSender
  /** 웹의 주소. 메일의 "Rebomi에서 보기"가 `<이 값>/app` 으로 간다. */
  webBaseUrl: string
  /** api의 주소. 수신 거부 링크가 이 아래의 경로로 간다. */
  apiBaseUrl: string
  /** 수신 거부 토큰의 서명 키. api가 같은 키로 검증한다. */
  unsubscribeSecret: string
  /** 메일과 메일 사이에 두는 간격. 테스트는 0을 넘긴다. */
  intervalMs?: number
}

/** 재노출 푸시를 보내는 데 필요한 것 (resurfacing.md RES-7). */
export type ResurfacingPushDeps = {
  sender: PushSender
}

export type ResurfacingRoundsDeps = {
  db: Db
  /**
   * 회차를 푸시로도 알린다. 없으면 보내지 않는다 — 운영(`main.ts`)은 항상 넘긴다.
   */
  push?: ResurfacingPushDeps
  /**
   * 회차를 이메일로도 보낸다. 없으면 보내지 않는다 — 메일 설정이 없는 환경에서도 회차는
   * 만들어진다.
   */
  email?: ResurfacingEmailDeps
  /**
   * 회차에 넣기 직전에 링크가 열리는지 확인하는 데 쓴다 (resurfacing.md RES-9). 없으면
   * 확인하지 않는다 — 선정만 보는 테스트를 위한 것이고, 운영(`main.ts`)은 항상 넘긴다.
   */
  fetchPage?: (url: string) => Promise<FetchedPage>
  /**
   * 읽기 전용 계정에 재노출을 하지 않을지 (billing.md BILL-7, 서버 설정 `ENFORCE_READ_ONLY`).
   * api와 같은 값이다. 없거나 false면 요금제를 보지 않는다 — 운영에서 결제가 열리기 전에는
   * 체험이 끝난 계정도 지금처럼 재노출을 받는다.
   */
  enforceReadOnly?: boolean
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
  /** 이번 실행에서 보낸 메일 수. */
  mailed: number
  /** 이번 실행에서 보낸 푸시 수 — 발송 서비스가 받은 기기의 수다. */
  pushed: number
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
 * - 고른 콘텐츠의 주소를 넣기 직전에 확인한다 (RES-9). 사라진 것(404·410·도메인 없음)은
 *   빼고 소멸 후보로 둔 뒤 다시 고른다 — 그 뒤의 세 번 확인은 `link-check` 잡이 한다.
 *   확인하지 못한 것(차단, 시간 초과)은 살아 있는 것으로 본다.
 * - 후보가 하나도 없으면 회차를 만들지 않는다. 같은 날 뒤의 실행에서 다시 본다.
 * - 회차·노출 기록·`last_resurfaced_at` 이 한 트랜잭션이다. `(user_id, round_date)` 유일
 *   제약이 같은 회차가 두 번 만들어지는 것을 막는다 — 워커가 여럿이어도, 같은 실행이 두 번
 *   돌아도.
 * - 한 사용자에서 실패해도 다른 사용자는 계속한다.
 * - 회차를 모두 만든 뒤에, 수신에 동의한 사용자에게 그 회차를 메일로 보낸다 (RES-8). 메일이
 *   실패해도 회차는 그대로다. 한 회차의 메일은 한 번만 간다 — 아래 `sendRoundEmail`.
 * - 같은 때에, 푸시를 받겠다고 한 기기에 그 회차를 푸시로 알린다 (RES-7). 푸시가 실패해도
 *   회차와 메일은 그대로다. 한 회차의 푸시는 한 기기에 한 번만 간다 —
 *   `sendResurfacingRoundPushes`.
 * - **`enforceReadOnly` 가 켜져 있으면 읽기 전용 계정에는 아무것도 하지 않는다** (billing.md
 *   BILL-7, Issue #219). 요금제는 실행할 때마다 저장된 사실과 지금 시각으로 정한다(`planAt`).
 *   회차를 만들지 않고, 읽기 전용이 되기 전에 만든 오늘의 회차에 보낼 것이 남아 있으면 보내지
 *   않고 닫는다 — `closeReadOnlySends`. 유료가 되면 다음 회차부터 다시 만들어진다. 이미 만든
 *   회차와 홈 피드는 건드리지 않는다.
 */
export function createResurfacingRoundsHandler(
  deps: ResurfacingRoundsDeps,
): ResurfacingRoundsHandler {
  const { db, email, fetchPage, log, push } = deps
  const now = deps.now ?? (() => new Date())
  const emailIntervalMs = email?.intervalMs ?? DEFAULT_EMAIL_INTERVAL_MS

  /**
   * 사라진 것을 처음 봤다. 소멸 후보로 두고 다음 확인을 잡는다. 이미 후보이거나 소멸인
   * 콘텐츠는 건드리지 않는다 (콘텐츠 처리 잡과 같은 규칙).
   */
  async function startLinkWatch(contentId: string, at: Date): Promise<void> {
    const watch = nextLinkWatch(
      { linkState: 'ok', goneSince: null, goneChecks: 0, nextCheckAt: null },
      'gone',
      at,
    )
    await db.drizzle
      .update(contents)
      .set({
        linkGoneSince: watch.goneSince,
        linkGoneChecks: watch.goneChecks,
        linkNextCheckAt: watch.nextCheckAt,
        linkCheckedAt: at,
      })
      .where(
        and(
          eq(contents.id, contentId),
          eq(contents.linkState, 'ok'),
          isNull(contents.linkGoneSince),
        ),
      )
  }

  /**
   * 회차를 만들었으면 true. 후보가 없거나 이미 있으면 false.
   *
   * `mail` 이면 메일을 보낼 회차로 만든다(`email_status = pending`). 아니면 `none` 이고, 그
   * 회차는 사용자가 나중에 수신을 켜도 메일로 가지 않는다 — 바꾼 설정은 다음 회차부터다.
   *
   * 푸시도 같다. 회차를 만드는 순간에 등록돼 있던 기기마다 보낼 것을 한 행씩 적어 둔다
   * (`resurfacing_round_pushes`). 그 뒤에 등록한 기기는 다음 회차부터 받는다.
   */
  async function createRound(
    userId: string,
    roundDate: string,
    at: Date,
    mail: boolean,
  ): Promise<boolean> {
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
        url: contents.url,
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

    const options = {
      now: at,
      includedFolders: new Set(folders.map((row) => row.folder)),
    }
    let selected = selectResurfacingRound(candidates, options)

    if (fetchPage) {
      const urlOf = new Map(rows.map((row) => [row.id, row.url]))
      /** 확인해 보니 사라지지 않은 것. 다시 고를 때 또 확인하지 않는다. */
      const kept = new Set<string>()
      let pool = candidates

      for (let pass = 0; pass < LINK_RECHECK_PASSES; pass += 1) {
        const gone = new Set<string>()
        for (const candidate of selected) {
          if (kept.has(candidate.id)) continue
          const probe = await probeLink(fetchPage, urlOf.get(candidate.id)!)
          if (probe === 'gone') {
            gone.add(candidate.id)
            await startLinkWatch(candidate.id, at)
          } else {
            kept.add(candidate.id)
          }
        }
        if (gone.size === 0) break

        // 주소는 로그에 남기지 않는다.
        log('worker: resurfacing-rounds dropped gone links', { userId, count: gone.size })
        pool = pool.filter((candidate) => !gone.has(candidate.id))
        selected = selectResurfacingRound(pool, options)
      }
      // 상한까지 돌고도 확인하지 못한 대체 후보는 넣지 않는다.
      selected = selected.filter((candidate) => kept.has(candidate.id))
    }
    if (selected.length === 0) return false

    return db.transaction(async (tx) => {
      const [round] = await tx.drizzle
        .insert(resurfacingRounds)
        .values({ userId, roundDate, createdAt: at, emailStatus: mail ? 'pending' : 'none' })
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

      if (push) {
        const devices = await tx.drizzle
          .select({ id: pushDevices.id })
          .from(pushDevices)
          .where(eq(pushDevices.userId, userId))
        if (devices.length > 0) {
          await tx.drizzle
            .insert(resurfacingRoundPushes)
            .values(devices.map((device) => ({ roundId: round.id, deviceId: device.id })))
        }
      }
      return true
    })
  }

  /**
   * 그 사용자의 오늘 회차를 메일로 보낸다.
   *
   * **한 회차의 메일은 한 번만 간다.** 보내기 전에 회차의 `email_status` 를 `pending` 에서
   * `sending` 으로 바꾸는데, 이 한 문장이 성공한 실행만 보낸다 — 잡이 다시 돌아도, 워커 둘이
   * 동시에 돌아도 같다.
   *
   * - 보냈으면 `sent`.
   * - 발송기가 던지면 `pending` 으로 되돌려 다음 실행(15분 뒤)이 다시 보낸다. 시도는
   *   `RESURFACING_EMAIL_MAX_ATTEMPTS` 번까지고, 다 쓰면 `failed` 다. 던졌어도 실제로는 간
   *   경우(응답만 놓친 시간 초과)에 두 번 가지 않도록 회차마다 같은 중복 방지 키를 싣는다 —
   *   발송 서비스가 같은 키의 두 번째 요청을 보내지 않는다. 다시 시도하는 것은 회차의 날
   *   안에서뿐이라(다음 날에는 그 회차를 보지 않는다) 키가 살아 있는 24시간을 넘지 않는다.
   * - 보내는 도중에 프로세스가 죽으면 `sending` 에 남고 **다시 보내지 않는다.** 갔는지 알 수
   *   없는 메일을 한 번 더 보내느니 한 번 빠뜨리는 쪽을 골랐다. 그 회차는 홈에 그대로 있다.
   *
   * 수신 동의와 빈도는 여기서 다시 읽는다 — 회차를 만든 뒤 수신을 껐거나 재노출을 껐으면
   * 보내지 않는다.
   *
   * 돌려주는 값: 보냈으면 `sent`, 보내려다 실패했으면 `failed`, 보낼 것이 없었으면 `skipped`.
   */
  async function sendRoundEmail(
    mail: ResurfacingEmailDeps,
    userId: string,
    roundDate: string,
    at: Date,
  ): Promise<'sent' | 'failed' | 'skipped'> {
    const [target] = await db.drizzle
      .select({
        roundId: resurfacingRounds.id,
        to: users.email,
        locale: users.locale,
        emailEnabled: users.resurfacingEmailEnabled,
        frequency: users.resurfacingFrequency,
      })
      .from(resurfacingRounds)
      .innerJoin(users, eq(users.id, resurfacingRounds.userId))
      .where(
        and(
          eq(resurfacingRounds.userId, userId),
          eq(resurfacingRounds.roundDate, roundDate),
          eq(resurfacingRounds.emailStatus, 'pending'),
        ),
      )
    if (!target || !target.emailEnabled || target.frequency === 'off') return 'skipped'

    // 그 사이 처리했거나 휴지통으로 갔거나 재노출을 중단한 것은 알리지 않는다 (홈 피드와 같다).
    const items = await db.drizzle
      .select({ title: contents.title, domain: contents.domain })
      .from(resurfacingRoundItems)
      .innerJoin(contents, eq(contents.id, resurfacingRoundItems.contentId))
      .where(
        and(
          eq(resurfacingRoundItems.roundId, target.roundId),
          isNull(resurfacingRoundItems.handledAt),
          eq(contents.archiveState, 'saved'),
          sql`${contents.resurfacingChoice} is distinct from 'stopped'`,
        ),
      )
      .orderBy(asc(resurfacingRoundItems.position))

    const stillPending = and(
      eq(resurfacingRounds.id, target.roundId),
      eq(resurfacingRounds.emailStatus, 'pending'),
    )
    if (items.length === 0) {
      // 알릴 것이 없다. 다시 보지 않게 닫아 둔다.
      await db.drizzle.update(resurfacingRounds).set({ emailStatus: 'none' }).where(stillPending)
      return 'skipped'
    }

    const [claimed] = await db.drizzle
      .update(resurfacingRounds)
      .set({
        emailStatus: 'sending',
        emailAttempts: sql`${resurfacingRounds.emailAttempts} + 1`,
      })
      .where(stillPending)
      .returning({ attempts: resurfacingRounds.emailAttempts })
    // 다른 실행이 먼저 맡았다.
    if (!claimed) return 'skipped'

    const locale = target.locale ?? 'ko'
    const unsubscribe = unsubscribeUrl(
      mail.apiBaseUrl,
      signUnsubscribeToken(mail.unsubscribeSecret, userId),
      locale,
    )
    const message = composeResurfacingEmail({
      locale,
      items,
      homeUrl: `${mail.webBaseUrl.replace(/\/+$/, '')}/app`,
      unsubscribeUrl: unsubscribe,
    })

    try {
      await mail.sender.send({
        to: target.to,
        ...message,
        headers: {
          // 메일 프로그램의 "수신 거부" 버튼 (RFC 8058). 같은 주소로 POST가 온다.
          'List-Unsubscribe': `<${unsubscribe}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
        idempotencyKey: `resurfacing-round/${target.roundId}`,
      })
    } catch (error) {
      const gaveUp = claimed.attempts >= RESURFACING_EMAIL_MAX_ATTEMPTS
      await db.drizzle
        .update(resurfacingRounds)
        .set({ emailStatus: gaveUp ? 'failed' : 'pending' })
        .where(
          and(
            eq(resurfacingRounds.id, target.roundId),
            eq(resurfacingRounds.emailStatus, 'sending'),
          ),
        )
      // 주소와 내용은 로그에 남기지 않는다. 발송기의 오류에는 상태 코드뿐이다.
      log('worker: resurfacing email failed', {
        userId,
        attempts: claimed.attempts,
        gaveUp,
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      })
      return 'failed'
    }

    await db.drizzle
      .update(resurfacingRounds)
      .set({ emailStatus: 'sent', emailSentAt: at })
      .where(eq(resurfacingRounds.id, target.roundId))
    return 'sent'
  }

  /**
   * 읽기 전용 계정의 회차에 남은 발송을 닫는다. 메일은 `pending` 을 `none` 으로, 푸시는
   * `pending` 을 `skipped` 로 바꾼다 — 알릴 것이 없는 회차를 닫을 때와 같은 값이다.
   *
   * 닫아 두지 않으면 그날 안에 결제한 계정에 읽기 전용이던 때의 회차가 뒤늦게 간다. 닫은 것은
   * 다시 열지 않는다 — 유료가 된 계정은 다음 회차부터 받는다. 보내는 중(`sending`)인 것과 이미
   * 끝난 것은 건드리지 않는다. 다시 보내는 것은 회차의 날 안에서뿐이므로 이틀 안의 회차만 본다.
   */
  async function closeReadOnlySends(userIds: readonly string[], at: Date): Promise<void> {
    const recent = gt(resurfacingRounds.createdAt, new Date(at.getTime() - 2 * DAY_MS))
    for (let start = 0; start < userIds.length; start += CLOSE_CHUNK) {
      const chunk = userIds.slice(start, start + CLOSE_CHUNK)
      await db.drizzle
        .update(resurfacingRounds)
        .set({ emailStatus: 'none' })
        .where(
          and(
            inArray(resurfacingRounds.userId, chunk),
            eq(resurfacingRounds.emailStatus, 'pending'),
            recent,
          ),
        )
      await db.drizzle
        .update(resurfacingRoundPushes)
        .set({ status: 'skipped' })
        .where(
          and(
            eq(resurfacingRoundPushes.status, 'pending'),
            inArray(
              resurfacingRoundPushes.roundId,
              db.drizzle
                .select({ id: resurfacingRounds.id })
                .from(resurfacingRounds)
                .where(and(inArray(resurfacingRounds.userId, chunk), recent)),
            ),
          ),
        )
    }
  }

  return async () => {
    const at = now()

    const enabled = await db.drizzle
      .select({
        id: users.id,
        timezone: users.timezone,
        frequency: users.resurfacingFrequency,
        emailEnabled: users.resurfacingEmailEnabled,
        trialStartedAt: users.trialStartedAt,
        paidSince: users.paidSince,
      })
      .from(users)
      .where(
        and(
          ne(users.resurfacingFrequency, 'off'),
          deps.userIds ? inArray(users.id, [...deps.userIds]) : undefined,
        ),
      )

    let created = 0
    /** 오늘이 회차의 날이고 수신에 동의한 사용자. 회차를 모두 만든 뒤에 보낸다. */
    const toMail: { userId: string; roundDate: string }[] = []
    /** 오늘이 회차의 날인 사용자와 그 날짜. 푸시를 보낼 회차를 찾는 데 쓴다. */
    const today = new Map<string, string>()
    /** 오늘이 회차의 날인 읽기 전용 계정. 회차도 푸시도 메일도 없다. */
    const readOnly: string[] = []
    for (const user of enabled) {
      const roundDate = resurfacingRoundDateFor(user.frequency, user.timezone, at)
      if (roundDate === null) continue
      if (deps.enforceReadOnly && planAt(user, at) === 'read_only') {
        readOnly.push(user.id)
        continue
      }
      today.set(user.id, roundDate)

      const mail = email !== undefined && user.emailEnabled
      // 이번에 만든 회차뿐 아니라, 앞선 실행이 만들고 보내지 못한 오늘의 회차도 본다.
      if (mail) toMail.push({ userId: user.id, roundDate })

      try {
        if (await createRound(user.id, roundDate, at, mail)) created += 1
      } catch (error) {
        // 무엇을 골랐는지(콘텐츠)는 로그에 남기지 않는다.
        log('worker: resurfacing-rounds failed for user', {
          userId: user.id,
          error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        })
      }
    }

    if (created > 0) log('worker: resurfacing-rounds created', { created })

    // 읽기 전용이 되기 전에 만든 회차의 남은 푸시·메일을 닫는다. 실패해도 이번 실행에서는
    // 어차피 보내지 않는다(위에서 뺐다) — 다음 실행이 다시 닫는다.
    if (readOnly.length > 0) {
      try {
        await closeReadOnlySends(readOnly, at)
      } catch (error) {
        log('worker: resurfacing-rounds failed to close read-only sends', {
          error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        })
      }
      log('worker: resurfacing-rounds skipped read-only accounts', { count: readOnly.length })
    }

    // 푸시를 메일보다 먼저 보낸다 — 메일은 한 통씩 간격을 두고 가서 오래 걸린다. 푸시의
    // 실패는 여기서 삼킨다. 회차는 그대로고 메일도 간다.
    let pushed = 0
    if (push) {
      try {
        pushed = await sendResurfacingRoundPushes({ db, sender: push.sender, log }, today, at)
      } catch (error) {
        log('worker: resurfacing push failed', {
          error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        })
      }
      if (pushed > 0) log('worker: resurfacing pushes sent', { pushed })
    }

    // 메일은 회차를 다 만든 뒤에 보낸다 — 발송 서비스가 느리거나 죽어도 회차는 제때 생긴다.
    // 메일의 실패는 여기서 삼킨다. 잡이 실패하지 않고, 다음 실행이 남은 것을 다시 본다.
    let mailed = 0
    if (email) {
      let paced = false
      for (const target of toMail) {
        try {
          if (paced && emailIntervalMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, emailIntervalMs))
          }
          const outcome = await sendRoundEmail(email, target.userId, target.roundDate, at)
          paced = outcome !== 'skipped'
          if (outcome === 'sent') mailed += 1
        } catch (error) {
          log('worker: resurfacing email failed', {
            userId: target.userId,
            error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
          })
        }
      }
      if (mailed > 0) log('worker: resurfacing emails sent', { mailed })
    }

    return { created, mailed, pushed }
  }
}
