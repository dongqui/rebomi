import { createRevenueCatProvider } from '@rebomi/billing'
import { DOMAIN_FETCH_INTERVAL_MS } from '@rebomi/core'
import { createDb } from '@rebomi/db'
import { embedderFromEnv } from '@rebomi/embedding'
import { createResendSender } from '@rebomi/mail'
import { createGeminiBatchClient } from './batch/gemini-batch.js'
import { throttleByDomain } from './domain-throttle.js'
import { loadEnv } from './env.js'
import { fetchPage } from './fetch-page.js'
import { startWorker } from './index.js'
import { createAiBacklogHandler } from './jobs/ai-backlog.js'
import { createAiBatchHandler } from './jobs/ai-batch.js'
import { createBillingReconcileHandler } from './jobs/billing-reconcile.js'
import { createContentEmbedHandler } from './jobs/content-embed.js'
import { createContentProcessHandler } from './jobs/content-process.js'
import { createContentSummarizeHandler } from './jobs/content-summarize.js'
import { createInquiryRetentionHandler } from './jobs/inquiry-retention.js'
import { createLinkCheckHandler } from './jobs/link-check.js'
import { createExpoPushSender } from './push/expo.js'
import { DEFAULT_GEMINI_MODEL, createGeminiSummarizer } from './summarizer/gemini.js'
import { createResurfacingRoundsHandler } from './jobs/resurfacing-rounds.js'

const env = loadEnv()
const db = createDb(env.DATABASE_URL)
const log = (message: string, context?: unknown) => console.log(message, context ?? '')

const geminiApiKey = env.GEMINI_API_KEY?.trim()
if (!geminiApiKey) {
  log('worker: GEMINI_API_KEY가 없어 요약을 만들지 않는다. 요약 잡은 큐에 쌓인다.')
}

const embedding = embedderFromEnv(env)
if (embedding.embedder) {
  log('worker: 임베딩 제공자', { provider: embedding.provider, model: embedding.embedder.model })
} else {
  log(`worker: ${embedding.reason} — 임베딩을 만들지 않는다. 임베딩 잡은 큐에 쌓인다.`)
}

// 가져온 콘텐츠의 배치 (billing.md BILL-6). 배치는 Gemini의 것이라 키가 있어야 한다. 설정이
// 꺼져 있어도 키가 있으면 잡은 돈다 — 기다리던 항목을 바로 처리로 넘기고 보낸 배치를 마저 받는다.
const summaryModel = env.SUMMARY_MODEL?.trim() || DEFAULT_GEMINI_MODEL
const batchClient = geminiApiKey ? createGeminiBatchClient({ apiKey: geminiApiKey }) : null
const batchImports = env.AI_BATCH_IMPORTS && batchClient !== null
// 임베딩은 제공자가 Gemini일 때만 배치로 보낸다.
const batchEmbedding =
  embedding.embedder && embedding.provider === 'gemini'
    ? { model: embedding.embedder.model, dimensions: embedding.embedder.dimensions }
    : null
if (env.AI_BATCH_IMPORTS && !batchClient) {
  log('worker: AI_BATCH_IMPORTS가 켜져 있지만 GEMINI_API_KEY가 없어 배치로 보내지 않는다.')
} else if (batchImports) {
  log('worker: 가져온 콘텐츠를 배치로 보낸다', {
    summary: true,
    embedding: batchEmbedding !== null,
  })
}

// 재노출 메일은 다섯 값이 모두 있어야 보낸다. 하나라도 없으면 회차만 만든다.
const resurfacingEmail =
  env.RESEND_API_KEY &&
  env.MAIL_FROM &&
  env.MAIL_UNSUBSCRIBE_SECRET &&
  env.WEB_BASE_URL &&
  env.API_BASE_URL
    ? {
        sender: createResendSender({ apiKey: env.RESEND_API_KEY, from: env.MAIL_FROM }),
        webBaseUrl: env.WEB_BASE_URL,
        apiBaseUrl: env.API_BASE_URL,
        unsubscribeSecret: env.MAIL_UNSUBSCRIBE_SECRET,
      }
    : null
if (!resurfacingEmail) {
  log(
    'worker: RESEND_API_KEY·MAIL_FROM·MAIL_UNSUBSCRIBE_SECRET·WEB_BASE_URL·API_BASE_URL 중 빈 것이 있어 재노출 메일을 보내지 않는다. 회차는 만든다.',
  )
}

