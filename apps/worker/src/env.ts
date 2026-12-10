import { fileURLToPath } from 'node:url'
import { UNSUBSCRIBE_SECRET_MIN_LENGTH } from '@rebomi/mail'
import { config } from 'dotenv'
import { z } from 'zod'

config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true })

/** 없어도 되는 값. `.env` 의 빈 값(`KEY=`)도 없는 것으로 본다. */
const optionalText = z
  .string()
  .optional()
  .transform((value) => value?.trim() || undefined)

/** 없어도 되는 http(s) 주소. */
const optionalUrl = optionalText.pipe(
  z
    .string()
    .refine((value) => /^https?:\/\/\S+$/.test(value), 'http(s) 주소여야 합니다')
    .optional(),
)

/** 없어도 되는 양의 정수. 빈 값이면 기본값을 쓴다. */
const positiveInt = (fallback: number) =>
  optionalText.transform((value, context) => {
    if (value === undefined) return fallback
    const parsed = Number(value)
    if (!Number.isInteger(parsed) || parsed <= 0) {
      context.addIssue({ code: 'custom', message: '양의 정수여야 합니다' })
      return z.NEVER
    }
    return parsed
  })

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  /**
   * 요약 LLM(Gemini)의 API 키. 없으면 워커는 뜨지만 요약을 만들지 않는다 — 요약 잡은 큐에
   * 쌓여 있다가 키가 생기면 처리된다.
   */
  GEMINI_API_KEY: z.string().optional(),
  /** 요약 모델. 없으면 기본 모델을 쓴다. */
  SUMMARY_MODEL: z.string().optional(),
  /**
   * 임베딩 제공자: `gemini` / `bge-m3`. 없거나 그 제공자에 필요한 값(`GEMINI_API_KEY`,
   * `BGE_M3_URL`)이 없으면 워커는 뜨지만 임베딩을 만들지 않는다 — 임베딩 잡은 큐에 쌓인다.
   */
  EMBEDDING_PROVIDER: z.string().optional(),
  /** 임베딩 모델. 없으면 제공자의 기본 모델을 쓴다. */
  EMBEDDING_MODEL: z.string().optional(),
  /** bge-m3 임베딩 서버의 주소 (`docker/compose.yml` 의 `embeddings` 프로필). */
  BGE_M3_URL: z.string().optional(),
  /**
   * 가져온 콘텐츠의 요약·임베딩을 Gemini Batch API로 보낼지 (billing.md BILL-6). 기본은 꺼짐 —
   * 가져온 콘텐츠도 바로 처리한다(유료 한도에는 세지 않는다). `GEMINI_API_KEY` 가 있어야 하고,
   * 임베딩은 제공자가 gemini일 때만 배치로 간다. 켰다가 끄면 기다리던 것은 바로 처리로 넘어가고
   * 이미 보낸 배치의 결과는 계속 받는다.
   */
  AI_BATCH_IMPORTS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** 끝나지 않은 요약 배치들의 입력 토큰(어림) 합의 상한. 제공자의 대기 토큰 한도 아래로 둔다. */
  AI_BATCH_SUMMARY_TOKEN_BUDGET: positiveInt(8_000_000),
  /** 끝나지 않은 임베딩 배치들의 입력 토큰(어림) 합의 상한. */
  AI_BATCH_EMBED_TOKEN_BUDGET: positiveInt(400_000),
  /** 보낸 배치가 이 시간 안에 끝나지 않으면 취소하고 다시 시도한다. 제공자는 48시간에 만료시킨다. */
  AI_BATCH_DEADLINE_HOURS: positiveInt(30),
  /**
   * 재노출 메일 (resurfacing.md RES-8). 아래 다섯 값이 모두 있어야 보낸다. 하나라도 없으면
   * 워커는 뜨고 회차도 만들지만 메일은 보내지 않는다.
   */
  RESEND_API_KEY: optionalText,
  /** 보내는 주소. Resend에서 인증한 도메인의 주소다. */
  MAIL_FROM: optionalText,
  /** 수신 거부 링크의 서명 키. api와 같은 값이어야 한다. 짧은 키는 받지 않는다. */
  MAIL_UNSUBSCRIBE_SECRET: optionalText.pipe(
    z
      .string()
      .min(
        UNSUBSCRIBE_SECRET_MIN_LENGTH,
        `MAIL_UNSUBSCRIBE_SECRET은 ${UNSUBSCRIBE_SECRET_MIN_LENGTH}자 이상이어야 합니다`,
      )
      .optional(),
  ),
  /** 사용자가 여는 웹의 주소. 메일의 링크가 `<이 값>/app` 으로 간다. */
  WEB_BASE_URL: optionalUrl,
  /** 밖에서 보는 api의 주소. 메일의 수신 거부 링크가 이 아래로 간다. */
  API_BASE_URL: optionalUrl,
  /**
   * Expo 접근 토큰 (resurfacing.md RES-7). 없어도 재노출 푸시는 간다 — Expo 프로젝트에서
   * "enhanced push security"를 켰을 때만 필요하다.
   */
  EXPO_ACCESS_TOKEN: optionalText,
  /**
   * 결제 (billing.md BILL-4). RevenueCat의 비밀 API 키. api와 같은 값이어야 한다. 없으면 워커는
   * 뜨지만 끝난 구독을 다시 확인하지 않는다 — 결제가 꺼진 환경이다.
   */
  REVENUECAT_SECRET_API_KEY: optionalText,
  /** 유료를 뜻하는 RevenueCat 권한의 식별자. 없으면 `paid`. api와 같은 값. */
  REVENUECAT_ENTITLEMENT_ID: optionalText,
  /** 샌드박스(테스트) 결제로 얻은 권한도 유료로 볼지. api와 같은 값. 운영에서는 false. */
  BILLING_ALLOW_SANDBOX: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * 읽기 전용 계정(체험이나 구독이 끝나고 결제하지 않음)에 재노출 회차를 만들지 않고 푸시·메일을
   * 보내지 않을지 (billing.md BILL-7). api와 같은 값이어야 한다. 기본은 false — 요금제를 보지 않고
   * 지금처럼 보낸다. 운영에서 결제가 열릴 때 api와 함께 켠다. 요약·임베딩은 이 값과 무관하게
   * 읽기 전용 계정에 하지 않는다.
   */
  ENFORCE_READ_ONLY: z
    .preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
      z.enum(['true', 'false']).default('false'),
    )
    .transform((value) => value === 'true'),
})

export type Env = z.infer<typeof schema>

/** 환경변수가 올바르지 않으면 기동하지 않는다. */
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
