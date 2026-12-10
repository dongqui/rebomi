import {
  CONTENT_SAVE_LIMITS,
  ERROR_CODES,
  IMPORTED_FOLDER_MAX_LENGTH,
  createImportRequestSchema,
  importJsonSchema,
  type Import,
} from '@rebomi/api-contract'
import {
  EVENT_TYPES,
  InvalidUrlError,
  NotBookmarksFileError,
  domainOf,
  normalizeUrl,
  parseBookmarksHtml,
  type ParsedBookmark,
} from '@rebomi/core'
import { and, eq, ne, schema, type Db } from '@rebomi/db'
import type { FastifyInstance } from 'fastify'
import { errorBody } from '../errors.js'
import { recordEvents } from '../events.js'
import type { JobQueue } from '../jobs.js'
import { blockReadOnly } from '../plan-gate.js'

const { contents, imports, resurfacingFolders } = schema

type ImportRow = typeof imports.$inferSelect

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** 파일 내용 상한(1,000만 자)은 UTF-8·JSON으로 싣는 동안 더 커진다. */
const IMPORT_BODY_LIMIT_BYTES = 48 * 1024 * 1024

/** 저장 요청이 받는 주소 길이와 같다. */
const URL_MAX_LENGTH = 2048

/** 한 INSERT에 넣는 행 수. 파라미터 수 한도(65,535)를 넘지 않게 나눈다. */
const INSERT_BATCH = 500

type NewContent = typeof contents.$inferInsert

/**
 * 북마크를 등록할 행으로 바꾼다. http(s)가 아닌 주소는 건너뛰고, 정규화한 주소가 같은
 * 것은 파일에서 먼저 나온 하나만 남긴다 (IMP-3 — 저장의 중복 규칙과 같다).
 */
function toRows(
  bookmarks: readonly ParsedBookmark[],
  base: { userId: string; importId: string; now: Date; includedFolders: ReadonlySet<string> },
): { rows: NewContent[]; skipped: number; duplicatesInFile: number } {
  const rows: NewContent[] = []
  const seen = new Set<string>()
  let skipped = 0
  let duplicatesInFile = 0

  for (const bookmark of bookmarks) {
    let normalizedUrl: string
    let domain: string
    try {
      if (bookmark.url.length > URL_MAX_LENGTH) throw new InvalidUrlError(bookmark.url)
      normalizedUrl = normalizeUrl(bookmark.url)
      domain = domainOf(normalizedUrl)
    } catch (error) {
      if (!(error instanceof InvalidUrlError)) throw error
      skipped += 1
      continue
    }

    if (seen.has(normalizedUrl)) {
      duplicatesInFile += 1
      continue
    }
    seen.add(normalizedUrl)

    // 저장일은 Chrome이 기록한 추가 날짜다. 없거나 앞날이면 가져온 시점이다 (IMP-9).
    const savedAt =
      bookmark.addedAt !== null && bookmark.addedAt <= base.now ? bookmark.addedAt : base.now

    const importedFolder = bookmark.folder?.slice(0, IMPORTED_FOLDER_MAX_LENGTH) ?? null

    rows.push({
      userId: base.userId,
      url: bookmark.url,
      normalizedUrl,
      domain,
      title: bookmark.title?.slice(0, CONTENT_SAVE_LIMITS.title) ?? null,
      source: 'import',
      // 가져온 콘텐츠는 재노출에서 기본 제외다 (IMP-7). 사용자가 이미 재노출에 포함시킨
      // 폴더로 들어오는 것만 포함이다 (resurfacing.md RES-3).
      resurfacingIncluded: importedFolder !== null && base.includedFolders.has(importedFolder),
      savedAt,
      firstSavedAt: savedAt,
      importId: base.importId,
      importedFolder,
    })
  }

  return { rows, skipped, duplicatesInFile }
}

export type ImportRouteDeps = {
  db: Db
  jobs: JobQueue
  /** 지금 시각. 테스트가 갈아끼운다. */
  now?: () => Date
}

