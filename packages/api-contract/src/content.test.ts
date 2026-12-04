import { describe, expect, it } from 'vitest'
import {
  BULK_TRASH_MAX_IDS,
  CONTENT_NOTE_MAX_LENGTH,
  CONTENT_LIST_DEFAULT_SORT,
  CONTENT_SAVE_LIMITS,
  ERROR_CODES,
  IMPORTED_FOLDER_MAX_LENGTH,
  listImportedFoldersResponseSchema,
  bulkTrashRequestSchema,
  bulkTrashResponseSchema,
  contentJsonSchema,
  contentSchema,
  createContentRequestSchema,
  createContentResponseJsonSchema,
  createContentResponseSchema,
  emptyTrashResponseSchema,
  listContentsQuerySchema,
  saveNoteRequestSchema,
  listContentsResponseJsonSchema,
  listContentsResponseSchema,
  type Content,
} from './index.js'

const content: Content = {
  id: '0b0e7c7e-7b1f-4d0a-9d55-0d6f2f1f6a11',
  url: 'https://example.com/a?utm_source=x',
  title: null,
  description: null,
  domain: 'example.com',
  imageUrl: null,
  savedAt: '2026-11-11T03:00:00.000Z',
  source: 'web',
  archiveState: 'saved',
  linkState: 'ok',
  extractionLevel: 'metadata_only',
  summaryStatus: 'pending',
  summary: null,
  summaryPoints: [],
  metadataStatus: 'pending',
  resurfacingIncluded: true,
  note: null,
}

describe('contentSchema', () => {
  it('저장 직후의 콘텐츠(제목·이미지 없음)를 받아들인다', () => {
    expect(contentSchema.parse(content)).toEqual(content)
  })

  it.each([
    ['source', 'fax'],
    ['archiveState', 'dead'],
    ['linkState', 'archived'],
    ['extractionLevel', 'done'],
    ['summaryStatus', 'inbox'],
    ['metadataStatus', 'no_content'],
  ])('%s 에 정의되지 않은 값 %s 는 거부한다', (field, value) => {
    expect(contentSchema.safeParse({ ...content, [field]: value }).success).toBe(false)
  })

  it('상태 축 하나가 빠지면 거부한다', () => {
    const withoutLinkState: Partial<Content> = { ...content }
    delete withoutLinkState.linkState
    expect(contentSchema.safeParse(withoutLinkState).success).toBe(false)
  })

  it('savedAt이 ISO 8601 시각이 아니면 거부한다', () => {
    expect(contentSchema.safeParse({ ...content, savedAt: '어제' }).success).toBe(false)
  })
})

