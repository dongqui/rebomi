export * as schema from './schema.js'
export { createDb, ping, type Db, type DbTransaction } from './client.js'
export { userOwnedTables, type OwnershipReference, type UserOwnedTable } from './ownership.js'
/*
 * 질의 조립 함수. apps/api 와 apps/worker 는 drizzle-orm 을 직접 의존하지 않고 여기서
 * 가져온다 — 패키지마다 따로 설치되면 같은 버전이어도 타입이 서로 다른 것으로 취급된다.
 */
export {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
