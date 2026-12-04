import { describe, expect, it } from 'vitest'
import {
  INQUIRY_APP_VERSION_MAX_LENGTH,
  INQUIRY_MESSAGE_MAX_LENGTH,
  createInquiryRequestSchema,
  createInquiryResponseSchema,
} from './inquiry.js'

const inquiry = { message: '저장이 안 돼요', client: 'web', appVersion: '1.2.0' }

describe('createInquiryRequestSchema', () => {
  it('내용, 클라이언트, 앱 버전을 받는다', () => {
    expect(createInquiryRequestSchema.parse(inquiry)).toEqual(inquiry)
  })

  it('앱 버전은 없어도 된다', () => {
    const withoutVersion = { message: inquiry.message, client: inquiry.client }
    expect(createInquiryRequestSchema.parse(withoutVersion)).toEqual(withoutVersion)
  })

  it('내용의 앞뒤 공백을 뗀다', () => {
    const parsed = createInquiryRequestSchema.parse({ ...inquiry, message: '  \n안녕하세요\n ' })
    expect(parsed.message).toBe('안녕하세요')
  })

  it('빈 문의와 공백뿐인 문의는 too_small 로 거부한다', () => {
    for (const message of ['', '   ', '\n\t']) {
      const result = createInquiryRequestSchema.safeParse({ ...inquiry, message })
      expect(result.success).toBe(false)
      expect(result.error?.issues[0]?.code).toBe('too_small')
    }
  })

  it('2000자까지 받고 넘으면 too_big 으로 거부한다', () => {
    const max = '가'.repeat(INQUIRY_MESSAGE_MAX_LENGTH)
    expect(createInquiryRequestSchema.safeParse({ ...inquiry, message: max }).success).toBe(true)
    // 길이는 공백을 뗀 뒤에 잰다.
    expect(
      createInquiryRequestSchema.safeParse({ ...inquiry, message: `  ${max}  ` }).success,
    ).toBe(true)

    const result = createInquiryRequestSchema.safeParse({ ...inquiry, message: `${max}가` })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.code).toBe('too_big')
  })

  it('클라이언트는 web / ios / android 뿐이다', () => {
    for (const client of ['web', 'ios', 'android']) {
      expect(createInquiryRequestSchema.safeParse({ ...inquiry, client }).success).toBe(true)
    }
    for (const client of ['extension', 'WEB', '', undefined]) {
      expect(createInquiryRequestSchema.safeParse({ ...inquiry, client }).success).toBe(false)
    }
  })

  it('앱 버전은 1~50자다', () => {
    const tooLong = '1'.repeat(INQUIRY_APP_VERSION_MAX_LENGTH + 1)
    for (const appVersion of ['', '  ', tooLong]) {
      expect(createInquiryRequestSchema.safeParse({ ...inquiry, appVersion }).success).toBe(false)
    }
  })
})

describe('createInquiryResponseSchema', () => {
  it('문의 ID를 돌려준다', () => {
    const body = { id: '0b8f3f0e-4a3e-4c58-9a0b-0a8f8f1f2d11' }
    expect(createInquiryResponseSchema.parse(body)).toEqual(body)
  })
})
