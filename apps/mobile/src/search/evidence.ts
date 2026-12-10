import type { SearchMatch, SearchMatchField, SearchResult } from '@rebomi/api-contract'
import { summaryViewOf } from '../library/labels'

/*
 * 웹의 `apps/web/src/search/evidence.ts` 와 같은 규칙이다. 클라이언트끼리 화면 코드를
 * 공유하지 않아 여기에 따로 둔다 — 규칙을 바꾸면 두 곳을 함께 바꾼다.
 */

/** 글의 한 조각. `hit` 이면 검색어와 일치한 부분이다. */
export type Segment = { text: string; hit: boolean }

/**
 * 글을 일치한 구간과 그 사이로 나눈다. 구간은 계약대로 앞에서부터 겹치지 않게 온다고
 * 보되, 어긋난 구간(글 밖, 뒤로 가는 것)은 건너뛴다 — 강조가 틀려도 글은 온전히 보인다.
 */
export function segmentsOf(text: string, ranges: SearchMatch['ranges']): Segment[] {
  const segments: Segment[] = []
  let cursor = 0

  for (const { start, end } of ranges) {
    if (start < cursor || end <= start || end > text.length) continue
    if (start > cursor) segments.push({ text: text.slice(cursor, start), hit: false })
    segments.push({ text: text.slice(start, end), hit: true })
    cursor = end
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), hit: false })

  return segments
}

/**
 * 근거로 보일 순서. 사용자가 직접 쓴 메모가 먼저고, 그다음은 글의 내용에 가까운 것이다.
 * 원문이 요약보다 앞이다 — AI는 원본을 대체하지 않는다.
 */
const PRIORITY: SearchMatchField[] = ['note', 'body', 'summary', 'description', 'title', 'url']

/** 결과 하나에서 화면에 보일 근거 하나를 고른다. */
export function pickMatch(matches: SearchMatch[]): SearchMatch | null {
  for (const field of PRIORITY) {
    const match = matches.find((candidate) => candidate.field === field)
    if (match) return match
  }
  return null
}

/** 일치한 글자들. 같은 것은 한 번만. */
export function matchedWords(match: SearchMatch): string[] {
  const words = segmentsOf(match.text, match.ranges)
    .filter((segment) => segment.hit)
    .map((segment) => segment.text)
  return [...new Set(words)]
}

/** 근거 상자의 이름표가 무엇인지. 문구는 화면이 고른다. */
export type EvidenceLabel = 'similar' | 'title' | 'url' | 'note' | 'summary' | 'related'

/**
 * 근거의 이름표. 뜻이 가까워 찾은 구절(`kind: 'semantic'`)은 어디서 나왔든 "뜻이 비슷한
 * 문장"이다 — 검색어의 글자가 그 안에 없다는 것을 알린다. 나머지는 일치한 곳이 정한다.
 */
export function evidenceLabelOf(match: SearchMatch): EvidenceLabel {
  if (match.kind === 'semantic') return 'similar'
  switch (match.field) {
    case 'title':
    case 'url':
    case 'note':
    case 'summary':
      return match.field
    default:
      return 'related'
  }
}

/**
 * 받은 결과 가운데 요약을 기다리는 콘텐츠가 있는가. 그런 콘텐츠는 요약과 본문의 뜻으로는
 * 아직 찾을 수 없어 제목과 주소로 찾았다고 알린다.
 */
export function hasPendingSummary(results: SearchResult[]): boolean {
  return results.some(({ content }) => summaryViewOf(content).kind === 'pending')
}
