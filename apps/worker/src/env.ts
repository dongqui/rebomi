import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'
import { z } from 'zod'

config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true })

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  /**
   * 요약 LLM(Gemini)의 API 키. 없으면 워커는 뜨지만 요약을 만들지 않는다 — 요약 잡은 큐에
   * 쌓여 있다가 키가 생기면 처리된다.
   */
  GEMINI_API_KEY: z.string().optional(),
  /** 요약 모델. 없으면 기본 모델을 쓴다. */
  SUMMARY_MODEL: z.string().optional(),
})

export type Env = z.infer<typeof schema>

/** 환경변수가 올바르지 않으면 기동하지 않는다. */
export function loadEnv(): Env {
  const parsed = schema.safeParse(process.env)

  if (!parsed.success) {
    console.error('환경변수가 올바르지 않습니다:', JSON.stringify(parsed.error.issues, null, 2))
    process.exit(1)
  }

  return parsed.data
}