describe('createContentRequestSchema', () => {
  it('URL과 출처 경로를 받는다', () => {
    const request = { url: 'https://example.com/a', source: 'web' }
    expect(createContentRequestSchema.parse(request)).toEqual(request)
  })

  it('빈 URL은 거부한다', () => {
    expect(createContentRequestSchema.safeParse({ url: '', source: 'web' }).success).toBe(false)
  })

  it('출처 경로가 없으면 거부한다', () => {
    expect(createContentRequestSchema.safeParse({ url: 'https://example.com/a' }).success).toBe(
      false,
    )
  })

  it('가져오기는 저장 요청의 출처가 될 수 없다', () => {
    // 가져오기는 별도 경로(import)로 들어온다. 저장 API로 출처를 위조할 수 없어야 한다.
    expect(
      createContentRequestSchema.safeParse({ url: 'https://example.com/a', source: 'import' })
        .success,
    ).toBe(false)
  })

  describe('저장하는 쪽이 함께 보내는 값', () => {
    const base = { url: 'https://example.com/a', source: 'extension' }

    it('제목·설명·본문·대표 이미지를 받는다', () => {
      const request = {
        ...base,
        title: '다시 만나는 글',
        description: '페이지가 밝힌 설명',
        body: '본문 텍스트',
        imageUrl: 'https://example.com/cover.png',
      }
      expect(createContentRequestSchema.parse(request)).toEqual(request)
    })

    it.each([
      ['title', CONTENT_SAVE_LIMITS.title],
      ['description', CONTENT_SAVE_LIMITS.description],
      ['body', CONTENT_SAVE_LIMITS.body],
    ] as const)('%s 는 상한(%d자)까지 받고 한 글자라도 넘으면 거부한다', (field, limit) => {
      expect(
        createContentRequestSchema.safeParse({ ...base, [field]: '가'.repeat(limit) }).success,
      ).toBe(true)
      expect(
        createContentRequestSchema.safeParse({ ...base, [field]: '가'.repeat(limit + 1) }).success,
      ).toBe(false)
    })

    it('상한은 워커가 추출할 때 쓰는 값과 같다', () => {
      // 워커의 EXTRACT_LIMITS(apps/worker/src/extract.ts)와 같아야 어느 쪽이 채워도 같은 크기다.
      expect(CONTENT_SAVE_LIMITS).toEqual({
        title: 500,
        description: 2_000,
        imageUrl: 2_048,
        body: 200_000,
        // 워커에는 없는 값이다. 공유 텍스트는 저장하는 쪽만 보낸다.
        sharedText: 20_000,
      })
    })

    it('대표 이미지는 상한 길이까지 받고 넘으면 거부한다', () => {
      const prefix = 'https://example.com/'
      const atLimit = prefix + 'a'.repeat(CONTENT_SAVE_LIMITS.imageUrl - prefix.length)
      expect(createContentRequestSchema.safeParse({ ...base, imageUrl: atLimit }).success).toBe(
        true,
      )
      expect(
        createContentRequestSchema.safeParse({ ...base, imageUrl: `${atLimit}a` }).success,
      ).toBe(false)
    })

    it.each([
      '/cover.png',
      'cover.png',
      '//example.com/cover.png',
      'data:image/png;base64,AAAA',
      'javascript:alert(1)',
      'ftp://example.com/cover.png',
      '',
    ])('대표 이미지 "%s" 는 절대 http(s) 주소가 아니어서 거부한다', (imageUrl) => {
      expect(createContentRequestSchema.safeParse({ ...base, imageUrl }).success).toBe(false)
    })

    it.each(['title', 'description', 'body', 'imageUrl'])(
      '%s 가 문자열이 아니면 거부한다',
      (field) => {
        expect(createContentRequestSchema.safeParse({ ...base, [field]: 1 }).success).toBe(false)
        expect(createContentRequestSchema.safeParse({ ...base, [field]: null }).success).toBe(false)
      },
    )
  })
})

describe('listContentsResponseSchema', () => {
  it('콘텐츠 배열을 items로, 다음 페이지 커서를 nextCursor로 받는다', () => {
    const response = { items: [content], nextCursor: 'opaque-cursor' }
    expect(listContentsResponseSchema.parse(response)).toEqual(response)
  })

  it('마지막 페이지는 nextCursor가 null이다', () => {
    const response = { items: [], nextCursor: null }
    expect(listContentsResponseSchema.parse(response)).toEqual(response)
  })

  it('조건에 맞는 전체 개수(total)를 함께 받을 수 있다. 없어도 된다', () => {
    const response = { items: [content], nextCursor: 'opaque-cursor', total: 12 }
    expect(listContentsResponseSchema.parse(response)).toEqual(response)
    expect(listContentsResponseSchema.safeParse({ ...response, total: -1 }).success).toBe(false)
    expect(listContentsResponseSchema.safeParse({ ...response, total: 1.5 }).success).toBe(false)
  })

  it('nextCursor가 빠지면 거부한다', () => {
    // 빠진 것과 "더 없음"을 구분한다 — 서버가 필드를 잊으면 클라이언트가 조용히 멈춘다.
    expect(listContentsResponseSchema.safeParse({ items: [] }).success).toBe(false)
  })
})

describe('직렬화용 JSON 스키마', () => {
  it.each([
    ['contentJsonSchema', contentJsonSchema],
    ['listContentsResponseJsonSchema', listContentsResponseJsonSchema],
    ['createContentResponseJsonSchema', createContentResponseJsonSchema],
  ])('%s 는 계약에 없는 필드를 허용하지 않고 $schema 키가 없다', (_name, jsonSchema) => {
    expect(jsonSchema.additionalProperties).toBe(false)
    expect(jsonSchema).not.toHaveProperty('$schema')
  })

  it('목록의 항목 스키마도 계약에 없는 필드를 허용하지 않는다', () => {
    const properties = listContentsResponseJsonSchema.properties as {
      items: { items: Record<string, unknown> }
    }
    expect(properties.items.items.additionalProperties).toBe(false)
  })
})

describe('createContentResponseSchema', () => {
  it.each(['created', 'duplicate', 'restored'] as const)(
    'status "%s" 와 콘텐츠를 받아들인다',
    (status) => {
      expect(createContentResponseSchema.parse({ status, content })).toEqual({ status, content })
    },
  )

  it('모르는 status와 콘텐츠 없는 응답을 거부한다', () => {
    expect(createContentResponseSchema.safeParse({ status: 'updated', content }).success).toBe(
      false,
    )
    expect(createContentResponseSchema.safeParse({ status: 'duplicate' }).success).toBe(false)
  })

  it('JSON 스키마의 콘텐츠도 계약에 없는 필드를 허용하지 않는다', () => {
    const properties = createContentResponseJsonSchema.properties as {
      content: Record<string, unknown>
    }
    expect(properties.content.additionalProperties).toBe(false)
  })
})

