import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Client } from 'pg'

/*
 * 운영 DB에 마이그레이션을 적용한다 (docs/workflow/deploy.md "마이그레이션").
 *
 * 로컬·CI의 `pnpm db:migrate`(drizzle-kit)와 같은 폴더, 같은 기록 테이블
 * (`drizzle.__drizzle_migrations`)을 쓴다. 따로 두는 이유는 셋이다.
 *
 * - 운영 이미지에는 devDependencies(drizzle-kit)가 없다.
 * - 기록이 없는데 테이블이 이미 있는 DB에서는 시작하지 않는다. 운영 DB에는 손으로 만든
 *   `waitlist_responses` 하나가 있었고(architecture.md §1), 거기에 처음부터 적용하면
 *   0005에서 "이미 있다"로 실패한다.
 * - 끝난 뒤 `public` 의 모든 테이블에 RLS를 켠다. 아래 `enableRowLevelSecurity`.
 *
 * 다시 돌려도 안전하다 — 적용할 것이 없으면 아무것도 바꾸지 않는다.
 */

const WAITLIST = 'waitlist_responses'
/** 손으로 만든 테이블을 옮겨 두는 이름. 옮긴 뒤 운영자가 확인하고 지운다. */
export const HANDMADE_WAITLIST = 'waitlist_responses_handmade'

const defaultMigrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url))

export type DeployMigrateOptions = {
  /**
   * 기록 없이 손으로 만든 `waitlist_responses` 만 있는 DB를 받아들인다: 그 테이블을
   * `waitlist_responses_handmade` 로 옮기고, 전체를 적용한 뒤, 행을 새 테이블로 복사한다.
   * 옮긴 테이블은 지우지 않는다.
   */
  adoptHandmadeWaitlist?: boolean
  migrationsFolder?: string
  log?: (message: string) => void
}

/** 적용을 시작하지 않고 멈췄다. 메시지가 운영자가 할 일을 말한다. */
export class DeployMigrateRefused extends Error {
  override name = 'DeployMigrateRefused'
}

async function publicTables(client: Client): Promise<string[]> {
  const result = await client.query<{ table_name: string }>(
    `select table_name from information_schema.tables
     where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`,
  )
  return result.rows.map((row) => row.table_name)
}

async function hasMigrationRecord(client: Client): Promise<boolean> {
  const table = await client.query<{ found: boolean }>(
    `select to_regclass('drizzle.__drizzle_migrations') is not null as found`,
  )
  if (!table.rows[0]!.found) return false
  const rows = await client.query(`select 1 from drizzle.__drizzle_migrations limit 1`)
  return rows.rows.length > 0
}

