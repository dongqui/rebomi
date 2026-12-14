import Foundation
import UniformTypeIdentifiers

/// 공유 메뉴가 넘긴 것을 모은 것.
struct SharedInput {
  /// Safari가 `assets/RebomiSharePage.js` 를 돌려 준 값: `url`, `title`, `description`, `imageUrl`, `body`.
  var page: [String: Any]?
  /// 주소로 넘어온 것.
  var urls: [String] = []
  /// 글로 넘어온 것.
  var texts: [String] = []
}

/// 저장 요청(`POST /contents`)에 실을 것. 모양은 `createContentRequestSchema` 를 따른다.
struct SharePayload {
  let url: String
  var title: String? = nil
  var description: String? = nil
  var imageUrl: String? = nil
  /// 페이지의 본문 (Safari). 있으면 서버가 추출 수준을 "본문"으로 둔다.
  var body: String? = nil
  /// 다른 앱이 넘긴 글에서 주소를 뺀 나머지. 추출 수준은 "일부"다.
  var sharedText: String? = nil

  func jsonObject() -> [String: Any] {
    var object: [String: Any] = ["url": url, "source": ShareConstants.contentSource]
    if let title = title { object["title"] = title }
    if let description = description { object["description"] = description }
    if let imageUrl = imageUrl { object["imageUrl"] = imageUrl }
    if let body = body { object["body"] = body }
    if let sharedText = sharedText { object["sharedText"] = sharedText }
    return object
  }
}

/// 공유된 것에서 저장할 주소와 함께 보낼 글을 읽는다.
///
/// 글에서 주소를 찾는 방법은 Android와 같아야 한다 — `apps/mobile/src/share/parse-shared.ts` 를
/// 옮긴 것이다. 처음 나오는 http(s) 주소 하나가 저장할 주소이고, 나머지 글이 공유 텍스트다.
enum ShareParser {
  private static let urlPattern = try? NSRegularExpression(
    pattern: "https?://[^\\s<>\"']+",
    options: [.caseInsensitive]
  )

  /// 문장 끝에 붙어 주소에 딸려 온 글자.
  private static let trailing: Set<Character> = [
    ".", ",", ";", ":", "!", "?", "…", "。", "、", ")", "]", "}", "'", "\"", "’", "”", ">",
  ]

  /// 저장할 주소가 없으면 nil — 저장할 것이 없다.
  static func payload(from input: SharedInput) -> SharePayload? {
    let text = input.texts.joined(separator: "\n")
    let found = firstUrl(in: text)

    var pageUrl: String? = nil
    if let value = input.page?["url"] as? String, isHttpUrl(value) { pageUrl = value }
    let attachedUrl = input.urls.first(where: { isHttpUrl($0) })

    guard let url = pageUrl ?? attachedUrl ?? found?.url else { return nil }

    var payload = SharePayload(url: url)
    if let page = input.page {
      payload.title = field(page["title"], limit: ShareConstants.titleLimit)
      payload.description = field(page["description"], limit: ShareConstants.descriptionLimit)
      payload.body = field(page["body"], limit: ShareConstants.bodyLimit)
      payload.imageUrl = imageUrl(page["imageUrl"])
    }
    // 본문이 있으면 본문이 이긴다. 없을 때만 넘어온 글을 공유 텍스트로 보낸다.
    if payload.body == nil {
      let rest = found?.rest ?? normalize(text)
      if !rest.isEmpty {
        payload.sharedText = truncate(rest, limit: ShareConstants.sharedTextLimit)
      }
    }
    return payload
  }

  static func isHttpUrl(_ value: String) -> Bool {
    let lower = value.lowercased()
    return lower.hasPrefix("http://") || lower.hasPrefix("https://")
  }

  /// 글에서 처음 나오는 주소와, 그 주소를 뺀 나머지 글.
  private static func firstUrl(in text: String) -> (url: String, rest: String)? {
    let source = text as NSString
    guard
      let regex = urlPattern,
      let match = regex.firstMatch(
        in: text,
        options: [],
        range: NSRange(location: 0, length: source.length)
      )
    else { return nil }

    let url = trimUrl(source.substring(with: match.range))
    let before = source.substring(to: match.range.location)
    let after = source.substring(from: match.range.location + (url as NSString).length)
    return (url, normalize(before + " " + after))
  }

  /// 문장 부호가 주소에 딸려 온 것을 뗀다. 괄호는 주소 안에 짝이 있으면 둔다.
  private static func trimUrl(_ candidate: String) -> String {
    var url = candidate
    while true {
      var tail = ""
      var cut = url
      while let last = cut.last, trailing.contains(last) {
        tail.insert(last, at: tail.startIndex)
        cut.removeLast()
      }
      if tail.isEmpty { return url }
      // `https://en.wikipedia.org/wiki/Rust_(programming_language)` 의 닫는 괄호는 주소다.
      if tail == ")" && cut.contains(Character("(")) { return url }
      url = cut
      if url.isEmpty { return candidate }
    }
  }

