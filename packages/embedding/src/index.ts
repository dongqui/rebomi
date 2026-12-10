/*
 * 임베딩 모델을 부르는 코드 (search.md SRCH-2). 워커(저장한 글)와 api(검색어)가 같은 구현을
 * 쓴다 — 두 쪽의 모델과 지시 문구가 어긋나면 벡터를 비교할 수 없다. DB는 모른다.
 */
export {
  EMBED_BATCH_SIZE,
  EmbedderError,
  batchesOf,
  checkedVectors,
  normalizeVector,
  requestSignalOf,
  type EmbedKind,
  type EmbedOptions,
  type EmbedResult,
  type Embedder,
  type EmbedderErrorKind,
} from './types.js'
export {
  createFakeEmbedder,
  fakeVectorOf,
  type FakeEmbedder,
  type FakeEmbedderCall,
  type FakeEmbedderOptions,
} from './fake.js'
export {
  DEFAULT_GEMINI_EMBEDDING_MODEL,
  createGeminiEmbedder,
  embeddingCostMicroUsdOf,
  geminiEmbedRequestOf,
  geminiEmbeddingTextOf,
  parseGeminiBatchEmbedding,
  type GeminiEmbedRequest,
  type GeminiEmbedderOptions,
} from './gemini.js'
export { DEFAULT_BGE_M3_MODEL, createBgeM3Embedder, type BgeM3EmbedderOptions } from './bge-m3.js'
export {
  EMBEDDING_PROVIDERS,
  embedderFromEnv,
  type EmbedderEnv,
  type EmbedderFromEnv,
  type EmbeddingProvider,
} from './from-env.js'
