import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { CONTENT_SAVE_LIMITS } from '@rebomi/api-contract'
import { describe, expect, it } from 'vitest'
import { EXTENSION_PREPROCESSING_FILE } from './constants'

/**
 * Safari 안에서 도는 스크립트를 파일 그대로 읽어 돌려 본다 — 사본을 두지 않는다.
 * 실제 Safari에서 돌려 본 것은 아니다.
 */
const source = readFileSync(
  fileURLToPath(
    new URL(`../../../targets/share/assets/${EXTENSION_PREPROCESSING_FILE}.js`, import.meta.url),
  ),
  'utf8',
)

type FakeDocument = {
  URL: string
  title?: string
  body?: { innerText?: unknown } | null
  querySelector(
    selector: string,
  ): { getAttribute(name: string): string | null; textContent?: string } | null
}

/** `meta` 는 선택자 → content, `title` 은 `<title>` 의 글. */
function fakeDocument({
  url = 'https://example.com/post',
  meta = {},
  title,
  body,
}: {
  url?: string
  meta?: Record<string, string>
  title?: string
  body?: string | null
}): FakeDocument {
  return {
    URL: url,
    title,
    body: body === null ? null : { innerText: body },
    querySelector(selector) {
      if (selector === 'title') {
        return title === undefined ? null : { getAttribute: () => null, textContent: title }
      }
      const content = meta[selector]
      return content === undefined
        ? null
        : { getAttribute: (name) => (name === 'content' ? content : null) }
    },
  }
}

/** Safari가 하듯 스크립트를 올리고 `ExtensionPreprocessingJS.run()` 을 부른다. */
function run(document: unknown): Record<string, unknown> {
  const sandbox: Record<string, unknown> = { document }
  vm.runInNewContext(source, sandbox)
  const preprocessing = sandbox.ExtensionPreprocessingJS as {
    run(args: { completionFunction(result: Record<string, unknown>): void }): void
    finalize(): void
  }
  let result: Record<string, unknown> | undefined
  preprocessing.run({
    completionFunction: (value) => {
      result = value
    },
  })
  preprocessing.finalize()
  if (result === undefined) throw new Error('completionFunction 이 불리지 않았다')
  // 다른 컨텍스트에서 만든 객체라 비교하려면 옮겨 담는다.
  return JSON.parse(JSON.stringify(result)) as Record<string, unknown>
}

