import { describe, expect, it } from 'vitest'
import { NotBookmarksFileError, parseBookmarksHtml } from './index.js'

/** Chrome이 내보내는 모양 그대로. */
const CHROME = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file.
     It will be read and overwritten.
     DO NOT EDIT! -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1700000000" LAST_MODIFIED="1700000500" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
    <DL><p>
        <DT><A HREF="https://example.com/a" ADD_DATE="1700000100" ICON="data:image/png;base64,AAAA">A &amp; B</A>
        <DT><H3 ADD_DATE="1700000200" LAST_MODIFIED="1700000300">개발</H3>
        <DL><p>
            <DT><A HREF="https://react.dev/learn?x=1&amp;y=2" ADD_DATE="1700000250">React 배우기</A>
            <DT><H3 ADD_DATE="1700000260">깊은 폴더</H3>
            <DL><p>
                <DT><A HREF="https://deep.example.com/" ADD_DATE="1700000270">깊은 글</A>
            </DL><p>
            <DT><A HREF="https://after-nested.example.com/" ADD_DATE="1700000280">중첩 뒤</A>
        </DL><p>
        <DT><A HREF="https://example.com/after-folder">날짜 없음</A>
    </DL><p>
    <DT><A HREF="https://example.com/top" ADD_DATE="1700000900">폴더 밖</A>
</DL><p>
`

describe('parseBookmarksHtml', () => {
  it('링크를 파일의 순서대로, 주소·제목·추가 날짜와 함께 뽑는다', () => {
    const bookmarks = parseBookmarksHtml(CHROME)

    expect(bookmarks.map((b) => b.url)).toEqual([
      'https://example.com/a',
      'https://react.dev/learn?x=1&y=2',
      'https://deep.example.com/',
      'https://after-nested.example.com/',
      'https://example.com/after-folder',
      'https://example.com/top',
    ])
    expect(bookmarks[0]).toEqual({
      url: 'https://example.com/a',
      title: 'A & B',
      addedAt: new Date(1700000100 * 1000),
      folder: 'Bookmarks bar',
    })
  })

  it('폴더 경로를 바깥부터 잇고, 묶음이 닫히면 바깥 폴더로 돌아온다', () => {
    const folders = parseBookmarksHtml(CHROME).map((b) => b.folder)

    expect(folders).toEqual([
      'Bookmarks bar',
      'Bookmarks bar / 개발',
      'Bookmarks bar / 개발 / 깊은 폴더',
      'Bookmarks bar / 개발',
      'Bookmarks bar',
      null,
    ])
  })

  it('추가 날짜가 없거나 읽을 수 없으면 null이다', () => {
    const [none, zero, text] = parseBookmarksHtml(`<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
<DT><A HREF="https://example.com/1">하나</A>
<DT><A HREF="https://example.com/2" ADD_DATE="0">둘</A>
<DT><A HREF="https://example.com/3" ADD_DATE="yesterday">셋</A>
</DL>`)

    expect(none?.addedAt).toBeNull()
    expect(zero?.addedAt).toBeNull()
    expect(text?.addedAt).toBeNull()
  })

  it('제목이 비어 있으면 null이고, 제목 안의 태그와 줄바꿈은 걷어 낸다', () => {
    const [empty, tagged] = parseBookmarksHtml(`<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
<DT><A HREF="https://example.com/1"></A>
<DT><A HREF="https://example.com/2">여러
   줄 <b>굵게</b> &#44608; &#x1F600;</A>
</DL>`)

    expect(empty?.title).toBeNull()
    expect(tagged?.title).toBe('여러 줄 굵게 김 😀')
  })

  it('http가 아닌 주소도 그대로 돌려준다 — 가르는 것은 부르는 쪽이다', () => {
    const urls = parseBookmarksHtml(`<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
<DT><A HREF="javascript:void(0)">북마클릿</A>
<DT><A HREF="chrome://settings/">설정</A>
<DT><A>주소 없음</A>
<DT><A HREF="  ">빈 주소</A>
</DL>`).map((b) => b.url)

    expect(urls).toEqual(['javascript:void(0)', 'chrome://settings/'])
  })

  it('태그와 속성의 대소문자, 작은따옴표를 가리지 않는다', () => {
    const [bookmark] = parseBookmarksHtml(`<!doctype netscape-bookmark-file-1>
<dl><p>
<dt><h3>Folder</h3>
<dl><p>
<dt><a href='https://example.com/x' add_date='1700000100'>X</a>
</dl>
</dl>`)

    expect(bookmark).toEqual({
      url: 'https://example.com/x',
      title: 'X',
      addedAt: new Date(1700000100 * 1000),
      folder: 'Folder',
    })
  })

  it('형식은 맞는데 링크가 없으면 빈 배열이다', () => {
    expect(parseBookmarksHtml('<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL><p>\n</DL><p>')).toEqual([])
  })

  it.each([
    ['빈 파일', ''],
    ['보통의 HTML', '<!DOCTYPE html><html><body><a href="https://example.com">x</a></body></html>'],
    ['JSON', '{"bookmarks":[{"url":"https://example.com"}]}'],
    ['CSV', 'url,title\nhttps://example.com,Example'],
  ])('북마크 형식이 아닌 파일(%s)은 NotBookmarksFileError를 던진다', (_name, file) => {
    expect(() => parseBookmarksHtml(file)).toThrow(NotBookmarksFileError)
  })

  it('1,000개가 넘는 파일도 읽는다', () => {
    const links = Array.from(
      { length: 1500 },
      (_, i) => `<DT><A HREF="https://example.com/${i}" ADD_DATE="${1700000000 + i}">글 ${i}</A>`,
    ).join('\n')

    const bookmarks = parseBookmarksHtml(
      `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL><p>\n<DT><H3>많음</H3>\n<DL><p>\n${links}\n</DL>\n</DL>`,
    )

    expect(bookmarks).toHaveLength(1500)
    expect(bookmarks.at(-1)).toMatchObject({ url: 'https://example.com/1499', folder: '많음' })
  })
})
