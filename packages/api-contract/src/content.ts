import { z } from 'zod'
import { toResponseJsonSchema } from './json-schema.js'

/*
 * 콘텐츠의 상태 축 (architecture.md §4). 축마다 필드가 따로 있고 한 필드에 섞지 않는다.
 * 값 이름은 `@rebomi/db` 의 contents 테이블과 같다.
 */

/** 출처 경로: 확장 / 모바일 / 웹 / 가져오기. */
export const contentSourceSchema = z.enum(['extension', 'mobile', 'web', 'import'])
/** 보관 상태: 보관함 / 휴지통. */
export const archiveStateSchema = z.enum(['saved', 'trashed'])
/** 링크 상태: 정상 / 링크 소멸. */
export const linkStateSchema = z.enum(['ok', 'dead'])
/** 추출 수준: 본문 / 일부 / 메타데이터만. */
export const extractionLevelSchema = z.enum(['full', 'partial', 'metadata_only'])
/** AI 처리 상태(요약): 생성 중 / 완료 / 실패 / 본문 없음. */
/**
 * AI 처리(요약) 상태.
 *
 * - `pending` 생성 중 · `done` 완료 · `failed` 실패 · `no_content` 본문 없음
 * - `plan_required` 읽기 전용 계정이라 만들지 않았다 — "유료 기능"이라고 안내한다 (billing.md §5)
 * - `limit_waiting` AI 한도를 넘어 기다린다 — "한도 초과로 대기". 한도가 돌아오면 만들어진다
 */
export const summaryStatusSchema = z.enum([
  'pending',
  'done',
  'failed',
  'no_content',
  'plan_required',
  'limit_waiting',
])
/** 서버 측 메타데이터 수집의 처리 상태: 처리 중 / 완료 / 실패. */
export const metadataStatusSchema = z.enum(['pending', 'done', 'failed'])

export type ContentSource = z.infer<typeof contentSourceSchema>
export type ArchiveState = z.infer<typeof archiveStateSchema>
export type LinkState = z.infer<typeof linkStateSchema>
export type ExtractionLevel = z.infer<typeof extractionLevelSchema>
export type SummaryStatus = z.infer<typeof summaryStatusSchema>
export type MetadataStatus = z.infer<typeof metadataStatusSchema>

/** 클라이언트가 보는 콘텐츠 하나. */
export const contentSchema = z.object({
  id: z.uuid(),
  /** 사용자가 저장한 그대로의 URL. */
  url: z.string(),
  /** 메타데이터 수집이 끝나기 전에는 null일 수 있다. */
  title: z.string().nullable(),
  /** 페이지가 스스로 밝힌 설명(og:description 등). 요약이 아니다. 없으면 null. */
  description: z.string().nullable(),
  domain: z.string(),
  imageUrl: z.string().nullable(),
  /** 저장일. ISO 8601 UTC. */
  savedAt: z.iso.datetime(),
  source: contentSourceSchema,
  archiveState: archiveStateSchema,
  linkState: linkStateSchema,
  extractionLevel: extractionLevelSchema,
  summaryStatus: summaryStatusSchema,
  /**
   * 요약의 첫 단계 "한눈에 보기": 1~3문장 (summary.md SUM-1). `summaryStatus` 가 `done` 일
   * 때만 값이 있다. 요약을 만든 시점의 화면 언어로 쓰여 있다.
   */
  summary: z.string().nullable(),
  /**
   * 요약의 둘째 단계 "좀 더 보기": 핵심 포인트 3~5개 (summary.md SUM-7). 본문이 짧아 만들지
   * 않았거나 요약이 없으면 빈 배열이다 — 비어 있으면 좀 더 보기를 보이지 않는다.
   */
  summaryPoints: z.array(z.string()),
  metadataStatus: metadataStatusSchema,
  resurfacingIncluded: z.boolean(),
  /** 사용자가 단 한 줄 메모. 없으면 null. */
  note: z.string().nullable(),
})

export type Content = z.infer<typeof contentSchema>

/**
 * 저장하는 쪽이 함께 보내는 값의 상한(글자 수). 워커가 페이지에서 추출할 때 쓰는 상한과
 * 같다 — 어느 쪽이 채워도 같은 크기다. 넘으면 서버가 자르지 않고 거부하므로, 보내는 쪽이
 * 이 값에 맞춰 잘라 보낸다.
 */
export const CONTENT_SAVE_LIMITS = {
  title: 500,
  description: 2_000,
  imageUrl: 2_048,
  body: 200_000,
  sharedText: 20_000,
} as const

/**
 * 콘텐츠 생성(저장) 요청.
 *
 * URL이 http(s)인지는 서버가 `core.normalizeUrl` 로 판정한다 — 여기서는 모양만 본다.
 * 가져오기는 별도 경로로 들어오므로 저장 요청의 출처가 될 수 없다.
 *
 * `title`·`description`·`body`·`imageUrl` 은 저장하는 쪽이 페이지를 직접 볼 수 있을 때
 * 함께 보낸다(확장, 모바일 공유). 없으면 서버가 나중에 가져온다.
 *
 * 페이지를 볼 수 없고 다른 앱이 공유로 넘긴 글만 있으면 `sharedText` 로 보낸다(모바일 앱
 * 공유). 그 콘텐츠의 추출 수준은 `partial` 이다. `body` 가 함께 오면 `body` 가 이긴다.
 */
