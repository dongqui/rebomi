import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Pool } from 'pg'
import { DeployMigrateRefused, HANDMADE_WAITLIST, migrateForDeploy } from './deploy-migrate.js'

/**
 * 운영 DB 마이그레이션(`migrateForDeploy`)을 일회용 데이터베이스로 확인한다. 운영 DB의 처음
 * 상태 — 기록 없이 손으로 만든 `waitlist_responses` 하나 — 를 그대로 만들어 놓고 돌린다.
 */
const connectionString = process.env.DATABASE_URL
const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url))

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

async function withScratchDatabase<T>(run: (url: string, pool: Pool) => Promise<T>): Promise<T> {
  const name = `rebomi_deploy_test_${crypto.randomUUID().replaceAll('-', '')}`
  await admin.query(`create database "${name}"`)
  scratchDatabases.push(name)

  const url = new URL(connectionString!)
  url.pathname = `/${name}`
  const pool = new Pool({ connectionString: url.toString() })
  try {
    return await run(url.toString(), pool)
  } finally {
    await pool.end()
  }
}

/** 손으로 만든 테이블. 지금의 스키마와 같은 모양이고 RLS가 켜져 있다 (architecture.md §1). */
const HANDMADE_SQL = `
  create table waitlist_responses (
    id uuid primary key,
    locale text not null check (locale in ('ko', 'en')),
    headline text not null,
    hero text not null,
    occupation text,
    occupation_other text,
    save_intent text,
    save_intent_other text,
    frustration text,
    frustration_other text,
    wanted_help text,
    wanted_help_other text,
    email text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  alter table waitlist_responses enable row level security;
`
const FIRST_ID = '11111111-1111-4111-8111-111111111111'
const SECOND_ID = '22222222-2222-4222-8222-222222222222'

async function seedHandmade(pool: Pool): Promise<void> {
  await pool.query(HANDMADE_SQL)
  await pool.query(
    `insert into waitlist_responses (id, locale, headline, hero, occupation, email, created_at)
     values ($1, 'en', 'forgot', 'phone', 'employed', 'first@example.com', '2026-11-20T00:00:00Z'),
            ($2, 'ko', 'find', 'card', null, null, '2026-11-21T00:00:00Z')`,
    [FIRST_ID, SECOND_ID],
  )
}

async function tableNames(pool: Pool): Promise<string[]> {
  const result = await pool.query<{ table_name: string }>(
    `select table_name from information_schema.tables
     where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`,
  )
  return result.rows.map((row) => row.table_name)
}

async function appliedCount(pool: Pool): Promise<number> {
  const result = await pool.query<{ count: string }>(
    `select count(*) from drizzle.__drizzle_migrations`,
  )
  return Number(result.rows[0]!.count)
}

async function tablesWithoutRls(pool: Pool): Promise<string[]> {
  const result = await pool.query<{ relname: string }>(
    `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity`,
  )
  return result.rows.map((row) => row.relname)
}

/** `tag` 의 SQL을 깨뜨린 마이그레이션 폴더 사본. */
function migrationsBrokenAt(tag: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'rebomi-deploy-migrations-'))
  scratchFolders.push(folder)
  cpSync(migrationsFolder, folder, { recursive: true })
  writeFileSync(join(folder, `${tag}.sql`), 'select this_is_not_valid_sql from nowhere;')
  return folder
}

