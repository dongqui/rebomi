import { describe, expect, it } from 'vitest'
import { IMPORT_HTML_MAX_LENGTH, createImportRequestSchema, importSchema } from './import.js'

describe('createImportRequestSchema', () => {
  it('파일 내용을 받는다', () => {
    expect(
      createImportRequestSchema.parse({ html: '<!DOCTYPE NETSCAPE-Bookmark-file-1>' }),
    ).toEqual({ html: '<!DOCTYPE NETSCAPE-Bookmark-file-1>' })
  })

  it('빈 내용과 상한을 넘는 내용은 거부한다', () => {
    expect(createImportRequestSchema.safeParse({ html: '' }).success).toBe(false)
    expect(createImportRequestSchema.safeParse({}).success).toBe(false)
    expect(
      createImportRequestSchema.safeParse({ html: 'a'.repeat(IMPORT_HTML_MAX_LENGTH + 1) }).success,
    ).toBe(false)
  })
})

describe('importSchema', () => {
  const result = {
    id: '0b8f3f0e-4a3e-4c58-9a0b-0a8f8f1f2d11',
    createdAt: '2026-12-03T00:00:00.000Z',
    total: 10,
    registered: 7,
    duplicates: 2,
    skipped: 1,
    processed: 3,
  }

  it('결과와 진행 상태를 받는다', () => {
    expect(importSchema.parse(result)).toEqual(result)
  })

  it('개수는 음수일 수 없다', () => {
    expect(importSchema.safeParse({ ...result, processed: -1 }).success).toBe(false)
  })
})
