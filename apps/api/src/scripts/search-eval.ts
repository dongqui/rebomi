/*
 * 검색 평가 (search.md §6 — Phase 2 게이트, Issue #77).
 *
 * `eval/search/` 의 문서 묶음을 로컬 Postgres에 일회용 사용자로 넣고, 쿼리 100개를 실제 검색
 * 함수(`keywordSearch`·`semanticSearch`·`hybridSearch`)로 돌려 지표를 잰다. 손으로 돌린다 —
 * 키와 Docker가 필요해 `pnpm test` 와 CI에서는 돌지 않는다:
 *
 *   docker compose -f docker/compose.yml up -d                                  # Postgres
 *   docker compose -f docker/compose.yml --profile embeddings up -d embeddings  # bge-m3 (선택)
 *   pnpm search:eval
 *
 * 옵션:
 *   --models=gemini,bge-m3        평가할 임베딩 모델 (기본: 둘 다. 쓸 수 없는 것은 건너뛰고 적는다)
 *   --min-similarity=gemini:0.6   k·창을 바꿔 볼 때 쓰는 유사도 기준 (기본: 기준을 바꿔 본 결과의 최고점)
 *   --out=<경로>                  결과 JSON (기본: eval/search/results/<오늘>.json)
 *
 * - 문서는 워커의 임베딩 잡(`content-embed.ts`)과 같은 규칙으로 청크를 나누고(`embeddingChunksOf`·
 *   `embeddingInputOf`, YouTube는 제목·설명만) 실제 임베딩 구현으로 벡터를 만들어 `content_chunks`
 *   에 넣는다. 요약은 만들지 않는다 — 키워드 검색의 대상에서 요약이 빠진다.
 * - 임베딩은 `eval/search/.cache/` 에 남겨(커밋하지 않는다) 다시 돌릴 때 API를 부르지 않는다.
 *   토큰 수·비용·걸린 시간은 처음 호출할 때 잰 값을 함께 남긴다.
 * - Gemini는 부르기 전에 비용을 어림하고 2달러를 넘으면 그 모델을 건너뛴다.
 * - 끝나면(실패해도) 일회용 사용자를 지운다 — 콘텐츠·본문·청크가 함께 지워진다.
 * - 키와 벡터, `.env` 의 값은 출력하지 않는다. 사용자의 콘텐츠는 읽지 않는다.
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import {
  EMBEDDING_CHUNK_MAX_CHARS,
  EMBEDDING_CHUNK_OVERLAP_CHARS,
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MAX_CHUNKS,
  HYBRID_KEYWORD_WINDOW,
  QUERY_EMBED_TIMEOUT_MS,
  RRF_K,
  SEMANTIC_MAX_CONTENTS,
  domainOf,
  embeddingChunksOf,
  embeddingInputOf,
  normalizeUrl,
  semanticMinSimilarityOf,
  wantsSemanticSearch,
  youtubeVideoIdOf,
  type EmbeddingChunk,
} from '@rebomi/core'
import { createDb, schema, sql, type Db, type SQL } from '@rebomi/db'
import {
  EmbedderError,
  createBgeM3Embedder,
  createGeminiEmbedder,
  type EmbedKind,
  type Embedder,
} from '@rebomi/embedding'
import { uniqueTerms } from '../routes/search.js'
import { hybridSearch } from '../search/hybrid.js'
import { keywordSearch } from '../search/keyword.js'
import { semanticSearch } from '../search/semantic.js'
import {
  EVAL_DIR,
  QUERY_CATEGORIES,
  loadEvalSet,
  type EvalDocument,
  type EvalQuery,
} from '../search-eval/dataset.js'
import {
  aggregate,
  aggregateNoRelevant,
  percentileOf,
  type Metrics,
  type NoRelevantMetrics,
  type QueryOutcome,
} from '../search-eval/metrics.js'

const { contents, contentBodies, contentChunks, users } = schema

/** 한 쿼리에서 받는 결과 수. 검색 API의 한 쪽 상한(`SEARCH_MAX_LIMIT`)과 같다. */
const RESULT_LIMIT = 50
/** 일회용 사용자의 이메일 머리. 중간에 죽은 실행이 남긴 것을 다음 실행이 지운다. */
const EVAL_EMAIL_PREFIX = 'search-eval-'
/** Gemini 호출 전 어림한 비용이 이를 넘으면 부르지 않는다. */
const GEMINI_BUDGET_USD = 2
/** 어림에 쓰는 글자당 토큰 수의 상한. 한국어 실측은 0.8 안팎이었다(architecture §7). */
const ESTIMATE_TOKENS_PER_CHAR = 1.5
const GEMINI_USD_PER_MILLION_TOKENS = 0.2

/** 바꿔 보는 값들. 유사도 기준은 0.30~0.80을 0.025 간격으로. */
const THRESHOLDS = Array.from({ length: 21 }, (_, index) =>
  Number((0.3 + index * 0.025).toFixed(3)),
)
const RRF_KS = [1, 10, 30, 60, 100]
/** Issue #76이 어림으로 잡은 시작 값. 바꾸기 전의 수치를 남기려고 따로 잰다. */
const START_MIN_SIMILARITY = 0.65
/** 함께 돌리는 검색의 수. DB 연결 풀(10)보다 작게. */
const SEARCH_CONCURRENCY = 6
const KEYWORD_WINDOWS = [5, 10, 20, 50, 100]

