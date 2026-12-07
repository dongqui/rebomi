/*
 * 건당 비용을 재는 스크립트들이 함께 쓰는 예시 글 (`embedding-cost.ts`, `summary-cost.ts`).
 * 지어낸 글이다 — 사용자의 콘텐츠가 아니다.
 */
const KOREAN_PARAGRAPHS = [
  '저장만 하고 다시 보지 않는 글이 쌓이는 이유는 저장하는 순간과 필요한 순간이 다르기 때문이다. 읽을 시간이 없어서 저장했는데, 시간이 생겼을 때는 무엇을 저장했는지 기억나지 않는다. 북마크 폴더는 점점 깊어지고, 나중에 읽기 목록은 수백 개를 넘어간다.',
  '그래서 목록을 잘 정리하는 것만으로는 문제가 풀리지 않는다. 정리된 목록도 열어 보지 않으면 없는 것과 같다. 필요한 것은 적절한 때에 다시 눈앞에 가져다 주는 장치다. 사람은 검색할 단어가 떠오르지 않는 것을 찾지 못한다.',
  '다시 보여 주는 시점을 고르는 일은 생각보다 어렵다. 너무 자주 보여 주면 소음이 되고, 너무 드물면 잊힌다. 사람마다 견딜 수 있는 빈도가 다르다는 점도 고려해야 한다. 아침에 한 번 묶어서 보여 주는 방식은 알림 피로를 줄이는 대신 즉시성을 포기한다.',
  '검색도 같은 문제를 다른 쪽에서 푼다. 제목이나 정확한 키워드를 기억하지 못해도 뜻이 가까운 글을 찾아 주려면 글의 의미를 벡터로 바꿔 두어야 한다. 긴 글은 여러 토막으로 나눠야 일치한 구절을 근거로 보여 줄 수 있다.',
  '비용도 따져야 한다. 글 한 편을 요약하고 임베딩하는 데 드는 돈이 구독료의 일정 비율을 넘으면 서비스가 유지되지 않는다. 그래서 입력 길이에 상한을 두고, 같은 글을 두 번 처리하지 않으며, 사라진 링크에는 돈을 쓰지 않는다.',
]

const ENGLISH_PARAGRAPHS = [
  "Most people who save articles never read them again. The moment of saving and the moment of need are different moments, and nothing connects them. A reading list grows into the hundreds, the bookmark bar fills with folders, and the one page that would have answered today's question stays buried.",
  'Organising the list does not fix this. A tidy list that nobody opens is the same as no list. What is missing is a mechanism that brings the right page back at a reasonable time, and a search that works even when the exact title or keyword is forgotten.',
  'Semantic search addresses the second half. Each document is split into passages, each passage is turned into a vector, and a query is matched against those vectors by distance. Keyword search still matters: an exact product name or error code should rank first, which is why the two result lists are fused.',
  'Cost is the constraint that shapes all of it. Embedding is cheap per token, but a bulk import of a few thousand bookmarks multiplies everything. Capping the number of passages per document, skipping dead links, and never embedding the same text twice keep the bill predictable.',
]

const repeatTo = (paragraphs: string[], chars: number): string => {
  const parts: string[] = []
  let length = 0
  for (let at = 0; length < chars; at += 1) {
    const paragraph = `${at + 1}. ${paragraphs[at % paragraphs.length]!}`
    parts.push(paragraph)
    length += paragraph.length + 2
  }
  return parts.join('\n\n')
}

export const COST_SAMPLES: Array<{
  name: string
  title: string
  description: string | null
  body: string | null
}> = [
  {
    name: '본문 없음 (제목·설명)',
    title: '다시 만나는 글',
    description: '저장한 글을 다시 보게 만드는 세 가지 방법',
    body: null,
  },
  {
    name: '한국어 짧은 글',
    title: '다시 만나는 글',
    description: null,
    body: KOREAN_PARAGRAPHS.join('\n\n'),
  },
  {
    name: '영어 글',
    title: 'Why saved articles are never read',
    description: null,
    body: repeatTo(ENGLISH_PARAGRAPHS, 5_000),
  },
  {
    name: '한국어 긴 글',
    title: '다시 만나는 글',
    description: null,
    body: repeatTo(KOREAN_PARAGRAPHS, 8_000),
  },
  {
    name: '한·영 혼합 긴 글',
    title: '검색과 재노출 search and resurfacing',
    description: null,
    body: repeatTo(
      KOREAN_PARAGRAPHS.flatMap((paragraph, index) => [
        paragraph,
        ENGLISH_PARAGRAPHS[index % ENGLISH_PARAGRAPHS.length]!,
      ]),
      12_000,
    ),
  },
  {
    name: '청크 상한에 닿는 글 (20만 자)',
    title: '다시 만나는 글',
    description: null,
    body: repeatTo(KOREAN_PARAGRAPHS, 200_000),
  },
]
