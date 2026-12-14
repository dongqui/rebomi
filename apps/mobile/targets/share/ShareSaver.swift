import Foundation
import Security

/// 메인 앱이 App Group에 둔 것을 읽는다 (capture.md CAP-11). 확장은 읽기만 하고 쓰거나 지우지 않는다.
enum ShareSession {
  /// 메인 앱의 갱신 토큰. 로그아웃 상태이거나 읽지 못하면 nil.
  ///
  /// 메인 앱은 `expo-secure-store` 로 쓴다(`apps/mobile/src/auth/secure-storage.ts`) — 그 모듈이
  /// 만드는 항목의 모양(일반 비밀번호, 서비스 `app:no-auth`, 계정과 generic이 키의 UTF-8)을
  /// 그대로 찾는다. 접근 그룹은 App Group이다.
  static func refreshToken() -> String? {
    let key = Data(ShareConstants.keychainKey.utf8)
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: ShareConstants.keychainService,
      kSecAttrGeneric as String: key,
      kSecAttrAccount as String: key,
      kSecAttrAccessGroup as String: ShareConstants.appGroup,
      kSecMatchLimit as String: kSecMatchLimitOne,
      kSecReturnData as String: true,
    ]

    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    guard
      status == errSecSuccess,
      let data = item as? Data,
      let token = String(data: data, encoding: .utf8),
      !token.isEmpty
    else { return nil }
    return token
  }

  /// 메인 앱이 적어 둔 API 서버의 주소. 메인 앱을 한 번도 열지 않았으면 nil.
  static func apiBaseUrl() -> String? {
    guard
      let value = UserDefaults(suiteName: ShareConstants.appGroup)?
        .string(forKey: ShareConstants.defaultsApiBaseUrlKey)
    else { return nil }
    var base = value.trimmingCharacters(in: .whitespacesAndNewlines)
    while base.hasSuffix("/") { base.removeLast() }
    return base.isEmpty ? nil : base
  }

  /// 메인 앱이 적어 둔 화면 언어 (`ko`·`en`).
  static func savedLocale() -> String? {
    return UserDefaults(suiteName: ShareConstants.appGroup)?
      .string(forKey: ShareConstants.defaultsLocaleKey)
  }

  /// 확장으로 저장했다고 남긴다. 메인 앱이 다음에 열릴 때 이것을 보고 푸시 권한을 묻는다 —
  /// 확장은 권한 창을 띄우지 못한다. 글자로 남긴다: 메인 앱의 네이티브 모듈이 글자로 읽는다.
  static func markSaved() {
    UserDefaults(suiteName: ShareConstants.appGroup)?
      .set("1", forKey: ShareConstants.defaultsSavedKey)
  }
}

/// 저장을 시도한 결과.
enum ShareOutcome {
  /// 서버가 받았다. `status` 는 `created`·`duplicate`·`restored`, `detail` 은 제목이나 주소.
  case saved(status: String, detail: String, extractionLevel: String)
  /// 로그인해 있지 않다: 갱신 토큰이나 API 주소가 없거나 서버가 갱신을 거부했다.
  case loginRequired
  /// 서버에 닿지 못했다. 다시 시도할 수 있다.
  case unreachable
  /// 서버가 그 주소를 받지 않았다. 다시 해도 같다.
  case invalid
  /// 읽기 전용 계정이라 서버가 거부했다 (403 `PAID_PLAN_REQUIRED`, billing.md BILL-7).
  case readOnly
  /// 그 밖의 실패. 다시 시도할 수 있다.
  case failed
}

/// 갱신 토큰으로 액세스 토큰을 받고 저장 요청을 보낸다.
///
/// 확장은 `packages/api-client` 를 쓸 수 없어 두 요청을 직접 만든다. 요청과 응답의 모양은
/// `packages/api-contract` 의 `refreshRequestSchema`·`createContentRequestSchema`·
/// `createContentResponseSchema`·`apiErrorBodySchema` 를 따른다. 갱신 토큰은 회전하지 않아
/// 확장이 갱신해도 메인 앱의 세션은 그대로다 (architecture §3).
final class ShareSaver {
  private let session: URLSession

