import { DEFAULT_ENTITLEMENT_ID, createRevenueCatProvider } from '@rebomi/billing'
import { createDb } from '@rebomi/db'
import { embedderFromEnv } from '@rebomi/embedding'
import { buildApp } from './app.js'
import type { AuthDeps } from './auth.js'
import { appleVerifier, googleVerifier } from './auth/providers.js'
import { loadEnv } from './env.js'
import { startJobQueue } from './jobs.js'
import { createResendSender } from '@rebomi/mail'

const env = loadEnv()
const db = createDb(env.DATABASE_URL)
// 큐가 준비되지 않으면 저장을 받을 수 없다. 뜨지 못하면 기동하지 않는다.
const jobs = await startJobQueue({
  connectionString: env.DATABASE_URL,
  onError: (error) => console.error('api: pg-boss error', error),
})

// 클라이언트 ID가 없는 제공자는 검증기를 만들지 않는다 — 그 로그인은 503이 된다.
const verifiers: AuthDeps['verifiers'] = {}
if (env.GOOGLE_CLIENT_IDS.length > 0) verifiers.google = googleVerifier(env.GOOGLE_CLIENT_IDS)
if (env.APPLE_CLIENT_IDS.length > 0) verifiers.apple = appleVerifier(env.APPLE_CLIENT_IDS)

// 키와 두 주소가 모두 있어야 문의를 메일로 전달한다. 하나라도 없으면 저장만 한다.
const inquiryMail =
  env.RESEND_API_KEY && env.MAIL_FROM && env.INQUIRY_MAIL_TO
    ? {
        sender: createResendSender({ apiKey: env.RESEND_API_KEY, from: env.MAIL_FROM }),
        to: env.INQUIRY_MAIL_TO,
      }
    : null

// 임베딩 설정이 없으면 검색은 키워드 결과만 준다. 워커와 같은 환경 변수를 읽는다.
const embedding = embedderFromEnv(env)

// 서명 키가 없으면 재노출 메일의 수신 거부 링크를 확인할 수 없다.
const resurfacingUnsubscribe = env.MAIL_UNSUBSCRIBE_SECRET
  ? { secret: env.MAIL_UNSUBSCRIBE_SECRET, webBaseUrl: env.WEB_BASE_URL }
  : null

// RevenueCat 키가 없으면 결제가 꺼진 서버다. 공개 설정은 있는 것만 내려 준다.
const entitlementId = env.REVENUECAT_ENTITLEMENT_ID ?? DEFAULT_ENTITLEMENT_ID
const billing = {
  provider: env.REVENUECAT_SECRET_API_KEY
    ? createRevenueCatProvider({
        apiKey: env.REVENUECAT_SECRET_API_KEY,
        entitlementId,
        allowSandbox: env.BILLING_ALLOW_SANDBOX,
      })
    : null,
  webhookAuthorization: env.REVENUECAT_WEBHOOK_AUTH ?? null,
  config: {
    monthlyPriceLabel: env.BILLING_MONTHLY_PRICE_LABEL ?? null,
    paddle:
      env.PADDLE_ENVIRONMENT && env.PADDLE_CLIENT_TOKEN && env.PADDLE_PRICE_ID
        ? {
            environment: env.PADDLE_ENVIRONMENT,
            clientToken: env.PADDLE_CLIENT_TOKEN,
            priceId: env.PADDLE_PRICE_ID,
          }
        : null,
    revenueCat: {
      entitlementId,
      iosApiKey: env.REVENUECAT_IOS_SDK_KEY ?? null,
      androidApiKey: env.REVENUECAT_ANDROID_SDK_KEY ?? null,
    },
  },
}

const app = buildApp({
  db,
  billing,
  inquiryMail,
  resurfacingUnsubscribe,
  search: {
    embedder: embedding.embedder,
    minSimilarity: env.SEARCH_SEMANTIC_MIN_SIMILARITY,
  },
  corsOrigins: env.CORS_ORIGINS,
  auth: {
    jwtSecret: env.AUTH_JWT_SECRET,
    verifiers,
    secureCookies: env.NODE_ENV === 'production',
  },
  jobs,
  logger: true,
  trustProxy: env.TRUST_PROXY,
  enforceReadOnly: env.ENFORCE_READ_ONLY,
})

if (!verifiers.google) app.log.warn('GOOGLE_CLIENT_IDS가 비어 있어 Google 로그인을 쓸 수 없습니다')
if (!verifiers.apple) app.log.warn('APPLE_CLIENT_IDS가 비어 있어 Apple 로그인을 쓸 수 없습니다')
if (!inquiryMail) {
  app.log.warn(
    'RESEND_API_KEY·MAIL_FROM·INQUIRY_MAIL_TO 중 빈 것이 있어 문의를 저장만 하고 메일로 보내지 않습니다',
  )
}

if (!resurfacingUnsubscribe) {
  app.log.warn('MAIL_UNSUBSCRIBE_SECRET이 비어 있어 재노출 메일의 수신 거부 링크를 받지 못합니다')
}

if (!billing.provider) {
  app.log.warn('REVENUECAT_SECRET_API_KEY가 비어 있어 결제를 받지 않습니다')
} else {
  if (!billing.webhookAuthorization) {
    app.log.warn(
      'REVENUECAT_WEBHOOK_AUTH가 비어 있어 결제 웹훅을 받지 않습니다 — 갱신·해지·만료가 늦게 반영됩니다',
    )
  }
  if (env.BILLING_ALLOW_SANDBOX) {
    app.log.warn('BILLING_ALLOW_SANDBOX=true — 테스트 결제로도 유료가 됩니다. 운영에서는 끕니다')
  }
}

if (embedding.embedder) {
  app.log.info(
    { provider: embedding.provider, model: embedding.embedder.model },
    '의미 검색의 임베딩 제공자',
  )
} else {
  app.log.warn(embedding.reason + ' — 검색은 키워드 결과만 줍니다')
}

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, 'shutting down')
  await app.close()
  await jobs.stop()
  await db.close()
  process.exit(0)
}

process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))

await app.listen({ port: env.PORT, host: '0.0.0.0' })
