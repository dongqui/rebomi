/**
 * 의미 검색용 임베딩의 입력을 만드는 규칙 (search.md SRCH-2, §5). 순수 함수다 — 임베딩
 * 호출과 저장은 `apps/worker` 가 한다.
 *
 * 수치는 시작 값이다. 한·영 혼합 쿼리 100개 평가(#77)에서 다시 맞춘다.
 */

/**
 * 저장하는 벡터의 차원. 제공자가 달라도 같은 컬럼과 인덱스에 담기 위해 하나로 고정한다.
 * bge-m3의 밀집 벡터가 1024차원이고, Gemini 임베딩은 출력 차원을 128~3072에서 고를 수 있다.
 */
export const EMBEDDING_DIMENSIONS = 1024

/**
 * 청크 하나의 최대 글자 수. 검색 결과에서 "관련 문장"으로 보여 줄 만한 길이(문단 두셋)이고,
 * 두 후보 모델의 입력 상한(8,192토큰)에 한참 못 미친다 — 한국어는 1글자가 1토큰을 넘기도 한다.
 */
export const EMBEDDING_CHUNK_MAX_CHARS = 1_000

/** 이웃한 청크가 겹치는 글자 수의 상한. 청크 경계에 걸친 내용을 놓치지 않게 한다. */
export const EMBEDDING_CHUNK_OVERLAP_CHARS = 150

/**
 * 한 콘텐츠의 청크 수 상한 — 비용 안전선이다. 넘는 뒷부분은 임베딩하지 않는다(키워드 검색은
 * 본문 전체를 본다). 40개면 본문 앞 약 3만 4천 자다.
 */
export const EMBEDDING_MAX_CHUNKS = 40

/** 본문이 없을 때 제목·설명으로 만드는 청크의 최대 글자 수. 제목 500자 + 설명 2,000자를 담는다. */
export const EMBEDDING_METADATA_MAX_CHARS = 2_600

/** 임베딩 입력에 붙이는 제목의 최대 글자 수. */
const EMBEDDING_TITLE_MAX_CHARS = 200

/**
 * 청크 규칙의 판. 사용자 간에 재사용하는 임베딩(summary.md SUM-6)의 열쇠다 — 같은 글에서 다른
 * 청크나 다른 모델 입력이 나오게 바꾸면(위 수치, `chunkText`, `embeddingInputOf`) 올린다.
 */
export const EMBEDDING_CHUNKING_VERSION = 1

export type TextChunk = {
  /** 0부터 센 순서. */
  index: number
  /** 청크의 글. `원문.slice(start, end)` 와 같다. */
  text: string
  /** 원문에서의 시작 위치(UTF-16 단위, `String.prototype.slice` 기준). */
  start: number
  /** 원문에서의 끝 위치(포함하지 않음). */
  end: number
}

export type ChunkOptions = {
  maxChars?: number
  overlapChars?: number
  maxChunks?: number
}

type Unit = { start: number; end: number; endsParagraph: boolean }

/**
 * 문장이 끝나는 자리. 마침표류 뒤에 공백이 오거나(영어·한국어 — "3.14" 같은 소수점은 끊지
 * 않는다), 공백 없이 이어 쓰는 전각 마침표류(。！？), 그리고 줄바꿈이다.
 */
