import { inquiryRetentionCutoff } from '@rebomi/core'
import { and, inArray, lt, schema, type Db } from '@rebomi/db'

const { inquiries } = schema

export type InquiryRetentionDeps = {
  db: Db
  /** 지금 시각. 테스트가 1년을 건너뛸 수 있게 주입받는다. */
  now?: () => Date
  log: (message: string, context?: unknown) => void
  /** 이 사용자들의 문의만 본다. 생략하면 모든 문의다. 테스트를 위한 것이다. */
  userIds?: readonly string[]
}

export type InquiryRetentionResult = {
  /** 이번 실행에서 지운 문의 수. */
  deleted: number
}

export type InquiryRetentionHandler = () => Promise<InquiryRetentionResult>

/**
 * 받은 지 1년이 지난 문의를 지운다 (mypage.md §5, D-21).
 *
 * 하루에 한 번 불린다. 기준 시각은 `core.inquiryRetentionCutoff` 가 정한다 — 꼭 1년째인 문의는
 * 남고 그보다 오래된 것만 지운다. 계정은 건드리지 않는다. 계정을 삭제할 때 함께 지우는 것은
 * DB의 cascade가 한다.
 *
 * 로그에는 지운 수만 남긴다 — 문의 내용과 이메일은 남기지 않는다.
 */
export function createInquiryRetentionHandler(deps: InquiryRetentionDeps): InquiryRetentionHandler {
  const { db, log } = deps
  const now = deps.now ?? (() => new Date())

  return async () => {
    const cutoff = inquiryRetentionCutoff(now())

    const removed = await db.drizzle
      .delete(inquiries)
      .where(
        and(
          lt(inquiries.createdAt, cutoff),
          deps.userIds ? inArray(inquiries.userId, [...deps.userIds]) : undefined,
        ),
      )
      .returning({ id: inquiries.id })

    log('worker: inquiry-retention done', { deleted: removed.length })
    return { deleted: removed.length }
  }
}