// ── 인자 ────────────────────────────────────────────────────────────────────────────

const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [name, ...rest] = arg.replace(/^--/, '').split('=')
    return [name!, rest.join('=')] as const
  }),
)
const wantedModels = (args.get('models') ?? 'gemini,bge-m3').split(',').map((name) => name.trim())
const thresholdOverrides = new Map(
  (args.get('min-similarity') ?? '')
    .split(',')
    .filter((pair) => pair.includes(':'))
    .map((pair) => {
      const [provider, value] = pair.split(':')
      return [provider!.trim(), Number(value)] as const
    }),
)
const today = new Date().toISOString().slice(0, 10)
// pnpm은 스크립트를 패키지 디렉터리에서 돌린다 — 상대 경로는 저장소 루트에서 센다.
const repoRoot = resolve(EVAL_DIR, '../..')
const outPath = resolve(repoRoot, args.get('out') ?? `eval/search/results/${today}.json`)

// ── 임베딩과 캐시 ───────────────────────────────────────────────────────────────────

type CacheEntry = {
  vectors: number[][]
  inputTokens: number
  costMicroUsd: number
  /** 처음 호출했을 때 걸린 시간. */
  ms: number
}
type CacheFile = { model: string; entries: Record<string, CacheEntry> }

const CACHE_DIR = `${EVAL_DIR}.cache`

function openCache(model: string) {
  const path = `${CACHE_DIR}/${model.replace(/[^a-z0-9.-]+/gi, '_')}.json`
  const file: CacheFile = existsSync(path)
    ? (JSON.parse(readFileSync(path, 'utf8')) as CacheFile)
    : { model, entries: {} }
  if (file.model !== model) throw new Error(`캐시의 모델이 다르다: ${path}`)
  let dirty = 0
  return {
    keyOf: (kind: EmbedKind, texts: readonly string[]) =>
      createHash('sha256').update(kind).update('\n').update(JSON.stringify(texts)).digest('hex'),
    get: (key: string) => file.entries[key],
    set(key: string, entry: CacheEntry) {
      file.entries[key] = entry
      dirty += 1
      if (dirty >= 5) this.flush()
    },
    flush() {
      if (dirty === 0) return
      mkdirSync(CACHE_DIR, { recursive: true })
      writeFileSync(path, JSON.stringify(file))
      dirty = 0
    },
  }
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

/**
 * 일시 오류(요청 제한 등)는 기다렸다 다시 부른다. 요청 제한은 분 단위라 길게 기다린다.
 * `ms` 는 성공한 호출 하나가 걸린 시간이다 — 기다린 시간과 실패한 호출은 넣지 않는다.
 */
async function embedWithRetry(embedder: Embedder, texts: readonly string[], kind: EmbedKind) {
  for (let attempt = 0; ; attempt += 1) {
    const startedAt = performance.now()
    try {
      const result = await embedder.embed(texts, { kind })
      return { ...result, ms: Math.round(performance.now() - startedAt), retries: attempt }
    } catch (error) {
      if (!(error instanceof EmbedderError) || error.kind !== 'transient' || attempt >= 7) {
        throw error
      }
      console.log(`  임베딩 재시도 (${error.reason}, ${attempt + 1}번째)`)
      await sleep(Math.min(60_000, 5_000 * 2 ** attempt))
    }
  }
}

type Provider = { name: 'gemini' | 'bge-m3'; embedder: Embedder }
type Skipped = { name: string; reason: string }

async function providersOf(): Promise<{ providers: Provider[]; skipped: Skipped[] }> {
  const providers: Provider[] = []
  const skipped: Skipped[] = []
  for (const name of wantedModels) {
    if (name === 'gemini') {
      const apiKey = process.env.GEMINI_API_KEY?.trim()
      if (!apiKey) skipped.push({ name, reason: 'GEMINI_API_KEY가 없다' })
      else providers.push({ name, embedder: createGeminiEmbedder({ apiKey }) })
    } else if (name === 'bge-m3') {
      const baseUrl = process.env.BGE_M3_URL?.trim() || 'http://localhost:8081'
      const healthy = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(5_000) })
        .then((response) => response.ok)
        .catch(() => false)
      if (!healthy) skipped.push({ name, reason: `임베딩 서버가 응답하지 않는다 (${baseUrl})` })
      else providers.push({ name, embedder: createBgeM3Embedder({ baseUrl }) })
    } else {
      skipped.push({ name, reason: '모르는 모델' })
    }
  }
  return { providers, skipped }
}

type PreparedDocument = { document: EvalDocument; chunks: EmbeddingChunk[]; inputs: string[] }

/** 워커의 임베딩 잡과 같은 규칙: 본문이 있으면 본문의 청크, YouTube와 본문 없는 글은 제목·설명. */
function prepare(document: EvalDocument): PreparedDocument {
  const video = youtubeVideoIdOf(document.url) !== null
  const chunks = embeddingChunksOf({
    title: document.title,
    description: document.description,
    body: video ? null : document.body,
  })
  return {
    document,
    chunks,
    inputs: chunks.map((chunk) => embeddingInputOf(document.title, chunk)),
  }
}

