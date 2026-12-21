/**
 * 브라우저 북마크 HTML(Netscape Bookmark File) 파서 (import.md IMP-1, IMP-2, IMP-9, IMP-10).
 *
 * Chrome·Edge·웨일·Brave·Firefox·Safari가 같은 형식으로 내보낸다. 브라우저를 가리지 않고 형식
 * 표시만 본다. 브라우저마다 다른 것(Firefox의 `<DD>` 설명·`<HR>` 구분선·`place:` 주소, Safari의
 * 날짜 없는 링크)은 아래에서 읽는 세 가지 밖이거나, 주소를 가르는 쪽에서 걸러진다.
 *
 * 순수 함수다. 파일의 글자만 읽고 네트워크·DB를 모른다. HTML 파서를 쓰지 않는다 —
 * 이 형식은 닫는 태그가 빠진 채로 쓰이고, 필요한 것은 폴더(`<H3>`)·묶음(`<DL>`)·
 * 링크(`<A>`) 세 가지뿐이다.
 */

/** 북마크 형식이 아닌 파일을 받았을 때 던진다. */
export class NotBookmarksFileError extends Error {
  constructor() {
    super('북마크 파일 형식이 아닙니다')
    this.name = 'NotBookmarksFileError'
  }
}

export type ParsedBookmark = {
  /** 파일에 적힌 그대로의 주소. http(s)인지는 보지 않는다 — 부르는 쪽이 정규화하며 가른다. */
  url: string
  /** 링크의 글. 비어 있으면 null. */
  title: string | null
  /** 브라우저가 기록한 추가 날짜(`ADD_DATE`, 초 단위). 없거나 읽을 수 없으면 null — Safari는 적지 않는다. */
  addedAt: Date | null
  /** 폴더 경로. 바깥 폴더부터 ` / ` 로 잇는다. 폴더 밖의 북마크는 null. */
  folder: string | null
}

/** 폴더 경로를 잇는 글자. */
export const BOOKMARK_FOLDER_SEPARATOR = ' / '

const SIGNATURE = /<!DOCTYPE\s+NETSCAPE-Bookmark-file-1\s*>/i

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X'
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10)
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole
      try {
        return String.fromCodePoint(code)
      } catch {
        return whole
      }
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole
  })
}

/** 태그를 걷어 내고 엔티티를 풀고 공백을 정리한다. */
function textOf(inner: string): string {
  return decodeEntities(inner.replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim()
}

function attributeOf(attributes: string, name: string): string | null {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(
    attributes,
  )
  if (!match) return null
  return decodeEntities(match[1] ?? match[2] ?? match[3] ?? '')
}

/** `ADD_DATE` 는 1970년부터의 초다. 0, 음수, 숫자가 아닌 값은 날짜가 없는 것으로 본다. */
function dateOf(value: string | null): Date | null {
  if (value === null || !/^\d{1,12}$/.test(value.trim())) return null
  const seconds = Number(value.trim())
  if (seconds <= 0) return null
  const date = new Date(seconds * 1000)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * 북마크 HTML에서 링크를 파일에 적힌 순서대로 뽑는다.
 *
 * 형식 표시(`<!DOCTYPE NETSCAPE-Bookmark-file-1>`)가 없으면 `NotBookmarksFileError` 를
 * 던진다. 형식은 맞는데 링크가 없으면 빈 배열이다. 주소가 없는 링크는 건너뛴다.
 */
export function parseBookmarksHtml(html: string): ParsedBookmark[] {
  if (!SIGNATURE.test(html)) throw new NotBookmarksFileError()

  const bookmarks: ParsedBookmark[] = []
  /** 열린 `<DL>` 마다 그 묶음의 폴더 이름. 이름 없는 묶음(맨 바깥)은 null. */
  const stack: (string | null)[] = []
  /** 방금 본 `<H3>`. 바로 뒤의 `<DL>` 이 이 폴더의 묶음이다. */
  let pendingFolder: string | null = null

  // `<H3 …>이름</H3>`, `<A …>글</A>`, `<DL>`, `</DL>` 만 본다.
  const token = /<h3\b[^>]*>([\s\S]*?)<\/h3\s*>|<a\b([^>]*)>([\s\S]*?)<\/a\s*>|<(\/?)dl\b[^>]*>/gi
  for (let match = token.exec(html); match !== null; match = token.exec(html)) {
    const [whole, folderInner, linkAttributes, linkInner, closing] = match

    if (folderInner !== undefined) {
      pendingFolder = textOf(folderInner) || null
      continue
    }

    if (linkAttributes !== undefined) {
      const url = attributeOf(linkAttributes, 'href')?.trim()
      if (!url) continue
      const path = stack.filter((name): name is string => name !== null)
      bookmarks.push({
        url,
        title: textOf(linkInner ?? '') || null,
        addedAt: dateOf(attributeOf(linkAttributes, 'add_date')),
        folder: path.length > 0 ? path.join(BOOKMARK_FOLDER_SEPARATOR) : null,
      })
      continue
    }

    if (whole !== undefined && closing === '/') {
      stack.pop()
    } else {
      stack.push(pendingFolder)
      pendingFolder = null
    }
  }

  return bookmarks
}
