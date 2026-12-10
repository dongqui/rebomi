import {
  CONTENT_LIST_DEFAULT_SORT,
  ERROR_CODES,
  bulkTrashRequestSchema,
  bulkTrashResponseJsonSchema,
  contentJsonSchema,
  createContentRequestSchema,
  createContentResponseJsonSchema,
  emptyTrashResponseJsonSchema,
  listContentsQuerySchema,
  listContentsResponseJsonSchema,
  saveNoteRequestSchema,
  type BulkTrashResponse,
  type Content,
  type ExtractionLevel,
  type ContentListSort,
  type CreateContentResponse,
  type EmptyTrashResponse,
  type ListContentsResponse,
  type ListImportedFoldersResponse,
  listImportedFoldersResponseJsonSchema,
} from '@rebomi/api-contract'
import {
  EVENT_TYPES,
  InvalidUrlError,
  LINK_RECHECK_COOLDOWN_MS,
  domainOf,
  normalizeUrl,
} from '@rebomi/core'
import { and, eq, inArray, isNotNull, isNull, ne, schema, sql, type Db, type SQL } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { errorBody } from '../errors.js'
import { recordEvents } from '../events.js'
import type { JobQueue } from '../jobs.js'
import { blockReadOnly } from '../plan-gate.js'

const { contents, contentBodies } = schema
const CONTENT_SOURCES = schema.CONTENT_SOURCES

type ContentRow = typeof contents.$inferSelect

/**
 * 저장 요청의 크기 제한. 본문 상한(20만 자)은 UTF-8로 최대 600KB이고 JSON으로 싣는 동안
 * 더 커질 수 있어 Fastify 기본값(1MB)으로는 상한 안의 본문이 거부될 수 있다.
 */
const SAVE_BODY_LIMIT_BYTES = 2 * 1024 * 1024

/** 검증 전의 요청에서 출처만 읽는다. 계약에 있는 값이 아니면 null. */
function sourceOf(body: unknown): string | null {
  const source = (body as { source?: unknown } | null)?.source
  return typeof source === 'string' && (CONTENT_SOURCES as readonly string[]).includes(source)
    ? source
    : null
}

/** 앞뒤 공백을 뗀다. 남는 것이 없으면 null. */
function textOrNull(value: string | undefined): string | null {
  const text = value?.trim() ?? ''
  return text === '' ? null : text
}

/**
 * DB 행을 계약의 콘텐츠로 옮긴다. `normalizedUrl`·`userId` 같은 내부 값은 싣지 않는다.
 * 값 목록이 db와 계약에서 어긋나면 여기서 타입 오류가 난다 (architecture.md §4).
 */
export function toContent(row: ContentRow): Content {
  return {
    id: row.id,
    url: row.url,
    title: row.title,
    description: row.description,
    domain: row.domain,
    imageUrl: row.imageUrl,
    savedAt: row.savedAt.toISOString(),
    source: row.source,
    archiveState: row.archiveState,
    linkState: row.linkState,
    extractionLevel: row.extractionLevel,
    summaryStatus: row.summaryStatus,
    summary: row.summary,
    summaryPoints: row.summaryPoints ?? [],
    metadataStatus: row.metadataStatus,
    resurfacingIncluded: row.resurfacingIncluded,
    note: row.note,
  }
}

/**
 * 목록에서 한 행의 위치. 저장일이 같은 행은 ID로 순서를 가른다. 위치는 그 정렬에서만
 * 뜻이 있어 정렬을 함께 담는다.
 */
type Position = { sort: ContentListSort; savedAt: string; id: string }

/** Postgres가 마이크로초까지 찍어 준 UTC 시각. */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** 커서는 클라이언트에게 불투명한 값이다. 내용을 해석하지 않고 그대로 돌려보낸다. */
function encodeCursor(position: Position): string {
  return Buffer.from(JSON.stringify([position.sort, position.savedAt, position.id])).toString(
    'base64url',
  )
}

/** 우리가 만든 커서가 아니면 null. SQL에 넣기 전에 모양을 확인한다. */
function decodeCursor(cursor: string): Position | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch {
    return null
  }

  if (!Array.isArray(parsed) || parsed.length !== 3) return null
  const [sort, savedAt, id] = parsed as unknown[]
  if (sort !== 'recent' && sort !== 'oldest') return null
  if (typeof savedAt !== 'string' || !TIMESTAMP.test(savedAt)) return null
  if (typeof id !== 'string' || !UUID.test(id)) return null
  return { sort, savedAt, id }
}