type EmbeddingStats = {
  calls: number
  texts: number
  chars: number
  inputTokens: number
  costMicroUsd: number
  /** 호출마다 처음 잰 시간의 합. */
  totalMs: number
  /** 이번 실행에서 일시 오류(요청 제한 등)로 다시 부른 횟수. */
  retries: number
  /** 이번 실행에서 캐시에서 읽은 호출 수. */
  fromCache: number
}

const emptyStats = (): EmbeddingStats => ({
  calls: 0,
  texts: 0,
  chars: 0,
  inputTokens: 0,
  costMicroUsd: 0,
  totalMs: 0,
  fromCache: 0,
  retries: 0,
})

type Embedded = {
  provider: Provider
  documentVectors: Map<string, number[][]>
  queryVectors: Map<string, number[]>
  documents: EmbeddingStats
  queries: EmbeddingStats & { latenciesMs: number[] }
}

async function embedAll(
  provider: Provider,
  prepared: readonly PreparedDocument[],
  queries: readonly EvalQuery[],
): Promise<Embedded | Skipped> {
  const { embedder } = provider
  const cache = openCache(embedder.model)

  const documentJobs = prepared
    .filter((item) => item.inputs.length > 0)
    .map((item) => ({ id: item.document.id, texts: item.inputs, kind: 'document' as const }))
  const queryJobs = queries.map((query) => ({
    id: query.id,
    texts: [query.query],
    kind: 'query' as const,
  }))

  if (provider.name === 'gemini') {
    const uncachedChars = [...documentJobs, ...queryJobs]
      .filter((job) => cache.get(cache.keyOf(job.kind, job.texts)) === undefined)
      .reduce((sum, job) => sum + job.texts.reduce((chars, text) => chars + text.length, 0), 0)
    const estimateUsd =
      (uncachedChars * ESTIMATE_TOKENS_PER_CHAR * GEMINI_USD_PER_MILLION_TOKENS) / 1_000_000
    console.log(
      `  Gemini 호출 전 어림: 새로 보낼 글자 ${uncachedChars}, 최대 약 $${estimateUsd.toFixed(4)}`,
    )
    if (estimateUsd > GEMINI_BUDGET_USD) {
      return { name: provider.name, reason: `어림한 비용이 $${GEMINI_BUDGET_USD}를 넘는다` }
    }
  } else {
    // 첫 호출은 모델을 데우는 데 쓴다 — 재는 시간에 넣지 않는다.
    await embedWithRetry(embedder, ['warm up'], 'query')
  }

  async function run(job: { texts: string[]; kind: EmbedKind }, stats: EmbeddingStats) {
    const key = cache.keyOf(job.kind, job.texts)
    let entry = cache.get(key)
    if (entry) {
      stats.fromCache += 1
    } else {
      const result = await embedWithRetry(embedder, job.texts, job.kind)
      entry = {
        vectors: result.vectors,
        inputTokens: result.inputTokens,
        costMicroUsd: result.costMicroUsd,
        ms: result.ms,
      }
      cache.set(key, entry)
      stats.retries += result.retries
    }
    stats.calls += 1
    stats.texts += job.texts.length
    stats.chars += job.texts.reduce((sum, text) => sum + text.length, 0)
    stats.inputTokens += entry.inputTokens
    stats.costMicroUsd += entry.costMicroUsd
    stats.totalMs += entry.ms
    return entry
  }

  const documents = emptyStats()
  const documentVectors = new Map<string, number[][]>()
  for (const job of documentJobs) {
    documentVectors.set(job.id, (await run(job, documents)).vectors)
  }
  cache.flush()

  const queryStats = { ...emptyStats(), latenciesMs: [] as number[] }
  const queryVectors = new Map<string, number[]>()
  for (const job of queryJobs) {
    const entry = await run(job, queryStats)
    queryVectors.set(job.id, entry.vectors[0]!)
    queryStats.latenciesMs.push(entry.ms)
  }
  cache.flush()

  return { provider, documentVectors, queryVectors, documents, queries: queryStats }
}

// ── DB에 넣고 지우기 ────────────────────────────────────────────────────────────────

/** 문서 ID에서 정해지는 저장 시각 — 점수가 같을 때의 순서가 실행마다 같게 한다. */
function savedAtOf(documentId: string): Date {
  const hash = createHash('sha256').update(documentId).digest().readUInt32BE(0)
  return new Date(Date.UTC(2026, 10, 1) - (hash % 10_000_000) * 1_000)
}

type Arm = { userId: string; documentIdOf: Map<string, string> }

function batchesOf<T>(items: readonly T[], size: number): T[][] {
  const batches: T[][] = []
  for (let at = 0; at < items.length; at += size) batches.push(items.slice(at, at + size))
  return batches
}