  init() {
    // 쿠키와 캐시를 디스크에 남기지 않는다.
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = ShareConstants.requestTimeout
    configuration.timeoutIntervalForResource = ShareConstants.requestTimeout * 2
    configuration.waitsForConnectivity = false
    session = URLSession(configuration: configuration)
  }

  /// 보내던 요청을 그만둔다. 그 뒤로 이 객체는 쓰지 않는다.
  func cancel() {
    session.invalidateAndCancel()
  }

  /// 결과는 메인 스레드에서 `completion` 으로 준다.
  func save(_ payload: SharePayload, completion: @escaping (ShareOutcome) -> Void) {
    let finish: (ShareOutcome) -> Void = { outcome in
      DispatchQueue.main.async { completion(outcome) }
    }

    guard let base = ShareSession.apiBaseUrl(), let refreshToken = ShareSession.refreshToken() else {
      finish(.loginRequired)
      return
    }
    guard
      let request = ShareSaver.request(
        base: base,
        path: ShareConstants.refreshPath,
        json: ["refreshToken": refreshToken],
        accessToken: nil
      )
    else {
      finish(.failed)
      return
    }

    let task = session.dataTask(with: request) { data, response, error in
      guard error == nil, let http = response as? HTTPURLResponse else {
        finish(.unreachable)
        return
      }
      // 메인 앱(`api-client`)과 같이 401·403을 갱신 거부로 본다.
      if http.statusCode == 401 || http.statusCode == 403 {
        finish(.loginRequired)
        return
      }
      guard
        (200..<300).contains(http.statusCode),
        let accessToken = ShareSaver.object(data)?["accessToken"] as? String,
        !accessToken.isEmpty
      else {
        finish(.failed)
        return
      }
      self.send(payload, base: base, accessToken: accessToken, finish: finish)
    }
    task.resume()
  }

  private func send(
    _ payload: SharePayload,
    base: String,
    accessToken: String,
    finish: @escaping (ShareOutcome) -> Void
  ) {
    guard
      let request = ShareSaver.request(
        base: base,
        path: ShareConstants.contentsPath,
        json: payload.jsonObject(),
        accessToken: accessToken
      )
    else {
      finish(.failed)
      return
    }

    let task = session.dataTask(with: request) { data, response, error in
      guard error == nil, let http = response as? HTTPURLResponse else {
        finish(.unreachable)
        return
      }
      let json = ShareSaver.object(data)

      if (200..<300).contains(http.statusCode) {
        guard
          let status = json?["status"] as? String,
          let content = json?["content"] as? [String: Any],
          let url = content["url"] as? String
        else {
          finish(.failed)
          return
        }
        var detail = url
        if let title = content["title"] as? String, !title.isEmpty { detail = title }
        let extractionLevel = content["extractionLevel"] as? String ?? ""
        ShareSession.markSaved()
        finish(.saved(status: status, detail: detail, extractionLevel: extractionLevel))
        return
      }

      let errorBody = json?["error"] as? [String: Any]
      let code = errorBody?["code"] as? String
      if code == "VALIDATION_FAILED" {
        finish(.invalid)
      } else if code == "PAID_PLAN_REQUIRED" {
        finish(.readOnly)
      } else {
        finish(.failed)
      }
    }
    task.resume()
  }

  private static func request(
    base: String,
    path: String,
    json: [String: Any],
    accessToken: String?
  ) -> URLRequest? {
    guard
      let url = URL(string: base + path),
      let scheme = url.scheme?.lowercased(),
      scheme == "http" || scheme == "https",
      JSONSerialization.isValidJSONObject(json),
      let body = try? JSONSerialization.data(withJSONObject: json, options: [])
    else { return nil }

    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.timeoutInterval = ShareConstants.requestTimeout
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    if let accessToken = accessToken {
      request.setValue("Bearer " + accessToken, forHTTPHeaderField: "Authorization")
    }
    request.httpBody = body
    return request
  }

  private static func object(_ data: Data?) -> [String: Any]? {
    guard let data = data, !data.isEmpty else { return nil }
    return (try? JSONSerialization.jsonObject(with: data, options: [])) as? [String: Any]
  }
}
