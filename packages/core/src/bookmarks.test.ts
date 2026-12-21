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

/*
 * 다른 브라우저가 내보내는 모양 (import.md IMP-10). 실제 내보내기 파일의 구조를 따라 쓴 예시다 —
 * 브라우저에서 방금 내보낸 파일 자체는 아니다.
 */

/** Edge — Chrome과 같은 모양이고 맨 위 폴더의 이름만 다르다. */
const EDGE = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file.
     It will be read and overwritten.
     DO NOT EDIT! -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1700000000" LAST_MODIFIED="1700000500" PERSONAL_TOOLBAR_FOLDER="true">즐겨찾기 모음</H3>
    <DL><p>
        <DT><A HREF="https://edge.example.com/a" ADD_DATE="1700000100" ICON="data:image/png;base64,iVBORw0KGgo=">엣지 글</A>
        <DT><H3 ADD_DATE="1700000200" LAST_MODIFIED="1700000300">업무</H3>
        <DL><p>
            <DT><A HREF="https://edge.example.com/b" ADD_DATE="1700000210">업무 글</A>
        </DL><p>
    </DL><p>
    <DT><H3 ADD_DATE="1700000400" LAST_MODIFIED="0">기타 즐겨찾기</H3>
    <DL><p>
        <DT><A HREF="https://edge.example.com/c" ADD_DATE="1700000410">기타 글</A>
    </DL><p>
</DL><p>
`

/** 네이버 웨일·Brave — Chromium 계열이라 Chrome과 같다. 폴더 이름만 브라우저의 말이다. */
const WHALE = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1700000000" LAST_MODIFIED="1700000500" PERSONAL_TOOLBAR_FOLDER="true">북마크바</H3>
    <DL><p>
        <DT><A HREF="https://whale.example.com/a" ADD_DATE="1700000100">웨일 글</A>
    </DL><p>
    <DT><A HREF="https://whale.example.com/b" ADD_DATE="1700000200">폴더 밖 글</A>
</DL><p>
`

/** Firefox — 설명(`<DD>`), 구분선(`<HR>`), 자체 주소(`place:`), 태그·아이콘 속성이 더 있다. */
const FIREFOX = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file.
     It will be read and overwritten.
     DO NOT EDIT! -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<meta http-equiv="Content-Security-Policy"
      content="default-src 'self'; script-src 'none'; img-src data: *; object-src 'none'"></meta>
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks Menu</H1>

<DL><p>
    <DT><A HREF="place:sort=8&maxResults=10" ADD_DATE="1700000000" LAST_MODIFIED="1700000001">Most Visited</A>
    <DT><A HREF="https://firefox.example.com/menu" ADD_DATE="1700000100" LAST_MODIFIED="1700000150" ICON_URI="https://firefox.example.com/favicon.ico" ICON="data:image/png;base64,iVBORw0KGgo=" TAGS="읽을것,개발">메뉴의 글</A>
    <DD>이 북마크에 붙인 설명이다.
    <HR>
    <DT><H3 ADD_DATE="1700000200" LAST_MODIFIED="1700000300">개발</H3>
    <DD>폴더에 붙인 설명
    <DL><p>
        <DT><A HREF="https://firefox.example.com/dev" ADD_DATE="1700000210" LAST_MODIFIED="1700000220">개발 글</A>
    </DL><p>
    <DT><H3 ADD_DATE="1700000400" LAST_MODIFIED="1700000500" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks Toolbar</H3>
    <DL><p>
        <DT><A HREF="https://firefox.example.com/toolbar" ADD_DATE="1700000410" LAST_MODIFIED="1700000420">도구 모음의 글</A>
    </DL><p>
    <DT><H3 ADD_DATE="1700000600" LAST_MODIFIED="1700000700" UNFILED_BOOKMARKS_FOLDER="true">Other Bookmarks</H3>
    <DL><p>
        <DT><A HREF="https://firefox.example.com/other" ADD_DATE="1700000610" LAST_MODIFIED="1700000620">기타 글</A>
    </DL><p>
