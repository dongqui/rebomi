import { fileURLToPath } from 'node:url'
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
