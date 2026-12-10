import cookie from '@fastify/cookie'
import cors from '@fastify/cors'
import type { Db } from '@rebomi/db'
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify'
import { createRequireAuth, type AuthDeps } from './auth.js'
import { registerErrorHandler } from './errors.js'
import type { JobQueue } from './jobs.js'
import { registerAccountRoutes } from './routes/account.js'
import { registerAuthRoutes } from './routes/auth.js'
import { registerBillingRoutes, type BillingDeps } from './routes/billing.js'
import { registerContentRoutes } from './routes/contents.js'
import { registerEventRoutes } from './routes/events.js'
import { registerImportRoutes } from './routes/imports.js'
import { registerInquiryRoutes, type InquiryMail } from './routes/inquiries.js'
import { registerPushRoutes } from './routes/push.js'
import { registerResurfacingRoutes } from './routes/resurfacing.js'
import {
  registerResurfacingUnsubscribeRoutes,
  type ResurfacingUnsubscribe,
} from './routes/resurfacing-unsubscribe.js'
import { registerHealthRoute } from './routes/health.js'
import { registerSearchRoutes, type SearchDeps } from './routes/search.js'
import { registerWaitlistRoutes } from './routes/waitlist.js'

export type { BillingDeps, SearchDeps }

export type BuildAppDeps = {
  /** 주입받는다 — 테스트가 더블을 끼울 수 있어야 한다. 실제 createDb 호출은 server.ts 만. */
  db: Db
  /** 허용 오리진. 웹과 확장(chrome-extension://)이 같은 API를 쓴다. */
  corsOrigins: string[]
  /** 토큰 서명 키와 제공자 검증기. 환경변수는 server.ts 만 읽는다. */
  auth: AuthDeps
  /** 워커에게 넘길 잡을 큐에 넣는다. 실제 pg-boss는 server.ts 만 띄운다. */
  jobs: JobQueue
  logger?: FastifyServerOptions['logger']
  /** 지금 시각. 테스트가 시간을 넘길 수 있게 주입받는다. 없으면 실제 시각. */
  now?: () => Date
  /**
   * 읽기 전용 계정(체험이나 구독이 끝나고 결제하지 않음)의 저장·메모 수정·재노출 설정 변경을
   * 거부한다 (billing.md BILL-7). 없으면 거부하지 않는다 — 운영에서 결제가 열릴 때 켠다. 북마크
   * 가져오기는 이 값과 무관하게 늘 거부한다. 환경변수(`ENFORCE_READ_ONLY`)는 server.ts 만 읽는다.
   */
  enforceReadOnly?: boolean
  /**
   * 프록시가 넘겨 준 `X-Forwarded-For` 를 요청자의 주소로 믿는다. 프록시 뒤에 배포할 때만
   * 켠다 — 직접 노출된 서버에서 켜면 요청자가 주소를 속여 요청 제한을 피할 수 있다.
   */
  trustProxy?: boolean
  /**
   * 문의를 운영자에게 전달할 발송기와 받는 주소. 없으면 문의를 저장만 한다. 실제 발송기는
   * server.ts 만 만든다.
   */
  inquiryMail?: InquiryMail | null
  /**
   * 재노출 메일의 수신 거부 링크를 확인할 서명 키와, 결과 화면에 넣을 웹의 주소. 없으면 수신
   * 거부 경로는 어떤 링크도 받지 않는다(400). 환경변수는 server.ts 만 읽는다.
   */
  resurfacingUnsubscribe?: ResurfacingUnsubscribe | null
  /**
   * 의미 검색의 설정. 없거나 임베딩 구현이 없으면 검색은 키워드 결과만 준다. 실제 임베딩
   * 구현은 server.ts 만 만든다.
   */
  search?: SearchDeps
  /**
   * 결제 서비스와 공개 설정. 없으면 결제가 꺼진 서버다 — 설정은 `enabled: false` 로 답하고
   * 동기화와 웹훅은 503이다. 실제 결제 서비스(RevenueCat)는 server.ts 만 만든다.
   */
  billing?: BillingDeps | null
}

export function buildApp(deps: BuildAppDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false, trustProxy: deps.trustProxy ?? false })

  app.register(cors, {
    origin: deps.corsOrigins,
    credentials: true,
    // 기본값에는 PUT이 없다. 없으면 브라우저의 사전 요청에서 막힌다.
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'DELETE'],
  })
  app.register(cookie)

  app.decorateRequest('userId', '')
  app.decorate('requireAuth', createRequireAuth(deps.auth, deps.db))

  registerErrorHandler(app)
  registerHealthRoute(app, deps.db)
  registerAuthRoutes(app, { db: deps.db, auth: deps.auth, allowedOrigins: deps.corsOrigins })
  registerAccountRoutes(app, {
    db: deps.db,
    now: deps.now,
    secureCookies: deps.auth.secureCookies,
    identitySecret: deps.auth.jwtSecret,
  })
  registerContentRoutes(app, {
    db: deps.db,
    jobs: deps.jobs,
    now: deps.now,
    enforceReadOnly: deps.enforceReadOnly,
  })
  registerSearchRoutes(app, { db: deps.db, search: deps.search, now: deps.now })
  registerEventRoutes(app, { db: deps.db })
  registerImportRoutes(app, { db: deps.db, jobs: deps.jobs, now: deps.now })
  registerResurfacingRoutes(app, {
    db: deps.db,
    now: deps.now,
    enforceReadOnly: deps.enforceReadOnly,
  })
  registerResurfacingUnsubscribeRoutes(app, {
    db: deps.db,
    unsubscribe: deps.resurfacingUnsubscribe,
  })
  registerWaitlistRoutes(app, { db: deps.db })
  registerInquiryRoutes(app, { db: deps.db, mail: deps.inquiryMail })
  registerPushRoutes(app, { db: deps.db, now: deps.now })
  registerBillingRoutes(app, { db: deps.db, billing: deps.billing, now: deps.now })

  return app
}
