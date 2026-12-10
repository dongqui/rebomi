import {
  BatchClientError,
  type BatchCreateInput,
  type BatchItemError,
  type BatchResult,
  type BatchSnapshot,
  type BatchState,
  type GeminiBatchClient,
} from './types.js'

const BASE = 'https://generativelanguage.googleapis.com/v1beta'

/** 배치를 만드는 요청은 본문이 크다(수 MB). 넉넉히 기다린다. */
const CREATE_TIMEOUT_MS = 120_000
/** 끝난 배치의 답에는 결과가 통째로 들어 있다 — 임베딩이면 벡터 수백 개다. */
const GET_TIMEOUT_MS = 120_000
const SHORT_TIMEOUT_MS = 30_000

/** 표시 이름으로 찾을 때 넘겨 보는 쪽수의 상한. 한 쪽에 100개다. */
const LIST_MAX_PAGES = 10

export type GeminiBatchClientOptions = {
  apiKey: string
  /** 테스트가 갈아끼운다. */
  fetch?: typeof fetch
}

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const objectAt = (value: unknown, key: string): Json | undefined => {
  if (!isObject(value)) return undefined
  const found = value[key]
  return isObject(found) ? found : undefined
}

const stringAt = (value: unknown, ...keys: string[]): string | undefined => {
  if (!isObject(value)) return undefined
  for (const key of keys) {
    const found = value[key]
    if (typeof found === 'string' && found !== '') return found
  }
  return undefined
}

const STATES: Record<string, BatchState> = {
  PENDING: 'pending',
  RUNNING: 'running',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
}

/**
 * 제공자의 상태 글자를 읽는다. 문서마다 앞머리가 다르다(`JOB_STATE_SUCCEEDED`,
 * `BATCH_STATE_SUCCEEDED`) — 끝의 낱말만 본다. 모르는 값은 아직 끝나지 않은 것으로 본다.
 */
export function batchStateOf(raw: string): BatchState {
  const word = raw.slice(raw.lastIndexOf('_') + 1).toUpperCase()
  return STATES[word] ?? 'pending'
}

/** 결과 목록이 들어 있을 수 있는 필드 이름. 요약과 임베딩이 다르고 문서마다도 다르다. */
const RESULT_KEYS = [
  'inlinedResponses',
  'inlinedEmbedContentResponses',
  'inlined_responses',
  'inlined_embed_content_responses',
]

/** `container` 바로 아래에서 결과 목록을 찾는다. 목록이 한 겹 더 싸여 있어도 읽는다. */
function inlinedIn(container: unknown): unknown[] | null {
  if (!isObject(container)) return null
  for (const key of RESULT_KEYS) {
    const found = container[key]
    if (Array.isArray(found)) return found
    if (isObject(found)) {
      for (const inner of RESULT_KEYS) {
        const list = found[inner]
        if (Array.isArray(list)) return list
      }
    }
  }
  return null
}

const errorOf = (raw: unknown): BatchItemError | undefined => {
  if (!isObject(raw)) return undefined
  return {
    code: typeof raw.code === 'number' ? raw.code : undefined,
    status: typeof raw.status === 'string' ? raw.status : undefined,
    message: typeof raw.message === 'string' ? raw.message : undefined,
  }
}

const resultOf = (raw: unknown): BatchResult => {
  if (!isObject(raw)) return {}
  const key = stringAt(objectAt(raw, 'metadata'), 'key') ?? stringAt(raw, 'key')
  const error = errorOf(raw.error)
  return {
    ...(key === undefined ? {} : { key }),
    ...(error ? { error } : {}),
    ...(error || raw.response === undefined ? {} : { response: raw.response }),
  }
}

/**
 * `GET batches/…` 의 답을 읽는다. 답의 모양이 문서마다 다르다 — 아는 모양을 모두 받는다:
 *
 * - 상태: `metadata.state`(장기 실행 작업의 모양), 맨 위의 `state`, 그것도 없으면 `done` 과 `error`.
 * - 결과: `response`·`dest`·`output`·`metadata.output` 아래의 `inlinedResponses`
 *   (임베딩은 `inlinedEmbedContentResponses`). 목록이 같은 이름으로 한 겹 더 싸여 있기도 하다.
 * - 항목: `{ response }` 또는 `{ error }`, 열쇠는 `metadata.key`(없을 수 있다).
 */
