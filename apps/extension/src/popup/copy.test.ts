import { describe, expect, it } from 'vitest'
import { popupLocale } from './copy.js'

describe('popupLocale', () => {
  it('브라우저의 언어가 한국어면 한국어, 아니면 영어다', () => {
    expect(popupLocale('ko')).toBe('ko')
    expect(popupLocale('ko-KR')).toBe('ko')
    expect(popupLocale('en-US')).toBe('en')
    expect(popupLocale('ja')).toBe('en')
    expect(popupLocale(undefined)).toBe('en')
  })
})