/** 일회용 사용자를 만들고 문서 묶음을 그 사용자의 콘텐츠로 넣는다. `embedded` 가 있으면 청크도. */
async function loadArm(
  db: Db,
  prepared: readonly PreparedDocument[],
  embedded: Embedded | null,
): Promise<Arm> {
  const [user] = await db.drizzle
    .insert(users)
    .values({ email: `${EVAL_EMAIL_PREFIX}${randomUUID()}@example.com` })
    .returning({ id: users.id })
  const userId = user!.id
  const documentIdOf = new Map<string, string>()

  for (const batch of batchesOf(prepared, 50)) {
    const rows = await db.drizzle
      .insert(contents)
      .values(
        batch.map(({ document, chunks }) => ({
          userId,
          url: document.url,
          normalizedUrl: normalizeUrl(document.url),
          domain: domainOf(document.url),
          title: document.title,
          description: document.description,
          source: 'web' as const,
          extractionLevel: document.body === null ? ('metadata_only' as const) : ('full' as const),
          embeddingStatus:
            embedded === null
              ? ('waiting' as const)
              : chunks.length === 0
                ? ('no_content' as const)
                : ('done' as const),
          resurfacingIncluded: false,
          savedAt: savedAtOf(document.id),
        })),
      )
      .returning({ id: contents.id, url: contents.url })
    const idByUrl = new Map(rows.map((row) => [row.url, row.id]))

    for (const { document } of batch) documentIdOf.set(idByUrl.get(document.url)!, document.id)

    const bodies = batch.filter(({ document }) => document.body !== null)
    if (bodies.length > 0) {
      await db.drizzle.insert(contentBodies).values(
        bodies.map(({ document }) => ({
          contentId: idByUrl.get(document.url)!,
          text: document.body!,
        })),
      )
    }

    if (embedded !== null) {
      const chunkRows = batch.flatMap(({ document, chunks }) => {
        const vectors = embedded.documentVectors.get(document.id) ?? []
        if (vectors.length !== chunks.length) throw new Error(`벡터 수가 다르다: ${document.id}`)
        return chunks.map((chunk, index) => ({
          contentId: idByUrl.get(document.url)!,
          userId,
          chunkIndex: chunk.index,
          source: chunk.source,
          text: chunk.text,
          startOffset: chunk.start,
          endOffset: chunk.end,
          embedding: vectors[index]!,
          model: embedded.provider.embedder.model,
        }))
      })
      for (const rows of batchesOf(chunkRows, 40)) {
        await db.drizzle.insert(contentChunks).values(rows)
      }
    }
  }
  return { userId, documentIdOf }
}

/** 일회용 사용자를 지운다. 콘텐츠·본문·청크는 함께 지워진다(cascade). */
async function cleanup(db: Db): Promise<number> {
  const result = await db.drizzle.execute(
    sql`delete from ${users} where ${users.email} like ${`${EVAL_EMAIL_PREFIX}%@example.com`}`,
  )
  return result.rowCount ?? 0
}

// ── 비교용 키워드 엔진: 부분 문자열 일치 ────────────────────────────────────────────

const textArray = (values: string[]): SQL =>
  sql`array[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  )}]::text[]`

const likePatternOf = (term: string): string =>
  `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`

/**
 * 부분 문자열 일치(`ILIKE '%단어%'`)로 찾는 키워드 검색. 대안 엔진 pg_bigm과 pg_trgm이 인덱스로
 * 빠르게 해 주는 질의가 이것이다 — 여기서는 인덱스 없이 돌려 **결과의 품질만** 본다(문서가
 * 200여 개라 속도는 의미가 없다). 단어 조건(모두 들어 있어야 한다)과 가중치·정렬은
 * `search/keyword.ts` 와 같게 맞췄다. 운영 코드가 아니다.
 */
async function likeSearch(db: Db, userId: string, terms: string[]): Promise<string[]> {
  if (terms.length === 0) return []
  const patterns = terms.map(likePatternOf)
  const meta = sql`concat_ws(' ', ${contents.title}, ${contents.description}, ${contents.url}, ${contents.domain}, ${contents.note}, ${contents.summary}, (${contents.summaryPoints})::text)`
  const result = await db.drizzle.execute(sql`
    with patterns as (
      select pattern, ordinality as term from unnest(${textArray(patterns)}) with ordinality as p(pattern)
    ),
    hits as (
      select ${contents.id} as content_id, patterns.term, 2 as weight
      from ${contents}, patterns
      where ${contents.userId} = ${userId} and ${meta} ilike patterns.pattern
      union all
      select ${contentBodies.contentId}, patterns.term, 1
      from ${contentBodies}
      join ${contents} on ${contents.id} = ${contentBodies.contentId}, patterns
      where ${contents.userId} = ${userId} and ${contentBodies.text} ilike patterns.pattern
    ),
    matched as (
      select content_id, sum(weight) as score
      from hits
      group by content_id
      having count(distinct term) = ${terms.length}::int
    )
    select ${contents.id} as id
    from matched
    join ${contents} on ${contents.id} = matched.content_id
    where ${contents.archiveState} <> 'trashed'
    order by
      matched.score + 4 * (
        select count(*) from patterns where ${contents.title} ilike patterns.pattern
      ) desc,
      ${contents.savedAt} desc,
      ${contents.id} desc
    limit ${RESULT_LIMIT}::int
  `)
  return (result.rows as { id: string }[]).map((row) => row.id)
}

