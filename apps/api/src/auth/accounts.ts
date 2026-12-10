import { ACCOUNT_NAME_MAX_LENGTH, type AuthProvider, type AuthUser } from '@rebomi/api-contract'
import { and, eq, gt, isNull, schema, type Db } from '@rebomi/db'
import { deletedIdentityTrialStart } from './deleted-identities.js'
import type { ProviderIdentity } from './providers.js'
import { REFRESH_TOKEN_TTL_SECONDS } from './tokens.js'

const { authIdentities, refreshTokens, users } = schema

const refreshExpiry = (now: Date): Date =>
  new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000)

/**
 * 신원에 해당하는 계정을 찾거나 만든다 (account.md ACC-1, ACC-7).
 *
 * 1. 이미 아는 신원이면 그 계정.
 * 2. 처음 보는 신원이고 이메일이 검증됐으면, 같은 이메일의 계정에 붙이거나 새로 만든다.
 * 3. 처음 보는 신원인데 검증된 이메일이 없으면 받지 않는다 — 이메일로 묶을 수 없고,
 *    이메일 없는 계정은 만들지 않는다.
 *
 * insert는 모두 on conflict do nothing 이다. 같은 신원의 첫 로그인이 동시에 와도
 * 유일 제약 위반으로 실패하지 않고 먼저 들어간 행을 같이 쓴다.
 */
/**
 * 제공자가 준 이름을 계정 이름의 길이 규칙(mypage.md §5: 앞뒤 공백을 떼고 1~50자)에 맞춘다.
 * 넘치면 잘라 쓰고, 남는 것이 없으면 null이다 — 이름 때문에 로그인을 막지 않는다.
 */
export function accountNameFrom(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null
  // 글자 단위로 자른다. 코드 단위로 자르면 이모지나 일부 한자가 반으로 갈린다.
  const name = [...raw.trim()].slice(0, ACCOUNT_NAME_MAX_LENGTH).join('').trim()
  return name === '' ? null : name
}

/**
 * `suppliedName` 은 클라이언트가 로그인 요청에 실어 보낸 이름이다(Apple). 신원 토큰에 이름이
 * 없을 때만 쓴다. 어느 쪽이든 **계정을 새로 만들 때만** 저장한다 — 사용자가 고친 이름이
 * 로그인할 때마다 되돌아가면 안 된다 (mypage.md §5).
 *
 * `identitySecret` 은 지운 계정의 신원 해시를 만드는 서버 비밀 값이다. 이 신원으로 지운 계정이
 * 있었으면 새 계정의 체험은 그 계정의 체험 시작 시각에서 이어진다 (billing.md BILL-8) —
 * 체험이 끝난 뒤에 지웠으면 읽기 전용으로 시작하고, 체험 3일째에 지웠으면 남은 날만 쓴다.
 * 처음 보는 신원은 지금부터 14일이다. 이미 있는 계정에 신원을 붙일 때는 아무것도 바꾸지 않는다.
 */
export async function findOrCreateUser(
  db: Db,
  provider: AuthProvider,
  identity: ProviderIdentity,
  identitySecret: string,
  suppliedName?: string,
): Promise<AuthUser | 'email_not_verified'> {
  const byIdentity = (): Promise<AuthUser | undefined> =>
    db.drizzle
      .select({ id: users.id, email: users.email })
      .from(authIdentities)
      .innerJoin(users, eq(users.id, authIdentities.userId))
      .where(
        and(eq(authIdentities.provider, provider), eq(authIdentities.subject, identity.subject)),
      )
      .then((rows) => rows[0])

  const known = await byIdentity()
  if (known) return known

  if (!identity.emailVerified || identity.email === null) return 'email_not_verified'
  const email = identity.email.trim().toLowerCase()

  await db.transaction(async (tx) => {
    // 같은 이메일의 계정이 이미 있으면 아무것도 넣지 않는다 — 이름도 체험 시작 시각도 그대로다.
    const name = accountNameFrom(identity.name ?? suppliedName)
    const trialStartedAt = await deletedIdentityTrialStart(
      tx,
      identitySecret,
      provider,
      identity.subject,
    )
    await tx.drizzle
      .insert(users)
      // 지운 적 없는 신원이면 컬럼의 기본값(지금)이 체험 시작 시각이다.
      .values({ email, name, ...(trialStartedAt ? { trialStartedAt } : {}) })
      .onConflictDoNothing()
    const [user] = await tx.drizzle
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
    if (!user) throw new Error('방금 넣은 사용자를 찾을 수 없습니다')

    await tx.drizzle
      .insert(authIdentities)
      .values({ userId: user.id, provider, subject: identity.subject, email: identity.email })
      .onConflictDoNothing()
  })

  // 동시에 온 다른 요청이 신원을 먼저 넣었을 수 있으므로 신원 기준으로 다시 읽는다.
  const created = await byIdentity()
  if (!created) throw new Error('방금 넣은 신원을 찾을 수 없습니다')
  return created
}

/** 새 갱신 토큰의 해시를 저장한다. */
export async function storeRefreshToken(
  db: Db,
  userId: string,
  tokenHash: string,
  now: Date,
): Promise<void> {
  await db.drizzle
    .insert(refreshTokens)
    .values({ userId, tokenHash, expiresAt: refreshExpiry(now) })
}

/**
 * 갱신 토큰을 한 번 쓴다. 유효하면 만료를 지금부터 60일로 밀고 사용자 ID를 돌려준다.
 *
 * 확인과 연장이 한 문장이다 — 로그아웃과 겹쳐도 폐기된 토큰이 연장되지 않는다.
 */
export async function useRefreshToken(
  db: Db,
  tokenHash: string,
  now: Date,
): Promise<{ userId: string } | 'expired' | 'invalid'> {
  const [used] = await db.drizzle
    .update(refreshTokens)
    .set({ expiresAt: refreshExpiry(now), lastUsedAt: now })
    .where(
      and(
        eq(refreshTokens.tokenHash, tokenHash),
        isNull(refreshTokens.revokedAt),
        gt(refreshTokens.expiresAt, now),
      ),
    )
    .returning({ userId: refreshTokens.userId })
  if (used) return used

  const [row] = await db.drizzle
    .select({ revokedAt: refreshTokens.revokedAt })
    .from(refreshTokens)
    .where(eq(refreshTokens.tokenHash, tokenHash))
  return row && row.revokedAt === null ? 'expired' : 'invalid'
}

/** 갱신 토큰을 폐기한다. 모르는 토큰이거나 이미 폐기됐으면 아무 일도 없다. */
export async function revokeRefreshToken(db: Db, tokenHash: string, now: Date): Promise<void> {
  await db.drizzle
    .update(refreshTokens)
    .set({ revokedAt: now })
    .where(and(eq(refreshTokens.tokenHash, tokenHash), isNull(refreshTokens.revokedAt)))
}
