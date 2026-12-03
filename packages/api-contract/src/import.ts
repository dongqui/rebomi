import { z } from 'zod'
import { toResponseJsonSchema } from './json-schema.js'

/**
 * 올릴 수 있는 북마크 파일의 최대 길이(글자). Chrome은 북마크마다 아이콘을 글자로 실어
 * 1,000개 남짓한 파일도 수 MB가 된다.
 */
export const IMPORT_HTML_MAX_LENGTH = 10_000_000

/**
 * `POST /imports` 요청 — Chrome이 내보낸 북마크 HTML 파일의 내용 (import.md IMP-1).
 *
 * 파일을 읽어 글자 그대로 싣는다. 해석은 서버가 한다.
 */
export const createImportRequestSchema = z.object({
  html: z.string().min(1).max(IMPORT_HTML_MAX_LENGTH),
})
export type CreateImportRequest = z.infer<typeof createImportRequestSchema>

/**
 * 가져오기 한 번의 결과와 진행 상태 (IMP-4).
 *
 * 등록은 요청 안에서 끝난다: `total = registered + duplicates + skipped`. 등록된 콘텐츠의
 * 메타데이터 수집은 그 뒤에 차례로 진행되고, `processed` 가 그 가운데 끝난 수다
 * (`registered` 가 전체). 휴지통으로 보내거나 완전히 지운 콘텐츠는 `processed` 에서 빠질 수
 * 있다.
 */
export const importSchema = z.object({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  /** 파일에 있던 북마크 수. */
  total: z.number().int().nonnegative(),
  /** 새로 등록한 수. */
  registered: z.number().int().nonnegative(),
  /** 파일 안에서 겹쳤거나 이미 저장돼 있어 등록하지 않은 수. */
  duplicates: z.number().int().nonnegative(),
  /** http(s) 주소가 아니어서 등록하지 않은 수 (북마클릿, `chrome://` 등). */
  skipped: z.number().int().nonnegative(),
  /** 등록한 것 가운데 메타데이터 처리가 끝난 수(성공·실패 모두). */
  processed: z.number().int().nonnegative(),
})
export type Import = z.infer<typeof importSchema>

export const importJsonSchema = toResponseJsonSchema(importSchema)
