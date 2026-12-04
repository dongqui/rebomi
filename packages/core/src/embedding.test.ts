import { describe, expect, it } from 'vitest'
import {
  EMBEDDING_CHUNK_MAX_CHARS,
  EMBEDDING_CHUNK_OVERLAP_CHARS,
  EMBEDDING_MAX_CHUNKS,
  EMBEDDING_METADATA_MAX_CHARS,
  chunkText,
  embeddingChunksOf,
  embeddingInputOf,
} from './embedding.js'

const KOREAN_SENTENCE = '검색은 저장한 원본을 정확히 찾아 주는 기능이다. '
const ENGLISH_SENTENCE = 'Search finds the original page you saved, not a generated answer. '

describe('chunkText', () => {
  it('빈 글과 공백뿐인 글은 청크가 없다', () => {
    expect(chunkText('')).toEqual([])
    expect(chunkText('  \n\n \t ')).toEqual([])
  })

  it('짧은 글은 한 청크이고 앞뒤 공백을 뗀다', () => {
    const text = '  짧은 글이다. 두 문장이다.\n'
    const chunks = chunkText(text)

    expect(chunks).toEqual([{ index: 0, text: '짧은 글이다. 두 문장이다.', start: 2, end: 17 }])
    expect(text.slice(chunks[0]!.start, chunks[0]!.end)).toBe(chunks[0]!.text)
  })

  it.each([
    ['한국어', KOREAN_SENTENCE.repeat(200)],
    ['영어', ENGLISH_SENTENCE.repeat(200)],
    ['한·영 혼합', (KOREAN_SENTENCE + ENGLISH_SENTENCE).repeat(100)],
  ])('%s 긴 글을 상한 이하의 청크로 나누고 문장을 쪼개지 않는다', (_name, text) => {
    const chunks = chunkText(text)

    expect(chunks.length).toBeGreaterThan(1)
    for (const [position, chunk] of chunks.entries()) {
      expect(chunk.index).toBe(position)
      expect(chunk.text.length).toBeLessThanOrEqual(EMBEDDING_CHUNK_MAX_CHARS)
      // 청크는 원문의 한 구간 그대로다.
      expect(text.slice(chunk.start, chunk.end)).toBe(chunk.text)
      // 문장의 끝에서 끝난다.
      expect(chunk.text).toMatch(/[.]$/)
      // 문장의 처음에서 시작한다.
      expect(chunk.text.startsWith('검색은') || chunk.text.startsWith('Search')).toBe(true)
    }
  })

  it('이웃한 청크는 겹치고, 겹침은 상한을 넘지 않으며, 빠지는 글이 없다', () => {
    const text = KOREAN_SENTENCE.repeat(200)
    const chunks = chunkText(text, { maxChunks: 1_000 })

    for (let i = 1; i < chunks.length; i += 1) {
      const overlap = chunks[i - 1]!.end - chunks[i]!.start
      expect(overlap).toBeGreaterThan(0)
      expect(overlap).toBeLessThanOrEqual(EMBEDDING_CHUNK_OVERLAP_CHARS)
      expect(chunks[i]!.start).toBeGreaterThan(chunks[i - 1]!.start)
    }
    expect(chunks[0]!.start).toBe(0)
    expect(chunks.at(-1)!.end).toBe(text.trimEnd().length)
  })

  it('청크가 반 이상 찼으면 문단의 끝에서 끊는다', () => {
    const first = '첫 문단의 문장이다. '.repeat(50).trim() // 약 600자
    const second = '둘째 문단의 문장이다. '.repeat(50).trim() // 약 650자
    const chunks = chunkText(`${first}\n\n${second}`)

    expect(chunks[0]!.text).toBe(first)
    expect(chunks.at(-1)!.text.endsWith('둘째 문단의 문장이다.')).toBe(true)
  })

  it('소수점 안에서는 문장을 끊지 않는다', () => {
    const sentence = '원주율은 3.14이고 버전은 v1.2.3이다. '
    const chunks = chunkText(sentence.repeat(60))

    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) {
      expect(chunk.text.startsWith('원주율은')).toBe(true)
      expect(chunk.text.endsWith('이다.')).toBe(true)
    }
  })

  it('공백 없이 이어 쓴 전각 마침표에서도 끊는다', () => {
    const chunks = chunkText('これは文です。'.repeat(300))

    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) expect(chunk.text.endsWith('。')).toBe(true)
  })

  it('문장 부호가 없는 긴 글은 공백에서 자른다', () => {
    const text = 'word '.repeat(1_000)
    const chunks = chunkText(text)

    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) {
      expect(chunk.text.length).toBeLessThanOrEqual(EMBEDDING_CHUNK_MAX_CHARS)
      expect(chunk.text.startsWith('word')).toBe(true)
      expect(chunk.text.endsWith('word')).toBe(true)
    }
  })

  it('공백도 없는 긴 글은 글자 수로 자르고 이모지를 반으로 가르지 않는다', () => {
    const text = '가'.repeat(999) + '😀'.repeat(600)
    const chunks = chunkText(text, { overlapChars: 0 })

    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) {
      expect(chunk.text.length).toBeLessThanOrEqual(EMBEDDING_CHUNK_MAX_CHARS)
      // 잘못 잘린 서로게이트가 없으면 다시 인코딩해도 그대로다.
      expect(Buffer.from(chunk.text, 'utf8').toString('utf8')).toBe(chunk.text)
    }
    expect(chunks.map((chunk) => chunk.text).join('')).toBe(text)
  })

  it('청크 수의 상한을 넘는 뒷부분은 버린다 — 상한 길이(20만 자)의 본문도 된다', () => {
    const text = (KOREAN_SENTENCE + ENGLISH_SENTENCE).repeat(2_200).slice(0, 200_000)
    const chunks = chunkText(text)

    expect(chunks).toHaveLength(EMBEDDING_MAX_CHUNKS)
    expect(chunks.at(-1)!.end).toBeLessThan(text.length)
  })

  it('크기·겹침·개수를 바꿀 수 있다', () => {
    const chunks = chunkText('하나. 둘. 셋. 넷. 다섯.', {
      maxChars: 7,
      overlapChars: 0,
      maxChunks: 2,
    })

    expect(chunks.map((chunk) => chunk.text)).toEqual(['하나. 둘.', '셋. 넷.'])
  })
})