const SENTENCE_END = /[.!?…]+["'”’)\]]*\s+|[。！？]+["'”’」』)\]]*\s*|\s*\n\s*/g

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

/** 문장 하나가 `maxChars` 를 넘으면 공백에서, 공백이 없으면 글자 수로 자른다. */
function splitLong(text: string, unit: Unit, maxChars: number, out: Unit[]): void {
  let start = unit.start
  while (unit.end - start > maxChars) {
    let cut = start + maxChars
    // 뒤쪽 20% 안에 공백이 있으면 거기서 끊는다.
    const floor = start + Math.floor(maxChars * 0.8)
    for (let at = cut; at > floor; at -= 1) {
      if (/\s/.test(text[at - 1]!)) {
        cut = at
        break
      }
    }
    // 서로게이트 쌍(이모지 등)의 가운데를 자르지 않는다.
    if (isLowSurrogate(text.charCodeAt(cut))) cut -= 1
    out.push({ start, end: cut, endsParagraph: false })
    start = cut
  }
  if (start < unit.end) out.push({ start, end: unit.end, endsParagraph: unit.endsParagraph })
}

/** 글을 문장 단위로 나눈다. 단위는 뒤따르는 공백까지 품어서, 이어 붙이면 원문이 된다. */
function unitsOf(text: string, maxChars: number): Unit[] {
  const units: Unit[] = []
  const push = (start: number, end: number, endsParagraph: boolean) => {
    if (text.slice(start, end).trim() === '') {
      // 공백뿐인 조각은 앞 단위에 붙인다. 빈 줄이면 앞 단위가 문단의 끝이다.
      const last = units.at(-1)
      if (last && endsParagraph) last.endsParagraph = true
      return
    }
    splitLong(text, { start, end, endsParagraph }, maxChars, units)
  }

  let start = 0
  for (const match of text.matchAll(SENTENCE_END)) {
    const end = match.index + match[0].length
    push(start, end, /\n\s*\n/.test(match[0]))
    start = end
  }
  if (start < text.length) push(start, text.length, true)
  return units
}

/**
 * 글을 검색용 청크로 나눈다.
 *
 * - 문장을 쪼개지 않고 `maxChars` 까지 채운다. 넘칠 때 청크의 뒤쪽 절반에 문단의 끝이 있으면
 *   거기서 끊고, 없으면 문장의 끝에서 끊는다.
 * - 다음 청크는 앞 청크의 마지막 문장들(`overlapChars` 까지)로 시작한다.
 * - `maxChunks` 를 넘는 뒷부분은 버린다.
 * - 한국어와 영어를 같은 규칙으로 다룬다(형태소 분석 없음).
 *
 * 청크의 글은 원문의 한 구간 그대로다 — 검색이 일치한 구절을 원문 위치와 함께 보여 줄 수 있다.
 */
export function chunkText(text: string, options: ChunkOptions = {}): TextChunk[] {
  const maxChars = Math.max(1, options.maxChars ?? EMBEDDING_CHUNK_MAX_CHARS)
  const overlapChars = Math.max(0, options.overlapChars ?? EMBEDDING_CHUNK_OVERLAP_CHARS)
  const maxChunks = options.maxChunks ?? EMBEDDING_MAX_CHUNKS

  const units = unitsOf(text, maxChars)
  const chunks: TextChunk[] = []

  /** 청크의 글자 수: 첫 단위의 시작부터 마지막 단위의 끝(뒤 공백 제외)까지. */
  const lengthOf = (first: number, last: number) =>
    text.slice(units[first]!.start, units[last]!.end).trimEnd().length

  let first = 0
  while (first < units.length && chunks.length < maxChunks) {
    // 들어가는 데까지 문장을 채운다.
    let last = first
    while (last + 1 < units.length && lengthOf(first, last + 1) <= maxChars) last += 1

    // 글이 더 남았으면 문단의 끝에서 끊는 쪽을 고른다 — 단, 청크가 반 이상 차 있을 때만.
    if (last + 1 < units.length) {
      for (let at = last; at > first; at -= 1) {
        if (lengthOf(first, at) < maxChars / 2) break
        if (units[at]!.endsParagraph) {
          last = at
          break
        }
      }
    }

    const start = units[first]!.start
    const body = text.slice(start, units[last]!.end)
    const leading = body.length - body.trimStart().length
    const trimmed = body.trim()
    chunks.push({
      index: chunks.length,
      text: trimmed,
      start: start + leading,
      end: start + leading + trimmed.length,
    })

    if (last + 1 >= units.length) break

    // 다음 청크의 시작: 이 청크의 마지막 문장들을 겹친다. 겹친 것과 다음 문장이 한 청크에
    // 들어가지 않으면 겹치지 않는다. 늘 앞으로 나아가게 이 청크의 첫 문장은 겹치지 않는다.
    let next = last + 1
    while (
      next - 1 > first &&
      lengthOf(next - 1, last) <= overlapChars &&
      lengthOf(next - 1, last + 1) <= maxChars
    ) {
      next -= 1
    }
    first = next
  }

  return chunks
}

/** 청크가 어디서 왔는가: 추출한 본문 / 제목·설명. */
export const EMBEDDING_CHUNK_SOURCES = ['body', 'metadata'] as const
export type EmbeddingChunkSource = (typeof EMBEDDING_CHUNK_SOURCES)[number]

export type EmbeddingChunk = TextChunk & { source: EmbeddingChunkSource }

/**
 * 콘텐츠 하나에서 임베딩할 청크를 만든다.
 *
 * - 본문이 있으면 본문을 나눈다.
 * - 본문이 없으면 제목과 설명을 한 청크로 만든다 (search.md — 본문이 없어도 의미 검색에 나온다).
 * - 제목도 설명도 없으면 빈 배열이다 — 임베딩할 것이 없다.
 */
export function embeddingChunksOf(content: {
  title: string | null
  description: string | null
  body: string | null
}): EmbeddingChunk[] {
  const body = content.body ?? ''
  if (body.trim() !== '') {
    return chunkText(body).map((chunk) => ({ ...chunk, source: 'body' as const }))
  }

  const metadata = [content.title, content.description]
    .map((part) => part?.trim() ?? '')
    .filter((part) => part !== '')
    .join('\n\n')
    .slice(0, EMBEDDING_METADATA_MAX_CHARS)
    .trim()
  if (metadata === '') return []
  return [{ index: 0, text: metadata, start: 0, end: metadata.length, source: 'metadata' }]
}

/**
 * 모델에 넣는 글. 본문 청크에는 제목을 앞에 붙인다 — 글의 가운데 토막만으로는 무엇에 관한
 * 글인지 드러나지 않는 일이 많다. 저장하는 청크의 글에는 제목을 넣지 않는다.
 */
export function embeddingInputOf(title: string | null, chunk: EmbeddingChunk): string {
  const head = title?.trim().slice(0, EMBEDDING_TITLE_MAX_CHARS) ?? ''
  if (chunk.source === 'metadata' || head === '') return chunk.text
  return `${head}\n\n${chunk.text}`
}
