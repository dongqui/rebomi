/*
 * Safari에서 공유할 때 페이지 안에서 도는 스크립트 (capture.md CAP-3의 "JavaScript preprocessing").
 * 확장의 Info.plist가 `NSExtensionJavaScriptPreprocessingFile` 로 이 파일을 가리키고, Safari가
 * `ExtensionPreprocessingJS.run()` 을 부른 뒤 `completionFunction` 에 넘긴 값을 확장에 준다.
 *
 * 번들러를 거치지 않고 그대로 실린다 — 화살표 함수나 `let`·`const` 없이 ES5로만 쓴다.
 * 고르는 순서와 정리 방법은 Chrome 확장(`apps/extension/src/capture/extract.ts`)과 같고,
 * 본문은 화면에 보이는 글(`innerText`)이다. 상한은 `CONTENT_SAVE_LIMITS`
 * (`packages/api-contract/src/content.ts`)와 같아야 한다 — 서버는 넘으면 자르지 않고 거부한다.
 * `src/share/ios/page-script.test.ts` 가 이 파일을 그대로 읽어 돌려 본다.
 *
 * 페이지를 고치지 않고, 저장 전에 아무것도 띄우지 않는다 (capture.md §5).
 */
var REBOMI_LIMITS = { title: 500, description: 2000, imageUrl: 2048, body: 200000 }

/** 글자 수(UTF-16)로 자른다. 이모지 같은 대리 쌍의 가운데는 자르지 않는다. */
function rebomiCut(text, limit) {
  if (text.length <= limit) return text
  var end = limit
  var last = text.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end -= 1
  return text.slice(0, end)
}

/** 공백을 정리하고 비면 null. */
function rebomiClean(value, limit) {
  if (typeof value !== 'string') return null
  var text = value.replace(/\u0000/g, '').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '')
  return text === '' ? null : rebomiCut(text, limit)
}

/** 줄바꿈은 살리고 줄 안의 공백만 정리한다. 빈 줄은 하나로 줄인다. */
function rebomiCleanBody(value) {
  if (typeof value !== 'string') return null
  var lines = value.replace(/\u0000/g, '').split(/\r?\n/)
  for (var i = 0; i < lines.length; i += 1) {
    lines[i] = lines[i].replace(/[^\S\n]+/g, ' ').replace(/^\s+|\s+$/g, '')
  }
  var text = lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\s+|\s+$/g, '')
  return text === '' ? null : rebomiCut(text, REBOMI_LIMITS.body)
}

/** 앞에서부터 처음으로 값이 있는 meta의 content. */
function rebomiMeta(doc, selectors) {
  for (var i = 0; i < selectors.length; i += 1) {
    var element = doc.querySelector(selectors[i])
    var value = element ? element.getAttribute('content') : null
    if (typeof value === 'string' && value.replace(/\s+/g, '') !== '') return value
  }
  return null
}

/** 절대 http(s) 주소만 받는다. 상대 경로나 너무 긴 주소는 버린다 — 서버가 다시 채운다. */
function rebomiImageUrl(value) {
  if (typeof value !== 'string') return null
  var url = value.replace(/^\s+|\s+$/g, '')
  if (!/^https?:\/\/\S+$/i.test(url)) return null
  return url.length > REBOMI_LIMITS.imageUrl ? null : url
}

/**
 * 문서에서 저장 요청에 실을 것을 읽는다. 없는 값은 키를 두지 않는다.
 * 돌려주는 모양: `{ url, title?, description?, imageUrl?, body? }`.
 */
function rebomiReadPage(doc) {
  var page = { url: typeof doc.URL === 'string' ? doc.URL : '' }

  var titleElement = doc.querySelector('title')
  var title = rebomiClean(
    rebomiMeta(doc, ['meta[property="og:title"]', 'meta[name="og:title"]']) ||
      (titleElement ? titleElement.textContent : null) ||
      doc.title,
    REBOMI_LIMITS.title
  )
  if (title !== null) page.title = title

  var description = rebomiClean(
    rebomiMeta(doc, [
      'meta[property="og:description"]',
      'meta[name="og:description"]',
      'meta[name="description"]'
    ]),
    REBOMI_LIMITS.description
  )
  if (description !== null) page.description = description

  var imageUrl = rebomiImageUrl(
    rebomiMeta(doc, [
      'meta[property="og:image"]',
      'meta[name="og:image"]',
      'meta[name="twitter:image"]',
      'meta[property="twitter:image"]'
    ])
  )
  if (imageUrl !== null) page.imageUrl = imageUrl

  var body = rebomiCleanBody(doc.body ? doc.body.innerText : null)
  if (body !== null) page.body = body

  return page
}

var RebomiSharePage = function () {}

RebomiSharePage.prototype = {
  run: function (args) {
    var page
    try {
      page = rebomiReadPage(document)
    } catch (error) {
      // 읽다 실패해도 저장은 되어야 한다 — 주소만 넘기면 서버가 페이지를 가져온다.
      page = { url: typeof document.URL === 'string' ? document.URL : '' }
    }
    args.completionFunction(page)
  },
  finalize: function () {}
}

var ExtensionPreprocessingJS = new RebomiSharePage()
