import { DOMAIN_FETCH_INTERVAL_MS } from '@rebomi/core'
import { createDb } from '@rebomi/db'
import { throttleByDomain } from './domain-throttle.js'
import { loadEnv } from './env.js'
import { fetchPage } from './fetch-page.js'
import { startWorker } from './index.js'
import { createContentProcessHandler } from './jobs/content-process.js'
import { createResurfacingRoundsHandler } from './jobs/resurfacing-rounds.js'

const env = loadEnv()
const db = createDb(env.DATABASE_URL)
const log = (message: string, context?: unknown) => console.log(message, context ?? '')

const worker = await startWorker({
  connectionString: env.DATABASE_URL,
  log,
  contentProcess: {
    handler: createContentProcessHandler({
      db,
      // 주소 차단을 푸는 옵션은 넘기지 않는다 — 내부망으로는 나가지 않는다.
      // 같은 도메인으로는 간격을 두고 요청한다 (대량 가져오기 — import.md IMP-6).
      fetchPage: throttleByDomain((url) => fetchPage(url), {
        minIntervalMs: DOMAIN_FETCH_INTERVAL_MS,
      }),
      log,
    }),
  },
  resurfacingRounds: { handler: createResurfacingRoundsHandler({ db, log }) },
})

async function shutdown(signal: string): Promise<void> {
  console.log(`worker: shutting down (${signal})`)
  await worker.stop()
  await db.close()
  process.exit(0)
}

process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))