describe('Safari 페이지 스크립트 (targets/share/assets)', () => {
  it('주소·제목·설명·이미지·본문을 넘긴다', () => {
    const page = run(
      fakeDocument({
        url: 'https://example.com/a?b=1',
        title: '문서 제목',
        meta: {
          'meta[property="og:title"]': '  OG   제목 ',
          'meta[property="og:description"]': 'OG 설명',
          'meta[name="description"]': '메타 설명',
          'meta[property="og:image"]': ' https://example.com/cover.png ',
        },
        body: '첫 줄\n둘째 줄',
      }),
    )
    expect(page).toEqual({
      url: 'https://example.com/a?b=1',
      title: 'OG 제목',
      description: 'OG 설명',
      imageUrl: 'https://example.com/cover.png',
      body: '첫 줄\n둘째 줄',
    })
  })

  it('og:title이 없으면 <title>을, og:description이 없으면 meta description을 쓴다', () => {
    const page = run(
      fakeDocument({ title: ' 문서\n 제목 ', meta: { 'meta[name="description"]': '메타 설명' } }),
    )
    expect(page.title).toBe('문서 제목')
    expect(page.description).toBe('메타 설명')
  })

  it('og:image가 없으면 twitter:image를 쓴다', () => {
    const page = run(
      fakeDocument({ meta: { 'meta[name="twitter:image"]': 'http://example.com/t.jpg' } }),
    )
    expect(page.imageUrl).toBe('http://example.com/t.jpg')
  })

  it.each([
    ['상대 경로', '/cover.png'],
    ['프로토콜 없는 주소', '//example.com/cover.png'],
    ['http(s)가 아닌 주소', 'data:image/png;base64,AAAA'],
    ['`//` 없는 모양', 'https:example.com/cover.png'],
    ['상한을 넘는 주소', `https://example.com/${'a'.repeat(CONTENT_SAVE_LIMITS.imageUrl)}`],
  ])('이미지: %s는 넘기지 않는다', (_name, value) => {
    const page = run(fakeDocument({ meta: { 'meta[property="og:image"]': value } }))
    expect(page).not.toHaveProperty('imageUrl')
  })

  it('없는 값은 키를 두지 않는다', () => {
    expect(run(fakeDocument({ body: '   \n  ' }))).toEqual({ url: 'https://example.com/post' })
  })

  it('본문 요소가 없는 페이지도 주소는 넘긴다', () => {
    expect(run(fakeDocument({ body: null, title: '제목' }))).toEqual({
      url: 'https://example.com/post',
      title: '제목',
    })
  })

  it('본문은 줄바꿈을 살리고 줄 안의 공백과 빈 줄을 정리한다', () => {
    const page = run(fakeDocument({ body: '  첫   줄\t끝 \r\n\n\n\n둘째\u0000 줄  ' }))
    expect(page.body).toBe('첫 줄 끝\n\n둘째 줄')
  })

  it('상한에 맞춰 자른다 — 서버는 넘으면 거부한다', () => {
    const page = run(
      fakeDocument({
        meta: {
          'meta[property="og:title"]': '가'.repeat(CONTENT_SAVE_LIMITS.title + 10),
          'meta[property="og:description"]': '나'.repeat(CONTENT_SAVE_LIMITS.description + 10),
        },
        body: '다'.repeat(CONTENT_SAVE_LIMITS.body + 10),
      }),
    )
    expect(page.title).toHaveLength(CONTENT_SAVE_LIMITS.title)
    expect(page.description).toHaveLength(CONTENT_SAVE_LIMITS.description)
    expect(page.body).toHaveLength(CONTENT_SAVE_LIMITS.body)
  })

  it('이모지의 가운데는 자르지 않는다', () => {
    const title = `${'가'.repeat(CONTENT_SAVE_LIMITS.title - 1)}😀`
    const page = run(fakeDocument({ meta: { 'meta[property="og:title"]': title } }))
    expect(page.title).toBe('가'.repeat(CONTENT_SAVE_LIMITS.title - 1))
  })

  it('페이지를 읽다 실패해도 주소는 넘긴다', () => {
    const page = run({
      URL: 'https://example.com/broken',
      querySelector() {
        throw new Error('boom')
      },
    })
    expect(page).toEqual({ url: 'https://example.com/broken' })
  })

  it('스크립트에 적힌 상한이 계약과 같다', () => {
    const limits = /var REBOMI_LIMITS = \{([^}]*)\}/.exec(source)?.[1] ?? ''
    const parsed = Object.fromEntries(
      [...limits.matchAll(/(\w+):\s*(\d+)/g)].map(([, name, value]) => [name, Number(value)]),
    )
    // 공유 텍스트는 페이지에서 읽는 것이 아니라 스크립트에 상한이 없다.
    expect(parsed).toEqual({
      title: CONTENT_SAVE_LIMITS.title,
      description: CONTENT_SAVE_LIMITS.description,
      imageUrl: CONTENT_SAVE_LIMITS.imageUrl,
      body: CONTENT_SAVE_LIMITS.body,
    })
  })

  it('번들러를 거치지 않으므로 ES5 문법만 쓴다', () => {
    // 주석을 뺀 코드에 화살표 함수, let·const, 템플릿 문자열, class가 없다.
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    expect(code).not.toMatch(/=>|`|\b(?:let|const|class)\s/)
    // 함수 인자 끝의 쉼표도 ES5가 아니다 — 그래서 이 파일은 Prettier에서 뺐다(.prettierignore).
    expect(code).not.toMatch(/,\s*\)/)
  })
})