describe('listContentsQuerySchema', () => {
  it('링크 상태 조건은 링크 소멸(dead)만 받는다 (LIB-7)', () => {
    expect(listContentsQuerySchema.parse({ linkState: 'dead' })).toEqual({
      limit: 50,
      linkState: 'dead',
    })
    for (const linkState of ['ok', 'watching', '']) {
      expect(listContentsQuerySchema.safeParse({ linkState }).success).toBe(false)
    }
  })

  it('아무것도 없으면 limit은 50이고 cursor는 없다', () => {
    expect(listContentsQuerySchema.parse({})).toEqual({ limit: 50 })
  })

  it('쿼리 문자열로 온 limit을 숫자로 바꾼다', () => {
    expect(listContentsQuerySchema.parse({ limit: '20', cursor: 'abc' })).toEqual({
      limit: 20,
      cursor: 'abc',
    })
  })

  it.each(['0', '101', '1.5', 'abc', '-1'])('limit "%s" 를 거부한다', (limit) => {
    expect(listContentsQuerySchema.safeParse({ limit }).success).toBe(false)
  })

  it('빈 cursor를 거부한다', () => {
    expect(listContentsQuerySchema.safeParse({ cursor: '' }).success).toBe(false)
  })
})

describe('listContentsQuerySchema — 보관 상태와 정렬 (LIB-1)', () => {
  it('정렬을 생략하면 최근순이고 보관 상태 조건은 없다', () => {
    expect(listContentsQuerySchema.parse({ sort: undefined })).toEqual({ limit: 50 })
    expect(CONTENT_LIST_DEFAULT_SORT).toBe('recent')
  })

  it.each(['saved', 'trashed'])('보관 상태 "%s" 를 받는다', (archiveState) => {
    expect(listContentsQuerySchema.parse({ archiveState })).toEqual({ limit: 50, archiveState })
  })

  it.each(['recent', 'oldest'])('정렬 "%s" 를 받는다', (sort) => {
    expect(listContentsQuerySchema.parse({ sort })).toEqual({ limit: 50, sort })
  })

  it('모르는 보관 상태와 정렬을 거부한다', () => {
    expect(listContentsQuerySchema.safeParse({ archiveState: 'all' }).success).toBe(false)
    // Inbox와 "보관됨"은 없어졌다 (library.md LIB-2 폐기).
    expect(listContentsQuerySchema.safeParse({ archiveState: 'inbox' }).success).toBe(false)
    expect(listContentsQuerySchema.safeParse({ archiveState: 'archived' }).success).toBe(false)
    expect(listContentsQuerySchema.safeParse({ archiveState: '' }).success).toBe(false)
    expect(listContentsQuerySchema.safeParse({ sort: 'title' }).success).toBe(false)
  })
})

describe('에러 코드', () => {
  it('상태 전이 에러 코드는 없다 — 보관함과 휴지통 사이에는 막을 전이가 없다', () => {
    expect(ERROR_CODES).not.toHaveProperty('INVALID_STATE_TRANSITION')
  })
})

describe('emptyTrashResponseSchema (LIB-9)', () => {
  it('지운 개수를 받는다', () => {
    expect(emptyTrashResponseSchema.parse({ deleted: 0 })).toEqual({ deleted: 0 })
    expect(emptyTrashResponseSchema.parse({ deleted: 12 })).toEqual({ deleted: 12 })
  })

  it.each([{}, { deleted: -1 }, { deleted: 1.5 }, { deleted: '3' }])('%j 를 거부한다', (value) => {
    expect(emptyTrashResponseSchema.safeParse(value).success).toBe(false)
  })

  it('휴지통에 있지 않은 콘텐츠를 지우려 할 때의 에러 코드가 있다', () => {
    expect(ERROR_CODES.NOT_IN_TRASH).toBe('NOT_IN_TRASH')
  })
})

