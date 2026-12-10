/*
 * Gemini 임베딩의 콘텐츠 1건당 입력 토큰과 비용을 잰다 (architecture.md §7).
 *
 * 실제 API를 부른다 — CI에서 돌지 않고 손으로 한 번 돌린다:
 *
 *   pnpm --filter @rebomi/worker embedding:cost
 *
 * `GEMINI_API_KEY` 는 루트 `.env` 에서 읽는다(`node --env-file`). 키와 벡터는 출력하지 않는다.
 * 보내는 글은 아래의 예시 글뿐이다 — 사용자의 콘텐츠를 읽지 않고 DB에 닿지 않는다.
 *
 * **배치 가격으로 재기 (billing.md BILL-6):** `--batch` 를 붙이면 같은 청크를 Gemini Batch API의
 * 인라인 배치 하나로 보내고, 끝날 때까지(30분까지) 지켜본 뒤 배치 가격으로 셈한다. 제공자가 준
 * 답의 모양도 찍는다(벡터는 개수로 바꾼다). 끝나지 않으면 배치 이름을 알려 준다 — 나중에
 * `--batch --resume batches/…` 로 이어서 본다:
 *
 *   pnpm --filter @rebomi/worker embedding:cost --batch
 */
import { EMBEDDING_DIMENSIONS, embeddingChunksOf, embeddingInputOf } from '@rebomi/core'
import {
  DEFAULT_GEMINI_EMBEDDING_MODEL,
  checkedVectors,
  createGeminiEmbedder,
  embeddingCostMicroUsdOf,
  geminiEmbedRequestOf,
  parseGeminiBatchEmbedding,
} from '@rebomi/embedding'
import { BATCH_MODE, runBatch } from './batch-run.js'
import { COST_SAMPLES } from './cost-samples.js'

const apiKey = process.env.GEMINI_API_KEY?.trim()
if (!apiKey) {
  console.error('GEMINI_API_KEY가 없습니다. 루트 .env 에 넣고 다시 돌리세요.')
  process.exit(1)
}

if (BATCH_MODE) {
  await measureBatch(apiKey)
  process.exit(0)
}

/** 같은 청크를 배치로 보내 배치 가격으로 잰다. 요청은 바로 부를 때와 같은 함수로 만든다. */
async function measureBatch(key: string): Promise<void> {
  const model = process.env.EMBEDDING_MODEL?.trim() || DEFAULT_GEMINI_EMBEDDING_MODEL
  const plan = COST_SAMPLES.flatMap((sample, sampleIndex) =>
    embeddingChunksOf(sample).map((chunk, chunkIndex) => {
      const input = embeddingInputOf(sample.title, chunk)
      return {
        sample,
        chars: input.length,
        key: `${sampleIndex}:${chunkIndex}`,
        request: geminiEmbedRequestOf(model, input, 'document'),
      }
    }),
  )

  const snapshot = await runBatch({
    apiKey: key,
    kind: 'embed',
    model,
    requests: plan.map(({ key: requestKey, request }) => ({ key: requestKey, request })),
    resumeCommand: 'pnpm --filter @rebomi/worker embedding:cost --batch',
  })
  if (!snapshot) return
  if (snapshot.state !== 'succeeded') {
    console.error(`배치가 끝났지만 성공이 아니다: ${snapshot.providerState}`)
    return
  }

  const table: Array<Record<string, string | number>> = []
  for (const sample of COST_SAMPLES) {
    let chunks = 0
    let embeddedChars = 0
    let vectors = 0
    let inputTokens = 0
    let reported = 0
    let errors = 0
    plan.forEach((entry, position) => {
      if (entry.sample !== sample) return
      chunks += 1
      embeddedChars += entry.chars
      const result = snapshot.results[position]
      if (!result || result.error) {
        errors += 1
        return
      }
      const parsed = parseGeminiBatchEmbedding(result.response)
      try {
        checkedVectors([parsed.values], 1, EMBEDDING_DIMENSIONS)
        vectors += 1
      } catch {
        errors += 1
      }
      if (parsed.inputTokens !== null) {
        reported += 1
        inputTokens += parsed.inputTokens
      }
    })
    const costMicroUsd = embeddingCostMicroUsdOf(model, inputTokens, { batch: true })
    table.push({
      sample: sample.name,
      bodyChars: sample.body?.length ?? 0,
      chunks,
      vectors,
      errors,
      embeddedChars,
      tokensReported: `${reported}/${chunks}`,
      inputTokens,
      batchCostMicroUsd: costMicroUsd,
      usdPer1000Contents: Number((costMicroUsd / 1_000).toFixed(3)),
    })
  }
  console.table(table)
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
