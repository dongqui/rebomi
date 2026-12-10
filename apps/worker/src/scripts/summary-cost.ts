/*
 * Gemini 요약의 콘텐츠 1건당 토큰과 비용을 잰다 (architecture.md §7).
 *
 * 실제 API를 부른다 — CI에서 돌지 않고 손으로 한 번 돌린다:
 *
 *   pnpm --filter @rebomi/worker summary:cost
 *
 * `GEMINI_API_KEY` 는 루트 `.env` 에서 읽는다(`node --env-file`). 키와 요약 글은 출력하지 않는다.
 * 보내는 글은 `cost-samples.ts` 의 예시 글뿐이다 — 사용자의 콘텐츠를 읽지 않고 DB에 닿지 않는다.
 * 요약 잡과 같은 규칙으로 넣는다: 입력 상한에서 자르고, 짧은 글은 핵심 포인트를 만들지 않는다.
 * 출력 길이는 부를 때마다 달라서 예시마다 세 번 불러 평균을 낸다. 영상 요약은 재지 않는다.
 *
 * **배치 가격으로 재기 (billing.md BILL-6):** `--batch` 를 붙이면 같은 요청을 Gemini Batch API의
 * 인라인 배치 하나로 보내고, 끝날 때까지(30분까지) 지켜본 뒤 배치 가격으로 셈한다. 제공자가 준
 * 답의 모양도 찍는다(글은 길이로 바꾼다). 끝나지 않으면 배치 이름을 알려 준다 — 나중에
 * `--batch --resume batches/…` 로 이어서 본다:
 *
 *   pnpm --filter @rebomi/worker summary:cost --batch
 */
import { summaryInputOf, wantsSummaryPoints } from '@rebomi/core'
import {
  DEFAULT_GEMINI_MODEL,
  createGeminiSummarizer,
  geminiSummaryRequestOf,
  parseGeminiSummary,
} from '../summarizer/gemini.js'
import { SummarizerError } from '../summarizer/types.js'
import { BATCH_MODE, runBatch } from './batch-run.js'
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

if (BATCH_MODE) {
  await measureBatch(apiKey)
  process.exit(0)
}

/** 같은 예시를 배치로 보내 배치 가격으로 잰다. 요청은 바로 부를 때와 같은 함수로 만든다. */
async function measureBatch(key: string): Promise<void> {
  const model = process.env.SUMMARY_MODEL?.trim() || DEFAULT_GEMINI_MODEL
  const samples = COST_SAMPLES.flatMap((sample) =>
    sample.body === null ? [] : [{ ...sample, body: sample.body }],
  )
  const plan = samples.flatMap((sample, sampleIndex) =>
    Array.from({ length: RUNS }, (_, run) => ({
      sample,
      key: `${sampleIndex}:${run}`,
      withPoints: wantsSummaryPoints(sample.body),
      request: geminiSummaryRequestOf({
        title: sample.title,
        text: summaryInputOf(sample.body),
        language: 'ko',
        withPoints: wantsSummaryPoints(sample.body),
      }),
    })),
  )

  const snapshot = await runBatch({
    apiKey: key,
    kind: 'generate',
    model,
    requests: plan.map(({ key: requestKey, request }) => ({ key: requestKey, request })),
    resumeCommand: 'pnpm --filter @rebomi/worker summary:cost --batch',
  })
  if (!snapshot) return
  if (snapshot.state !== 'succeeded') {
    console.error(`배치가 끝났지만 성공이 아니다: ${snapshot.providerState}`)
    return
  }

  const table: Array<Record<string, string | number>> = []
  for (const sample of samples) {
    let done = 0
    let inputTokens = 0
    let outputTokens = 0
    let costMicroUsd = 0
    const failures: string[] = []
    plan.forEach((entry, position) => {
      if (entry.sample !== sample) return
      const result = snapshot.results[position]
      if (!result || result.error) {
        failures.push(result?.error?.status ?? String(result?.error?.code ?? 'missing'))
        return
      }
      try {
        const parsed = parseGeminiSummary(result.response, {
          model,
          withPoints: entry.withPoints,
          batch: true,
        })
        done += 1
        inputTokens += parsed.inputTokens
        outputTokens += parsed.outputTokens
        costMicroUsd += parsed.costMicroUsd
      } catch (error) {
        failures.push(error instanceof SummarizerError ? error.reason : 'unknown')
      }
    })
    const runs = Math.max(done, 1)
    table.push({
      sample: sample.name,
      model,
      bodyChars: sample.body.length,
      sentChars: summaryInputOf(sample.body).length,
      points: wantsSummaryPoints(sample.body) ? 'yes' : 'no',
      ok: `${done}/${RUNS}`,
      failures: failures.join(',') || '-',
      inputTokens: Math.round(inputTokens / runs),
      outputTokens: Math.round(outputTokens / runs),
      batchCostMicroUsd: Math.round(costMicroUsd / runs),
      usdPer1000Contents: Number((costMicroUsd / runs / 1_000).toFixed(3)),
    })
  }
  console.table(table)
}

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
