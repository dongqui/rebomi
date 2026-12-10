import { ERROR_CODES, type ApiErrorBody } from '@rebomi/api-contract'
import { canWrite, planAt, type PlanName } from '@rebomi/core'
import { eq, schema, type Db } from '@rebomi/db'
import { errorBody } from './errors.js'

const { users } = schema

/** 문지기가 막은 요청에 보낼 응답. `plan` 은 계측에 쓴다 — 계정이 없으면 null이다. */
export type WriteBlocked = {
  status: 401 | 403
  body: ApiErrorBody
  plan: PlanName | null
}

/**
 * 읽기 전용 계정이 할 수 없는 요청의 문지기 (billing.md BILL-7, architecture.md §7).
 *
 * 새 저장, 북마크 가져오기, 메모 수정, 재노출 설정 변경의 맨 앞에서 부른다. 통과하면 null이고,
 * 막히면 보낼 응답을 돌려준다: 읽기 전용이면 403 `PAID_PLAN_REQUIRED`, 토큰은 유효한데 계정이
 * 없으면(그 사이 삭제됨) 401이다. 요청 본문을 읽기 전에 부른다 — 거부가 검증보다 먼저다.
 *
 * 요금제는 저장된 사실과 `at` 으로 그때그때 정한다(`planAt`). 보기·키워드 검색·삭제·복구·
 * 내보내기·계정 삭제·결제는 이 문지기를 거치지 않는다.
 *
 * **`enforce` 가 false면 아무도 막지 않는다** (서버 설정 `ENFORCE_READ_ONLY`, 기본 꺼짐). 운영에서
 * 결제가 열리기 전에는 체험이 끝난 계정이 결제할 길이 없어, 켜면 그 계정들이 저장하지 못하게
 * 된다. 북마크 가져오기는 설정과 무관하게 늘 집행한다 — 결제하지 않는 계정의 가져오기는 이
 * 설정이 생기기 전부터 거부했다.
 */
export async function blockReadOnly(
  db: Pick<Db, 'drizzle'>,
  userId: string,
  at: Date,
  options: { enforce: boolean; message?: string },
): Promise<WriteBlocked | null> {
  if (!options.enforce) return null
  const message =
    options.message ?? '체험이나 구독이 끝난 계정은 읽기 전용입니다. 결제하면 다시 쓸 수 있습니다'

  const [user] = await db.drizzle
    .select({ trialStartedAt: users.trialStartedAt, paidSince: users.paidSince })
    .from(users)
    .where(eq(users.id, userId))
  if (!user) {
    return {
      status: 401,
      body: errorBody(ERROR_CODES.UNAUTHORIZED, '인증이 필요합니다'),
      plan: null,
    }
  }

  const plan = planAt(user, at)
  if (canWrite(plan)) return null
  return { status: 403, body: errorBody(ERROR_CODES.PAID_PLAN_REQUIRED, message), plan }
}