export const createContentRequestSchema = z.object({
  url: z.string().min(1).max(2048),
  source: contentSourceSchema.exclude(['import']),
  title: z.string().max(CONTENT_SAVE_LIMITS.title).optional(),
  /** 페이지가 스스로 밝힌 설명. 요약이 아니다. */
  description: z.string().max(CONTENT_SAVE_LIMITS.description).optional(),
  /** 본문 텍스트. 공백뿐이면 서버는 본문이 없는 것으로 본다. 응답에는 실리지 않는다. */
  body: z.string().max(CONTENT_SAVE_LIMITS.body).optional(),
  /**
   * 다른 앱이 공유로 넘긴 글(주소를 뺀 나머지). 페이지의 본문 전체가 아니다. 공백뿐이면
   * 없는 것으로 본다. 응답에는 실리지 않는다.
   */
  sharedText: z.string().max(CONTENT_SAVE_LIMITS.sharedText).optional(),
  /** 대표 이미지. 절대 http(s) 주소만 받는다. */
  imageUrl: z
    .url({ protocol: /^https?$/ })
    // `https:example.com` 처럼 `//` 없이도 URL로 읽히는 모양을 막는다.
    .regex(/^https?:\/\//i)
    .max(CONTENT_SAVE_LIMITS.imageUrl)
    .optional(),
})

export type CreateContentRequest = z.infer<typeof createContentRequestSchema>

/**
 * 콘텐츠 저장 응답.
 *
 * 중복은 오류가 아니다 — 이미 저장한 URL이면 새로 만들지 않고 기존 콘텐츠를 돌려준다.
 * 그 콘텐츠의 저장일은 지금이 된다 (capture.md §5).
 *
 * - `created`: 새로 저장했다. HTTP 201.
 * - `duplicate`: 보관함에 이미 있었다. HTTP 200.
 * - `restored`: 휴지통에 있던 것을 보관함으로 되살렸다. HTTP 200.
 */
export const createContentStatusSchema = z.enum(['created', 'duplicate', 'restored'])
export type CreateContentStatus = z.infer<typeof createContentStatusSchema>

export const createContentResponseSchema = z.object({
  status: createContentStatusSchema,
  /** `created` 가 아니면 이미 있던 콘텐츠다. */
  content: contentSchema,
})

export type CreateContentResponse = z.infer<typeof createContentResponseSchema>

/** 가져온 폴더 경로의 최대 길이. 넘는 경로는 가져올 때 잘라 저장한다. */
export const IMPORTED_FOLDER_MAX_LENGTH = 1_000

/** 목록 한 페이지의 기본 크기와 상한. */
export const CONTENT_LIST_DEFAULT_LIMIT = 50
export const CONTENT_LIST_MAX_LIMIT = 100

/** 목록의 정렬: 저장일 최근순 / 오래된 순. */
export const contentListSortSchema = z.enum(['recent', 'oldest'])
export type ContentListSort = z.infer<typeof contentListSortSchema>

/** 정렬을 생략했을 때의 순서. */
export const CONTENT_LIST_DEFAULT_SORT: ContentListSort = 'recent'

/**
 * 콘텐츠 목록 요청의 쿼리. 쿼리 문자열로 오므로 `limit` 은 문자열도 받는다.
 */
export const listContentsQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(CONTENT_LIST_MAX_LIMIT)
    .default(CONTENT_LIST_DEFAULT_LIMIT),
  /** 이전 응답의 `nextCursor`. 없으면 첫 페이지. */
  cursor: z.string().min(1).max(512).optional(),
  /**
   * 이 보관 상태의 콘텐츠만. 생략하면 보관함(`saved`)이다 — 휴지통은
   * `trashed` 를 지정해야만 온다.
   */
  archiveState: archiveStateSchema.optional(),
  /** 저장일 기준 정렬. 생략하면 최근순(`CONTENT_LIST_DEFAULT_SORT`). */
  sort: contentListSortSchema.optional(),
  /**
   * 이 가져온 폴더의 콘텐츠만 (library.md LIB-6). `GET /contents/folders` 가 준 `path` 를
   * 그대로 넣는다. 경로가 정확히 같은 것만 온다 — 하위 폴더의 콘텐츠는 오지 않는다.
   */
  folder: z.string().min(1).max(IMPORTED_FOLDER_MAX_LENGTH).optional(),
  /**
   * 링크 소멸로 분류된 콘텐츠만 (library.md LIB-7, 정리 화면). 값은 `dead` 하나다 — 소멸인지는
   * 서버가 정하고, 확인 중인 링크는 아직 소멸이 아니라 오지 않는다. 다른 조건과 함께 쓸 수
   * 있고, 이 조건을 준 응답에는 `total` 이 실린다.
   */
  linkState: z.literal('dead').optional(),
})