// 결제 서비스의 키가 없으면 끝난 구독을 다시 확인하지 않는다 — 결제가 꺼진 환경이다.
const billingProvider = env.REVENUECAT_SECRET_API_KEY
  ? createRevenueCatProvider({
      apiKey: env.REVENUECAT_SECRET_API_KEY,
      entitlementId: env.REVENUECAT_ENTITLEMENT_ID,
      allowSandbox: env.BILLING_ALLOW_SANDBOX,
    })
  : null
if (env.ENFORCE_READ_ONLY) {
  log('worker: ENFORCE_READ_ONLY가 켜져 있어 읽기 전용 계정에는 재노출을 하지 않는다.')
}
if (!billingProvider) {
  log('worker: REVENUECAT_SECRET_API_KEY가 없어 끝난 구독을 다시 확인하지 않는다.')
}

// 주소 차단을 푸는 옵션은 넘기지 않는다 — 내부망으로는 나가지 않는다.
// 같은 도메인으로는 간격을 두고 요청한다 (대량 가져오기 — import.md IMP-6).
const fetchPublicPage = throttleByDomain((url: string) => fetchPage(url), {
  minIntervalMs: DOMAIN_FETCH_INTERVAL_MS,
})

const worker = await startWorker({
  connectionString: env.DATABASE_URL,
  log,
  contentProcess: {
    handler: createContentProcessHandler({
      db,
      fetchPage: fetchPublicPage,
      enqueueSummary: async (contentId) => {
        await worker.sendContentSummarize({ contentId })
      },
      enqueueEmbedding: async (contentId) => {
        await worker.sendContentEmbed({ contentId })
      },
      log,
    }),
  },
  contentEmbed: {
    handler: embedding.embedder
      ? createContentEmbedHandler({
          db,
          embedder: embedding.embedder,
          batchImports: batchImports && batchEmbedding !== null,
          log,
        })
      : undefined,
  },
  contentSummarize: {
    handler: geminiApiKey
      ? createContentSummarizeHandler({
          db,
          summarizer: createGeminiSummarizer({ apiKey: geminiApiKey, model: summaryModel }),
          batchImports,
          log,
        })
      : undefined,
  },
  aiBacklog: {
    handler: createAiBacklogHandler({
      db,
      enqueueSummary: async (contentId) => {
        await worker.sendContentSummarize({ contentId })
      },
      enqueueEmbedding: async (contentId) => {
        await worker.sendContentEmbed({ contentId })
      },
      log,
    }),
  },
  ...(batchClient
    ? {
        aiBatch: {
          handler: createAiBatchHandler({
            db,
            client: batchClient,
            enabled: batchImports,
            summaryModel,
            embedding: batchEmbedding,
            // 배치에서 두 번 실패했거나 배치가 꺼진 항목이다. 배치로 돌아가지 않게 표시한다.
            enqueueSummary: async (contentId) => {
              await worker.sendContentSummarize({ contentId, immediate: true })
            },
            enqueueEmbedding: async (contentId) => {
              await worker.sendContentEmbed({ contentId, immediate: true })
            },
            config: {
              summaryTokenBudget: env.AI_BATCH_SUMMARY_TOKEN_BUDGET,
              embedTokenBudget: env.AI_BATCH_EMBED_TOKEN_BUDGET,
              deadlineHours: env.AI_BATCH_DEADLINE_HOURS,
            },
            log,
          }),
        },
      }
    : {}),
  linkCheck: {
    handler: createLinkCheckHandler({
      db,
      fetchPage: fetchPublicPage,
      enqueueProcess: async (contentId) => {
        await worker.sendContentProcess({ contentId })
      },
      enqueueSummary: async (contentId) => {
        await worker.sendContentSummarize({ contentId })
      },
      log,
    }),
  },
  resurfacingRounds: {
    handler: createResurfacingRoundsHandler({
      db,
      fetchPage: fetchPublicPage,
      log,
      // 켜져 있으면 읽기 전용 계정에는 회차·푸시·메일이 없다. api와 같은 설정이다.
      enforceReadOnly: env.ENFORCE_READ_ONLY,
      // 푸시는 설정 없이도 보낸다 — 등록된 기기가 없으면 Expo를 부르지 않는다.
      push: { sender: createExpoPushSender({ accessToken: env.EXPO_ACCESS_TOKEN }) },
      ...(resurfacingEmail ? { email: resurfacingEmail } : {}),
    }),
  },
  inquiryRetention: {
    handler: createInquiryRetentionHandler({ db, log }),
  },
  ...(billingProvider
    ? {
        billingReconcile: {
          handler: createBillingReconcileHandler({ db, provider: billingProvider, log }),
        },
      }
    : {}),
})

async function shutdown(signal: string): Promise<void> {
  console.log(`worker: shutting down (${signal})`)
  await worker.stop()
  await db.close()
  process.exit(0)
}

process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))
