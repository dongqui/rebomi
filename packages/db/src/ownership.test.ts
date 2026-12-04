import { describe, expect, it } from 'vitest'
import { userOwnedTables } from './index.js'

describe('userOwnedTables — 계정에 딸린 테이블', () => {
  const tables = userOwnedTables()
  const names = tables.map((table) => table.name)

  it('계정을 직접 가리키는 테이블과 그 테이블을 가리키는 테이블을 모두 찾는다', () => {
    expect(names).toEqual(
      expect.arrayContaining([
        'contents',
        'content_bodies',
        'auth_identities',
        'refresh_tokens',
        'resurfacing_round_items',
      ]),
    )
  })

  it('계정 자신과 계정과 무관한 테이블은 넣지 않는다', () => {
    expect(names).not.toContain('users')
    expect(names).not.toContain('waitlist_responses')
  })

  it('사용자 간에 재사용하는 요약·임베딩은 계정에 딸린 테이블이 아니다 — 계정을 지워도 남는다', () => {
    // 계정도 콘텐츠도 가리키지 않아야 한다 (architecture.md §8, summary.md SUM-6).
    expect(names).not.toContain('shared_summaries')
    expect(names).not.toContain('shared_embeddings')
    expect(names).not.toContain('shared_embedding_chunks')
  })

  it('계정 쪽을 가리키는 참조는 모두 cascade 이거나 set null이다 — 아니면 계정을 지울 수 없다', () => {
    const blocking = tables.flatMap((table) =>
      table.references
        .filter((reference) => !['cascade', 'set null'].includes(reference.onDelete))
        .map((reference) => `${table.name}.${reference.column} → ${reference.parent}`),
    )

    expect(blocking).toEqual([])
  })

  it('cascade 참조만 따라가도 계정에 닿는다 — set null뿐이면 계정을 지워도 행이 남는다', () => {
    const cascades = new Set(['users'])
    for (let grew = true; grew;) {
      grew = false
      for (const table of tables) {
        if (cascades.has(table.name)) continue
        if (table.references.some((r) => r.onDelete === 'cascade' && cascades.has(r.parent))) {
          cascades.add(table.name)
          grew = true
        }
      }
    }

    // 비용 기록만 남는다 (architecture.md §8).
    expect(names.filter((name) => !cascades.has(name))).toEqual(['llm_calls'])
  })
})
