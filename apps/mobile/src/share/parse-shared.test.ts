import { CONTENT_SAVE_LIMITS } from '@rebomi/api-contract'
import { describe, expect, it } from 'vitest'
import { parseShared } from './parse-shared'

describe('공유된 글에서 주소와 글을 읽는다', () => {
  it('주소만 오면 주소만 있다', () => {
    expect(parseShared({ text: 'https://example.com/a?b=1' })).toEqual({
      url: 'https://example.com/a?b=1',
    })
  })

  it('"제목 주소" 한 줄이면 제목 부분이 공유 텍스트다', () => {
    expect(parseShared({ text: '느리게 읽는 법 https://example.com/slow' })).toEqual({
      url: 'https://example.com/slow',
      sharedText: '느리게 읽는 법',
    })
  })

  it('글 아래에 주소가 붙어 오면 글 전체가 공유 텍스트이고 줄바꿈은 남는다', () => {
    const text = '첫 문단이다.\n\n둘째 문단이다.\nhttps://www.reddit.com/r/x/comments/1\n'
    expect(parseShared({ text })).toEqual({
      url: 'https://www.reddit.com/r/x/comments/1',
      sharedText: '첫 문단이다.\n\n둘째 문단이다.',
    })
  })

  it('주소가 글 가운데 있으면 앞뒤 글을 잇는다', () => {
    expect(parseShared({ text: '이 글 https://example.com/x 좋아요' })).toEqual({
      url: 'https://example.com/x',
      sharedText: '이 글 좋아요',
    })
  })

  it('주소가 여럿이면 첫 주소를 저장하고 나머지는 글에 남는다', () => {
    expect(parseShared({ text: 'https://a.example/1 그리고 https://b.example/2' })).toEqual({
      url: 'https://a.example/1',
      sharedText: '그리고 https://b.example/2',
    })
  })

  it('문장 끝의 부호는 주소에서 뗀다', () => {
    expect(parseShared({ text: '여기를 보세요: https://example.com/a.' })?.url).toBe(
      'https://example.com/a',
    )
    expect(parseShared({ text: '(https://example.com/a)' })?.url).toBe('https://example.com/a')
    expect(parseShared({ text: '“https://example.com/a”' })?.url).toBe('https://example.com/a')
  })

  it('주소 안에 짝이 있는 괄호는 떼지 않는다', () => {
    const url = 'https://en.wikipedia.org/wiki/Rust_(programming_language)'
    expect(parseShared({ text: url })?.url).toBe(url)
  })

  it('공유의 제목은 제목으로 보낸다. 제목 자리에 온 주소는 제목이 아니다', () => {
    expect(parseShared({ text: 'https://example.com/a', subject: '  글의 제목 ' })).toEqual({
      url: 'https://example.com/a',
      title: '글의 제목',
    })
    expect(
      parseShared({ text: 'https://example.com/a', subject: 'https://example.com/a' }),
    ).toEqual({ url: 'https://example.com/a' })
    expect(parseShared({ text: 'https://example.com/a', subject: null })).toEqual({
      url: 'https://example.com/a',
    })
  })

  it('http(s) 주소가 없으면 저장할 것이 없다', () => {
    expect(parseShared({ text: '주소 없는 글' })).toBeNull()
    expect(parseShared({ text: 'ftp://example.com/file' })).toBeNull()
    expect(parseShared({ text: '' })).toBeNull()
  })

  it('긴 글과 긴 제목은 계약의 상한에서 자른다', () => {
    const parsed = parseShared({
      text: `${'가'.repeat(CONTENT_SAVE_LIMITS.sharedText + 50)} https://example.com/a`,
      subject: '나'.repeat(CONTENT_SAVE_LIMITS.title + 50),
    })
    expect(parsed?.sharedText).toHaveLength(CONTENT_SAVE_LIMITS.sharedText)
    expect(parsed?.title).toHaveLength(CONTENT_SAVE_LIMITS.title)
  })
})