// ── 평가 ────────────────────────────────────────────────────────────────────────────

type RunResult = {
  overall: Metrics
  noRelevant: NoRelevantMetrics
  byCategory: Record<string, Metrics>
}

function summarize(
  queries: readonly EvalQuery[],
  ranked: ReadonlyMap<string, string[]>,
): RunResult {
  const outcomeOf = (query: EvalQuery): QueryOutcome => ({
    ranked: ranked.get(query.id) ?? [],
    relevance: query.relevant,
  })
  const outcomes = queries.map(outcomeOf)
  const byCategory: Record<string, Metrics> = {}
  for (const category of QUERY_CATEGORIES) {
    if (category === 'no_relevant') continue
    byCategory[category] = aggregate(
      queries.filter((query) => query.category === category).map(outcomeOf),
    )
  }
  return { overall: aggregate(outcomes), noRelevant: aggregateNoRelevant(outcomes), byCategory }
}

type Search = (query: EvalQuery) => Promise<string[]>

/** 쿼리마다 검색을 돌려 문서 ID의 순위를 모은다. */
async function rankAll(
  queries: readonly EvalQuery[],
  arm: Arm,
  search: Search,
): Promise<Map<string, string[]>> {
  const ranked = new Map<string, string[]>()
  // 몇 개씩 함께 돌린다 — 결과는 쿼리마다 따로라 순서와 무관하다.
  for (const batch of batchesOf(queries, SEARCH_CONCURRENCY)) {
    await Promise.all(
      batch.map(async (query) => {
        const contentIds = await search(query)
        ranked.set(
          query.id,
          contentIds.map((id) => arm.documentIdOf.get(id) ?? `?${id}`),
        )
      }),
    )
  }
  return ranked
}

const round = (value: number, digits = 3): number => Number(value.toFixed(digits))

function roundMetrics<T extends Record<string, number>>(metrics: T): T {
  return Object.fromEntries(Object.entries(metrics).map(([key, value]) => [key, round(value)])) as T
}

function roundRun(run: RunResult): RunResult {
  return {
    overall: roundMetrics(run.overall),
    noRelevant: roundMetrics(run.noRelevant),
    byCategory: Object.fromEntries(
      Object.entries(run.byCategory).map(([category, metrics]) => [
        category,
        roundMetrics(metrics),
      ]),
    ),
  }
}

const distributionOf = (values: number[]) => ({
  count: values.length,
  min: percentileOf(values, 0),
  p10: percentileOf(values, 0.1),
  p25: percentileOf(values, 0.25),
  p50: percentileOf(values, 0.5),
  p75: percentileOf(values, 0.75),
  p90: percentileOf(values, 0.9),
  max: percentileOf(values, 1),
})

function row(cells: (string | number)[]): string {
  return `| ${cells.join(' | ')} |`
}

function metricsRow(label: string, run: RunResult): string {
  const { overall, noRelevant } = run
  return row([
    label,
    overall.recallAt5.toFixed(3),
    overall.recallAt10.toFixed(3),
    overall.mrrAt10.toFixed(3),
    overall.ndcgAt10.toFixed(3),
    overall.targetHitAt10.toFixed(3),
    overall.meanResults.toFixed(1),
    `${Math.round(noRelevant.falsePositiveRate * noRelevant.queries)}/${noRelevant.queries}`,
    noRelevant.meanResults.toFixed(1),
  ])
}

