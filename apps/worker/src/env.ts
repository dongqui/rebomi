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
  /**
   * 임베딩 제공자: `gemini` / `bge-m3`. 없거나 그 제공자에 필요한 값(`GEMINI_API_KEY`,
   * `BGE_M3_URL`)이 없으면 워커는 뜨지만 임베딩을 만들지 않는다 — 임베딩 잡은 큐에 쌓인다.
   */
  EMBEDDING_PROVIDER: z.string().optional(),
  /** 임베딩 모델. 없으면 제공자의 기본 모델을 쓴다. */
  EMBEDDING_MODEL: z.string().optional(),
  /** bge-m3 임베딩 서버의 주소 (`docker/compose.yml` 의 `embeddings` 프로필). */
  BGE_M3_URL: z.string().optional(),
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
