/*
 * Gemini 임베딩의 콘텐츠 1건당 입력 토큰과 비용을 잰다 (architecture.md §7).
 *
 * 실제 API를 부른다 — CI에서 돌지 않고 손으로 한 번 돌린다:
 *
 *   pnpm --filter @rebomi/worker embedding:cost
 *
 * `GEMINI_API_KEY` 는 루트 `.env` 에서 읽는다(`node --env-file`). 키와 벡터는 출력하지 않는다.
 * 보내는 글은 아래의 예시 글뿐이다 — 사용자의 콘텐츠를 읽지 않고 DB에 닿지 않는다.
 */
import { embeddingChunksOf, embeddingInputOf } from '@rebomi/core'
import { createGeminiEmbedder } from '@rebomi/embedding'
import { COST_SAMPLES } from './cost-samples.js'

const apiKey = process.env.GEMINI_API_KEY?.trim()
if (!apiKey) {
  console.error('GEMINI_API_KEY가 없습니다. 루트 .env 에 넣고 다시 돌리세요.')
  process.exit(1)
}

const embedder = createGeminiEmbedder({
  apiKey,
  model: process.env.EMBEDDING_MODEL?.trim() || undefined,
})
console.log(`model: ${embedder.model}, dimensions: ${embedder.dimensions}`)

const rows: Array<Record<string, string | number>> = []
for (const sample of COST_SAMPLES) {
  const chunks = embeddingChunksOf(sample)
  const inputs = chunks.map((chunk) => embeddingInputOf(sample.title, chunk))
  const result = await embedder.embed(inputs, { kind: 'document' })
  const embeddedChars = inputs.reduce((sum, input) => sum + input.length, 0)
  rows.push({
    sample: sample.name,
    bodyChars: sample.body?.length ?? 0,
    chunks: chunks.length,
    embeddedChars,
    inputTokens: result.inputTokens,
    tokensPerChar: Number((result.inputTokens / embeddedChars).toFixed(2)),
    costMicroUsd: result.costMicroUsd,
    usdPer1000Contents: Number((result.costMicroUsd / 1_000).toFixed(3)),
  })
}
console.table(rows)
