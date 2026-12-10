import { describe, expect, it, vi } from 'vitest'
import { batchSnapshotOf, batchStateOf, createGeminiBatchClient } from './gemini-batch.js'
import { BatchClientError, pickBatchResult } from './types.js'

/*
 * Gemini Batch API의 REST 클라이언트. 실제 API를 부르지 않는다 — 문서에 적힌 답의 모양들을
 * 가짜 fetch로 돌려준다. 문서끼리 답의 모양이 달라 아는 모양을 모두 읽어야 한다.
 */

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

function clientWith(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const fetchSpy = vi.fn<typeof fetch>((input, init) =>
    Promise.resolve(respond(String(input), init ?? {})),
  )
  return { fetchSpy, client: createGeminiBatchClient({ apiKey: 'test-key', fetch: fetchSpy }) }
}

const failure = async (run: Promise<unknown>): Promise<BatchClientError> => {
  const error = await run.then(
    () => null,
    (thrown: unknown) => thrown,
  )
  expect(error).toBeInstanceOf(BatchClientError)
  return error as BatchClientError
}

const REQUESTS = [
  { key: 'a', request: { contents: [{ role: 'user', parts: [{ text: '하나' }] }] } },
  { key: 'b', request: { contents: [{ role: 'user', parts: [{ text: '둘' }] }] } },
]

describe('배치 만들기', () => {
  it('요약 배치는 batchGenerateContent로, 요청과 열쇠를 인라인으로 보낸다', async () => {
    const { client, fetchSpy } = clientWith(() => ok({ name: 'batches/abc' }))

    const created = await client.createGenerate({
      model: 'gemini-3.5-flash-lite',
      displayName: 'batch-1',
      requests: REQUESTS,
    })

    expect(created).toEqual({ name: 'batches/abc' })
    const [url, init] = fetchSpy.mock.calls[0]!
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:batchGenerateContent',
    )
    expect(init!.method).toBe('POST')
    // 키는 헤더로 보내고 주소에 싣지 않는다.
    expect((init!.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key')
    expect(JSON.parse(init!.body as string)).toEqual({
      batch: {
        display_name: 'batch-1',
        input_config: {
          requests: {
            requests: [
              { request: REQUESTS[0]!.request, metadata: { key: 'a' } },
              { request: REQUESTS[1]!.request, metadata: { key: 'b' } },
            ],
          },
        },
      },
    })
  })

  it('임베딩 배치는 asyncBatchEmbedContent로 보낸다', async () => {
    const { client, fetchSpy } = clientWith(() =>
      ok({ name: 'batches/emb', metadata: { state: 'BATCH_STATE_PENDING' } }),
    )

    const created = await client.createEmbed({
      model: 'gemini-embedding-2',
      displayName: 'batch-2',
      requests: REQUESTS,
    })

    expect(created.name).toBe('batches/emb')
    expect(fetchSpy.mock.calls[0]![0]).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:asyncBatchEmbedContent',
    )
  })

  it('요청 제한과 서버 오류는 transient, 그 밖의 4xx는 permanent다', async () => {
    for (const [status, kind] of [
      [429, 'transient'],
      [503, 'transient'],
      [400, 'permanent'],
      [403, 'permanent'],
    ] as const) {
      const { client } = clientWith(() => new Response('{}', { status }))
      const error = await failure(
        client.createGenerate({ model: 'm', displayName: 'd', requests: REQUESTS }),
      )
      expect(error.kind, String(status)).toBe(kind)
      expect(error.reason).toBe(`http_${status}`)
    }
  })

  it('닿았는지 알 수 없는 실패는 unknown이다 — 배치가 만들어졌을 수 있다', async () => {
    const network = createGeminiBatchClient({
      apiKey: 'test-key',
      fetch: () => Promise.reject(new Error('socket hang up test-key')),
    })
    const error = await failure(
      network.createGenerate({ model: 'm', displayName: 'd', requests: REQUESTS }),
    )
    expect(error.kind).toBe('unknown')
    // 오류에 요청이나 키가 딸려 나오지 않는다.
    expect(error.message).not.toContain('test-key')

    const { client: nameless } = clientWith(() => ok({}))
    expect(
      (await failure(nameless.createGenerate({ model: 'm', displayName: 'd', requests: REQUESTS })))
        .kind,
    ).toBe('unknown')
  })
})