describe('운영 DB 마이그레이션', () => {
  it('빈 DB에 전체를 적용하고, 다시 돌려도 아무것도 바뀌지 않는다', async () => {
    await withScratchDatabase(async (url, pool) => {
      await migrateForDeploy(url)
      const tables = await tableNames(pool)
      const applied = await appliedCount(pool)
      expect(tables).toEqual(expect.arrayContaining(['users', 'contents', 'waitlist_responses']))
      expect(await tablesWithoutRls(pool)).toEqual([])

      await migrateForDeploy(url)
      expect(await tableNames(pool)).toEqual(tables)
      expect(await appliedCount(pool)).toBe(applied)
    })
  }, 60_000)

  it('RLS를 켠 뒤에도 테이블의 소유자는 읽고 쓴다', async () => {
    await withScratchDatabase(async (url, pool) => {
      // 운영의 연결 역할처럼 슈퍼유저가 아닌 소유자로 확인한다.
      const role = `rebomi_owner_${crypto.randomUUID().replaceAll('-', '')}`
      await pool.query(`create role "${role}" login password 'owner' createdb`)
      try {
        // 슈퍼유저가 아닌 역할(Supabase의 `postgres`)은 자기가 만든 역할이라도 그 역할의
        // 구성원이어야 소유자를 넘길 수 있다. 슈퍼유저에게는 아무 일도 아니다.
        await pool.query(`grant "${role}" to current_user`)
        const database = new URL(url).pathname.slice(1)
        await pool.query(`alter database "${database}" owner to "${role}"`)
        await pool.query(`grant all on schema public to "${role}"`)
        await pool.query(`create extension pgroonga`)
        await pool.query(`create extension vector`)
        const ownerUrl = new URL(url)
        ownerUrl.username = role
        ownerUrl.password = 'owner'

        await migrateForDeploy(ownerUrl.toString())

        const owner = new Pool({ connectionString: ownerUrl.toString() })
        try {
          await owner.query(`insert into users (email) values ('owner@example.com')`)
          const rows = await owner.query(`select email from users`)
          expect(rows.rows).toEqual([{ email: 'owner@example.com' }])
        } finally {
          await owner.end()
        }
      } finally {
        await pool.query(`drop owned by "${role}" cascade`).catch(() => undefined)
        await admin.query(
          `alter database "${new URL(url).pathname.slice(1)}" owner to current_user`,
        )
        await pool.query(`drop role if exists "${role}"`).catch(() => undefined)
      }
    })
  }, 60_000)

  it('기록 없이 손으로 만든 설문 테이블이 있으면 아무것도 바꾸지 않고 멈춘다', async () => {
    await withScratchDatabase(async (url, pool) => {
      await seedHandmade(pool)

      await expect(migrateForDeploy(url)).rejects.toBeInstanceOf(DeployMigrateRefused)

      expect(await tableNames(pool)).toEqual(['waitlist_responses'])
      const rows = await pool.query(`select id from waitlist_responses`)
      expect(rows.rows).toHaveLength(2)
    })
  }, 60_000)

  it('받아들이기로 하면 전체를 적용하고 응답을 새 테이블로 옮긴다', async () => {
    await withScratchDatabase(async (url, pool) => {
      await seedHandmade(pool)
      const messages: string[] = []

      await migrateForDeploy(url, {
        adoptHandmadeWaitlist: true,
        log: (message) => messages.push(message),
      })

      expect(await tableNames(pool)).toEqual(
        expect.arrayContaining(['users', 'contents', 'waitlist_responses', HANDMADE_WAITLIST]),
      )
      const moved = await pool.query(
        `select id, locale, headline, hero, occupation, email, created_at
         from waitlist_responses order by created_at`,
      )
      expect(moved.rows).toEqual([
        {
          id: FIRST_ID,
          locale: 'en',
          headline: 'forgot',
          hero: 'phone',
          occupation: 'employed',
          email: 'first@example.com',
          created_at: new Date('2026-11-20T00:00:00Z'),
        },
        {
          id: SECOND_ID,
          locale: 'ko',
          headline: 'find',
          hero: 'card',
          occupation: null,
          email: null,
          created_at: new Date('2026-11-21T00:00:00Z'),
        },
      ])
      // 새 테이블은 마이그레이션이 만든 것이다 — 지금 스키마의 제약이 걸려 있다.
      await expect(
        pool.query(
          `insert into waitlist_responses (id, locale, headline, hero) values (gen_random_uuid(), 'en', 'forgot', 'nope')`,
        ),
      ).rejects.toThrow(/waitlist_responses_hero_check/)
      // 옮겨 둔 테이블은 그대로 남는다.
      const kept = await pool.query(`select id from ${HANDMADE_WAITLIST}`)
      expect(kept.rows).toHaveLength(2)
      expect(await tablesWithoutRls(pool)).toEqual([])
      // 응답의 내용(이메일)은 기록에 찍지 않는다.
      expect(messages.join('\n')).not.toContain('first@example.com')

      // 다시 돌려도(받아들이기를 붙이든 아니든) 행이 늘지 않는다.
      const applied = await appliedCount(pool)
      await migrateForDeploy(url)
      await migrateForDeploy(url, { adoptHandmadeWaitlist: true })
      expect(await appliedCount(pool)).toBe(applied)
      const again = await pool.query(`select id from waitlist_responses`)
      expect(again.rows).toHaveLength(2)
    })
  }, 60_000)

  it('옮긴 뒤 적용이 실패하면 설문 테이블을 제자리에 돌려놓는다', async () => {
    await withScratchDatabase(async (url, pool) => {
      await seedHandmade(pool)

      await expect(
        migrateForDeploy(url, {
          adoptHandmadeWaitlist: true,
          migrationsFolder: migrationsBrokenAt('0010_remove_inbox'),
        }),
      ).rejects.toThrow()

      // 적용은 한 트랜잭션이라 앞선 마이그레이션이 만든 테이블도 남지 않는다.
      expect(await tableNames(pool)).toEqual(['waitlist_responses'])
      const rows = await pool.query(`select id from waitlist_responses`)
      expect(rows.rows).toHaveLength(2)

      // 고친 뒤 다시 돌리면 끝까지 간다.
      await migrateForDeploy(url, { adoptHandmadeWaitlist: true })
      const moved = await pool.query(`select id from waitlist_responses`)
      expect(moved.rows).toHaveLength(2)
    })
  }, 60_000)

  it('새 제약에 맞지 않는 응답이 있으면 옮기지 않고 실패하며, 고친 뒤 다시 돌리면 옮긴다', async () => {
    await withScratchDatabase(async (url, pool) => {
      await seedHandmade(pool)
      await pool.query(`update waitlist_responses set hero = 'unknown' where id = $1`, [SECOND_ID])

      await expect(migrateForDeploy(url, { adoptHandmadeWaitlist: true })).rejects.toThrow(
        /waitlist_responses_hero_check/,
      )
      const none = await pool.query(`select id from waitlist_responses`)
      expect(none.rows).toHaveLength(0)
      const kept = await pool.query(`select id from ${HANDMADE_WAITLIST}`)
      expect(kept.rows).toHaveLength(2)

      await pool.query(`update ${HANDMADE_WAITLIST} set hero = 'phone' where id = $1`, [SECOND_ID])
      await migrateForDeploy(url, { adoptHandmadeWaitlist: true })
      const moved = await pool.query(`select id from waitlist_responses`)
      expect(moved.rows).toHaveLength(2)
    })
  }, 60_000)

  it('기록 없이 다른 테이블이 있으면 받아들이기를 붙여도 멈춘다', async () => {
    await withScratchDatabase(async (url, pool) => {
      await seedHandmade(pool)
      await pool.query(`create table something_else (id int)`)

      await expect(migrateForDeploy(url, { adoptHandmadeWaitlist: true })).rejects.toBeInstanceOf(
        DeployMigrateRefused,
      )
      expect(await tableNames(pool)).toEqual(['something_else', 'waitlist_responses'])
    })
  }, 60_000)
})