/** 클라이언트가 넘기는 목록 조건. */
export type ListContentsQuery = {
  limit?: number
  /** 같은 `archiveState`·`sort` 로 받은 응답의 `nextCursor` 여야 한다. */
  cursor?: string
  archiveState?: ArchiveState
  sort?: ContentListSort
  /** 가져온 폴더의 `path`. 커서는 같은 `folder` 로 받은 것이어야 한다. */
  folder?: string
  /** 링크 소멸 콘텐츠만. 커서는 같은 `linkState` 로 받은 것이어야 한다. */
  linkState?: 'dead'
}

/** 콘텐츠 목록 응답. 조건에 맞는 콘텐츠가 요청한 순서로 온다. */
export const listContentsResponseSchema = z.object({
  items: z.array(contentSchema),
  /**
   * 다음 페이지를 요청할 때 그대로 돌려보내는 불투명한 값. 더 없으면 null.
   * 클라이언트는 내용을 해석하지 않는다.
   */
  nextCursor: z.string().nullable(),
  /**
   * 조건에 맞는 콘텐츠의 전체 개수(이 페이지가 아니라 전부). `linkState` 조건을 준 요청에만
   * 실린다 — 정리 화면이 다 받지 않고도 몇 개인지 적는다. 그 밖의 목록에는 없다.
   */
  total: z.number().int().min(0).optional(),
})

export type ListContentsResponse = z.infer<typeof listContentsResponseSchema>

/** 한 줄 메모의 상한(글자 수). 앞뒤 공백을 뗀 뒤에 센다. */
export const CONTENT_NOTE_MAX_LENGTH = 200

/**
 * 메모 저장 요청 (library.md LIB-5). 한 줄이다 — 줄바꿈을 받지 않는다. 비우려면 저장이
 * 아니라 삭제를 부른다.
 */
export const saveNoteRequestSchema = z.object({
  note: z
    .string()
    .trim()
    .min(1)
    .max(CONTENT_NOTE_MAX_LENGTH)
    .refine((note) => !/[\r\n\u2028\u2029]/u.test(note), { message: '메모는 한 줄입니다' }),
})

export type SaveNoteRequest = z.input<typeof saveNoteRequestSchema>

/** 한 번에 일괄 삭제할 수 있는 콘텐츠의 수. 목록 한 페이지의 상한과 같다. */
export const BULK_TRASH_MAX_IDS = 100

/** 일괄 삭제 요청: 휴지통으로 보낼 콘텐츠의 ID들 (library.md LIB-8). */
export const bulkTrashRequestSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(BULK_TRASH_MAX_IDS),
})

export type BulkTrashRequest = z.infer<typeof bulkTrashRequestSchema>

/**
 * 일괄 삭제의 응답. 일부가 없어도 나머지는 삭제한다.
 *
 * - `trashed`: 지금 휴지통에 있는 것. 이미 휴지통이던 것도 여기 든다.
 * - `notFound`: 없거나 내 것이 아닌 것. 둘을 구분하지 않는다.
 */
export const bulkTrashResponseSchema = z.object({
  trashed: z.array(z.uuid()),
  notFound: z.array(z.uuid()),
})

export type BulkTrashResponse = z.infer<typeof bulkTrashResponseSchema>

/** 휴지통 비우기의 응답. 완전히 지운 콘텐츠의 수다 (library.md LIB-9). */
export const emptyTrashResponseSchema = z.object({
  deleted: z.number().int().min(0),
})

export type EmptyTrashResponse = z.infer<typeof emptyTrashResponseSchema>

export const contentJsonSchema = toResponseJsonSchema(contentSchema)
export const bulkTrashResponseJsonSchema = toResponseJsonSchema(bulkTrashResponseSchema)
export const emptyTrashResponseJsonSchema = toResponseJsonSchema(emptyTrashResponseSchema)
export const createContentResponseJsonSchema = toResponseJsonSchema(createContentResponseSchema)
export const listContentsResponseJsonSchema = toResponseJsonSchema(listContentsResponseSchema)

/**
 * 가져온 폴더 하나 (import.md IMP-2). `path` 는 북마크 파일의 폴더 경로를 바깥부터 ` / ` 로
 * 이은 것이고, 목록의 `folder` 필터에 그대로 넣는다.
 */
export const importedFolderSchema = z.object({
  path: z.string(),
  /** 이 폴더에 있는 보관함 콘텐츠 수. 하위 폴더의 것은 세지 않는다. */
  count: z.number().int().positive(),
})
export type ImportedFolder = z.infer<typeof importedFolderSchema>

/**
 * `GET /contents/folders` 응답 — 보관함에 콘텐츠가 있는 가져온 폴더 전부. 경로의 글자순이다.
 * 휴지통에만 콘텐츠가 남은 폴더는 나오지 않는다.
 */
export const listImportedFoldersResponseSchema = z.object({
  folders: z.array(importedFolderSchema),
})
export type ListImportedFoldersResponse = z.infer<typeof listImportedFoldersResponseSchema>

export const listImportedFoldersResponseJsonSchema = toResponseJsonSchema(
  listImportedFoldersResponseSchema,
)
