import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'

/**
 * 마이그레이션이 빈 DB와 기존 DB(이전 마이그레이션까지만 적용된 상태) 양쪽에서
 * 통과하는지 일회용 데이터베이스로 확인한다. 개발 DB는 건드리지 않는다.
 */
const connectionString = process.env.DATABASE_URL
const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url))

/** `contents` 가 생기기 전 마지막 마이그레이션. 기존 DB는 여기까지 적용된 상태다. */
const BASELINE_TAG = '0001_users'

type Journal = { entries: { tag: string }[] }

let admin: Pool
const scratchDatabases: string[] = []
const scratchFolders: string[] = []

beforeAll(() => {
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL이 없습니다. `cp .env.example .env` 후 docker compose로 DB를 띄우세요.',
    )
  }
  admin = new Pool({ connectionString })
})

afterAll(async () => {
  for (const name of scratchDatabases) {
    await admin.query(`drop database if exists "${name}" with (force)`)
  }
  await admin.end()
  for (const folder of scratchFolders) rmSync(folder, { recursive: true, force: true })
})

async function withScratchDatabase<T>(run: (pool: Pool) => Promise<T>): Promise<T> {
  const name = `rebomi_migrate_test_${crypto.randomUUID().replaceAll('-', '')}`
  await admin.query(`create database "${name}"`)
  scratchDatabases.push(name)

  const url = new URL(connectionString!)
  url.pathname = `/${name}`
  const pool = new Pool({ connectionString: url.toString() })
  try {
    return await run(pool)
  } finally {
    await pool.end()
  }
}

/** 저널을 `lastTag` 까지로 자른 마이그레이션 폴더 사본을 만든다. */
function migrationsUpTo(lastTag: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'rebomi-migrations-'))
  scratchFolders.push(folder)
  cpSync(migrationsFolder, folder, { recursive: true })

  const journalPath = join(folder, 'meta', '_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as Journal
  const lastIndex = journal.entries.findIndex((entry) => entry.tag === lastTag)
  if (lastIndex === -1) throw new Error(`저널에 ${lastTag} 가 없습니다`)
  journal.entries = journal.entries.slice(0, lastIndex + 1)
  writeFileSync(journalPath, JSON.stringify(journal))
  return folder
}

async function tableNames(pool: Pool): Promise<string[]> {
  const result = await pool.query<{ table_name: string }>(
    `select table_name from information_schema.tables where table_schema = 'public'`,
  )
  return result.rows.map((row) => row.table_name)
}