export function registerImportRoutes(app: FastifyInstance, deps: ImportRouteDeps): void {
  const { db, jobs } = deps
  const now = deps.now ?? (() => new Date())
  const response = (status: number) =>
    ({ schema: { response: { [status]: importJsonSchema } as Record<number, unknown> } }) as const

  /** 등록한 것 가운데 메타데이터 처리가 끝난 수. */
  async function toImport(row: ImportRow): Promise<Import> {
    const processed = await db.drizzle.$count(
      contents,
      and(eq(contents.importId, row.id), ne(contents.metadataStatus, 'pending')),
    )
    return {
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      total: row.total,
      registered: row.registered,
      duplicates: row.duplicates,
      skipped: row.skipped,
      processed,
    }
  }

  /**
   * `POST /imports` — Chrome 북마크 HTML을 올려 URL들을 한 번에 등록한다 (import.md IMP-1~4, 7, 9).
   *
   * 등록은 이 요청 안에서 끝난다 — 콘텐츠 행과 처리 잡만 만들고 페이지를 가져오지 않으므로
   * 1,000개가 넘어도 금방이다. 등록된 콘텐츠는 바로 목록과 키워드 검색(제목·주소)에 나온다.
   * 메타데이터 수집은 워커가 최근 북마크부터 차례로 하고(IMP-6) `GET /imports/:id` 의
   * `processed` 로 본다.
   *
   * - 체험과 유료 사용자가 한다 (billing.md BILL-2). 읽기 전용 계정은 403 `PAID_PLAN_REQUIRED`
   *   이고 파일을 읽지 않는다 — 서버 설정 `ENFORCE_READ_ONLY` 가 꺼져 있어도 거부한다. 횟수와 개수의 제한은 없다. 이미 가져온 콘텐츠는 읽기 전용이
   *   돼도 그대로다.
   * - 형식이 아닌 파일은 400 `NOT_BOOKMARKS_FILE`, 가져올 http(s) 주소가 하나도 없으면 400
   *   `NO_BOOKMARKS_FOUND`. 둘 다 아무것도 만들지 않는다.
   * - 파일 안에서 겹치거나 이미 저장한 URL(휴지통 포함)은 등록하지 않고 `duplicates` 로 센다.
   *   이미 있는 콘텐츠는 바꾸지 않는다 — 저장일도, 보관 상태도.
   * - 가져오기 기록과 콘텐츠와 처리 잡이 한 트랜잭션이다. 잡을 넣지 못하면 아무것도 남지 않는다.
   */
  app.post(
    '/imports',
    { preHandler: app.requireAuth, bodyLimit: IMPORT_BODY_LIMIT_BYTES, ...response(201) },
    async (request, reply) => {
      // 가져오기는 `ENFORCE_READ_ONLY` 와 무관하게 늘 집행한다 — 결제하지 않는 계정의 가져오기는
      // 그 설정이 생기기 전부터 거부했다.
      const blocked = await blockReadOnly(db, request.userId, now(), {
        enforce: true,
        message:
          '체험이나 구독이 끝난 계정은 북마크를 가져올 수 없습니다. 결제하면 다시 가져올 수 있습니다',
      })
      if (blocked) {
        // 계측: 읽기 전용 계정의 가져오기 시도 (billing.md §6).
        if (blocked.plan !== null) {
          await recordEvents(
            db,
            [
              {
                userId: request.userId,
                type: EVENT_TYPES.IMPORT_BLOCKED,
                properties: { plan: blocked.plan },
              },
            ],
            request.log,
          )
        }
        return reply.status(blocked.status).send(blocked.body)
      }

      const { html } = createImportRequestSchema.parse(request.body)

      let bookmarks: ParsedBookmark[]
      try {
        bookmarks = parseBookmarksHtml(html)
      } catch (error) {
        if (!(error instanceof NotBookmarksFileError)) throw error
        return reply
          .status(400)
          .send(errorBody(ERROR_CODES.NOT_BOOKMARKS_FILE, '북마크 파일 형식이 아닙니다'))
      }

      const includedFolders = await db.drizzle
        .select({ folder: resurfacingFolders.folder })
        .from(resurfacingFolders)
        .where(eq(resurfacingFolders.userId, request.userId))

      const importId = crypto.randomUUID()
      const { rows, skipped, duplicatesInFile } = toRows(bookmarks, {
        userId: request.userId,
        importId,
        now: now(),
        includedFolders: new Set(includedFolders.map((row) => row.folder)),
      })
      if (rows.length === 0) {
        return reply
          .status(400)
          .send(errorBody(ERROR_CODES.NO_BOOKMARKS_FOUND, '가져올 수 있는 북마크가 없습니다'))
      }

      const created = await db.transaction(async (tx) => {
        // 콘텐츠가 이 행을 참조하므로 먼저 만든다. 개수는 등록이 끝난 뒤 채운다.
        await tx.drizzle.insert(imports).values({
          id: importId,
          userId: request.userId,
          total: bookmarks.length,
          registered: 0,
          duplicates: 0,
          skipped,
        })

        const registeredRows: { id: string; savedAt: Date }[] = []
        for (let start = 0; start < rows.length; start += INSERT_BATCH) {
          const inserted = await tx.drizzle
            .insert(contents)
            .values(rows.slice(start, start + INSERT_BATCH))
            // 이미 저장한 URL은 건드리지 않는다.
            .onConflictDoNothing({ target: [contents.userId, contents.normalizedUrl] })
            .returning({ id: contents.id, savedAt: contents.savedAt })
          registeredRows.push(...inserted)
        }
        const registered = registeredRows.length

        // 처리는 최근 북마크부터다 (IMP-6). 저장일이 같으면 파일에 나온 순서를 따른다 —
        // sort는 안정 정렬이고 registeredRows는 파일 순서다.
        const processingOrder = [...registeredRows]
          .sort((a, b) => b.savedAt.getTime() - a.savedAt.getTime())
          .map((row) => row.id)
        await jobs.enqueueImportProcess(tx, processingOrder)

        const [row] = await tx.drizzle
          .update(imports)
          .set({ registered, duplicates: duplicatesInFile + (rows.length - registered) })
          .where(eq(imports.id, importId))
          .returning()
        return row!
      })

      // 계측: 가져오기 실행과 가져온 수 (import.md §6).
      await recordEvents(
        db,
        [
          {
            userId: request.userId,
            type: EVENT_TYPES.IMPORT_EXECUTED,
            properties: {
              total: created.total,
              registered: created.registered,
              duplicates: created.duplicates,
              skipped: created.skipped,
            },
          },
        ],
        request.log,
      )

      return reply.status(201).send(await toImport(created))
    },
  )

  /**
   * `GET /imports/:id` — 가져오기의 결과와 진행 상태 (IMP-4). 남의 것과 없는 것은 구분하지
   * 않고 404다.
   */
  app.get<{ Params: { id: string } }>(
    '/imports/:id',
    { preHandler: app.requireAuth, ...response(200) },
    async (request, reply) => {
      const notFound = () =>
        reply.status(404).send(errorBody(ERROR_CODES.NOT_FOUND, '가져오기를 찾을 수 없습니다'))

      const { id } = request.params
      if (!UUID.test(id)) return notFound()

      const [row] = await db.drizzle
        .select()
        .from(imports)
        .where(and(eq(imports.id, id), eq(imports.userId, request.userId)))
      if (!row) return notFound()

      return reply.status(200).send(await toImport(row))
    },
  )
}
