import Foundation

/// 메인 앱과 함께 쓰는 이름들과 저장 요청의 상한.
///
/// 확장은 TypeScript를 불러오지 못해 같은 글자를 한 번 더 적는다. 원본은
/// `apps/mobile/src/share/ios/constants.ts` 와 `packages/api-contract/src/content.ts` 의
/// `CONTENT_SAVE_LIMITS` 다. 한쪽만 바뀌면 `src/share/ios/swift-literals.test.ts` 가 실패한다.
enum ShareConstants {
  /// App Group. 키체인 접근 그룹과 `UserDefaults` 의 묶음 이름으로 쓴다.
  static let appGroup = "group.app.rebomi"

  /// 메인 앱(`expo-secure-store`)이 갱신 토큰을 두는 키체인 항목. 확장은 읽기만 한다.
  static let keychainService = "app:no-auth"
  static let keychainKey = "rebomi.refresh-token"

  /// 메인 앱이 App Group의 `UserDefaults` 에 적어 두는 것.
  static let defaultsApiBaseUrlKey = "apiBaseUrl"
  static let defaultsLocaleKey = "locale"

  /// 확장이 저장에 성공하면 App Group의 `UserDefaults` 에 남기는 표시. 메인 앱이 열릴 때 읽고 지운다.
  static let defaultsSavedKey = "savedByExtension"

  static let refreshPath = "/auth/refresh"
  static let contentsPath = "/contents"

  /// 저장 요청의 출처. 모바일 앱의 공유 저장과 같다.
  static let contentSource = "mobile"

  /// 함께 보내는 값의 상한(UTF-16 글자 수). 서버는 넘으면 자르지 않고 거부한다.
  static let titleLimit = 500
  static let descriptionLimit = 2_000
  static let imageUrlLimit = 2_048
  static let bodyLimit = 200_000
  static let sharedTextLimit = 20_000
  static let urlLimit = 2_048

  /// 요청 하나를 기다리는 시간(초).
  static let requestTimeout: TimeInterval = 15

  /// 저장 결과를 보여 준 뒤 공유창을 닫기까지(초).
  static let leaveDelay: TimeInterval = 1.5
}
