import { createBgeM3Embedder } from './bge-m3.js'
import { createGeminiEmbedder } from './gemini.js'
import type { Embedder } from './types.js'

export const EMBEDDING_PROVIDERS = ['gemini', 'bge-m3'] as const
export type EmbeddingProvider = (typeof EMBEDDING_PROVIDERS)[number]

export type EmbedderEnv = {
  EMBEDDING_PROVIDER?: string
  EMBEDDING_MODEL?: string
  GEMINI_API_KEY?: string
  BGE_M3_URL?: string
}

export type EmbedderFromEnv =
  | { embedder: Embedder; provider: EmbeddingProvider }
  /** 만들 수 없다. `reason` 은 기동 로그에 남길 설명이고 값을 담지 않는다. */
  | { embedder: null; reason: string }

/**
 * 환경 변수로 임베딩 구현을 고른다. 고르지 않았거나 필요한 값이 없으면 만들지 않는다 —
 * 워커는 뜨고 임베딩 잡은 큐에서 기다린다(요약 키가 없을 때와 같다).
 */
export function embedderFromEnv(env: EmbedderEnv, fetchImpl?: typeof fetch): EmbedderFromEnv {
  const provider = env.EMBEDDING_PROVIDER?.trim()
  const model = env.EMBEDDING_MODEL?.trim() || undefined

  if (!provider) return { embedder: null, reason: 'EMBEDDING_PROVIDER가 없다' }

  if (provider === 'gemini') {
    const apiKey = env.GEMINI_API_KEY?.trim()
    if (!apiKey) return { embedder: null, reason: 'GEMINI_API_KEY가 없다' }
    return { embedder: createGeminiEmbedder({ apiKey, model, fetch: fetchImpl }), provider }
  }

  if (provider === 'bge-m3') {
    const baseUrl = env.BGE_M3_URL?.trim()
    if (!baseUrl) return { embedder: null, reason: 'BGE_M3_URL이 없다' }
    return { embedder: createBgeM3Embedder({ baseUrl, model, fetch: fetchImpl }), provider }
  }

  return { embedder: null, reason: 'EMBEDDING_PROVIDER가 gemini도 bge-m3도 아니다' }
}