describe('상태 읽기', () => {
  it('앞머리가 달라도 끝의 낱말로 읽는다', () => {
    expect(batchStateOf('JOB_STATE_SUCCEEDED')).toBe('succeeded')
    expect(batchStateOf('BATCH_STATE_SUCCEEDED')).toBe('succeeded')
    expect(batchStateOf('JOB_STATE_PENDING')).toBe('pending')
    expect(batchStateOf('BATCH_STATE_RUNNING')).toBe('running')
    expect(batchStateOf('JOB_STATE_FAILED')).toBe('failed')
    expect(batchStateOf('BATCH_STATE_CANCELLED')).toBe('cancelled')
    expect(batchStateOf('BATCH_STATE_EXPIRED')).toBe('expired')
  })

  it('모르는 상태는 아직 끝나지 않은 것으로 본다', () => {
    expect(batchStateOf('BATCH_STATE_UNSPECIFIED')).toBe('pending')
    expect(batchStateOf('')).toBe('pending')
  })
})

const RESPONSE_A = { candidates: [{ content: { parts: [{ text: '{"summary":"가"}' }] } }] }
const RESPONSE_B = { candidates: [{ content: { parts: [{ text: '{"summary":"나"}' }] } }] }

describe('배치 보기', () => {
  it('장기 실행 작업의 모양: metadata.state와 response.inlinedResponses', async () => {
    const { client, fetchSpy } = clientWith(() =>
      ok({
        name: 'batches/abc',
        metadata: { state: 'BATCH_STATE_SUCCEEDED' },
        done: true,
        response: {
          inlinedResponses: [
            { response: RESPONSE_A, metadata: { key: 'a' } },
            { response: RESPONSE_B, metadata: { key: 'b' } },
          ],
        },
      }),
    )

    const snapshot = await client.get('batches/abc')

    expect(fetchSpy.mock.calls[0]![0]).toBe(
      'https://generativelanguage.googleapis.com/v1beta/batches/abc',
    )
    expect(snapshot).toEqual({
      name: 'batches/abc',
      state: 'succeeded',
      providerState: 'BATCH_STATE_SUCCEEDED',
      results: [
        { key: 'a', response: RESPONSE_A },
        { key: 'b', response: RESPONSE_B },
      ],
    })
  })

  it('배치 자원의 모양: 맨 위의 state와 dest.inlinedResponses, 열쇠 없음', () => {
    const snapshot = batchSnapshotOf(
      {
        name: 'batches/abc',
        state: 'JOB_STATE_SUCCEEDED',
        dest: { inlinedResponses: [{ response: RESPONSE_A }, { response: RESPONSE_B }] },
      },
      'batches/abc',
    )

    expect(snapshot.state).toBe('succeeded')
    expect(snapshot.providerState).toBe('JOB_STATE_SUCCEEDED')
    expect(snapshot.results).toEqual([{ response: RESPONSE_A }, { response: RESPONSE_B }])
  })

  it('결과 목록이 같은 이름으로 한 겹 더 싸여 있어도 읽는다', () => {
    const wrapped = batchSnapshotOf(
      {
        name: 'batches/abc',
        state: 'BATCH_STATE_SUCCEEDED',
        output: { inlinedResponses: { inlinedResponses: [{ response: RESPONSE_A }] } },
      },
      'batches/abc',
    )
    expect(wrapped.results).toEqual([{ response: RESPONSE_A }])

    const operation = batchSnapshotOf(
      {
        name: 'batches/abc',
        metadata: { state: 'BATCH_STATE_SUCCEEDED' },
        done: true,
        response: { inlinedResponses: { inlinedResponses: [{ response: RESPONSE_B }] } },
      },
      'batches/abc',
    )
    expect(operation.results).toEqual([{ response: RESPONSE_B }])
  })

  it('임베딩 배치의 결과 목록 이름도 읽는다', () => {
    const embedding = { embedding: { values: [0.1, 0.2] } }
    const snapshot = batchSnapshotOf(
      {
        name: 'batches/emb',
        metadata: { state: 'BATCH_STATE_SUCCEEDED' },
        done: true,
        response: {
          inlinedEmbedContentResponses: { inlinedResponses: [{ response: embedding }] },
        },
      },
      'batches/emb',
    )
    expect(snapshot.results).toEqual([{ response: embedding }])
  })

  it('항목의 오류는 response 없이 error로 온다', () => {
    const snapshot = batchSnapshotOf(
      {
        state: 'BATCH_STATE_SUCCEEDED',
        dest: {
          inlinedResponses: [
            { response: RESPONSE_A },
            { error: { code: 3, message: 'bad request', status: 'INVALID_ARGUMENT' } },
          ],
        },
      },
      'batches/abc',
    )

    expect(snapshot.name).toBe('batches/abc')
    expect(snapshot.results[1]).toEqual({
      error: { code: 3, message: 'bad request', status: 'INVALID_ARGUMENT' },
    })
  })

  it('끝나지 않은 배치는 결과가 비어 있다', () => {
    for (const body of [
      { name: 'batches/abc', metadata: { state: 'BATCH_STATE_RUNNING' }, done: false },
      { name: 'batches/abc', state: 'JOB_STATE_PENDING' },
      { name: 'batches/abc' },
    ]) {
      const snapshot = batchSnapshotOf(body, 'batches/abc')
      expect(['pending', 'running']).toContain(snapshot.state)
      expect(snapshot.results).toEqual([])
    }
  })

  it('상태 없이 done만 있으면 오류의 유무로 본다', () => {
    expect(batchSnapshotOf({ done: true, response: {} }, 'n').state).toBe('succeeded')
    expect(batchSnapshotOf({ done: true, error: { code: 13 } }, 'n').state).toBe('failed')
  })

  it('없는 배치는 permanent 오류다', async () => {
    const { client } = clientWith(() => new Response('{}', { status: 404 }))
    expect((await failure(client.get('batches/none'))).kind).toBe('permanent')
  })
})