</DL>
`

/** Safari — 맨 바깥 `<DL>` 이 없고, 링크에 추가 날짜가 없고, 읽기 목록이 폴더로 나온다. */
const SAFARI = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
	<HTML>
	<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
	<Title>Bookmarks</Title>
	<H1>Bookmarks</H1>
	<DT><H3 FOLDED>Favorites</H3>
	<DL><p>
		<DT><A HREF="https://safari.example.com/fav">즐겨찾기 글</A>
		<DT><H3 FOLDED>여행</H3>
		<DL><p>
			<DT><A HREF="https://safari.example.com/trip">여행 글</A>
		</DL><p>
	</DL><p>
	<DT><H3 FOLDED>Bookmarks Menu</H3>
	<DL><p>
	</DL><p>
	<DT><A HREF="https://safari.example.com/top">폴더 밖 글</A>
	<DT><H3 FOLDED id="com.apple.ReadingList">Reading List</H3>
	<DL><p>
		<DT><A HREF="https://safari.example.com/later">나중에 읽을 글</A>
	</DL><p>
	</HTML>
`

describe('parseBookmarksHtml — Chrome이 아닌 브라우저의 파일 (IMP-10)', () => {
  it('Edge: 주소·폴더 경로·추가 날짜를 Chrome 파일과 같이 읽는다', () => {
    expect(parseBookmarksHtml(EDGE)).toEqual([
      {
        url: 'https://edge.example.com/a',
        title: '엣지 글',
        addedAt: new Date(1700000100 * 1000),
        folder: '즐겨찾기 모음',
      },
      {
        url: 'https://edge.example.com/b',
        title: '업무 글',
        addedAt: new Date(1700000210 * 1000),
        folder: '즐겨찾기 모음 / 업무',
      },
      {
        url: 'https://edge.example.com/c',
        title: '기타 글',
        addedAt: new Date(1700000410 * 1000),
        folder: '기타 즐겨찾기',
      },
    ])
  })

  it('웨일·Brave: Chromium 계열의 파일을 그대로 읽는다', () => {
    expect(parseBookmarksHtml(WHALE)).toEqual([
      {
        url: 'https://whale.example.com/a',
        title: '웨일 글',
        addedAt: new Date(1700000100 * 1000),
        folder: '북마크바',
      },
      {
        url: 'https://whale.example.com/b',
        title: '폴더 밖 글',
        addedAt: new Date(1700000200 * 1000),
        folder: null,
      },
    ])
  })

  it('Firefox: 설명과 구분선은 넘기고, 설명이 낀 폴더도 그 묶음의 폴더로 읽는다', () => {
    const bookmarks = parseBookmarksHtml(FIREFOX)

    expect(bookmarks.map(({ url, folder }) => ({ url, folder }))).toEqual([
      // Firefox가 만든 자체 주소다. 그대로 돌려주고, 웹 주소가 아니라서 부르는 쪽이 거른다.
      { url: 'place:sort=8&maxResults=10', folder: null },
      { url: 'https://firefox.example.com/menu', folder: null },
      { url: 'https://firefox.example.com/dev', folder: '개발' },
      { url: 'https://firefox.example.com/toolbar', folder: 'Bookmarks Toolbar' },
      { url: 'https://firefox.example.com/other', folder: 'Other Bookmarks' },
    ])
    // 설명(<DD>)이 제목에 섞이지 않고, 아이콘·태그 속성이 날짜를 가리지 않는다.
    expect(bookmarks[1]).toMatchObject({
      title: '메뉴의 글',
      addedAt: new Date(1700000100 * 1000),
    })
  })

  it('Safari: 바깥 묶음이 없어도 폴더를 읽고, 날짜가 없는 링크는 addedAt이 null이다', () => {
    expect(parseBookmarksHtml(SAFARI)).toEqual([
      {
        url: 'https://safari.example.com/fav',
        title: '즐겨찾기 글',
        addedAt: null,
        folder: 'Favorites',
      },
      {
        url: 'https://safari.example.com/trip',
        title: '여행 글',
        addedAt: null,
        folder: 'Favorites / 여행',
      },
      { url: 'https://safari.example.com/top', title: '폴더 밖 글', addedAt: null, folder: null },
      {
        url: 'https://safari.example.com/later',
        title: '나중에 읽을 글',
        addedAt: null,
        folder: 'Reading List',
      },
    ])
  })
})
