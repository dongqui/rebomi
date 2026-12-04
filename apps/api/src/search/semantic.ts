import type { EmbeddingChunkSource } from '@rebomi/core'
import { schema, sql, type Db } from '@rebomi/db'

/*
 * 의미 검색 엔진 (search.md SRCH-2). pgvector에 묶인 SQL은 이 파일에만 둔다. 밖에서는
 * `semanticSearch` 의 입력과 결과만 본다.
 */

const { contents, contentChunks } = schema

export type SemanticSearchInput = {
  userId: string
  /** 검색어의 벡터. 길이 1, `content_chunks.embedding` 과 같은 차원. */
  vector: number[]
  /** 검색어를 임베딩한 모델. 이 모델로 만든 청크만 본다 — 모델이 다르면 벡터를 비교할 수 없다. */
  model: string
  /** 결과에 넣는 최소 코사인 유사도. */
  minSimilarity: number
  /** 돌려주는 콘텐츠 수의 상한. */
  maxContents: number
}

export type SemanticHit = {
  contentId: string
  /** 그 콘텐츠에서 검색어와 가장 가까운 청크의 글. */
  text: string
  source: EmbeddingChunkSource
  /** 코사인 유사도. 1에 가까울수록 가깝다. */
  similarity: number
}

/**
 * 그 사용자의 콘텐츠 가운데 검색어와 뜻이 가까운 것을 가까운 순서로 준다. 콘텐츠마다 가장
 * 가까운 청크 하나가 근거다. 휴지통의 콘텐츠, 다른 모델의 청크, 유사도가 기준에 못 미치는
 * 것은 빠진다.
 *
 * **그 사용자의 청크를 전부 비교한다(정확한 검색).** HNSW 인덱스를 쓰지 않는다 — 인덱스는
 * 모든 사용자의 청크가 섞여 있어, 가까운 것부터 읽고 그 뒤에 사용자로 거르면 남의 청크가 많을
 * 때 내 것을 놓친다(2026-12-04에 확인: 남의 가까운 청크 3,000개 뒤의 내 청크 하나는
 * `hnsw.iterative_scan` 을 켜도 나오지 않았다). 한 사람의 청크는 콘텐츠 수 × 40개 이하다.
 * `materialized` 는 플래너가 거리순 정렬을 인덱스로 바꾸지 못하게 한다.
 */
export async function semanticSearch(db: Db, input: SemanticSearchInput): Promise<SemanticHit[]> {
  const { userId, model, minSimilarity, maxContents } = input
  const vector = sql`${JSON.stringify(input.vector)}::vector`

  const result = await db.drizzle.execute(sql`
    with mine as materialized (
      select
        ${contentChunks.id} as id,
        ${contentChunks.contentId} as content_id,
        ${contentChunks.chunkIndex} as chunk_index,
        ${contentChunks.embedding} <=> ${vector} as distance
      from ${contentChunks}
      join ${contents} on ${contents.id} = ${contentChunks.contentId}
      where ${contentChunks.userId} = ${userId}
        and ${contentChunks.model} = ${model}
        -- 청크의 주인과 콘텐츠의 주인을 둘 다 본다. 휴지통은 뺀다 (search.md §5).
        and ${contents.userId} = ${userId}
        and ${contents.archiveState} <> 'trashed'
    ),
    best as (
      -- 콘텐츠마다 가장 가까운 청크 하나.
      select distinct on (content_id) id, content_id, distance
      from mine
      where distance <= ${1 - minSimilarity}::float8
      order by content_id, distance, chunk_index
    )
    select best.content_id, best.distance, ${contentChunks.text} as text, ${contentChunks.source} as source
    from best
    join ${contentChunks} on ${contentChunks.id} = best.id
    order by best.distance, best.content_id
    limit ${maxContents}::int
  `)

  return (
    result.rows as {
      content_id: string
      text: string
      source: EmbeddingChunkSource
      distance: number
    }[]
  ).map((row) => ({
    contentId: row.content_id,
    text: row.text,
    source: row.source,
    similarity: 1 - Number(row.distance),
  }))
}