const METRICS_HEADER = [
  row([
    '구성',
    'Recall@5',
    'Recall@10',
    'MRR@10',
    'nDCG@10',
    '정답 글 @10',
    '결과 수',
    '없는 것에 결과',
    '그때 결과 수',
  ]),
  row(['---', '---', '---', '---', '---', '---', '---', '---', '---']),
].join('\n')

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) {
    console.error('DATABASE_URL이 없습니다. 루트 .env 를 만들고 docker compose로 DB를 띄우세요.')
    process.exit(1)
  }

  const set = loadEvalSet()
  const prepared = set.documents.map(prepare)
  const chunkCount = prepared.reduce((sum, item) => sum + item.chunks.length, 0)
  console.log(
    `평가 세트: 문서 ${set.documents.length}개(청크 ${chunkCount}개), 쿼리 ${set.queries.length}개 — ${set.status}`,
  )

  const { providers, skipped } = await providersOf()
  const embeddedList: Embedded[] = []
  for (const provider of providers) {
    console.log(`임베딩: ${provider.embedder.model}`)
    try {
      const embedded = await embedAll(provider, prepared, set.queries)
      if ('reason' in embedded) skipped.push(embedded)
      else embeddedList.push(embedded)
    } catch (error) {
      // 오류 객체는 싣지 않는다 — 요청(키, 글)이 딸려 나올 수 있다.
      const reason = error instanceof EmbedderError ? error.reason : 'unexpected'
      skipped.push({ name: provider.name, reason: `임베딩 실패: ${reason}` })
    }
  }
  for (const item of skipped) console.log(`건너뜀: ${item.name} — ${item.reason}`)

  const db = createDb(connectionString, { statementTimeoutMs: 60_000 })
  const output: Record<string, unknown> = {}
  try {
    const stale = await cleanup(db)
    if (stale > 0) console.log(`지난 실행이 남긴 일회용 사용자 ${stale}명을 지웠다`)

    const extensions = await db.drizzle.execute(sql`
      select name, default_version as available, installed_version as installed
      from pg_available_extensions
      where name in ('pgroonga', 'pg_bigm', 'pg_trgm', 'vector')
      order by name
    `)
    const version = await db.drizzle.execute(sql`show server_version`)

    // ── 키워드 ──
    const keywordArm = await loadArm(db, prepared, null)
    const runs: Record<string, RunResult> = {}
    const rankings: Record<string, Map<string, string[]>> = {}

    const record = async (id: string, arm: Arm, search: Search): Promise<RunResult> => {
      const ranked = await rankAll(set.queries, arm, search)
      rankings[id] = ranked
      runs[id] = summarize(set.queries, ranked)
      return runs[id]
    }

    await record('keyword:pgroonga', keywordArm, async (query) => {
      const found = await keywordSearch(db, {
        userId: keywordArm.userId,
        terms: uniqueTerms(query.query),
        limit: RESULT_LIMIT,
        offset: 0,
      })
      return found.items.map((item) => item.row.id)
    })
    await record('keyword:like', keywordArm, (query) =>
      likeSearch(db, keywordArm.userId, uniqueTerms(query.query)),
    )

    // ── 모델마다: 의미, 결합, 값 바꿔 보기 ──
    const embeddingReport: Record<string, unknown> = {}
    const similarityReport: Record<string, unknown> = {}
    const sweeps: Record<string, unknown> = {}
    const chosenThresholds: Record<string, number> = {}

    for (const embedded of embeddedList) {
      const { provider } = embedded
      const model = provider.embedder.model
      const arm = await loadArm(db, prepared, embedded)
      const vectorOf = (query: EvalQuery) => embedded.queryVectors.get(query.id)!

      const semantic =
        (minSimilarity: number, maxContents = SEMANTIC_MAX_CONTENTS): Search =>
        async (query) => {
          if (!wantsSemanticSearch(query.query)) return []
          const hits = await semanticSearch(db, {
            userId: arm.userId,
            vector: vectorOf(query),
            model,
            minSimilarity,
            maxContents,
          })
          return hits.map((hit) => hit.contentId)
        }
      const hybrid =
        (params: { minSimilarity: number; keywordWindow?: number; rrfK?: number }): Search =>
        async (query) => {
          const terms = uniqueTerms(query.query)
          if (!wantsSemanticSearch(query.query)) {
            const found = await keywordSearch(db, {
              userId: arm.userId,
              terms,
              limit: RESULT_LIMIT,
              offset: 0,
            })
            return found.items.map((item) => item.row.id)
          }
          const found = await hybridSearch(db, {
            userId: arm.userId,
            terms,
            vector: vectorOf(query),
            model,
            limit: RESULT_LIMIT,
            offset: 0,
            ...params,
          })
          return found.items.map((item) => item.row.id)
        }

      // 유사도의 분포: 기준 없이 모든 문서와의 유사도를 받아, 정답 글과 그 밖을 나눠 본다.
      const targetSimilarities: number[] = []
      const bestOtherSimilarities: number[] = []
      const noRelevantTop: number[] = []
      /** 쿼리마다: 가장 가까운 정답 글의 유사도 − 가장 가까운 무관한 글의 유사도. */
      const margins: number[] = []
      for (const query of set.queries) {
        const hits = await semanticSearch(db, {
          userId: arm.userId,
          vector: vectorOf(query),
          model,
          minSimilarity: -1,
          maxContents: set.documents.length,
        })
        const scored = hits.map((hit) => ({
          id: arm.documentIdOf.get(hit.contentId)!,
          similarity: hit.similarity,
        }))
        const others = scored.filter((hit) => query.relevant[hit.id] === undefined)
        if (query.category === 'no_relevant') {
          if (scored[0]) noRelevantTop.push(scored[0].similarity)
          continue
        }
        for (const hit of scored) {
          if (query.relevant[hit.id] === 2) targetSimilarities.push(hit.similarity)
        }
        if (others[0]) bestOtherSimilarities.push(others[0].similarity)
        const bestTarget = scored.find((hit) => query.relevant[hit.id] === 2)
        if (bestTarget && others[0]) margins.push(bestTarget.similarity - others[0].similarity)
      }
      similarityReport[model] = {
        note: '콘텐츠마다 가장 가까운 청크의 코사인 유사도',
        target: roundMetrics(distributionOf(targetSimilarities) as Record<string, number>),
        bestNonRelevant: roundMetrics(
          distributionOf(bestOtherSimilarities) as Record<string, number>,
        ),
        noRelevantQueryTop: roundMetrics(distributionOf(noRelevantTop) as Record<string, number>),
        targetMinusBestNonRelevant: {
          ...roundMetrics(distributionOf(margins) as Record<string, number>),
          /** 무관한 글이 정답 글보다 가깝거나 거의 같은 쿼리의 수 (차이 0.02, 0.05 미만). */
          below002: margins.filter((margin) => margin < 0.02).length,
          below005: margins.filter((margin) => margin < 0.05).length,
        },
      }

      // 유사도 기준을 바꿔 가며.
      const thresholdSweep: Record<string, unknown>[] = []
      let best = { minSimilarity: THRESHOLDS[0]!, ndcg: -1 }
      let bestQuiet = null as { minSimilarity: number; ndcg: number } | null
      for (const minSimilarity of THRESHOLDS) {
        const semanticRun = summarize(
          set.queries,
          await rankAll(set.queries, arm, semantic(minSimilarity)),
        )
        const hybridRun = summarize(
          set.queries,
          await rankAll(set.queries, arm, hybrid({ minSimilarity })),
        )
        thresholdSweep.push({
          minSimilarity,
          semantic: roundRun(semanticRun),
          hybrid: roundRun(hybridRun),
        })
        // 같으면 더 높은 기준을 고른다 — 딸려 나오는 결과가 적다.
        const ndcg = hybridRun.overall.ndcgAt10
        if (ndcg >= best.ndcg - 1e-9) best = { minSimilarity, ndcg }
        if (
          hybridRun.noRelevant.falsePositiveRate === 0 &&
          (bestQuiet === null || ndcg >= bestQuiet.ndcg - 1e-9)
        ) {
          bestQuiet = { minSimilarity, ndcg }
        }
      }
      // 고르는 규칙: 관련 글이 없는 쿼리에 아무것도 내지 않는 기준 가운데 nDCG가 가장 높은 것.
      // 그런 기준이 없으면 nDCG가 가장 높은 것.
      const chosen = thresholdOverrides.get(provider.name) ?? (bestQuiet ?? best).minSimilarity
      chosenThresholds[model] = chosen

      const start = START_MIN_SIMILARITY
      await record(`semantic:${provider.name}@${start}`, arm, semantic(start))
      await record(`hybrid:${provider.name}@${start}`, arm, hybrid({ minSimilarity: start }))
      if (chosen !== start) {
        await record(`semantic:${provider.name}@${chosen}`, arm, semantic(chosen))
        await record(`hybrid:${provider.name}@${chosen}`, arm, hybrid({ minSimilarity: chosen }))
      }

      const rrfSweep: Record<string, unknown>[] = []
      for (const rrfK of RRF_KS) {
        const run = summarize(
          set.queries,
          await rankAll(set.queries, arm, hybrid({ minSimilarity: chosen, rrfK })),
        )
        rrfSweep.push({ rrfK, hybrid: roundRun(run) })
      }
      const windowSweep: Record<string, unknown>[] = []
      for (const keywordWindow of KEYWORD_WINDOWS) {
        const run = summarize(
          set.queries,
          await rankAll(set.queries, arm, hybrid({ minSimilarity: chosen, keywordWindow })),
        )
        windowSweep.push({ keywordWindow, hybrid: roundRun(run) })
      }
      sweeps[model] = {
        startMinSimilarity: start,
        configuredMinSimilarity: semanticMinSimilarityOf(model),
        bestMinSimilarityByHybridNdcg: best.minSimilarity,
        bestMinSimilarityWithoutFalsePositives: bestQuiet?.minSimilarity ?? null,
        chosenMinSimilarity: chosen,
        minSimilarity: thresholdSweep,
        rrfK: rrfSweep,
        keywordWindow: windowSweep,
      }

      const latencies = embedded.queries.latenciesMs
      embeddingReport[model] = {
        provider: provider.name,
        dimensions: EMBEDDING_DIMENSIONS,
        documents: {
          contents: embedded.documentVectors.size,
          chunks: embedded.documents.texts,
          chars: embedded.documents.chars,
          inputTokens: embedded.documents.inputTokens,
          costMicroUsd: embedded.documents.costMicroUsd,
          wallClockMs: embedded.documents.totalMs,
          msPerChunk: round(embedded.documents.totalMs / embedded.documents.texts, 1),
          readFromCacheThisRun: embedded.documents.fromCache,
          retriesThisRun: embedded.documents.retries,
        },
        queries: {
          count: embedded.queries.calls,
          chars: embedded.queries.chars,
          inputTokens: embedded.queries.inputTokens,
          costMicroUsd: embedded.queries.costMicroUsd,
          latencyMs: {
            p50: percentileOf(latencies, 0.5),
            p95: percentileOf(latencies, 0.95),
            max: percentileOf(latencies, 1),
          },
          overTimeout: latencies.filter((ms) => ms > QUERY_EMBED_TIMEOUT_MS).length,
          readFromCacheThisRun: embedded.queries.fromCache,
          retriesThisRun: embedded.queries.retries,
        },
      }
    }

    // ── 출력 ──
    const headline = Object.keys(runs)
    const perQuery = set.queries.map((query) => {
      const targets = Object.entries(query.relevant)
        .filter(([, grade]) => grade === 2)
        .map(([id]) => id)
      /** 찾으려는 글이 처음 나온 순위. 받은 결과 안에 없으면 null. */
      const rankIn = (id: string) => {
        const ranked = rankings[id]!.get(query.id) ?? []
        const index = ranked.findIndex((documentId) => targets.includes(documentId))
        return index === -1 ? null : index + 1
      }
      return {
        id: query.id,
        category: query.category,
        targetRank: Object.fromEntries(headline.map((id) => [id, rankIn(id)])),
        resultCount: Object.fromEntries(
          headline.map((id) => [id, (rankings[id]!.get(query.id) ?? []).length]),
        ),
      }
    })

    const countBy = <T>(items: readonly T[], keyOf: (item: T) => string) =>
      items.reduce<Record<string, number>>((counts, item) => {
        counts[keyOf(item)] = (counts[keyOf(item)] ?? 0) + 1
        return counts
      }, {})

    Object.assign(output, {
      meta: {
        ranAt: new Date().toISOString(),
        evalSetStatus: set.status,
        documents: {
          count: set.documents.length,
          byLang: countBy(set.documents, (document) => document.lang),
          byKind: countBy(set.documents, (document) => document.kind),
          withoutBody: set.documents.filter((document) => document.body === null).length,
          multiChunk: prepared.filter((item) => item.chunks.length > 1).length,
          chunks: chunkCount,
          bodyChars: set.documents.reduce((sum, document) => sum + (document.body?.length ?? 0), 0),
        },
        queries: {
          count: set.queries.length,
          byCategory: countBy(set.queries, (query) => query.category),
          byLang: countBy(set.queries, (query) => query.lang),
        },
        resultLimit: RESULT_LIMIT,
        constants: {
          RRF_K,
          HYBRID_KEYWORD_WINDOW,
          SEMANTIC_MAX_CONTENTS,
          EMBEDDING_CHUNK_MAX_CHARS,
          EMBEDDING_CHUNK_OVERLAP_CHARS,
          EMBEDDING_MAX_CHUNKS,
          EMBEDDING_DIMENSIONS,
        },
        postgres: {
          version: (version.rows[0] as { server_version: string }).server_version,
          extensions: extensions.rows,
        },
        skipped,
      },
      embedding: embeddingReport,
      similarity: similarityReport,
      chosenMinSimilarity: chosenThresholds,
      runs: Object.fromEntries(Object.entries(runs).map(([id, run]) => [id, roundRun(run)])),
      sweeps,
      perQuery,
    })

    console.log(
      `\n## 전체 (관련 문서가 있는 쿼리 ${runs['keyword:pgroonga']!.overall.queries}개)\n`,
    )
    console.log(METRICS_HEADER)
    for (const id of headline) console.log(metricsRow(id, runs[id]!))

    console.log('\n## 분류별 nDCG@10 / 정답 글 @10\n')
    const categories = QUERY_CATEGORIES.filter((category) => category !== 'no_relevant')
    console.log(row(['구성', ...categories]))
    console.log(row(['---', ...categories.map(() => '---')]))
    for (const id of headline) {
      console.log(
        row([
          id,
          ...categories.map((category) => {
            const metrics = runs[id]!.byCategory[category]!
            return `${metrics.ndcgAt10.toFixed(2)} / ${metrics.targetHitAt10.toFixed(2)}`
          }),
        ]),
      )
    }

    for (const [model, sweep] of Object.entries(sweeps)) {
      const { minSimilarity, rrfK, keywordWindow } = sweep as {
        minSimilarity: { minSimilarity: number; semantic: RunResult; hybrid: RunResult }[]
        rrfK: { rrfK: number; hybrid: RunResult }[]
        keywordWindow: { keywordWindow: number; hybrid: RunResult }[]
      }
      console.log(`\n## ${model} — 유사도 기준 (결합)\n`)
      console.log(METRICS_HEADER)
      for (const item of minSimilarity) {
        console.log(metricsRow(item.minSimilarity.toFixed(3), item.hybrid))
      }
      console.log(`\n## ${model} — 유사도 기준 (의미만)\n`)
      console.log(METRICS_HEADER)
      for (const item of minSimilarity) {
        console.log(metricsRow(item.minSimilarity.toFixed(3), item.semantic))
      }
      console.log(`\n## ${model} — RRF k (기준 ${chosenThresholds[model]})\n`)
      console.log(METRICS_HEADER)
      for (const item of rrfK) console.log(metricsRow(`k=${item.rrfK}`, item.hybrid))
      console.log(`\n## ${model} — 키워드 창 (기준 ${chosenThresholds[model]})\n`)
      console.log(METRICS_HEADER)
      for (const item of keywordWindow) {
        console.log(metricsRow(`창=${item.keywordWindow}`, item.hybrid))
      }
    }
    console.log('\n## 임베딩\n')
    console.log(JSON.stringify(embeddingReport, null, 2))
    console.log('\n## 유사도 분포\n')
    console.log(JSON.stringify(similarityReport, null, 2))
  } finally {
    const removed = await cleanup(db).catch(() => -1)
    console.log(
      removed === -1
        ? '\n일회용 사용자를 지우지 못했다 — 다음 실행이 지운다'
        : `\n일회용 사용자 ${removed}명을 지웠다`,
    )
    await db.close()
  }

  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`)
  console.log(`결과: ${outPath}`)
}

await main()
