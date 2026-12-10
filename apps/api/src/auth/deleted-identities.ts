import { createHmac } from 'node:crypto'
import type { AuthProvider } from '@rebomi/api-contract'
import { eq, schema, sql, type DbTransaction } from '@rebomi/db'

const { authIdentities, deletedIdentities } = schema

/*
 * 지운 계정의 제공자 신원을 기억한다 (billing.md BILL-8, architecture.md §8 "다시 가입").
 *
 * 계정을 지우고 같은 제공자 계정으로 다시 가입해 체험을 되풀이하는 것을 막는다. 남기는 것은
 * 신원의 해시와 지운 계정의 체험 시작 시각뿐이다 — 사용자 ID, 이메일, 제공자 이름, 제공자가
 * 준 식별자는 남기지 않는다.
 */

/**
 * 해시 키의 용도 이름. 서버 비밀 값을 그대로 키로 쓰지 않고 이 이름으로 끌어낸 키를 쓴다 —
 * 같은 비밀 값을 쓰는 다른 용도(액세스 토큰 서명)와 키가 겹치지 않는다. 이 값을 바꾸면
 * 예전 기록과 맞지 않게 된다.
 */
const KEY_PURPOSE = 'rebomi:deleted-identity:v1'

/**
 * 제공자 신원의 해시 — HMAC-SHA256, hex 64자.
 *
 * `secret` 은 서버 비밀 값(`AUTH_JWT_SECRET`)이다. 키가 없으면 해시를 만들 수 없으므로 DB만
 * 가진 사람은 아는 신원을 넣어 맞춰 볼 수도 없다. **그 비밀 값을 바꾸면 예전 기록과 맞지 않게
 * 된다** — 바꾸기 전에 지운 계정은 다시 가입할 때 처음 보는 신원으로 보여 체험을 새로 받는다.
 *
 * 제공자 이름과 식별자 사이에 줄바꿈을 둔다. 제공자 이름은 정해진 목록(`google`, `apple`)이라
 * 줄바꿈이 없으므로 서로 다른 신원이 같은 입력이 되지 않는다.
 */
export function identityHash(secret: string, provider: AuthProvider, subject: string): string {
  const key = createHmac('sha256', secret).update(KEY_PURPOSE).digest()
  return createHmac('sha256', key).update(`${provider}\n${subject}`).digest('hex')
}

type Tx = Pick<DbTransaction, 'drizzle'>

/**
 * 곧 지울 계정의 신원을 모두 기억한다. 계정을 지우는 트랜잭션 안에서, 지우기 전에 부른다.
 *
 * 신원마다 한 행이다 — Google과 Apple이 함께 붙은 계정은 두 행이 남는다. 같은 신원의 행이
 * 이미 있으면(지우고 다시 가입한 계정을 또 지웠다) 더 이른 체험 시작 시각을 남긴다.
 */
export async function rememberDeletedIdentities(
  tx: Tx,
  secret: string,
  userId: string,
  trialStartedAt: Date,
): Promise<void> {
  const identities = await tx.drizzle
    .select({ provider: authIdentities.provider, subject: authIdentities.subject })
    .from(authIdentities)
    .where(eq(authIdentities.userId, userId))
  if (identities.length === 0) return

  await tx.drizzle
    .insert(deletedIdentities)
    .values(
      identities.map((identity) => ({
        identityHash: identityHash(secret, identity.provider, identity.subject),
        trialStartedAt,
      })),
    )
    .onConflictDoUpdate({
      target: deletedIdentities.identityHash,
      set: {
        trialStartedAt: sql`least(${deletedIdentities.trialStartedAt}, excluded.trial_started_at)`,
      },
    })
}

/**
 * 이 신원으로 지운 계정이 있었으면 그 계정의 체험 시작 시각, 없었으면 null.
 *
 * 행은 읽기만 하고 지우지 않는다 — 다시 가입한 계정을 또 지우고 가입해도 같은 값을 찾는다.
 */
export async function deletedIdentityTrialStart(
  tx: Tx,
  secret: string,
  provider: AuthProvider,
  subject: string,
): Promise<Date | null> {
  const [row] = await tx.drizzle
    .select({ trialStartedAt: deletedIdentities.trialStartedAt })
    .from(deletedIdentities)
    .where(eq(deletedIdentities.identityHash, identityHash(secret, provider, subject)))
  return row?.trialStartedAt ?? null
}
