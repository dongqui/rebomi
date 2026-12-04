import { DeployMigrateRefused, migrateForDeploy } from './deploy-migrate.js'

/*
 * 운영 DB 마이그레이션의 입구: `node packages/db/dist/migrate-cli.js [--adopt-handmade-waitlist]`.
 *
 * `DATABASE_URL` 은 환경변수로만 받는다. 루트 `.env` 를 읽지 않는다 — 운영에 적용하려다 로컬
 * DB에, 또는 그 반대로 적용하는 일을 막는다. 연결 문자열은 어디에도 찍지 않는다.
 */

const ADOPT_FLAG = '--adopt-handmade-waitlist'

const args = process.argv.slice(2)
const unknown = args.filter((arg) => arg !== ADOPT_FLAG)
const connectionString = process.env.DATABASE_URL

if (unknown.length > 0) {
  console.error(`알 수 없는 인자: ${unknown.join(' ')}. 쓸 수 있는 것은 ${ADOPT_FLAG} 뿐입니다.`)
  process.exit(1)
}
if (!connectionString) {
  console.error('DATABASE_URL 환경변수가 없습니다.')
  process.exit(1)
}

try {
  await migrateForDeploy(connectionString, {
    adoptHandmadeWaitlist: args.includes(ADOPT_FLAG),
    log: (message) => console.log(`migrate: ${message}`),
  })
} catch (error) {
  // pg의 오류에는 연결 문자열이 들어 있지 않다. 그래도 메시지만 찍는다.
  const message = error instanceof Error ? error.message : String(error)
  console.error(
    error instanceof DeployMigrateRefused ? `migrate: ${message}` : `migrate: 실패 — ${message}`,
  )
  process.exit(1)
}