/**
 * 저장일을 마이크로초까지 문자열로 읽는다. JS의 Date는 밀리초까지만 담아서, 그것으로
 * 커서를 만들면 같은 밀리초에 저장된 행을 건너뛰거나 다시 준다.
 */
const savedAtText = sql<string>`to_char(${contents.savedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`

/** 그 위치 다음에 오는 행만 남기는 조건. 정렬 방향에 따라 부등호가 뒤집힌다. */
function afterPosition(sort: ContentListSort, after: Position): SQL {
  const here = sql`(${contents.savedAt}, ${contents.id})`
  const there = sql`(${after.savedAt}::timestamptz, ${after.id}::uuid)`
  return sort === 'recent' ? sql`${here} < ${there}` : sql`${here} > ${there}`
}

export type ContentRouteDeps = {
  db: Db
  jobs: JobQueue
  /** 지금 시각. 요금제를 정한다. 테스트가 갈아끼운다. */
  now?: () => Date
  /**
   * 읽기 전용 계정의 요청을 거부할지 (`ENFORCE_READ_ONLY`). 없으면 거부하지 않는다 — 운영에서
   * 결제가 열릴 때 켠다.
   */
  enforceReadOnly?: boolean
}

export function registerContentRoutes(app: FastifyInstance, deps: ContentRouteDeps): void {
  const { db, jobs } = deps
  const now = deps.now ?? (() => new Date())
  const enforce = deps.enforceReadOnly ?? false

  /**
   * `POST /contents` — URL을 저장한다 (capture.md CAP-1, CAP-2, CAP-6).
   *
   * 행을 만들고 처리 잡을 큐에 넣으면 바로 응답한다. 메타데이터 수집과 요약은 워커가
   * 나중에 한다. 이미 저장한 URL이면 새로 만들지 않고 기존 콘텐츠를 `duplicate` 로 준다.
   *
   * 저장하는 쪽이 제목·설명·본문·대표 이미지를 함께 보내면 그 값을 넣는다. 본문은
   * `content_bodies` 에 저장하고 응답에는 싣지 않는다. 본문 대신 공유 텍스트가 오면 같은
   * 자리에 저장하고 추출 수준을 `partial` 로 둔다 (CAP-3, CAP-4).
   *
   * 저장은 체험과 유료에서 된다 (billing.md §5, BILL-7). 읽기 전용 계정의 요청은 403
   * `PAID_PLAN_REQUIRED` 이고 아무것도 바꾸지 않는다 — 이미 저장한 URL이어도 저장일을 올리지
   * 않고 휴지통에서 되살리지 않는다. 거부는 본문 검증보다 먼저다. 서버 설정
   * `ENFORCE_READ_ONLY` 가 켜져 있을 때만 거부한다 — 꺼져 있으면(기본) 읽기 전용 계정도 저장한다.
   */
  app.post(
    '/contents',
    {
      preHandler: app.requireAuth,
      bodyLimit: SAVE_BODY_LIMIT_BYTES,
      schema: {
        // 상태 코드를 넓은 타입으로 둔다 — 좁으면 Fastify가 에러 응답의 상태를 막는다.
        response: {
          200: createContentResponseJsonSchema,
          201: createContentResponseJsonSchema,
        } as Record<number, unknown>,
      },
    },
    async (request, reply) => {
      // 계측: 저장 시도. 요청이 거부돼도(잘못된 주소 등) 시도는 남는다 — 저장 완료율의 분모다.
      await recordEvents(
        db,
        [
          {
            userId: request.userId,
            type: EVENT_TYPES.SAVE_ATTEMPTED,
            properties: { source: sourceOf(request.body) },
          },
        ],
        request.log,
      )

      const blocked = await blockReadOnly(db, request.userId, now(), {
        enforce,
        message:
          '체험이나 구독이 끝난 계정은 새로 저장할 수 없습니다. 결제하면 다시 저장할 수 있습니다',
      })
      if (blocked) {
        // 계측: 읽기 전용 계정의 저장 시도 (billing.md §6). `import_blocked` 와 같은 모양이다.
        if (blocked.plan !== null) {
          await recordEvents(
            db,
            [
              {
                userId: request.userId,
                type: EVENT_TYPES.SAVE_BLOCKED,
                properties: { plan: blocked.plan },
              },
            ],
            request.log,
          )
        }
        return reply.status(blocked.status).send(blocked.body)
      }

      const body = createContentRequestSchema.parse(request.body)
      const url = body.url.trim()

      /** 계측: 저장 완료. 결과(새 저장·이미 저장함·되살림)와 추출 수준을 남긴다. */
      const completed = (status: CreateContentResponse['status'], row: ContentRow) =>
        recordEvents(
          db,
          [
            {
              userId: request.userId,
              type: EVENT_TYPES.SAVE_COMPLETED,
              contentId: row.id,
              properties: { status, source: body.source, extractionLevel: row.extractionLevel },
            },
          ],
          request.log,
        )

      let normalizedUrl: string
      let domain: string
      try {
        normalizedUrl = normalizeUrl(url)
        domain = domainOf(normalizedUrl)
      } catch (error) {
        if (!(error instanceof InvalidUrlError)) throw error
        return reply
          .status(400)
          .send(
            errorBody(ERROR_CODES.VALIDATION_FAILED, 'http 또는 https 주소만 저장할 수 있습니다'),
          )
      }

      const userId = request.userId
      // 저장하는 쪽이 함께 보낸 값. 공백뿐이면 보내지 않은 것과 같다.
      const sent = {
        title: textOrNull(body.title),
        description: textOrNull(body.description),
        imageUrl: body.imageUrl ?? null,
        body: textOrNull(body.body),
        sharedText: textOrNull(body.sharedText),
      }
      // 확보한 글과 그에 따른 추출 수준 (capture.md §5 본문 추출 우선순위). 본문이 공유
      // 텍스트를 이긴다.
      const text = sent.body ?? sent.sharedText
      const level: ExtractionLevel =
        sent.body !== null ? 'full' : sent.sharedText !== null ? 'partial' : 'metadata_only'

      const created = await db.transaction(async (tx) => {
        // 중복 판정은 DB의 유일 제약에 맡긴다. 먼저 조회하고 넣으면 동시에 온 두 요청이
        // 둘 다 "없다"고 보고 하나가 제약 위반으로 실패한다.
        const [row] = await tx.drizzle
          .insert(contents)
          .values({
            userId,
            url,
            normalizedUrl,
            domain,
            source: body.source,
            title: sent.title,
            description: sent.description,
            imageUrl: sent.imageUrl,
            // 추출 수준은 본문을 얼마나 확보했는지다 (architecture.md §4).
            extractionLevel: level,
            // 직접 저장한 콘텐츠는 재노출 대상이다 (resurfacing.md §5).
            resurfacingIncluded: true,
          })
          .onConflictDoNothing({ target: [contents.userId, contents.normalizedUrl] })
          .returning()
        if (!row) return null

        if (text !== null) {
          await tx.drizzle
            .insert(contentBodies)
            .values({ contentId: row.id, text, origin: 'client' })
        }
        // 본문이 있어도 잡은 넣는다. 가져올지 말지는 워커가 정한다.
        await jobs.enqueueContentProcess(tx, { contentId: row.id })
        return row
      })

      if (created) {
        await completed('created', created)
        const response: CreateContentResponse = { status: 'created', content: toContent(created) }
        return reply.status(201).send(response)
      }

      const mine = and(eq(contents.userId, userId), eq(contents.normalizedUrl, normalizedUrl))

      // 이미 저장한 URL이다. 새로 만들지 않고 저장일을 지금으로 바꿔 목록 맨 위로 올린다.
      // 휴지통에 있었으면 보관함으로 되살린다. 처음 저장한 날과 요약을 비롯한 다른 축은
      // 그대로다 (capture.md §5, 2026-11-30 결정).
      const again = await db.transaction(async (tx) => {
        // 행을 잠그고 읽는다 — 되살렸는지는 바꾸기 전의 보관 상태로만 알 수 있고, 그 사이
        // 다른 요청이 상태를 바꾸면 안 된다.
        const [before] = await tx.drizzle
          .select({ id: contents.id, archiveState: contents.archiveState })
          .from(contents)
          .where(mine)
          .for('update')
        if (!before) throw new Error('중복으로 판정된 콘텐츠를 찾을 수 없습니다')

        // 글이 왔고 기존보다 추출 수준이 높으면 그 글을 받는다: 본문은 "메타데이터만"과
        // "일부"를, 공유 텍스트는 "메타데이터만"을 올린다. 같거나 낮으면 글과
        // 제목·설명·이미지는 바꾸지 않는다.
        if (text !== null) {
          const lower: ExtractionLevel[] =
            level === 'full' ? ['metadata_only', 'partial'] : ['metadata_only']
          // 조건을 UPDATE에 둔다 — 먼저 읽고 판단하면 그 사이 워커가 본문을 넣을 수 있다.
          const [upgraded] = await tx.drizzle
            .update(contents)
            .set({
              extractionLevel: level,
              // 제목·설명·이미지는 비어 있는 것만 채운다.
              title: sql`coalesce(${contents.title}, ${sent.title})`,
              description: sql`coalesce(${contents.description}, ${sent.description})`,
              imageUrl: sql`coalesce(${contents.imageUrl}, ${sent.imageUrl})`,
              // "본문 없음"이던 요약 상태는 본문이 생겼으니 다시 대기로 돌린다.
              summaryStatus: sql`case when ${contents.summaryStatus} = 'no_content' then 'pending' else ${contents.summaryStatus} end`,
              // 글이 바뀌었으니 임베딩을 다시 만든다. "대기"로 두면 워커의 ai-backlog 잡이
              // 임베딩 큐로 보낸다 (architecture.md §5 "임베딩").
              embeddingStatus: 'waiting',
            })
            .where(and(mine, inArray(contents.extractionLevel, lower)))
            .returning({ id: contents.id })
          if (upgraded) {
            await tx.drizzle
              .insert(contentBodies)
              .values({ contentId: upgraded.id, text })
              // "일부"에서 "본문"으로 올릴 때는 공유 텍스트가 이미 있다. 본문으로 바꾼다.
              .onConflictDoUpdate({
                target: contentBodies.contentId,
                // 저장한 쪽이 보낸 글이다 — 사용자 간 재사용의 대상이 아니다 (summary.md §5).
                set: { text, origin: 'client', extractedAt: sql`now()` },
              })
            // 글이 바뀌었으니 처리 잡을 다시 넣는다. 워커는 이미 처리된 콘텐츠면 요약이
            // "생성 중"일 때 요약 잡으로 넘긴다. 넣지 않으면 "생성 중"으로 되돌린 요약을
            // 만들 잡이 어디에도 없다. 같은 트랜잭션이라 잡을 넣지 못하면 글도 남지 않는다.
            await jobs.enqueueContentProcess(tx, { contentId: upgraded.id })
          }
        }

        const [row] = await tx.drizzle
          .update(contents)
          .set({ savedAt: sql`now()`, archiveState: 'saved', trashedAt: null })
          .where(mine)
          .returning()
        return { row: row!, restored: before.archiveState === 'trashed' }
      })

      const response: CreateContentResponse = {
        status: again.restored ? 'restored' : 'duplicate',
        content: toContent(again.row),
      }
      await completed(response.status, again.row)
      return reply.status(200).send(response)
    },
  )

  /**
   * `GET /contents/folders` — 가져온 폴더의 목록 (library.md LIB-6, import.md IMP-2).
   *
   * 보관함에 콘텐츠가 있는 폴더와 그 개수를 경로의 글자순으로 준다. 휴지통의 콘텐츠는 세지
   * 않고, 그래서 휴지통에만 남은 폴더는 나오지 않는다. 가져온 것이 없으면 빈 목록이다.
   */
  app.get(
    '/contents/folders',
    {
      preHandler: app.requireAuth,
      schema: {
        response: { 200: listImportedFoldersResponseJsonSchema } as Record<number, unknown>,
      },
    },
    async (request, reply) => {
      const rows = await db.drizzle
        .select({ path: contents.importedFolder, count: sql<number>`count(*)::int` })
        .from(contents)
        .where(
          and(
            eq(contents.userId, request.userId),
            eq(contents.archiveState, 'saved'),
            isNotNull(contents.importedFolder),
          ),
        )
        .groupBy(contents.importedFolder)
        // DB의 정렬 규칙에 기대지 않는다 — 환경마다 순서가 달라진다.
        .orderBy(sql`${contents.importedFolder} collate "C"`)

      const response: ListImportedFoldersResponse = {
        folders: rows.map((row) => ({ path: row.path!, count: row.count })),
      }
      return reply.status(200).send(response)
    },
  )

  /**
   * `GET /contents` — 요청한 사용자의 콘텐츠를 저장일순으로 준다 (library.md LIB-1).
   *
   * `archiveState` 를 주면 그 보관 상태만, 생략하면 휴지통을 뺀 전체다. `sort` 는 최근순
   * (기본)과 오래된 순이다. `folder` 를 주면 그 가져온 폴더의 콘텐츠만 온다 (LIB-6).
   * `linkState=dead` 를 주면 링크 소멸로 분류된 콘텐츠만 오고(LIB-7, 정리 화면), 그때는
   * 조건에 맞는 전체 개수 `total` 을 함께 싣는다. 소멸 후보로 확인 중인 링크는 링크 상태가
   * 아직 `ok` 라 오지 않는다 (architecture.md §4).
   * 다음 페이지를 받을 때는 같은 조건을 다시 보낸다 — 커서는 위치만 담는다.
   */
  app.get(
    '/contents',
    {
      preHandler: app.requireAuth,
      schema: { response: { 200: listContentsResponseJsonSchema } as Record<number, unknown> },
    },
    async (request, reply) => {
      const query = listContentsQuerySchema.parse(request.query)

      const sort = query.sort ?? CONTENT_LIST_DEFAULT_SORT
      const after = query.cursor === undefined ? undefined : decodeCursor(query.cursor)
      // 다른 정렬로 받은 커서는 이 정렬에서 뜻이 없다. 조용히 엉뚱한 페이지를 주지 않는다.
      if (after === null || (after && after.sort !== sort)) {
        return reply
          .status(400)
          .send(errorBody(ERROR_CODES.VALIDATION_FAILED, '요청이 올바르지 않습니다'))
      }

      // 모든 콘텐츠 질의는 사용자 ID로 범위를 제한한다 (architecture.md §3).
      const matching = and(
        eq(contents.userId, request.userId),
        query.archiveState === undefined
          ? ne(contents.archiveState, 'trashed')
          : eq(contents.archiveState, query.archiveState),
        query.folder === undefined ? undefined : eq(contents.importedFolder, query.folder),
        query.linkState === undefined ? undefined : eq(contents.linkState, query.linkState),
      )

      const rows = await db.drizzle
        .select({ row: contents, savedAtText })
        .from(contents)
        .where(and(matching, after ? afterPosition(sort, after) : undefined))
        .orderBy(
          sort === 'recent'
            ? sql`${contents.savedAt} desc, ${contents.id} desc`
            : sql`${contents.savedAt} asc, ${contents.id} asc`,
        )
        // 하나 더 읽어 다음 페이지가 있는지 본다.
        .limit(query.limit + 1)

      const page = rows.slice(0, query.limit)
      const last = page.at(-1)
      const hasMore = rows.length > query.limit

      // 전체 개수는 정리 화면의 목록에만 싣는다 — 페이지마다 한 번 더 세는 값이다.
      let total: number | undefined
      if (query.linkState !== undefined) {
        const [counted] = await db.drizzle
          .select({ count: sql<number>`count(*)::int` })
          .from(contents)
          .where(matching)
        total = counted?.count ?? 0
      }

      const response: ListContentsResponse = {
        items: page.map(({ row }) => toContent(row)),
        nextCursor:
          hasMore && last
            ? encodeCursor({ sort, savedAt: last.savedAtText, id: last.row.id })
            : null,
        ...(total === undefined ? {} : { total }),
      }
      return reply.status(200).send(response)
    },
  )

  /**
   * `GET /contents/:id` — 요청한 사용자의 콘텐츠 하나를 준다.
   *
   * 클라이언트가 처리 중인 콘텐츠의 상태를 다시 확인하는 데 쓴다. 남의 콘텐츠와 없는
   * 콘텐츠를 구분하지 않고 404로 답한다 — 구분하면 ID가 존재하는지 알려 주게 된다.
   * 휴지통은 목록과 같게 없는 것으로 본다.
   */
  app.get<{ Params: { id: string } }>(
    '/contents/:id',
    {
      preHandler: app.requireAuth,
      schema: { response: { 200: contentJsonSchema } as Record<number, unknown> },
    },
    async (request, reply) => {
      const notFound = () =>
        reply.status(404).send(errorBody(ERROR_CODES.NOT_FOUND, '콘텐츠를 찾을 수 없습니다'))

      const { id } = request.params
      // uuid 컬럼에 다른 모양을 넣으면 DB가 오류를 낸다.
      if (!UUID.test(id)) return notFound()

      const [row] = await db.drizzle
        .select()
        .from(contents)
        .where(
          and(
            eq(contents.id, id),
            eq(contents.userId, request.userId),
            ne(contents.archiveState, 'trashed'),
          ),
        )
      if (!row) return notFound()

      return reply.status(200).send(toContent(row))
    },
  )

  /**
   * 보관 상태를 바꾸는 동작 둘 (library.md LIB-4, architecture.md §4 전이 규칙).
   *
   * 조건을 UPDATE에 둔다 — 먼저 읽고 판단하면 그 사이 다른 요청이 상태를 바꿀 수 있다.
   * 바뀐 행이 없으면 그때 읽어서 이유를 가른다: 없는 콘텐츠(남의 것 포함)는 404, 이미 그
   * 상태면 바꾸지 않고 200이다. 상태가 둘뿐이라 막을 전이가 없고, 같은 요청을 다시 보내도
   * 안전하다.
   */
  function registerAction(
    action: 'trash' | 'restore' | 'link-check',
    /** 이 동작으로 바뀔 수 있는 행을 바꾸고 돌려준다. 해당하지 않으면 undefined. */
    apply: (id: string, userId: string) => Promise<ContentRow | undefined>,
  ): void {
    app.post<{ Params: { id: string } }>(
      `/contents/:id/${action}`,
      {
        preHandler: app.requireAuth,
        schema: { response: { 200: contentJsonSchema } as Record<number, unknown> },
      },
      async (request, reply) => {
        const notFound = () =>
          reply.status(404).send(errorBody(ERROR_CODES.NOT_FOUND, '콘텐츠를 찾을 수 없습니다'))

        const { id } = request.params
        if (!UUID.test(id)) return notFound()

        const changed = await apply(id, request.userId)
        if (changed) {
          // 계측: 삭제. 실제로 휴지통으로 간 때만 남긴다(이미 휴지통이면 남기지 않는다).
          if (action === 'trash') {
            await recordEvents(
              db,
              [
                {
                  userId: request.userId,
                  type: EVENT_TYPES.CONTENT_TRASHED,
                  contentId: changed.id,
                  properties: { bulk: false },
                },
              ],
              request.log,
            )
          }
          return reply.status(200).send(toContent(changed))
        }

        const [current] = await db.drizzle
          .select()
          .from(contents)
          .where(and(eq(contents.id, id), eq(contents.userId, request.userId)))
        if (!current) return notFound()

        return reply.status(200).send(toContent(current))
      },
    )
  }

  /** 그 사용자의 그 콘텐츠가 `state` 일 때만 맞는 조건. */
  const mineIn = (id: string, userId: string, state: ContentRow['archiveState']) =>
    and(eq(contents.id, id), eq(contents.userId, userId), eq(contents.archiveState, state))

  // 삭제: 보관함 → 휴지통. 삭제한 시각을 남긴다.
  registerAction('trash', async (id, userId) => {
    const [row] = await db.drizzle
      .update(contents)
      .set({ archiveState: 'trashed', trashedAt: sql`now()` })
      .where(mineIn(id, userId, 'saved'))
      .returning()
    return row
  })

  // 복구: 휴지통 → 보관함. 휴지통이 아니면 할 일이 없다.
  registerAction('restore', async (id, userId) => {
    const [row] = await db.drizzle
      .update(contents)
      .set({ archiveState: 'saved', trashedAt: null })
      .where(mineIn(id, userId, 'trashed'))
      .returning()
    return row
  })

  /**
   * 링크 소멸로 판정된 콘텐츠의 생존을 다시 확인해 달라는 요청 (import.md §5). 사용자가 원문을
   * 열었을 때 클라이언트가 부른다. 확인은 워커가 한다 — 여기서는 확인할 때를 지금으로 잡을
   * 뿐이고, 살아 있으면 워커가 되살린다. 링크 소멸이 아니거나 방금(10분 안에) 확인했으면
   * 아무것도 바꾸지 않는다. 응답은 지금의 콘텐츠다.
   */
  registerAction('link-check', async (id, userId) => {
    const [row] = await db.drizzle
      .update(contents)
      .set({ linkNextCheckAt: sql`now()` })
      .where(
        and(
          mineIn(id, userId, 'saved'),
          eq(contents.linkState, 'dead'),
          isNull(contents.linkNextCheckAt),
          sql`(${contents.linkCheckedAt} is null or ${contents.linkCheckedAt} < now() - make_interval(secs => ${LINK_RECHECK_COOLDOWN_MS / 1000}))`,
        ),
      )
      .returning()
    return row
  })

  /**
   * 한 줄 메모 (library.md LIB-5). `PUT /contents/:id/note` 로 달거나 고치고
   * `DELETE /contents/:id/note` 로 지운다. 둘 다 바뀐 콘텐츠를 준다.
   *
   * 메모는 `contents.note` 에 있고 키워드 검색 대상이다. 휴지통의 콘텐츠는 단건 조회와
   * 같게 없는 것으로 본다. 남의 콘텐츠와 없는 콘텐츠는 구분하지 않고 404다.
   *
   * 읽기 전용 계정은 메모를 달거나 고치거나 지우지 못한다 — 403 `PAID_PLAN_REQUIRED`
   * (billing.md §5). 이미 단 메모는 그대로 보이고 검색된다.
   */
  async function setNote(id: string, userId: string, note: string | null) {
    if (!UUID.test(id)) return undefined
    const [row] = await db.drizzle
      .update(contents)
      .set({ note })
      .where(
        and(eq(contents.id, id), eq(contents.userId, userId), ne(contents.archiveState, 'trashed')),
      )
      .returning()
    return row
  }

  const noteRoute = {
    preHandler: app.requireAuth,
    schema: { response: { 200: contentJsonSchema } as Record<number, unknown> },
  }

  app.put<{ Params: { id: string } }>('/contents/:id/note', noteRoute, async (request, reply) => {
    const blocked = await blockReadOnly(db, request.userId, now(), { enforce })
    if (blocked) return reply.status(blocked.status).send(blocked.body)

    const { note } = saveNoteRequestSchema.parse(request.body)
    const row = await setNote(request.params.id, request.userId, note)
    if (!row) {
      return reply.status(404).send(errorBody(ERROR_CODES.NOT_FOUND, '콘텐츠를 찾을 수 없습니다'))
    }
    return reply.status(200).send(toContent(row))
  })

  app.delete<{ Params: { id: string } }>(
    '/contents/:id/note',
    noteRoute,
    async (request, reply) => {
      const blocked = await blockReadOnly(db, request.userId, now(), { enforce })
      if (blocked) return reply.status(blocked.status).send(blocked.body)

      const row = await setNote(request.params.id, request.userId, null)
      if (!row) {
        return reply.status(404).send(errorBody(ERROR_CODES.NOT_FOUND, '콘텐츠를 찾을 수 없습니다'))
      }
      return reply.status(200).send(toContent(row))
    },
  )

  /**
   * `POST /contents/bulk-trash` — 여러 콘텐츠를 한 번에 휴지통으로 보낸다 (library.md LIB-8).
   *
   * 한 UPDATE 문으로 바꾼다. 없거나 남의 것인 ID는 바꾸지 않고 `notFound` 로 알린다 —
   * 전체를 실패시키지 않는다. 이미 휴지통인 것은 삭제 시각을 그대로 두고 `trashed` 에 넣는다.
   * 복구는 하나씩 한다 (`POST /contents/:id/restore`).
   */
  app.post(
    '/contents/bulk-trash',
    {
      preHandler: app.requireAuth,
      schema: { response: { 200: bulkTrashResponseJsonSchema } as Record<number, unknown> },
    },
    async (request, reply) => {
      const ids = [...new Set(bulkTrashRequestSchema.parse(request.body).ids)]
      const mine = and(eq(contents.userId, request.userId), inArray(contents.id, ids))

      let moved: { id: string }[] = []
      const result = await db.transaction(async (tx) => {
        moved = await tx.drizzle
          .update(contents)
          .set({ archiveState: 'trashed', trashedAt: sql`now()` })
          .where(and(mine, eq(contents.archiveState, 'saved')))
          .returning({ id: contents.id })
        // 방금 바꾼 것과 이미 휴지통이던 것. 여기 없는 ID는 없거나 남의 것이다.
        return tx.drizzle
          .select({ id: contents.id })
          .from(contents)
          .where(and(mine, eq(contents.archiveState, 'trashed')))
      })

      // 계측: 삭제. 이번에 휴지통으로 간 것만 콘텐츠마다 남긴다.
      await recordEvents(
        db,
        moved.map((row) => ({
          userId: request.userId,
          type: EVENT_TYPES.CONTENT_TRASHED,
          contentId: row.id,
          properties: { bulk: true },
        })),
        request.log,
      )

      const trashed = result.map((row) => row.id)
      const found = new Set(trashed)
      const response: BulkTrashResponse = {
        trashed,
        notFound: ids.filter((id) => !found.has(id)),
      }
      return reply.status(200).send(response)
    },
  )

  /**
   * `DELETE /contents/trash` — 휴지통 비우기 (library.md LIB-9).
   *
   * 요청한 사용자의 휴지통 전부를 완전히 지우고 지운 개수를 준다. 본문은 참조 제약으로
   * 함께 지워진다. 보관함의 콘텐츠와 남의 콘텐츠는 건드리지 않는다. 되돌릴 수 없으므로
   * 확인은 부르는 화면이 받는다.
   */
  app.delete(
    '/contents/trash',
    {
      preHandler: app.requireAuth,
      schema: { response: { 200: emptyTrashResponseJsonSchema } as Record<number, unknown> },
    },
    async (request, reply) => {
      const gone = await db.drizzle
        .delete(contents)
        .where(and(eq(contents.userId, request.userId), eq(contents.archiveState, 'trashed')))
        .returning({ id: contents.id })

      // 계측: 완전 삭제. 콘텐츠마다 남긴다.
      await recordEvents(
        db,
        gone.map((row) => ({
          userId: request.userId,
          type: EVENT_TYPES.CONTENT_DELETED,
          contentId: row.id,
          properties: { emptiedTrash: true },
        })),
        request.log,
      )

      const response: EmptyTrashResponse = { deleted: gone.length }
      return reply.status(200).send(response)
    },
  )

  /**
   * `DELETE /contents/:id` — 휴지통의 콘텐츠 하나를 완전히 지운다 (library.md LIB-9).
   *
   * 휴지통에 있는 것만 지운다 — 보관함의 콘텐츠는 먼저 삭제(휴지통)를 거쳐야 한다(409
   * `NOT_IN_TRASH`). 조건을 DELETE에 두어, 지우려는 사이 복구된 콘텐츠를 지우지 않는다.
   * 남의 콘텐츠와 없는 콘텐츠는 구분하지 않고 404다. 지운 뒤에는 그 URL을 다시 저장하면
   * 새 콘텐츠가 된다.
   */
  app.delete<{ Params: { id: string } }>(
    '/contents/:id',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const notFound = () =>
        reply.status(404).send(errorBody(ERROR_CODES.NOT_FOUND, '콘텐츠를 찾을 수 없습니다'))

      const { id } = request.params
      if (!UUID.test(id)) return notFound()

      const mine = and(eq(contents.id, id), eq(contents.userId, request.userId))
      const [gone] = await db.drizzle
        .delete(contents)
        .where(and(mine, eq(contents.archiveState, 'trashed')))
        .returning({ id: contents.id })
      if (gone) {
        // 계측: 완전 삭제.
        await recordEvents(
          db,
          [
            {
              userId: request.userId,
              type: EVENT_TYPES.CONTENT_DELETED,
              contentId: gone.id,
              properties: { emptiedTrash: false },
            },
          ],
          request.log,
        )
        return reply.status(204).send()
      }

      const [current] = await db.drizzle.select({ id: contents.id }).from(contents).where(mine)
      if (!current) return notFound()

      return reply
        .status(409)
        .send(errorBody(ERROR_CODES.NOT_IN_TRASH, '휴지통에 있는 콘텐츠만 완전히 지울 수 있습니다'))
    },
  )
}
