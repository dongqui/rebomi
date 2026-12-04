import {
  createContentList,
  type ContentList,
  type ContentListClient,
  type ContentListState,
} from './content-list'

export { isPending, type LoadState } from './content-list'

export type RecentClient = ContentListClient
export type RecentState = ContentListState
export type RecentStore = ContentList

/** 홈의 최근 저장 목록 (library.md LIB-1, capture.md CAP-7): 보관함의 콘텐츠를 최근순으로. */
export function createRecentStore({ client }: { client: RecentClient }): RecentStore {
  return createContentList({ client })
}