describe('bulkTrashRequestSchema (LIB-8)', () => {
  const id = (n: number) => `0b0e7c7e-7b1f-4d0a-9d55-${String(n).padStart(12, '0')}`

  it('ID를 1개부터 상한까지 받는다', () => {
    expect(bulkTrashRequestSchema.parse({ ids: [id(1)] })).toEqual({ ids: [id(1)] })
    const full = Array.from({ length: BULK_TRASH_MAX_IDS }, (_, n) => id(n))
    expect(bulkTrashRequestSchema.parse({ ids: full }).ids).toHaveLength(BULK_TRASH_MAX_IDS)
    expect(BULK_TRASH_MAX_IDS).toBe(100)
  })

  it('빈 목록, 상한을 넘는 목록, UUID가 아닌 값을 거부한다', () => {
    const over = Array.from({ length: BULK_TRASH_MAX_IDS + 1 }, (_, n) => id(n))
    expect(bulkTrashRequestSchema.safeParse({ ids: [] }).success).toBe(false)
    expect(bulkTrashRequestSchema.safeParse({ ids: over }).success).toBe(false)
    expect(bulkTrashRequestSchema.safeParse({ ids: ['nope'] }).success).toBe(false)
    expect(bulkTrashRequestSchema.safeParse({}).success).toBe(false)
  })

  it('응답은 삭제한 ID와 찾지 못한 ID다', () => {
    const value = { trashed: [id(1)], notFound: [id(2)] }
    expect(bulkTrashResponseSchema.parse(value)).toEqual(value)
    expect(bulkTrashResponseSchema.safeParse({ trashed: [id(1)] }).success).toBe(false)
  })
})

describe('saveNoteRequestSchema (LIB-5)', () => {
  it('앞뒤 공백을 떼고 상한까지 받는다', () => {
    expect(saveNoteRequestSchema.parse({ note: '  나중에 다시 보기  ' })).toEqual({
      note: '나중에 다시 보기',
    })
    const full = '가'.repeat(CONTENT_NOTE_MAX_LENGTH)
    expect(saveNoteRequestSchema.parse({ note: full })).toEqual({ note: full })
    expect(CONTENT_NOTE_MAX_LENGTH).toBe(200)
  })

  it.each([
    ['빈 메모', ''],
    ['공백뿐인 메모', '   '],
    ['상한을 넘는 메모', '가'.repeat(201)],
    ['줄바꿈이 든 메모', '첫 줄\n둘째 줄'],
  ])('%s 를 거부한다', (_name, note) => {
    expect(saveNoteRequestSchema.safeParse({ note }).success).toBe(false)
  })

  it('콘텐츠는 메모를 싣는다. 없으면 null이다', () => {
    expect(contentSchema.parse({ ...content, note: '메모' }).note).toBe('메모')
    expect(contentSchema.parse(content).note).toBeNull()
    const without: Record<string, unknown> = { ...content }
    delete without.note
    expect(contentSchema.safeParse(without).success).toBe(false)
  })
})

describe('createContentRequestSchema — 공유 텍스트 (CAP-3, CAP-4)', () => {
  const base = { url: 'https://example.com/a', source: 'mobile' }

  it('공유 텍스트를 받는다', () => {
    expect(createContentRequestSchema.parse({ ...base, sharedText: '공유된 글' })).toEqual({
      ...base,
      sharedText: '공유된 글',
    })
  })

  it('상한까지 받고 넘으면 거부한다', () => {
    const max = 'a'.repeat(CONTENT_SAVE_LIMITS.sharedText)
    expect(createContentRequestSchema.safeParse({ ...base, sharedText: max }).success).toBe(true)
    expect(createContentRequestSchema.safeParse({ ...base, sharedText: `${max}a` }).success).toBe(
      false,
    )
  })
})

describe('가져온 폴더 (LIB-6)', () => {
  it('목록 질의가 folder 를 받는다', () => {
    expect(listContentsQuerySchema.parse({ folder: 'Bookmarks bar / 개발' }).folder).toBe(
      'Bookmarks bar / 개발',
    )
    expect(listContentsQuerySchema.parse({}).folder).toBeUndefined()
  })

  it('빈 folder 와 너무 긴 folder 는 거부한다', () => {
    expect(listContentsQuerySchema.safeParse({ folder: '' }).success).toBe(false)
    expect(
      listContentsQuerySchema.safeParse({ folder: 'a'.repeat(IMPORTED_FOLDER_MAX_LENGTH + 1) })
        .success,
    ).toBe(false)
  })

  it('폴더 목록 응답은 경로와 개수다', () => {
    const response = { folders: [{ path: 'Bookmarks bar', count: 3 }] }
    expect(listImportedFoldersResponseSchema.parse(response)).toEqual(response)
    expect(
      listImportedFoldersResponseSchema.safeParse({ folders: [{ path: 'x', count: 0 }] }).success,
    ).toBe(false)
  })
})