  /// 줄 안의 공백을 하나로, 빈 줄은 하나까지만 둔다.
  private static func normalize(_ text: String) -> String {
    var value = clean(text).replacingOccurrences(of: "\r\n", with: "\n")
    value = value.replacingOccurrences(of: "[ \\t]+", with: " ", options: .regularExpression)
    value = value.replacingOccurrences(of: " ?\\n ?", with: "\n", options: .regularExpression)
    value = value.replacingOccurrences(of: "\\n{3,}", with: "\n\n", options: .regularExpression)
    return value.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  /// 페이지가 준 값 하나. 글이 아니거나 비어 있으면 nil.
  private static func field(_ value: Any?, limit: Int) -> String? {
    guard let raw = value as? String else { return nil }
    let text = clean(raw).trimmingCharacters(in: .whitespacesAndNewlines)
    return text.isEmpty ? nil : truncate(text, limit: limit)
  }

  /// 대표 이미지는 절대 http(s) 주소만 보낸다. 아니거나 너무 길면 보내지 않는다 — 서버가 채운다.
  private static func imageUrl(_ value: Any?) -> String? {
    guard let raw = value as? String else { return nil }
    let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard
      text.range(of: "^https?://\\S+$", options: [.regularExpression, .caseInsensitive]) != nil,
      (text as NSString).length <= ShareConstants.imageUrlLimit
    else { return nil }
    return text
  }

  /// JSON에 담지 못하는 것을 뺀다: NUL(Postgres의 text가 담지 못한다)과 짝 없는 대리 문자.
  private static func clean(_ text: String) -> String {
    let valid = String(decoding: Array(text.utf8), as: UTF8.self)
    return valid.replacingOccurrences(of: "\0", with: "")
  }

  /// 서버가 세는 방식(UTF-16 글자 수)으로 자른다. 이모지 같은 글자의 가운데는 자르지 않는다.
  private static func truncate(_ text: String, limit: Int) -> String {
    let source = text as NSString
    if source.length <= limit { return text }
    let boundary = source.rangeOfComposedCharacterSequence(at: limit)
    return source.substring(to: min(limit, boundary.location))
  }
}

/// 공유 메뉴가 넘긴 항목을 읽어 `SharedInput` 으로 모은다.
final class ShareInputLoader {
  private let lock = NSLock()
  private var page: [String: Any]?
  private var urls: [(order: Int, value: String)] = []
  private var texts: [(order: Int, value: String)] = []

  /// 다 읽으면 메인 스레드에서 `completion` 을 부른다. 읽지 못한 항목은 없는 것으로 본다.
  func load(from items: [NSExtensionItem], completion: @escaping (SharedInput) -> Void) {
    let group = DispatchGroup()
    let pageType = UTType.propertyList.identifier
    let urlType = UTType.url.identifier
    let textType = UTType.plainText.identifier
    var order = 0

    for item in items {
      for provider in item.attachments ?? [] {
        order += 1
        let position = order

        // Safari: 페이지 안에서 돈 스크립트의 결과.
        if provider.hasItemConformingToTypeIdentifier(pageType) {
          group.enter()
          provider.loadItem(forTypeIdentifier: pageType, options: nil) { value, _ in
            if let dictionary = value as? NSDictionary,
              let results = dictionary[NSExtensionJavaScriptPreprocessingResultsKey] as? [String: Any]
            {
              self.lock.lock()
              self.page = results
              self.lock.unlock()
            }
            group.leave()
          }
        }

        if provider.hasItemConformingToTypeIdentifier(urlType) {
          group.enter()
          provider.loadItem(forTypeIdentifier: urlType, options: nil) { value, _ in
            var found: String? = nil
            if let url = value as? URL {
              found = url.absoluteString
            } else if let text = value as? String {
              found = text
            }
            if let found = found {
              self.lock.lock()
              self.urls.append((order: position, value: found))
              self.lock.unlock()
            }
            group.leave()
          }
        }

        if provider.hasItemConformingToTypeIdentifier(textType) {
          group.enter()
          provider.loadItem(forTypeIdentifier: textType, options: nil) { value, _ in
            if let text = value as? String {
              self.lock.lock()
              self.texts.append((order: position, value: text))
              self.lock.unlock()
            }
            group.leave()
          }
        }
      }
    }

    group.notify(queue: .main) {
      self.lock.lock()
      let input = SharedInput(
        page: self.page,
        urls: self.urls.sorted(by: { $0.order < $1.order }).map { $0.value },
        texts: self.texts.sorted(by: { $0.order < $1.order }).map { $0.value }
      )
      self.lock.unlock()
      completion(input)
    }
  }
}