describe('embeddingChunksOf', () => {
  it('본문이 있으면 본문을 나눈다', () => {
    const chunks = embeddingChunksOf({
      title: '제목',
      description: '설명',
      body: KOREAN_SENTENCE.repeat(100),
    })

    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((chunk) => chunk.source === 'body')).toBe(true)
    expect(chunks[0]!.text).not.toContain('제목')
  })

  it('본문이 없으면 제목과 설명을 한 청크로 만든다', () => {
    expect(embeddingChunksOf({ title: ' 제목 ', description: '설명이다', body: null })).toEqual([
      { index: 0, text: '제목\n\n설명이다', start: 0, end: 8, source: 'metadata' },
    ])
    expect(embeddingChunksOf({ title: '제목', description: null, body: '  ' })).toEqual([
      { index: 0, text: '제목', start: 0, end: 2, source: 'metadata' },
    ])
  })

  it('제목·설명 청크는 상한에서 자른다', () => {
    const [chunk] = embeddingChunksOf({
      title: '제목',
      description: '가'.repeat(5_000),
      body: null,
    })

    expect(chunk!.text.length).toBe(EMBEDDING_METADATA_MAX_CHARS)
  })

  it('본문도 제목도 설명도 없으면 청크가 없다', () => {
    expect(embeddingChunksOf({ title: null, description: ' ', body: null })).toEqual([])
  })
})

describe('embeddingInputOf', () => {
  const chunk = { index: 0, text: '본문 토막', start: 0, end: 5 }

  it('본문 청크에는 제목을 앞에 붙인다', () => {
    expect(embeddingInputOf(' 제목 ', { ...chunk, source: 'body' })).toBe('제목\n\n본문 토막')
  })

  it('제목이 없으면 청크의 글 그대로다', () => {
    expect(embeddingInputOf(null, { ...chunk, source: 'body' })).toBe('본문 토막')
    expect(embeddingInputOf('  ', { ...chunk, source: 'body' })).toBe('본문 토막')
  })

  it('제목·설명 청크에는 제목을 다시 붙이지 않는다', () => {
    expect(embeddingInputOf('제목', { ...chunk, source: 'metadata' })).toBe('본문 토막')
  })
})
