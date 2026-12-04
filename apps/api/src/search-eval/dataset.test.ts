import { SEARCH_MAX_TERMS, SEARCH_QUERY_MAX_LENGTH, searchTermsOf } from '@rebomi/api-contract'
import { describe, expect, it } from 'vitest'
import { QUERY_CATEGORIES, loadEvalSet } from './dataset.js'

/*
 * 평가 세트가 쓸 수 있는 모양인지 본다 (search.md §6 — 한·영 혼합 쿼리 100개, Issue #77).
 * 파일만 읽는다 — DB도 임베딩 호출도 없다. 평가 자체는 `pnpm search:eval` 로 손으로 돌린다.
 */

const set = loadEvalSet()
const documentIds = new Set(set.documents.map((document) => document.id))

describe('평가 문서 묶음', () => {
  it('ID가 겹치지 않고 주소도 겹치지 않는다', () => {
    expect(documentIds.size).toBe(set.documents.length)
    expect(new Set(set.documents.map((document) => document.url)).size).toBe(set.documents.length)
  })

  it('검색이 쉽지 않을 만큼 많고, 한국어와 영어가 섞여 있다', () => {
    expect(set.documents.length).toBeGreaterThanOrEqual(150)
    const korean = set.documents.filter((document) => document.lang === 'ko').length
    expect(korean / set.documents.length).toBeGreaterThan(0.35)
    expect(korean / set.documents.length).toBeLessThan(0.65)
  })

  it('제목이나 설명이나 본문 가운데 하나는 있다', () => {
    for (const document of set.documents) {
      expect(document.title ?? document.description ?? document.body, document.id).not.toBeNull()
    }
  })

  it('본문이 없는 글, 여러 청크로 나뉘는 긴 글이 모두 들어 있다', () => {
    expect(set.documents.filter((document) => document.body === null).length).toBeGreaterThan(10)
    expect(
      set.documents.filter((document) => (document.body?.length ?? 0) > 1_000).length,
    ).toBeGreaterThanOrEqual(8)
  })

  it('실제 사이트의 주소를 쓰지 않는다 (영상만 YouTube 주소 모양이다)', () => {
    for (const document of set.documents) {
      const host = new URL(document.url).hostname
      if (document.kind === 'video') expect(host, document.id).toBe('www.youtube.com')
      else expect(host.endsWith('.example'), document.id).toBe(true)
    }
  })
})

describe('평가 쿼리', () => {
  it('100개이고 ID가 겹치지 않는다', () => {
    expect(set.queries).toHaveLength(100)
    expect(new Set(set.queries.map((query) => query.id)).size).toBe(100)
  })

  it('같은 쿼리가 두 번 나오지 않는다', () => {
    expect(new Set(set.queries.map((query) => query.query)).size).toBe(100)
  })

  it('기계가 만든 것이고 검토를 기다린다고 밝힌다', () => {
    expect(set.status).toMatch(/machine-authored/)
  })

  it('정답의 문서 ID가 모두 문서 묶음에 있다', () => {
    for (const query of set.queries) {
      for (const id of Object.keys(query.relevant)) {
        expect(documentIds.has(id), `${query.id} → ${id}`).toBe(true)
      }
    }
  })

  it('관련 문서가 없는 쿼리만 정답이 비어 있고, 나머지는 찾으려는 글(등급 2)이 있다', () => {
    for (const query of set.queries) {
      const grades = Object.values(query.relevant)
      if (query.category === 'no_relevant') expect(grades, query.id).toEqual([])
      else expect(grades, query.id).toContain(2)
    }
  })

  it('모든 분류에 쿼리가 다섯 개 이상 있다', () => {
    for (const category of QUERY_CATEGORIES) {
      const count = set.queries.filter((query) => query.category === category).length
      expect(count, category).toBeGreaterThanOrEqual(5)
    }
  })

  it('한국어 쿼리와 영어 쿼리가 각각 30개 이상이고, 섞인 쿼리도 있다', () => {
    const countOf = (lang: string) => set.queries.filter((query) => query.lang === lang).length
    expect(countOf('ko')).toBeGreaterThanOrEqual(30)
    expect(countOf('en')).toBeGreaterThanOrEqual(30)
    expect(countOf('mixed')).toBeGreaterThanOrEqual(5)
  })

  it('쿼리의 언어 표시가 글자와 맞는다', () => {
    const hangul = /[가-힣]/u
    const latinWord = /[A-Za-z]{2,}/u
    for (const query of set.queries) {
      if (query.lang === 'en') expect(hangul.test(query.query), query.id).toBe(false)
      if (query.lang === 'mixed') {
        expect(hangul.test(query.query) && latinWord.test(query.query), query.id).toBe(true)
      }
      if (query.lang === 'ko') expect(hangul.test(query.query), query.id).toBe(true)
    }
  })

  it('언어를 건너는 쿼리는 정답 글의 언어가 쿼리와 다르다', () => {
    const langOf = new Map(set.documents.map((document) => [document.id, document.lang]))
    const targetLangsOf = (relevant: Record<string, number>) =>
      Object.entries(relevant)
        .filter(([, grade]) => grade === 2)
        .map(([id]) => langOf.get(id))
    for (const query of set.queries) {
      if (query.category === 'cross_lingual_ko_en') {
        expect(query.lang, query.id).toBe('ko')
        expect(targetLangsOf(query.relevant), query.id).toEqual(['en'])
      }
      if (query.category === 'cross_lingual_en_ko') {
        expect(query.lang, query.id).toBe('en')
        expect(targetLangsOf(query.relevant), query.id).toEqual(['ko'])
      }
    }
  })

  it('검색 API가 받는 쿼리다 (길이, 단어 수)', () => {
    for (const query of set.queries) {
      expect(query.query.length, query.id).toBeLessThanOrEqual(SEARCH_QUERY_MAX_LENGTH)
      expect(searchTermsOf(query.query).length, query.id).toBeLessThanOrEqual(SEARCH_MAX_TERMS)
    }
  })
})
