import { CONTENT_SAVE_LIMITS } from '@rebomi/api-contract'

/** 다른 앱이 공유 메뉴로 넘긴 것. `subject` 는 대개 글의 제목이다. */
export type RawShare = { text: string; subject?: string | null }

/** 공유에서 읽어 낸 저장 요청의 재료. */
export type ParsedShare = {
  url: string
  /** 주소를 뺀 나머지 글. 없으면 서버가 페이지를 가져온다. */
  sharedText?: string
  title?: string
}

const URL_PATTERN = /https?:\/\/[^\s<>"']+/i
/** 문장 끝에 붙어 주소에 딸려 온 글자. */
const TRAILING = /[.,;:!?…。、)\]}'"’”>]+$/

/**
 * 공유된 글에서 저장할 주소와 함께 보낼 글을 읽는다 (capture.md CAP-4, §5의 "공유 텍스트").
 *
 * 앱마다 모양이 다르다: 주소만 주거나, "제목 주소"를 한 줄로 주거나, 글 아래에 주소를
 * 붙인다. 처음 나오는 http(s) 주소 하나를 저장할 주소로 보고, 나머지 글을 공유 텍스트로
 * 보낸다. 주소가 없으면 저장할 것이 없다(null).
 */
export function parseShared(raw: RawShare): ParsedShare | null {
  const match = URL_PATTERN.exec(raw.text)
  if (!match) return null

  const url = trimUrl(match[0])
  const rest = (raw.text.slice(0, match.index) + ' ' + raw.text.slice(match.index + url.length))
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  const subject = raw.subject?.trim() ?? ''

  const parsed: ParsedShare = { url }
  if (rest !== '') parsed.sharedText = rest.slice(0, CONTENT_SAVE_LIMITS.sharedText)
  // 제목 자리에 주소를 넣어 보내는 앱이 있다. 그것은 제목이 아니다.
  if (subject !== '' && !URL_PATTERN.test(subject)) {
    parsed.title = subject.slice(0, CONTENT_SAVE_LIMITS.title)
  }
  return parsed
}

/** 문장 부호가 주소에 딸려 온 것을 뗀다. 괄호는 주소 안에 짝이 있으면 둔다. */
function trimUrl(candidate: string): string {
  let url = candidate
  for (;;) {
    const tail = TRAILING.exec(url)
    if (!tail) return url
    const cut = url.slice(0, tail.index)
    // `https://en.wikipedia.org/wiki/Rust_(programming_language)` 의 닫는 괄호는 주소다.
    if (tail[0] === ')' && cut.includes('(')) return url
    url = cut
    if (url === '') return candidate
  }
}