/** 식별자를 SQL에 그대로 넣을 수 있게 감싼다. */
const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`

async function inTransaction<T>(client: Client, run: () => Promise<T>): Promise<T> {
  await client.query('begin')
  try {
    const result = await run()
    await client.query('commit')
    return result
  } catch (error) {
    await client.query('rollback').catch(() => undefined)
    throw error
  }
}

/**
 * 테이블과 그 인덱스의 이름을 함께 바꾼다. 인덱스 이름은 스키마 안에서 유일해서, 테이블만
 * 옮기면 새 테이블의 `waitlist_responses_pkey` 가 옛 것과 부딪힌다. check 제약의 이름은
 * 테이블마다 따로라 그대로 둔다.
 */
async function renameTableWithIndexes(client: Client, from: string, to: string): Promise<void> {
  await inTransaction(client, async () => {
    const indexes = await client.query<{ name: string; constraint_name: string | null }>(
      `select i.relname as name, c.conname as constraint_name
       from pg_index x
       join pg_class i on i.oid = x.indexrelid
       join pg_class t on t.oid = x.indrelid
       join pg_namespace n on n.oid = t.relnamespace
       left join pg_constraint c on c.conindid = x.indexrelid and c.conrelid = t.oid
       where n.nspname = 'public' and t.relname = $1`,
      [from],
    )
    await client.query(`alter table public.${quoted(from)} rename to ${quoted(to)}`)
    for (const index of indexes.rows) {
      if (!index.name.startsWith(from)) continue
      const renamed = to + index.name.slice(from.length)
      // 제약이 만든 인덱스는 제약의 이름을 바꾸면 함께 바뀐다.
      await client.query(
        index.constraint_name
          ? `alter table public.${quoted(to)} rename constraint ${quoted(index.constraint_name)} to ${quoted(renamed)}`
          : `alter index public.${quoted(index.name)} rename to ${quoted(renamed)}`,
      )
    }
  })
}

async function columnsOf(client: Client, table: string): Promise<string[]> {
  const result = await client.query<{ column_name: string }>(
    `select column_name from information_schema.columns
     where table_schema = 'public' and table_name = $1 order by ordinal_position`,
    [table],
  )
  return result.rows.map((row) => row.column_name)
}

/**
 * 옮겨 둔 테이블의 행을 새 테이블로 복사한다. 두 테이블에 함께 있는 컬럼만 옮기고, 이미 있는
 * ID는 건드리지 않는다(옮기는 사이에 들어온 응답이 더 새것이다). 새 테이블의 제약에 맞지 않는
 * 행이 하나라도 있으면 전부 되돌리고 실패한다 — 옮겨 둔 테이블은 그대로다.
 */
async function copyHandmadeWaitlist(client: Client, log: (message: string) => void): Promise<void> {
  const from = await columnsOf(client, HANDMADE_WAITLIST)
  const to = new Set(await columnsOf(client, WAITLIST))
  const shared = from.filter((column) => to.has(column))
  const left = from.filter((column) => !to.has(column))
  if (!shared.includes('id')) {
    throw new DeployMigrateRefused(`${HANDMADE_WAITLIST} 에 id 컬럼이 없어 행을 옮길 수 없습니다`)
  }
  if (left.length > 0) {
    log(`새 테이블에 없어 옮기지 않는 컬럼: ${left.join(', ')} (${HANDMADE_WAITLIST} 에 남는다)`)
  }

  const list = shared.map(quoted).join(', ')
  await inTransaction(client, async () => {
    const copied = await client.query(
      `insert into public.${quoted(WAITLIST)} (${list})
       select ${list} from public.${quoted(HANDMADE_WAITLIST)}
       on conflict (id) do nothing`,
    )
    const missing = await client.query<{ count: string }>(
      `select count(*) from public.${quoted(HANDMADE_WAITLIST)} h
       where not exists (select 1 from public.${quoted(WAITLIST)} w where w.id = h.id)`,
    )
    if (missing.rows[0]!.count !== '0') {
      throw new Error(`옮겨지지 않은 응답이 ${missing.rows[0]!.count}건 있습니다`)
    }
    const total = await client.query<{ count: string }>(
      `select count(*) from public.${quoted(HANDMADE_WAITLIST)}`,
    )
    log(
      `설문 응답 ${total.rows[0]!.count}건 중 ${copied.rowCount ?? 0}건을 새 테이블로 옮겼다(나머지는 이미 있었다). ` +
        `확인한 뒤 ${HANDMADE_WAITLIST} 를 지운다.`,
    )
  })
}

/**
 * `public` 의 모든 테이블에 RLS를 켠다(정책은 두지 않는다).
 *
 * Supabase는 `public` 의 테이블을 Data API(PostgREST)로 내보내고, RLS가 꺼진 테이블은 공개
 * 키만으로 읽고 쓸 수 있다. 우리 서버는 테이블의 소유자로 직접 연결하므로 RLS의 영향을 받지
 * 않는다(소유자는 `force` 를 걸지 않는 한 RLS를 지나친다). 마이그레이션이 새 테이블을 만들
 * 때마다 빠뜨리지 않도록 매번 확인한다.
 */
async function enableRowLevelSecurity(
  client: Client,
  log: (message: string) => void,
): Promise<void> {
  const open = await client.query<{ name: string }>(
    `select c.relname as name from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity
     order by c.relname`,
  )
  for (const table of open.rows) {
    await client.query(`alter table public.${quoted(table.name)} enable row level security`)
  }
  if (open.rows.length > 0) {
    log(`RLS를 켠 테이블: ${open.rows.map((row) => row.name).join(', ')}`)
  }
}

export async function migrateForDeploy(
  connectionString: string,
  options: DeployMigrateOptions = {},
): Promise<void> {
  const log = options.log ?? (() => undefined)
  const migrationsFolder = options.migrationsFolder ?? defaultMigrationsFolder
  const adopt = options.adoptHandmadeWaitlist ?? false

  const client = new Client({ connectionString })
  await client.connect()
  try {
    let renamedNow = false
    if (!(await hasMigrationRecord(client))) {
      const tables = await publicTables(client)
      const onlyHandmade = tables.length === 1 && tables[0] === WAITLIST
      // 앞선 실행이 옮기기만 하고 죽은 경우. 이어서 한다.
      const alreadyRenamed = tables.length === 1 && tables[0] === HANDMADE_WAITLIST

      if (tables.length > 0 && !(adopt && (onlyHandmade || alreadyRenamed))) {
        throw new DeployMigrateRefused(
          `마이그레이션 기록이 없는데 public 에 테이블이 있습니다: ${tables.join(', ')}. ` +
            (onlyHandmade || alreadyRenamed
              ? '손으로 만든 설문 테이블이면 --adopt-handmade-waitlist 를 붙여 다시 실행하세요. '
              : '') +
            '아무것도 바꾸지 않았습니다. docs/workflow/deploy.md "마이그레이션"을 보세요.',
        )
      }
      if (onlyHandmade) {
        await renameTableWithIndexes(client, WAITLIST, HANDMADE_WAITLIST)
        renamedNow = true
        log(`${WAITLIST} 를 ${HANDMADE_WAITLIST} 로 옮겼다`)
      }
    }

    try {
      // 적용할 것 전체가 한 트랜잭션이다. 하나라도 실패하면 전부 되돌려진다.
      await migrate(drizzle(client), { migrationsFolder })
    } catch (error) {
      if (renamedNow) {
        await renameTableWithIndexes(client, HANDMADE_WAITLIST, WAITLIST)
        log(`적용에 실패해 ${HANDMADE_WAITLIST} 를 ${WAITLIST} 로 되돌렸다`)
      }
      throw error
    }
    log('마이그레이션을 적용했다(적용할 것이 없었으면 그대로다)')

    await enableRowLevelSecurity(client, log)

    if (adopt && (await publicTables(client)).includes(HANDMADE_WAITLIST)) {
      await copyHandmadeWaitlist(client, log)
    }
  } finally {
    await client.end()
  }
}
