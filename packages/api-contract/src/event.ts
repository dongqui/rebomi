import { z } from 'zod'

/**
 * 클라이언트가 알려야만 서버가 알 수 있는 행동 (`POST /events`).
 *
 * 저장·검색 실행·삭제는 서버가 그 요청을 처리하면서 스스로 남긴다. 여기에는 서버를
 * 거치지 않는 행동만 둔다. 응답은 본문 없는 204다.
 */
export const recordEventRequestSchema = z.discriminatedUnion('type', [
  /** 검색 결과에서 원문을 열었다. `position` 은 결과 목록에서의 순위(1부터)다. */
  z.object({
    type: z.literal('search_result_opened'),
    contentId: z.uuid(),
    position: z.number().int().min(1).max(10_000),
  }),
  /** 정리 화면에 들어왔다 (library.md §6). 콘텐츠가 없는 이벤트다. */
  z.object({ type: z.literal('tidy_viewed') }),
])
export type RecordEventRequest = z.infer<typeof recordEventRequestSchema>