describe('마이그레이션 적용', () => {
  it('빈 DB에 전체를 적용하면 모든 테이블이 생긴다', async () => {
    await withScratchDatabase(async (pool) => {
      await migrate(drizzle(pool), { migrationsFolder })

      expect(await tableNames(pool)).toEqual(
        expect.arrayContaining([
          'users',
          'contents',
          'auth_identities',
          'refresh_tokens',
          'content_bodies',
          'waitlist_responses',
          'inquiries',
          'push_devices',
        ]),
      )
    })
  }, 60_000)

  it('글이 있는데 요약이 생성 중에 멈춰 있던 콘텐츠는 한도 초과로 대기가 된다 (Issue #185)', async () => {
    await withScratchDatabase(async (pool) => {
      await migrate(drizzle(pool), { migrationsFolder: migrationsUpTo('0030_subscriptions') })
      const user = await pool.query<{ id: string }>(
        `insert into users (email) values ('stuck@example.com') returning id`,
      )
      const insert = async (
        path: string,
        values: { metadata: string; level: string; savedAgo: string; summary?: string },
      ) => {
        await pool.query(
          `insert into contents (user_id, url, normalized_url, domain, source, resurfacing_included,
             metadata_status, extraction_level, summary_status, saved_at)
           values ($1, $2, $2, 'example.com', 'web', true, $3, $4, $5, now() - $6::interval)`,
          [
            user.rows[0]!.id,
            `https://example.com/${path}`,
            values.metadata,
            values.level,
            values.summary ?? 'pending',
            values.savedAgo,
          ],
        )
      }
      await insert('resaved', { metadata: 'done', level: 'full', savedAgo: '3 days' })
      await insert('shared', { metadata: 'failed', level: 'partial', savedAgo: '3 days' })
      // 아래는 건드리지 않는다: 방금 저장, 아직 처리 중, 글이 없음, 이미 요약됨.
      await insert('fresh', { metadata: 'done', level: 'full', savedAgo: '1 hour' })
      await insert('processing', { metadata: 'pending', level: 'full', savedAgo: '3 days' })
      await insert('video', { metadata: 'done', level: 'metadata_only', savedAgo: '3 days' })
      await insert('summarized', {
        metadata: 'done',
        level: 'full',
        savedAgo: '3 days',
        summary: 'done',
      })

      await migrate(drizzle(pool), { migrationsFolder })

      const rows = await pool.query<{ url: string; summary_status: string }>(
        `select url, summary_status from contents order by url`,
      )
      expect(
        Object.fromEntries(
          rows.rows.map((row) => [row.url.replace('https://example.com/', ''), row.summary_status]),
        ),
      ).toEqual({
        fresh: 'pending',
        processing: 'pending',
        resaved: 'limit_waiting',
        shared: 'limit_waiting',
        summarized: 'done',
        video: 'pending',
      })
    })
  }, 60_000)

  it('휴지통 컬럼까지 있는 기존 DB에 적용하면 이미 있던 콘텐츠와 본문이 검색 인덱스에 들어간다', async () => {
    await withScratchDatabase(async (pool) => {
      await migrate(drizzle(pool), { migrationsFolder: migrationsUpTo('0006_content_trash') })
      const user = await pool.query<{ id: string }>(
        `insert into users (email) values ('existing@example.com') returning id`,
      )
      const content = await pool.query<{ id: string }>(
        `insert into contents (user_id, url, normalized_url, domain, source, resurfacing_included, title)
         values ($1, 'https://example.com/a', 'https://example.com/a', 'example.com', 'web', true, '검색엔진을 만드는 방법')
         returning id`,
        [user.rows[0]!.id],
      )
      await pool.query(`insert into content_bodies (content_id, text) values ($1, $2)`, [
        content.rows[0]!.id,
        'Building a search engine with Postgres',
      ])

      // 다른 연결이 마이그레이션보다 먼저 시작한 트랜잭션을 잠깐 열어 둔다 — 함께 도는 다른
      // 테스트가 하는 일이다. 이 동안에는 새 인덱스가 실행 계획에 나오지 않는다.
      const bystander = await pool.connect()
      await bystander.query('begin')
      await bystander.query('select txid_current()')
      const released = new Promise<void>((resolve) => {
        setTimeout(() => {
          void bystander
            .query('rollback')
            .catch(() => {})
            .then(() => {
              bystander.release()
              resolve()
            })
        }, 3_000)
      })

      await migrate(drizzle(pool), { migrationsFolder })

      const indexes = await pool.query<{ indexname: string }>(
        `select indexname from pg_indexes where schemaname = 'public' and indexdef like '%pgroonga%'`,
      )
      expect(indexes.rows.map((row) => row.indexname).sort()).toEqual([
        'content_bodies_search_idx',
        'contents_search_idx',
      ])

      // 순차 검색으로도 같은 결과가 나오므로, 인덱스를 거치게 해서 확인한다.
      const client = await pool.connect()
      try {
        await client.query('set enable_seqscan = off')
        const byTitle = await client.query(
          `select id from contents where array[title, description, url, domain, note, summary, (summary_points)::text] &@ '엔진'`,
        )
        const byBody = await client.query(
          `select content_id from content_bodies where text &@ 'engin'`,
        )
        expect(byTitle.rows).toEqual([{ id: content.rows[0]!.id }])
        expect(byBody.rows).toEqual([{ content_id: content.rows[0]!.id }])

        // 이미 행이 있는 테이블에 만든 인덱스는(`pg_index.indcheckxmin`) 만들기 전에 시작한
        // 트랜잭션이 클러스터 어딘가에 남아 있는 동안 플래너가 쓰지 않는다. 같은 클러스터에서
        // 함께 도는 다른 테스트의 트랜잭션이 그런 것이라, 끝날 때까지 다시 본다.
        const planOf = async () => {
          const plan = await client.query<{ 'QUERY PLAN': string }>(
            `explain select id from contents where array[title, description, url, domain, note, summary, (summary_points)::text] &@ '엔진'`,
          )
          return plan.rows.map((row) => row['QUERY PLAN']).join('\n')
        }
        const deadline = Date.now() + 30_000
        let plan = await planOf()
        while (!plan.includes('contents_search_idx') && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 200))
          plan = await planOf()
        }
        expect(plan).toContain('contents_search_idx')
      } finally {
        client.release()
        await released
      }
    })
  }, 60_000)

  it('Inbox 제거까지 있는 기존 DB에 적용하면 처음 저장한 날이 그때의 저장일로 채워진다', async () => {
    await withScratchDatabase(async (pool) => {
      await migrate(drizzle(pool), { migrationsFolder: migrationsUpTo('0010_remove_inbox') })
      const user = await pool.query<{ id: string }>(
        `insert into users (email) values ('existing@example.com') returning id`,
      )
      await pool.query(
        `insert into contents (user_id, url, normalized_url, domain, source, resurfacing_included, saved_at)
         values ($1, 'https://example.com/old', 'https://example.com/old', 'example.com', 'web', true, '2026-10-01T09:00:00Z')`,
        [user.rows[0]!.id],
      )

      await migrate(drizzle(pool), { migrationsFolder })

      const old = await pool.query<{ saved_at: Date; first_saved_at: Date }>(
        `select saved_at, first_saved_at from contents`,
      )
      expect(old.rows).toEqual([
        {
          saved_at: new Date('2026-10-01T09:00:00Z'),
          first_saved_at: new Date('2026-10-01T09:00:00Z'),
        },
      ])

      // 새로 저장하는 콘텐츠는 두 날짜가 같은 시각으로 시작한다.
      const fresh = await pool.query<{ same: boolean }>(
        `insert into contents (user_id, url, normalized_url, domain, source, resurfacing_included)
         values ($1, 'https://example.com/new', 'https://example.com/new', 'example.com', 'web', true)
         returning saved_at = first_saved_at as same`,
        [user.rows[0]!.id],
      )
      expect(fresh.rows).toEqual([{ same: true }])
    })
  }, 60_000)

  it('설문 개편까지 있는 기존 DB에 적용하면 Inbox와 보관됨은 보관함이 되고 휴지통은 그대로다', async () => {
    await withScratchDatabase(async (pool) => {
      await migrate(drizzle(pool), {
        migrationsFolder: migrationsUpTo('0009_waitlist_survey_v2'),
      })
      const user = await pool.query<{ id: string }>(
        `insert into users (email) values ('existing@example.com') returning id`,
      )
      const insert = (path: string, rest: string) =>
        pool.query(
          `insert into contents (user_id, url, normalized_url, domain, source, resurfacing_included, title, archive_state, trashed_at, trashed_from)
           values ($1, $2, $2, 'example.com', 'web', true, $3, ${rest})`,
          [user.rows[0]!.id, `https://example.com/${path}`, path],
        )
      await insert('a-inbox', `'inbox', null, null`)
      await insert('b-archived', `'archived', null, null`)
      await insert('c-trashed-from-inbox', `'trashed', '2026-11-01T00:00:00Z', 'inbox'`)
      await insert('d-trashed-from-archived', `'trashed', '2026-11-02T00:00:00Z', 'archived'`)

      await migrate(drizzle(pool), { migrationsFolder })

      const contents = await pool.query<{
        title: string
        archive_state: string
        trashed_at: Date | null
      }>(`select title, archive_state, trashed_at from contents order by url`)
      expect(contents.rows).toEqual([
        { title: 'a-inbox', archive_state: 'saved', trashed_at: null },
        { title: 'b-archived', archive_state: 'saved', trashed_at: null },
        {
          title: 'c-trashed-from-inbox',
          archive_state: 'trashed',
          trashed_at: new Date('2026-11-01T00:00:00Z'),
        },
        {
          title: 'd-trashed-from-archived',
          archive_state: 'trashed',
          trashed_at: new Date('2026-11-02T00:00:00Z'),
        },
      ])

      const columns = await pool.query<{ column_name: string }>(
        `select column_name from information_schema.columns
         where table_schema = 'public' and table_name = 'contents'`,
      )
      expect(columns.rows.map((row) => row.column_name)).not.toContain('trashed_from')

      // 새로 저장하는 콘텐츠는 보관함에서 시작하고, 예전 값은 더 받지 않는다.
      const fresh = await pool.query<{ archive_state: string }>(
        `insert into contents (user_id, url, normalized_url, domain, source, resurfacing_included)
         values ($1, 'https://example.com/new', 'https://example.com/new', 'example.com', 'web', true)
         returning archive_state`,
        [user.rows[0]!.id],
      )
      expect(fresh.rows).toEqual([{ archive_state: 'saved' }])
      await expect(
        pool.query(`update contents set archive_state = 'inbox' where title = 'a-inbox'`),
      ).rejects.toMatchObject({ code: '23514' })
    })
  }, 60_000)

  it('대기 명단까지 있는 기존 DB에 적용하면 휴지통에 있던 콘텐츠에 삭제 시각이 채워진다', async () => {
    await withScratchDatabase(async (pool) => {
      await migrate(drizzle(pool), {
        migrationsFolder: migrationsUpTo('0005_waitlist_responses'),
      })
      const user = await pool.query<{ id: string }>(
        `insert into users (email) values ('existing@example.com') returning id`,
      )
      await pool.query(
        `insert into contents (user_id, url, normalized_url, domain, source, resurfacing_included, archive_state)
         values ($1, 'https://example.com/kept', 'https://example.com/kept', 'example.com', 'web', true, 'archived'),
                ($1, 'https://example.com/gone', 'https://example.com/gone', 'example.com', 'web', true, 'trashed')`,
        [user.rows[0]!.id],
      )

      await migrate(drizzle(pool), { migrationsFolder })

      const contents = await pool.query<{
        url: string
        archive_state: string
        has_trashed_at: boolean
      }>(
        `select url, archive_state, trashed_at is not null as has_trashed_at
         from contents order by url`,
      )
      expect(contents.rows).toEqual([
        {
          url: 'https://example.com/gone',
          archive_state: 'trashed',
          has_trashed_at: true,
        },
        {
          url: 'https://example.com/kept',
          archive_state: 'saved',
          has_trashed_at: false,
        },
      ])
    })
  }, 60_000)

  it('본문 테이블까지 있는 기존 DB에 적용하면 기존 사용자를 유지한 채 대기 명단 응답 테이블이 생긴다', async () => {
    await withScratchDatabase(async (pool) => {
      await migrate(drizzle(pool), { migrationsFolder: migrationsUpTo('0004_content_bodies') })
      expect(await tableNames(pool)).not.toContain('waitlist_responses')
      await pool.query(`insert into users (email) values ('existing@example.com')`)

      await migrate(drizzle(pool), { migrationsFolder })

      expect(await tableNames(pool)).toContain('waitlist_responses')
      const users = await pool.query<{ email: string }>('select email from users')
      expect(users.rows).toEqual([{ email: 'existing@example.com' }])
    })
  }, 60_000)

  it('인증까지 있는 기존 DB에 적용하면 기존 콘텐츠를 유지한 채 설명 컬럼과 본문 테이블이 생긴다', async () => {
    await withScratchDatabase(async (pool) => {
      await migrate(drizzle(pool), { migrationsFolder: migrationsUpTo('0003_auth') })
      expect(await tableNames(pool)).not.toContain('content_bodies')
      const user = await pool.query<{ id: string }>(
        `insert into users (email) values ('existing@example.com') returning id`,
      )
      await pool.query(
        `insert into contents (user_id, url, normalized_url, domain, source, resurfacing_included)
         values ($1, 'https://example.com/a', 'https://example.com/a', 'example.com', 'web', true)`,
        [user.rows[0]!.id],
      )

      await migrate(drizzle(pool), { migrationsFolder })

      expect(await tableNames(pool)).toContain('content_bodies')
      const contents = await pool.query<{ url: string; description: string | null }>(
        'select url, description from contents',
      )
      expect(contents.rows).toEqual([{ url: 'https://example.com/a', description: null }])
    })
  }, 60_000)

  it('임베딩 전의 기존 DB에 적용하면 이미 있던 콘텐츠는 임베딩 대기이고 새 콘텐츠는 pending이다', async () => {
    await withScratchDatabase(async (pool) => {
      await migrate(drizzle(pool), { migrationsFolder: migrationsUpTo('0023_inquiries') })
      const user = await pool.query<{ id: string }>(
        `insert into users (email) values ('existing@example.com') returning id`,
      )
      const insertContent = (url: string) =>
        pool.query<{ id: string }>(
          `insert into contents (user_id, url, normalized_url, domain, source, resurfacing_included)
           values ($1, $2, $2, 'example.com', 'web', true) returning id`,
          [user.rows[0]!.id, url],
        )
      const before = await insertContent('https://example.com/before')

      await migrate(drizzle(pool), { migrationsFolder })

      const after = await insertContent('https://example.com/after')
      const statuses = await pool.query<{ id: string; embedding_status: string }>(
        'select id, embedding_status from contents',
      )
      expect(
        Object.fromEntries(statuses.rows.map((row) => [row.id, row.embedding_status])),
      ).toEqual({ [before.rows[0]!.id]: 'waiting', [after.rows[0]!.id]: 'pending' })

      // 벡터는 정해 둔 차원만 받고, 콘텐츠가 지워지면 청크도 지워진다.
      const vectorOf = (dimensions: number) =>
        `[${new Array<number>(dimensions).fill(0.1).join(',')}]`
      const insertChunk = (dimensions: number) =>
        pool.query(
          `insert into content_chunks (content_id, user_id, chunk_index, source, text, start_offset, end_offset, embedding, model)
           values ($1, $2, 0, 'body', '글', 0, 1, $3, 'fake')`,
          [after.rows[0]!.id, user.rows[0]!.id, vectorOf(dimensions)],
        )
      await expect(insertChunk(768)).rejects.toThrow(/expected 1024 dimensions/)
      await insertChunk(1024)
      const indexes = await pool.query<{ indexdef: string }>(
        `select indexdef from pg_indexes where indexname = 'content_chunks_embedding_idx'`,
      )
      expect(indexes.rows[0]!.indexdef).toMatch(/hnsw.*vector_cosine_ops/)

      await pool.query('delete from contents where id = $1', [after.rows[0]!.id])
      const chunks = await pool.query('select 1 from content_chunks')
      expect(chunks.rowCount).toBe(0)
    })
  }, 60_000)

  it('contents까지 있는 기존 DB에 적용하면 기존 행을 유지한 채 인증 테이블이 생긴다', async () => {
    await withScratchDatabase(async (pool) => {
      await migrate(drizzle(pool), { migrationsFolder: migrationsUpTo('0002_contents') })
      expect(await tableNames(pool)).not.toContain('auth_identities')
      await pool.query(`insert into users (email) values ('existing@example.com')`)

      await migrate(drizzle(pool), { migrationsFolder })

      expect(await tableNames(pool)).toEqual(
        expect.arrayContaining(['auth_identities', 'refresh_tokens']),
      )
      const users = await pool.query<{ email: string }>('select email from users')
      expect(users.rows).toEqual([{ email: 'existing@example.com' }])
    })
  }, 60_000)

  it('users만 있는 기존 DB에 적용하면 기존 사용자를 유지한 채 contents가 생긴다', async () => {
    await withScratchDatabase(async (pool) => {
      await migrate(drizzle(pool), { migrationsFolder: migrationsUpTo(BASELINE_TAG) })
      expect(await tableNames(pool)).not.toContain('contents')
      await pool.query(`insert into users (email) values ('existing@example.com')`)

      await migrate(drizzle(pool), { migrationsFolder })

      expect(await tableNames(pool)).toContain('contents')
      const users = await pool.query<{ email: string }>('select email from users')
      expect(users.rows).toEqual([{ email: 'existing@example.com' }])
    })
  }, 60_000)
})
