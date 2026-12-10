/*
 * 건당 비용 스크립트의 `--batch` 모드가 함께 쓰는 것: 예시 요청을 인라인 배치 하나로 보내고,
 * 끝날 때까지 지켜보고, 제공자가 준 답의 **모양**을 찍는다 (architecture.md §7).
 *
 * 답의 글과 벡터는 찍지 않는다 — 길이와 개수로 바꾼다. 키는 어디에도 찍지 않는다.
 */
import { createGeminiBatchClient } from '../batch/gemini-batch.js'
import type { BatchRequest, BatchSnapshot } from '../batch/types.js'

/** 이름·상태·시각처럼 그대로 보여도 되는 짧은 값인가. 글(요약, 본문)은 공백이나 한글이 있어 걸린다. */
const PLAIN = /^[A-Za-z0-9_\-/.:+]{1,64}$/

/** 값의 모양. 글은 길이로, 숫자 배열은 개수로, 목록은 첫 항목과 개수로 줄인다. */
export function shapeOf(value: unknown): unknown {
  if (typeof value === 'string') return PLAIN.test(value) ? value : `<string ${value.length}>`
  if (Array.isArray(value)) {
    if (value.length > 0 && value.every((item) => typeof item === 'number')) {
      return `<${value.length} numbers>`
    }
    return value.length <= 1
      ? value.map(shapeOf)
      : [shapeOf(value[0]), `… ${value.length} items, first shown`]
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shapeOf(item)]))
  }
  return value
}

const args = process.argv.slice(2)

/** `--batch` 를 줬는가. */
export const BATCH_MODE = args.includes('--batch')

/** `--resume batches/…` 로 준 배치 이름. 없으면 undefined. */
export const RESUME_NAME = ((): string | undefined => {
  const at = args.indexOf('--resume')
  return at >= 0 ? args[at + 1] : undefined
})()

const POLL_INTERVAL_MS = 30_000
/** 이만큼 지켜보고 끝나지 않으면 이름을 알려 주고 멈춘다. 배치는 몇 분에서 몇 시간이 걸린다. */
const POLL_MAX_MS = Number(process.env.BATCH_POLL_MINUTES ?? 30) * 60_000

export type BatchRunOptions = {
  apiKey: string
  kind: 'generate' | 'embed'
  model: string
  requests: BatchRequest[]
  /** 다시 이어서 볼 때의 명령. 끝나지 않았을 때 알려 준다. */
  resumeCommand: string
}

/**
 * 배치를 만들고(또는 `--resume` 의 배치를 이어서) 끝날 때까지 본다. 끝났으면 결과를,
 * 지켜보는 시간이 다 됐으면 null을 준다.
 */
export async function runBatch(options: BatchRunOptions): Promise<BatchSnapshot | null> {
  // 제공자가 준 답을 그대로 붙잡아 모양을 찍는다. 운영 코드가 읽는 것과 같은 답이다.
  let lastRaw: unknown
  const client = createGeminiBatchClient({
    apiKey: options.apiKey,
    fetch: async (input, init) => {
      const response = await fetch(input, init)
      try {
        lastRaw = await response.clone().json()
      } catch {
        lastRaw = undefined
      }
      if (!response.ok) {
        // 제공자의 오류 설명은 그대로 찍는다 — 보낸 것은 예시 글뿐이고 키는 답에 없다.
        const message = (lastRaw as { error?: { message?: unknown } } | undefined)?.error?.message
        console.error(`HTTP ${response.status}`, JSON.stringify(shapeOf(lastRaw), null, 2))
        if (typeof message === 'string') console.error(`message: ${message.slice(0, 300)}`)
      }
      return response
    },
  })

  let name = RESUME_NAME
  if (!name) {
    const bytes = Buffer.byteLength(JSON.stringify(options.requests))
    console.log(`requests: ${options.requests.length}, about ${bytes} bytes`)
    const displayName = `rebomi-cost-${options.kind}-${Date.now()}`
    const created =
      options.kind === 'generate'
        ? await client.createGenerate({
            model: options.model,
            displayName,
            requests: options.requests,
          })
        : await client.createEmbed({
            model: options.model,
            displayName,
            requests: options.requests,
          })
    name = created.name
    console.log(`created: ${name}`)
    console.log('create response shape:', JSON.stringify(shapeOf(lastRaw), null, 2))

    const found = await client.findByDisplayName(displayName)
    console.log(
      `findByDisplayName: ${found?.name === name ? 'found' : `NOT found (${String(found?.name)})`}`,
    )
    console.log('list response shape:', JSON.stringify(shapeOf(lastRaw), null, 2))
  }

  const started = Date.now()
  let seenState = ''
  for (;;) {
    const snapshot = await client.get(name)
    if (snapshot.providerState !== seenState) {
      seenState = snapshot.providerState
      const minutes = ((Date.now() - started) / 60_000).toFixed(1)
      console.log(`state: ${snapshot.providerState} → ${snapshot.state} (+${minutes}min)`)
    }
    if (snapshot.state !== 'pending' && snapshot.state !== 'running') {
      console.log('final response shape:', JSON.stringify(shapeOf(lastRaw), null, 2))
      console.log(
        `results: ${snapshot.results.length}, keys echoed: ${snapshot.results.filter((r) => r.key !== undefined).length}, errors: ${snapshot.results.filter((r) => r.error).length}`,
      )
      return snapshot
    }
    if (Date.now() - started > POLL_MAX_MS) {
      console.log(
        `아직 끝나지 않았다. 나중에 이어서 본다:\n  ${options.resumeCommand} --resume ${name}`,
      )
      return null
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }
}
