import { describe, expect, it } from 'vitest'
import { youtubeVideoIdOf, youtubeWatchUrlOf } from './youtube.js'

const ID = 'jNQXAC9IVRw'

describe('youtubeVideoIdOf()', () => {
  it.each([
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}&t=42s&list=PL123`,
    `https://m.youtube.com/watch?feature=share&v=${ID}`,
    `https://music.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}`,
    `https://youtu.be/${ID}?si=abc&t=10`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/shorts/${ID}?feature=share`,
    `https://www.youtube.com/live/${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `http://WWW.YOUTUBE.COM/watch?v=${ID}`,
  ])('동영상 주소에서 영상 ID를 얻는다: %s', (url) => {
    expect(youtubeVideoIdOf(url)).toBe(ID)
  })

  it.each([
    'https://www.youtube.com/',
    'https://www.youtube.com/@channel',
    'https://www.youtube.com/playlist?list=PL123',
    'https://www.youtube.com/results?search_query=rebomi',
    'https://www.youtube.com/watch',
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/shorts/',
    'https://youtu.be/',
    `https://example.com/watch?v=${ID}`,
    `https://notyoutube.com/watch?v=${ID}`,
    `https://youtube.com.example.com/watch?v=${ID}`,
    `ftp://www.youtube.com/watch?v=${ID}`,
    '주소가 아니다',
    '',
  ])('동영상이 아닌 주소는 null이다: %s', (url) => {
    expect(youtubeVideoIdOf(url)).toBeNull()
  })
})

describe('youtubeWatchUrlOf()', () => {
  it('영상만 가리키는 주소를 만든다', () => {
    expect(youtubeWatchUrlOf(ID)).toBe(`https://www.youtube.com/watch?v=${ID}`)
  })
})