export function batchSnapshotOf(data: unknown, fallbackName: string): BatchSnapshot {
  const root = isObject(data) ? data : {}
  const metadata = objectAt(root, 'metadata')

  const rawState =
    stringAt(metadata, 'state') ??
    stringAt(root, 'state') ??
    (root.done === true ? (root.error ? 'FAILED' : 'SUCCEEDED') : 'PENDING')
  const state = batchStateOf(rawState)

  const response = objectAt(root, 'response')
  const containers: unknown[] = [
    response,
    objectAt(response, 'output'),
    objectAt(root, 'dest'),
    objectAt(root, 'output'),
    objectAt(metadata, 'output'),
    objectAt(metadata, 'dest'),
    root,
  ]
  let list: unknown[] = []
  for (const container of containers) {
    const found = inlinedIn(container)
    if (found) {
      list = found
      break
    }
  }

  return {
    name: stringAt(root, 'name') ?? stringAt(metadata, 'name') ?? fallbackName,
    state,
    providerState: rawState,
    results: list.map(resultOf),
  }
}

/**
 * Gemini Batch API를 REST로 부른다 (SDK 없음 — 요약·임베딩과 같다). 요청은 파일이 아니라
 * 본문에 실어 보낸다(인라인, 20MB 미만).
 *
 * 2026-12-10 공식 문서 기준: 만들기 `POST models/{model}:batchGenerateContent`,
 * `POST models/{model}:asyncBatchEmbedContent`, 보기 `GET batches/{id}`, 취소
 * `POST batches/{id}:cancel`, 목록 `GET batches`. 답의 모양은 `batchSnapshotOf` 가 읽는다.
 */
export function createGeminiBatchClient(options: GeminiBatchClientOptions): GeminiBatchClient {
  const doFetch = options.fetch ?? fetch

  async function call(
    method: 'GET' | 'POST',
    path: string,
    timeoutMs: number,
    body?: unknown,
  ): Promise<unknown> {
    let response: Response
    try {
      response = await doFetch(`${BASE}/${path}`, {
        method,
        headers: { 'content-type': 'application/json', 'x-goog-api-key': options.apiKey },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch {
      // 오류 객체를 싣지 않는다 — 요청(키, 글)이 딸려 나올 수 있다.
      throw new BatchClientError('unknown', 'network')
    }

    if (!response.ok) {
      // 요청 제한과 서버 쪽 오류는 다시 한다. 그 밖의 4xx(잘못된 키·요청)는 다시 해도 같다.
      const transient = response.status === 429 || response.status >= 500
      throw new BatchClientError(transient ? 'transient' : 'permanent', `http_${response.status}`)
    }

    try {
      return (await response.json()) as unknown
    } catch {
      throw new BatchClientError('unknown', 'invalid_json')
    }
  }

  async function create(method: string, input: BatchCreateInput): Promise<{ name: string }> {
    const data = await call('POST', `models/${input.model}:${method}`, CREATE_TIMEOUT_MS, {
      batch: {
        display_name: input.displayName,
        input_config: {
          requests: {
            requests: input.requests.map(({ key, request }) => ({ request, metadata: { key } })),
          },
        },
      },
    })
    const name = stringAt(data, 'name') ?? stringAt(objectAt(data, 'metadata'), 'name')
    // 받았다는 답인데 이름이 없다 — 만들어졌는지 알 수 없다.
    if (!name) throw new BatchClientError('unknown', 'no_name')
    return { name }
  }

  return {
    createGenerate: (input) => create('batchGenerateContent', input),
    createEmbed: (input) => create('asyncBatchEmbedContent', input),

    async get(name) {
      return batchSnapshotOf(await call('GET', name, GET_TIMEOUT_MS), name)
    },

    async cancel(name) {
      await call('POST', `${name}:cancel`, SHORT_TIMEOUT_MS)
    },

    async findByDisplayName(displayName) {
      let pageToken: string | undefined
      for (let page = 0; page < LIST_MAX_PAGES; page += 1) {
        const query = new URLSearchParams({ pageSize: '100' })
        if (pageToken) query.set('pageToken', pageToken)
        const data = await call('GET', `batches?${query.toString()}`, SHORT_TIMEOUT_MS)
        if (!isObject(data)) return null

        const entries = [data.operations, data.batches].find(Array.isArray) ?? []
        for (const entry of entries as unknown[]) {
          const metadata = objectAt(entry, 'metadata')
          const shown =
            stringAt(metadata, 'displayName', 'display_name') ??
            stringAt(entry, 'displayName', 'display_name')
          if (shown !== displayName) continue
          const name = stringAt(entry, 'name') ?? stringAt(metadata, 'name')
          if (name) return { name }
        }

        pageToken = stringAt(data, 'nextPageToken')
        if (!pageToken) return null
      }
      return null
    },
  }
}
