import {
  BatchClientError,
  type BatchCreateInput,
  type BatchResult,
  type BatchState,
  type GeminiBatchClient,
} from './types.js'

export type FakeBatch = {
  name: string
  kind: 'generate' | 'embed'
  input: BatchCreateInput
  state: BatchState
  results: BatchResult[]
  cancelled: boolean
}

export type FakeBatchClient = GeminiBatchClient & {
  /** 지금까지 만든 배치. 만든 순서다. */
  readonly batches: FakeBatch[]
  /** 취소를 청한 배치의 이름. */
  readonly cancelCalls: string[]
  /** 다음 만들기 호출들이 차례로 던질 오류. 테스트가 채운다. */
  readonly createFailures: BatchClientError[]
  /** 제공자에는 만들어졌는데 답을 받지 못한 것처럼 꾸민다: 배치는 생기고 호출은 던진다. */
  loseNextCreate(): void
  /** 배치를 끝낸다. `results` 는 요청과 같은 순서다. 열쇠는 붙이지 않는다. */
  finish(name: string, results: BatchResult[], state?: BatchState): void
  /** 결과 없이 상태만 바꾼다 (`failed`, `expired`, `running` …). */
  setState(name: string, state: BatchState): void
}

/**
 * 외부를 부르지 않는 배치 구현. 자동 테스트가 쓴다. 만든 배치는 `pending` 으로 남고,
 * 테스트가 `finish` 나 `setState` 로 끝낸다.
 */
export function createFakeBatchClient(): FakeBatchClient {
  const batches: FakeBatch[] = []
  const cancelCalls: string[] = []
  const createFailures: BatchClientError[] = []
  let lose = false

  const find = (name: string): FakeBatch => {
    const batch = batches.find((candidate) => candidate.name === name)
    if (!batch) throw new BatchClientError('permanent', 'http_404')
    return batch
  }

  const create = (kind: FakeBatch['kind'], input: BatchCreateInput): Promise<{ name: string }> => {
    const failure = createFailures.shift()
    if (failure) return Promise.reject(failure)
    const batch: FakeBatch = {
      name: `batches/fake-${batches.length + 1}-${input.displayName}`,
      kind,
      input: { ...input, requests: [...input.requests] },
      state: 'pending',
      results: [],
      cancelled: false,
    }
    batches.push(batch)
    if (lose) {
      lose = false
      return Promise.reject(new BatchClientError('unknown', 'network'))
    }
    return Promise.resolve({ name: batch.name })
  }

  return {
    batches,
    cancelCalls,
    createFailures,
    loseNextCreate: () => {
      lose = true
    },
    finish: (name, results, state = 'succeeded') => {
      const batch = find(name)
      batch.state = state
      batch.results = results
    },
    setState: (name, state) => {
      find(name).state = state
    },

    createGenerate: (input) => create('generate', input),
    createEmbed: (input) => create('embed', input),
    get: (name) => {
      try {
        const batch = find(name)
        return Promise.resolve({
          name: batch.name,
          state: batch.state,
          providerState: `BATCH_STATE_${batch.state.toUpperCase()}`,
          results: batch.results,
        })
      } catch (error) {
        return Promise.reject(error as Error)
      }
    },
    cancel: (name) => {
      cancelCalls.push(name)
      const batch = find(name)
      batch.cancelled = true
      if (batch.state === 'pending' || batch.state === 'running') batch.state = 'cancelled'
      return Promise.resolve()
    },
    findByDisplayName: (displayName) => {
      const batch = batches.find((candidate) => candidate.input.displayName === displayName)
      return Promise.resolve(batch ? { name: batch.name } : null)
    },
  }
}
