import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

/*
 * 검색 평가 세트 (Issue #77): 저장소 루트 `eval/search/` 의 문서 묶음과 쿼리 100개.
 * 만든 방법과 한계는 `eval/search/README.md`.
 */

/** `eval/search/` 의 위치. 이 파일은 `apps/api/{src,dist}/search-eval/` 에 있다. */
export const EVAL_DIR = fileURLToPath(new URL('../../../../eval/search/', import.meta.url))

export const QUERY_CATEGORIES = [
  'exact_keyword',
  'paraphrase',
  'cross_lingual_ko_en',
  'cross_lingual_en_ko',
  'vague_recall',
  'typo_spacing',
  'mixed_language',
  'no_relevant',
] as const
export type QueryCategory = (typeof QUERY_CATEGORIES)[number]

const documentSchema = z.strictObject({
  id: z.string().regex(/^d\d{3}$/),
  lang: z.enum(['ko', 'en']),
  kind: z.enum(['article', 'blog', 'docs', 'recipe', 'product', 'social', 'video', 'reference']),
  url: z.url(),
  title: z.string().min(1).nullable(),
  description: z.string().min(1).nullable(),
  body: z.string().min(1).nullable(),
})
export type EvalDocument = z.infer<typeof documentSchema>

const querySchema = z.strictObject({
  id: z.string().regex(/^q\d{3}$/),
  category: z.enum(QUERY_CATEGORIES),
  /** 쿼리의 언어. `mixed` 는 한 쿼리에 한국어와 영어가 섞인 것. */
  lang: z.enum(['ko', 'en', 'mixed']),
  query: z.string().min(1),
  /** 문서 ID → 등급(2: 찾으려는 바로 그 글, 1: 부분적으로 관련). */
  relevant: z.record(z.string(), z.union([z.literal(1), z.literal(2)])),
  note: z.string().optional(),
})
export type EvalQuery = z.infer<typeof querySchema>

const queryFileSchema = z.strictObject({
  version: z.number().int(),
  /** 사람이 검토했는지. 검토 전에는 기계가 만든 것임을 밝힌다. */
  status: z.string(),
  authoredBy: z.string(),
  grades: z.record(z.string(), z.string()),
  queries: z.array(querySchema),
})

export type EvalSet = {
  status: string
  documents: EvalDocument[]
  queries: EvalQuery[]
}

export function loadEvalSet(dir: string = EVAL_DIR): EvalSet {
  const documents = readFileSync(`${dir}/corpus.jsonl`, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => documentSchema.parse(JSON.parse(line)))
  const file = queryFileSchema.parse(JSON.parse(readFileSync(`${dir}/queries.json`, 'utf8')))
  return { status: file.status, documents, queries: file.queries }
}
