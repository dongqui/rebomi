import { EMBEDDING_DIMENSIONS } from '@rebomi/core'
import { normalizeVector, type EmbedKind, type Embedder, type EmbedResult } from './types.js'

export type FakeEmbedderCall = { texts: string[]; kind: EmbedKind }

export type FakeEmbedder = Embedder & {
  /** 지금까지 받은 호출. */
  readonly calls: FakeEmbedderCall[]
}

export type FakeEmbedderOptions = {
  model?: string
  dimensions?: number
  /** 호출마다 먼저 불린다. 던지면 그 호출이 실패한다. */
  onCall?: (call: FakeEmbedderCall) => void | Promise<void>
}

/** 글에서 정해지는 벡터 하나. 같은 글은 늘 같은 벡터이고 다른 글은 거의 늘 다르다. */
export function fakeVectorOf(text: string, dimensions: number = EMBEDDING_DIMENSIONS): number[] {
  // FNV-1a로 씨앗을 만들고 xorshift로 늘린다. 뜻과는 무관하다.
  let seed = 0x811c9dc5
  for (let at = 0; at < text.length; at += 1) {
    seed ^= text.charCodeAt(at)
    seed = Math.imul(seed, 0x01000193)
  }
  const vector = new Array<number>(dimensions)
  for (let at = 0; at < dimensions; at += 1) {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    vector[at] = ((seed >>> 0) / 0xffffffff) * 2 - 1
  }
  return normalizeVector(vector)
}

/**
 * 외부를 부르지 않는 임베딩 구현. 자동 테스트가 쓴다. 벡터는 글의 뜻이 아니라 글자에서
 * 나온다 — 저장과 흐름을 확인하는 용도이고 검색 품질은 보지 못한다.
 */
export function createFakeEmbedder(options: FakeEmbedderOptions = {}): FakeEmbedder {
  const dimensions = options.dimensions ?? EMBEDDING_DIMENSIONS
  const calls: FakeEmbedderCall[] = []

  return {
    model: options.model ?? 'fake-embedding',
    dimensions,
    calls,
    async embed(texts, { kind }): Promise<EmbedResult> {
      const call = { texts: [...texts], kind }
      calls.push(call)
      await options.onCall?.(call)
      return {
        vectors: texts.map((text) => fakeVectorOf(`${kind}:${text}`, dimensions)),
        // 글자 수를 토큰 수로 친다.
        inputTokens: texts.reduce((sum, text) => sum + text.length, 0),
        costMicroUsd: 0,
      }
    },
  }
}
