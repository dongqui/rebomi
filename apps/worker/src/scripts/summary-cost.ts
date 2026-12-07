/*
 * Gemini 요약의 콘텐츠 1건당 토큰과 비용을 잰다 (architecture.md §7, product.md D-25).
 *
 * 실제 API를 부른다 — CI에서 돌지 않고 손으로 한 번 돌린다:
 *
 *   pnpm --filter @rebomi/worker summary:cost
 *
 * `GEMINI_API_KEY` 는 루트 `.env` 에서 읽는다(`node --env-file`). 키와 요약 글은 출력하지 않는다.
 * 보내는 글은 `cost-samples.ts` 의 예시 글뿐이다 — 사용자의 콘텐츠를 읽지 않고 DB에 닿지 않는다.
 * 요약 잡과 같은 규칙으로 넣는다: 입력 상한에서 자르고, 짧은 글은 핵심 포인트를 만들지 않는다.
 * 출력 길이는 부를 때마다 달라서 예시마다 세 번 불러 평균을 낸다. 영상 요약은 재지 않는다.
 */
import { summaryInputOf, wantsSummaryPoints } from '@rebomi/core'
import { createGeminiSummarizer } from '../summarizer/gemini.js'
import { COST_SAMPLES } from './cost-samples.js'

const RUNS = 3

const apiKey = process.env.GEMINI_API_KEY?.trim()
if (!apiKey) {
  console.error('GEMINI_API_KEY가 없습니다. 루트 .env 에 넣고 다시 돌리세요.')
  process.exit(1)
}

const summarizer = createGeminiSummarizer({
  apiKey,
  model: process.env.SUMMARY_MODEL?.trim() || undefined,
})

const rows: Array<Record<string, string | number>> = []
for (const sample of COST_SAMPLES) {
  // 본문이 없는 콘텐츠는 요약하지 않는다("본문 없음").
  if (sample.body === null) continue
  const text = summaryInputOf(sample.body)
  const withPoints = wantsSummaryPoints(sample.body)

  let model = ''
  let inputTokens = 0
  let outputTokens = 0
  let costMicroUsd = 0
  for (let run = 0; run < RUNS; run += 1) {
    const result = await summarizer.summarize({
      title: sample.title,
      text,
      language: 'ko',
      withPoints,
    })
    model = result.model
    inputTokens += result.inputTokens
    outputTokens += result.outputTokens
    costMicroUsd += result.costMicroUsd
  }

  rows.push({
    sample: sample.name,
    model,
    bodyChars: sample.body.length,
    sentChars: text.length,
    points: withPoints ? 'yes' : 'no',
    inputTokens: Math.round(inputTokens / RUNS),
    outputTokens: Math.round(outputTokens / RUNS),
    costMicroUsd: Math.round(costMicroUsd / RUNS),
    usdPer1000Contents: Number((costMicroUsd / RUNS / 1_000).toFixed(3)),
  })
}
console.table(rows)
