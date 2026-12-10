import { fileURLToPath } from 'node:url'
import { UNSUBSCRIBE_SECRET_MIN_LENGTH } from '@rebomi/mail'
import { config } from 'dotenv'
import { z } from 'zod'

config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true })

/** 쉼표로 구분한 목록. 비어 있으면 빈 배열. */
const commaList = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  )

/** 없어도 되는 값. `.env` 의 빈 값(`KEY=`)도 없는 것으로 본다. */
const optionalText = z
  .string()
  .optional()
  .transform((value) => value?.trim() || undefined)

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(3001),
  CORS_ORIGINS: commaList,
  NODE_ENV: z.string().default('development'),
  /** 액세스 토큰 서명 키. 짧은 키는 추측될 수 있어 받지 않는다. */
  AUTH_JWT_SECRET: z.string().min(32, 'AUTH_JWT_SECRET은 32자 이상이어야 합니다'),
  /** 비어 있으면 서버는 뜨지만 그 제공자의 로그인은 503이다. */
  GOOGLE_CLIENT_IDS: commaList,
  APPLE_CLIENT_IDS: commaList,
  /** 프록시 뒤에 배포할 때만 'true'. 요청 제한이 프록시가 넘긴 주소로 요청자를 가린다. */
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * 메일 발송(Resend). 셋 중 하나라도 비어 있으면 서버는 뜨지만 문의를 저장만 하고 메일로
   * 보내지 않는다.
   */
  RESEND_API_KEY: optionalText,
  /** 보내는 주소. Resend에서 인증한 도메인의 주소다. */
  MAIL_FROM: optionalText,
  /** 문의를 받는 운영자의 주소. */
  INQUIRY_MAIL_TO: optionalText,
  /**
   * 재노출 메일의 수신 거부 링크를 확인하는 서명 키. 워커와 같은 값이어야 한다. 없으면 서버는
   * 뜨지만 수신 거부 링크를 받지 못한다(400). 짧은 키는 받지 않는다.
   */
  MAIL_UNSUBSCRIBE_SECRET: optionalText.pipe(
    z
      .string()
      .min(
        UNSUBSCRIBE_SECRET_MIN_LENGTH,
        `MAIL_UNSUBSCRIBE_SECRET은 ${UNSUBSCRIBE_SECRET_MIN_LENGTH}자 이상이어야 합니다`,
      )
      .optional(),
  ),
  /** 사용자가 여는 웹의 주소. 수신 거부 결과 화면이 재노출 설정으로 가는 링크에 쓴다. */
  WEB_BASE_URL: optionalText.pipe(
    z
      .string()
      .refine((value) => /^https?:\/\/\S+$/.test(value), 'http(s) 주소여야 합니다')
      .optional(),
  ),
  /**
   * 검색어를 임베딩할 제공자: `gemini` / `bge-m3`. 워커가 저장한 글을 임베딩한 것과 같은
   * 제공자·모델이어야 한다 — 모델이 다른 벡터는 비교하지 않는다. 없거나 그 제공자에 필요한
   * 값(`GEMINI_API_KEY`, `BGE_M3_URL`)이 없으면 서버는 뜨고 검색은 키워드 결과만 준다.
   */
  EMBEDDING_PROVIDER: optionalText,
  /** 임베딩 모델. 없으면 제공자의 기본 모델. */
  EMBEDDING_MODEL: optionalText,
  GEMINI_API_KEY: optionalText,
  /** bge-m3 임베딩 서버의 주소. */
  BGE_M3_URL: optionalText,
  /**
   * 의미 결과에 넣는 최소 코사인 유사도(0~1). 없으면 그 모델의 기준(`semanticMinSimilarityOf` —
   * 평가 #77로 맞춘 값). 주면 모델과 무관하게 이 값을 쓴다.
   */
  SEARCH_SEMANTIC_MIN_SIMILARITY: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().min(0).max(1).optional(),
  ),
  /**
   * 결제 (billing.md BILL-4, docs/workflow/billing-setup.md). 서버는 RevenueCat만 본다.
   * RevenueCat의 비밀 API 키(`sk_…`). 없으면 서버는 뜨지만 결제가 꺼진다 — 설정은
   * `enabled: false` 로 답하고 동기화와 웹훅은 503이다. 워커와 같은 값이어야 한다.
   */
  REVENUECAT_SECRET_API_KEY: optionalText,
  /** 유료를 뜻하는 RevenueCat 권한(entitlement)의 식별자. 없으면 `paid`. 워커와 같은 값. */
  REVENUECAT_ENTITLEMENT_ID: optionalText,
  /**
   * RevenueCat 웹훅 설정의 Authorization 헤더에 넣은 값. 없으면 웹훅을 받지 않는다(503).
   * 추측할 수 없게 32자 이상의 난수로 한다.
   */
  REVENUECAT_WEBHOOK_AUTH: optionalText.pipe(
    z.string().min(32, 'REVENUECAT_WEBHOOK_AUTH는 32자 이상이어야 합니다').optional(),
  ),
  /**
   * 샌드박스(테스트) 결제로 얻은 권한도 유료로 볼지. 운영에서는 false — 테스트 결제로 유료가
   * 되지 않는다. 개발·스테이징에서만 true. 워커와 같은 값이어야 한다.
   */
  BILLING_ALLOW_SANDBOX: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * 읽기 전용 계정(체험이나 구독이 끝나고 결제하지 않음)의 새 저장·메모 수정·재노출 설정 변경을
   * 403 `PAID_PLAN_REQUIRED` 로 거부할지 (billing.md BILL-7). 기본은 false — 거부하지 않는다.
   * 운영에서 결제가 열릴 때 켠다: 그전에는 체험이 끝난 계정이 결제할 길이 없다. 북마크
   * 가져오기는 이 값과 무관하게 읽기 전용 계정을 거부한다.
   */
  ENFORCE_READ_ONLY: z
    .preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
      z.enum(['true', 'false']).default('false'),
    )
    .transform((value) => value === 'true'),
  /** 화면에 보일 월 구독 가격의 글자("$5.99"). 비우면 화면에 가격 줄이 없다 (billing.md §7). */
  BILLING_MONTHLY_PRICE_LABEL: optionalText,
  /**
   * 웹 결제(Paddle.js)에 내려 줄 공개 값. 셋이 모두 있어야 웹 결제를 연다.
   * `sandbox` / `production` — Paddle은 둘이 서로 다른 계정이다.
   */
  PADDLE_ENVIRONMENT: optionalText.pipe(z.enum(['sandbox', 'production']).optional()),
  /** Paddle의 client-side token(`test_…` / `live_…`). 공개해도 되는 값이다. */
  PADDLE_CLIENT_TOKEN: optionalText,
  /** 월 구독의 Paddle price ID(`pri_…`). */
  PADDLE_PRICE_ID: optionalText,
  /** 앱 내 결제(RevenueCat SDK)에 내려 줄 플랫폼별 공개 SDK 키. 공개해도 되는 값이다. */
  REVENUECAT_IOS_SDK_KEY: optionalText,
  REVENUECAT_ANDROID_SDK_KEY: optionalText,
})

export type Env = z.infer<typeof schema>

/** 환경변수가 올바르지 않으면 기동하지 않는다 — 잘못된 설정으로 뜬 서버가 더 나쁘다. */
export function loadEnv(): Env {
  const parsed = schema.safeParse(process.env)

  if (!parsed.success) {
    // 값은 찍지 않는다. 어느 키가 왜 틀렸는지만 알린다.
    const problems = parsed.error.issues.map((issue) => ({
      key: issue.path.join('.'),
      message: issue.message,
    }))
    console.error('환경변수가 올바르지 않습니다:', JSON.stringify(problems, null, 2))
    process.exit(1)
  }

  return parsed.data
}
