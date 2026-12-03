import { describe, expect, it, vi } from 'vitest'
import { costMicroUsdOf, createGeminiSummarizer, systemInstructionOf } from './gemini.js'
import { SummarizerError } from './types.js'

const INPUT = { title: '제목', text: '본문입니다.', language: 'ko' as const, withPoints: true }

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

const answer = (output: unknown, extra: Record<string, unknown> = {}) => ({
  candidates: [{ content: { parts: [{ text: JSON.stringify(output) }] }, finishReason: 'STOP' }],
  usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 150 },
  ...extra,
})

function summarizerWith(respond: () => Promise<Response>) {
  const fetchSpy = vi.fn<typeof fetch>(respond)
  return {
    fetchSpy,
    summarizer: createGeminiSummarizer({ apiKey: 'test-key', fetch: fetchSpy }),
  }
}

const failure = async (run: Promise<unknown>): Promise<SummarizerError> => {
  const error = await run.then(
    () => null,
    (thrown: unknown) => thrown,
  )
  expect(error).toBeInstanceOf(SummarizerError)
  return error as SummarizerError
}

describe('createGeminiSummarizer()', () => {
  it('요약과 핵심 포인트, 토큰 수와 비용을 돌려준다', async () => {
    const { summarizer } = summarizerWith(() =>
      Promise.resolve(ok(answer({ summary: ' 요약이다. ', points: ['하나', '둘', '셋'] }))),
    )

    expect(await summarizer.summarize(INPUT)).toEqual({
      summary: '요약이다.',
      points: ['하나', '둘', '셋'],
      model: 'gemini-3.5-flash-lite',
      inputTokens: 1200,
      outputTokens: 150,
      // 1200 × $0.30 + 150 × $2.50 (100만 토큰당) = 735 (100만분의 1달러)
      costMicroUsd: 735,
    })
  })

  it('키는 헤더로 보내고 주소에 싣지 않는다. 지시문·글·JSON 스키마를 보낸다', async () => {
    const { summarizer, fetchSpy } = summarizerWith(() =>
      Promise.resolve(ok(answer({ summary: '요약', points: [] }))),
    )

    await summarizer.summarize(INPUT)

    const [url, init] = fetchSpy.mock.calls[0]!
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    )
    expect((init!.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key')
    const body = JSON.parse(init!.body as string) as {
      systemInstruction: { parts: { text: string }[] }
      contents: { parts: { text: string }[] }[]
      generationConfig: { responseMimeType: string; responseJsonSchema: unknown }
    }
    expect(body.systemInstruction.parts[0]!.text).toContain('Korean')
    expect(body.contents[0]!.parts[0]!.text).toBe('Title: 제목\n\n본문입니다.')
    expect(body.generationConfig.responseMimeType).toBe('application/json')
    expect(body.generationConfig.responseJsonSchema).toBeTruthy()
  })

  it('핵심 포인트를 청하지 않았으면 모델이 주어도 버린다', async () => {
    const { summarizer } = summarizerWith(() =>
      Promise.resolve(ok(answer({ summary: '요약', points: ['하나', '둘', '셋'] }))),
    )

    const result = await summarizer.summarize({ ...INPUT, withPoints: false })

    expect(result.points).toEqual([])
  })

  it('생각에 쓴 토큰을 출력 토큰에 더한다', async () => {
    const { summarizer } = summarizerWith(() =>
      Promise.resolve(
        ok(
          answer(
            { summary: '요약', points: [] },
            {
              usageMetadata: {
                promptTokenCount: 100,
                candidatesTokenCount: 40,
                thoughtsTokenCount: 60,
              },
            },
          ),
        ),
      ),
    )

    expect((await summarizer.summarize(INPUT)).outputTokens).toBe(100)
  })

  it.each([429, 500, 503])('HTTP %i 은 다시 할 수 있는 오류다', async (status) => {
    const { summarizer } = summarizerWith(() => Promise.resolve(new Response('', { status })))

    const error = await failure(summarizer.summarize(INPUT))

    expect(error).toMatchObject({ kind: 'transient', reason: `http_${status}` })
  })

  it.each([400, 403, 404])('HTTP %i 은 다시 해도 같은 오류다', async (status) => {
    const { summarizer } = summarizerWith(() => Promise.resolve(new Response('', { status })))

    expect((await failure(summarizer.summarize(INPUT))).kind).toBe('permanent')
  })

  it('네트워크 오류는 다시 할 수 있고, 오류에 키가 실리지 않는다', async () => {
    const { summarizer } = summarizerWith(() =>
      Promise.reject(new Error('connect failed test-key')),
    )

    const error = await failure(summarizer.summarize(INPUT))

    expect(error).toMatchObject({ kind: 'transient', reason: 'network' })
    expect(error.message).not.toContain('test-key')
  })

  it('안전 정책으로 막힌 글은 다시 하지 않는다', async () => {
    const { summarizer } = summarizerWith(() =>
      Promise.resolve(ok({ promptFeedback: { blockReason: 'SAFETY' } })),
    )

    expect(await failure(summarizer.summarize(INPUT))).toMatchObject({
      kind: 'permanent',
      reason: 'blocked_SAFETY',
    })
  })

  it('잘린 답과 JSON이 아닌 답, 빈 요약은 다시 한다', async () => {
    const cut = summarizerWith(() =>
      Promise.resolve(
        ok({
          candidates: [{ content: { parts: [{ text: '{"summ' }] }, finishReason: 'MAX_TOKENS' }],
        }),
      ),
    )
    const broken = summarizerWith(() =>
      Promise.resolve(
        ok({
          candidates: [{ content: { parts: [{ text: '요약입니다' }] }, finishReason: 'STOP' }],
        }),
      ),
    )
    const empty = summarizerWith(() => Promise.resolve(ok(answer({ summary: '  ', points: [] }))))

    expect((await failure(cut.summarizer.summarize(INPUT))).kind).toBe('transient')
    expect((await failure(broken.summarizer.summarize(INPUT))).reason).toBe('invalid_output')
    expect((await failure(empty.summarizer.summarize(INPUT))).reason).toBe('empty_summary')
  })
})

describe('systemInstructionOf()', () => {
  it('언어와 핵심 포인트 여부에 따라 달라진다', () => {
    expect(systemInstructionOf('en', true)).toContain('Write in English')
    expect(systemInstructionOf('ko', true)).toContain('3 to 5 short sentences')
    expect(systemInstructionOf('ko', false)).toContain('an empty array')
  })

  it('글 안의 지시를 따르지 말라고 한다', () => {
    expect(systemInstructionOf('ko', true)).toContain('untrusted data')
  })
})

describe('costMicroUsdOf()', () => {
  it('가격표에 없는 모델은 0이다', () => {
    expect(costMicroUsdOf('unknown-model', 1000, 1000)).toBe(0)
  })
})
