import { createHash } from 'node:crypto'
import type { Locale } from '@rebomi/core'
import { schema, type Db, type DbTransaction } from '@rebomi/db'
import { geminiEmbedRequestOf, type GeminiEmbedRequest } from '@rebomi/embedding'
import { geminiSummaryRequestOf, type GeminiGenerateRequest } from '../summarizer/gemini.js'

const { aiBatchItems } = schema

/*
 * 가져온 콘텐츠를 배치로 보내는 데 요약 잡·임베딩 잡·`ai-batch` 잡이 함께 쓰는 것
 * (billing.md BILL-6, architecture.md §7).
 */

/**
 * 북마크 가져오기로 들어온 콘텐츠인가. 가져온 콘텐츠의 AI 처리는 배치로 나가고 유료의 월
 * 한도에 세지 않는다. 기준은 처음 들어온 길(`contents.source`)이다 — 나중에 같은 주소를
 * 직접 다시 저장해도 가져온 것으로 본다.
 */
export function isImported(content: { source: string }): boolean {
  return content.source === 'import'
}

/**
 * 글자 수에서 어림한 입력 토큰 수. 제공자의 대기 토큰 한도를 넘지 않게 제출을 조절하는 데만
 * 쓴다 — 비용은 답에 온 실제 토큰 수로 셈한다. 한국어가 1글자에 약 0.67토큰으로 가장 많이
 * 나온다(architecture.md §7의 측정). 넘치게 잡는다.
 */
export function estimatedTokensOf(chars: number): number {
  return Math.ceil(chars * 0.7)
}

const sha256 = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex')

/** 지시문과 답의 스키마가 차지하는 토큰의 어림값. */
const SUMMARY_OVERHEAD_TOKENS = 200

export type SummaryBatchRequest = {
  request: GeminiGenerateRequest
  /** 요청의 SHA-256. 결과가 왔을 때 콘텐츠가 그대로인지 본다. */
  inputHash: string
  estimatedTokens: number
}

/** 배치에 실을 요약 요청. 바로 부를 때와 같은 함수(`geminiSummaryRequestOf`)로 만든다. */
export function summaryBatchRequestOf(target: {
  title: string | null
  /** 상한에 맞춰 자른 글 (`summaryInputOf`). */
  input: string
  language: Locale
  withPoints: boolean
}): SummaryBatchRequest {
  const request = geminiSummaryRequestOf({
    title: target.title,
    text: target.input,
    language: target.language,
    withPoints: target.withPoints,
  })
  return {
    request,
    inputHash: sha256(JSON.stringify(request)),
    estimatedTokens:
      estimatedTokensOf((target.title?.length ?? 0) + target.input.length) +
      SUMMARY_OVERHEAD_TOKENS,
  }
}

export type EmbedBatchRequests = {
  /** 청크마다 하나, 청크 순서대로. */
  requests: GeminiEmbedRequest[]
  inputHash: string
  estimatedTokens: number
}

/** 배치에 실을 임베딩 요청들. 바로 부를 때와 같은 함수(`geminiEmbedRequestOf`)로 만든다. */
export function embedBatchRequestsOf(
  embedding: { model: string; dimensions: number },
  /** 청크마다의 입력 (`embeddingInputOf`). */
  inputs: readonly string[],
): EmbedBatchRequests {
  const requests = inputs.map((input) =>
    geminiEmbedRequestOf(embedding.model, input, 'document', embedding.dimensions),
  )
  return {
    requests,
    inputHash: sha256(JSON.stringify(requests)),
    estimatedTokens: estimatedTokensOf(
      requests.reduce((sum, request) => sum + request.content.parts[0]!.text.length, 0),
    ),
  }
}

/**
 * 콘텐츠의 한 가지 일을 배치 대기열에 넣는다. 그 일의 살아 있는 항목(기다리거나 실려 나간
 * 것)이 이미 있으면 아무 일도 없다 — 같은 잡이 두 번 와도 겹치지 않는다.
 */
export async function enqueueBatchItem(
  db: Pick<Db | DbTransaction, 'drizzle'>,
  item: {
    kind: 'summary' | 'embedding'
    contentId: string
    userId: string
    requestCount: number
    language: Locale | null
    withPoints: boolean
    inputHash: string
    estimatedTokens: number
    createdAt: Date
  },
): Promise<void> {
  await db.drizzle.insert(aiBatchItems).values(item).onConflictDoNothing()
}
