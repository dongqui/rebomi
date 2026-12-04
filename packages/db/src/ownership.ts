import { is } from 'drizzle-orm'
import { PgTable, getTableConfig } from 'drizzle-orm/pg-core'
import * as schema from './schema.js'

/** 계정에 딸린 테이블이 위쪽(계정 방향)을 가리키는 참조 하나. */
export type OwnershipReference = {
  /** 이 테이블의 컬럼 (DB 이름). */
  column: string
  /** 가리키는 테이블: `users` 이거나 계정에 딸린 다른 테이블. */
  parent: string
  parentColumn: string
  /** 가리키던 행이 지워질 때의 동작 (`cascade`, `set null`, …). 정하지 않았으면 `no action`. */
  onDelete: string
}

export type UserOwnedTable = { name: string; references: OwnershipReference[] }

/**
 * 계정에 딸린 테이블 전부 — `users` 를 직접 가리키거나, 그런 테이블을 가리키는 테이블이다
 * (`content_bodies` → `contents` → `users`). 스키마의 참조 제약에서 뽑으므로 테이블을 새로
 * 만들면 저절로 들어온다.
 *
 * 계정 삭제(`POST /me/delete`)는 `users` 행 하나를 지우고 나머지를 참조 제약에 맡긴다
 * (architecture.md §8). 이 목록은 그 약속을 테스트가 테이블마다 확인하는 데 쓴다.
 */
export function userOwnedTables(): UserOwnedTable[] {
  const exported: unknown[] = Object.values(schema)
  const tables = exported
    .filter((value): value is PgTable => is(value, PgTable))
    .map((table) => getTableConfig(table))
    .map((config) => ({
      name: config.name,
      references: config.foreignKeys.map((key): OwnershipReference => {
        const reference = key.reference()
        return {
          column: reference.columns[0]!.name,
          parent: getTableConfig(reference.foreignTable).name,
          parentColumn: reference.foreignColumns[0]!.name,
          onDelete: key.onDelete ?? 'no action',
        }
      }),
    }))

  const owned = new Set<string>()
  const reaches = new Set(['users'])
  for (let grew = true; grew;) {
    grew = false
    for (const table of tables) {
      if (reaches.has(table.name)) continue
      if (table.references.some((reference) => reaches.has(reference.parent))) {
        reaches.add(table.name)
        owned.add(table.name)
        grew = true
      }
    }
  }

  return tables
    .filter((table) => owned.has(table.name))
    .map((table) => ({
      name: table.name,
      references: table.references.filter((reference) => reaches.has(reference.parent)),
    }))
}