describe('결과를 항목에 맞추기 (pickBatchResult)', () => {
  it('열쇠가 없으면 자리로 맞춘다', () => {
    const results = [{ response: RESPONSE_A }, { response: RESPONSE_B }]
    expect(pickBatchResult(results, 1, 'b')).toEqual({ response: RESPONSE_B })
  })

  it('열쇠가 있고 자리와 맞으면 그 결과다', () => {
    const results = [
      { key: 'a', response: RESPONSE_A },
      { key: 'b', response: RESPONSE_B },
    ]
    expect(pickBatchResult(results, 0, 'a')).toEqual({ key: 'a', response: RESPONSE_A })
  })

  it('그 자리의 열쇠가 다르면 같은 열쇠의 결과를 찾는다 — 순서가 바뀌어 와도 맞는다', () => {
    const results = [
      { key: 'b', response: RESPONSE_B },
      { key: 'a', response: RESPONSE_A },
    ]
    expect(pickBatchResult(results, 0, 'a')).toEqual({ key: 'a', response: RESPONSE_A })
  })

  it('그 자리의 열쇠가 다르고 같은 열쇠도 없으면 결과가 없다 — 남의 결과를 쓰지 않는다', () => {
    const results = [{ key: 'x', response: RESPONSE_A }]
    expect(pickBatchResult(results, 0, 'a')).toBeNull()
  })

  it('자리가 결과 밖이면 결과가 없다', () => {
    expect(pickBatchResult([{ response: RESPONSE_A }], 3, 'a')).toBeNull()
    expect(pickBatchResult([], -1, 'a')).toBeNull()
  })
})

describe('취소와 찾기', () => {
  it('취소는 batches/…:cancel 에 POST한다', async () => {
    const { client, fetchSpy } = clientWith(() => ok({}))

    await client.cancel('batches/abc')

    const [url, init] = fetchSpy.mock.calls[0]!
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/batches/abc:cancel')
    expect(init!.method).toBe('POST')
  })

  it('표시 이름으로 찾는다 — 목록의 두 모양을 모두 읽고 다음 쪽으로 넘어간다', async () => {
    const pages: Record<string, unknown> = {
      '': {
        operations: [{ name: 'batches/one', metadata: { displayName: 'other' } }],
        nextPageToken: 'p2',
      },
      p2: { batches: [{ name: 'batches/two', displayName: 'wanted' }] },
    }
    const { client, fetchSpy } = clientWith((url) =>
      ok(pages[new URL(url).searchParams.get('pageToken') ?? '']),
    )

    expect(await client.findByDisplayName('wanted')).toEqual({ name: 'batches/two' })
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(String(fetchSpy.mock.calls[0]![0])).toContain('/v1beta/batches?pageSize=100')
  })

  it('없으면 null이다. 빈 목록(`{}`)도 그렇다', async () => {
    const { client } = clientWith(() => ok({}))
    expect(await client.findByDisplayName('wanted')).toBeNull()
  })
})
