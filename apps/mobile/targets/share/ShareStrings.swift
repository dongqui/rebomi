import Foundation

/// 공유창에 보이는 말.
///
/// Android의 공유 저장 화면과 같은 말이어야 한다 — 원본은 `apps/mobile/src/strings.ts` 의
/// `share`, `readOnly.save`, `unreachable`, `home.retry` 다. 글자 하나까지 같아야 하고,
/// 다르면 `src/share/ios/swift-literals.test.ts` 가 실패한다.
///
/// 공유 확장은 메인 앱을 열 수 없다. 그래서 "로그인하러 가기"와 "구독하기"는 여기 없다.
struct ShareStrings {
  let saving: String
  let created: String
  let duplicate: String
  let restored: String
  /// 다른 앱이 넘긴 글을 함께 저장했다 (추출 수준 "일부").
  let partial: String
  /// Safari의 페이지 본문을 함께 저장했다 (추출 수준 "본문", capture.md §5의 본문 저장 고지).
  let body: String
  let loginTitle: String
  let loginDesc: String
  let noLinkTitle: String
  let noLinkDesc: String
  let invalid: String
  let failed: String
  let close: String
  let unreachable: String
  let retry: String
  let readOnlySave: String

  static let ko = ShareStrings(
    saving: "저장하고 있어요",
    created: "저장했어요",
    duplicate: "이미 저장한 링크예요. 맨 위로 올렸어요",
    restored: "휴지통에 있던 링크를 되살렸어요",
    partial: "공유된 글을 함께 저장했어요.",
    body: "본문을 함께 저장했어요.",
    loginTitle: "로그인이 필요해요",
    loginDesc: "저장되지 않았어요. Rebomi에 로그인한 뒤 다시 공유해 주세요.",
    noLinkTitle: "저장할 링크를 찾지 못했어요",
    noLinkDesc: "링크가 들어 있는 글만 저장할 수 있어요.",
    invalid: "저장할 수 없는 링크예요",
    failed: "저장하지 못했어요. 다시 시도해 주세요.",
    close: "닫기",
    unreachable: "서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.",
    retry: "다시 시도하기",
    readOnlySave: "체험이나 구독이 끝나서 새로 저장할 수 없어요."
  )

  static let en = ShareStrings(
    saving: "Saving",
    created: "Saved",
    duplicate: "You’ve already saved this link. Moved it to the top",
    restored: "Restored this link from the trash",
    partial: "Saved the shared text with it.",
    body: "Saved the page text with it.",
    loginTitle: "Sign in to save",
    loginDesc: "Nothing was saved. Sign in to Rebomi, then share again.",
    noLinkTitle: "We couldn’t find a link to save",
    noLinkDesc: "Only text that contains a link can be saved.",
    invalid: "This link can’t be saved",
    failed: "We couldn’t save that. Please try again.",
    close: "Close",
    unreachable: "We couldn’t reach the server. Please try again in a moment.",
    retry: "Try again",
    readOnlySave: "Your trial or subscription has ended, so you can’t save anything new."
  )

  /// 메인 앱이 적어 둔 언어(`ko`·`en`)를 따른다. 없으면 기기의 첫 언어를 본다 —
  /// 메인 앱(`stringsFor`)과 같이 한국어가 아니면 영어다.
  static func current(savedLocale: String?) -> ShareStrings {
    if let savedLocale = savedLocale {
      return savedLocale == "ko" ? ko : en
    }
    let device = Locale.preferredLanguages.first ?? "en"
    return device.hasPrefix("ko") ? ko : en
  }
}
