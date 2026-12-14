import UIKit

/// iOS 공유 메뉴로 들어온 저장을 처리하는 공유창 (capture.md CAP-3·CAP-6·CAP-7·CAP-11).
///
/// 메인 앱을 열지 않고 이 안에서 끝난다. 공유된 것을 읽어 바로 저장하고, 결과를 잠깐 보인 뒤
/// 공유창을 닫아 원래 앱으로 돌아간다. 저장 전에는 아무것도 묻거나 알리지 않는다 (capture.md §5).
/// 로그인은 메인 앱의 세션을 쓴다 — 로그아웃 상태면 저장하지 않고 로그인이 필요하다고 알린다.
///
/// 화면은 Android의 공유 저장 화면(`apps/mobile/src/share/share-overlay.tsx`)과 같은 아래쪽
/// 시트다. 다만 공유 확장은 메인 앱을 열 수 없어 "로그인하러 가기"와 "구독하기"가 없고,
/// 실패한 화면에는 "닫기"와 (다시 해 볼 만할 때) "다시 시도하기"만 있다.
///
/// React Native를 쓰지 않는다 — 확장의 메모리 한도(120MB) 때문이다.
final class ShareViewController: UIViewController {
  /// 화면에 보일 것.
  private enum Screen {
    case saving
    case saved(title: String, detail: String, note: String?)
    /// 저장하지 못했다. 사용자가 닫을 때까지 남는다.
    case notice(title: String, detail: String?, canRetry: Bool)
  }

  private var strings = ShareStrings.en
  private let loader = ShareInputLoader()
  private let saver = ShareSaver()
  private var payload: SharePayload?
  /// 저장이 끝났다. 이때 닫는 것은 취소가 아니다.
  private var didSave = false
  /// 공유창을 이미 닫았다. 늦게 온 응답은 버린다.
  private var finished = false

  private let scrim = UIView()
  private let sheet = UIView()
  private let brandLabel = UILabel()
  private let spinner = UIActivityIndicatorView(style: .medium)
  private let titleLabel = UILabel()
  private let detailLabel = UILabel()
  private let noteLabel = UILabel()
  private let buttonStack = UIStackView()
  private let retryButton = UIButton(type: .system)
  private let closeButton = UIButton(type: .system)

  override func viewDidLoad() {
    super.viewDidLoad()
    strings = ShareStrings.current(savedLocale: ShareSession.savedLocale())
    buildViews()
    show(.saving)
    loadInput()
  }

  // MARK: - 저장

  private func loadInput() {
    let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
    loader.load(from: items) { [weak self] input in
      guard let self = self, !self.finished else { return }
      guard let payload = ShareParser.payload(from: input) else {
        self.show(
          .notice(
            title: self.strings.noLinkTitle,
            detail: self.strings.noLinkDesc,
            canRetry: false
          )
        )
        return
      }
      self.payload = payload
      self.save()
    }
  }

  private func save() {
    guard let payload = payload, !finished, !didSave else { return }
    show(.saving)
    saver.save(payload) { [weak self] outcome in
      guard let self = self, !self.finished else { return }
      self.handle(outcome, sentBody: payload.body != nil)
    }
  }

  private func handle(_ outcome: ShareOutcome, sentBody: Bool) {
    switch outcome {
    case .saved(let status, let detail, let extractionLevel):
      didSave = true
      var title = strings.created
      if status == "duplicate" { title = strings.duplicate }
      if status == "restored" { title = strings.restored }

      // 추출 수준을 함께 알린다 (CAP-7). 본문을 보냈고 "본문"으로 저장됐으면 그렇게 말한다.
      var note: String? = nil
      if extractionLevel == "full" && sentBody {
        note = strings.body
      } else if extractionLevel == "partial" && status == "created" {
        note = strings.partial
      }
      show(.saved(title: title, detail: detail, note: note))

      // 결과를 보여 준 뒤 원래 앱으로 돌아간다.
      DispatchQueue.main.asyncAfter(deadline: .now() + ShareConstants.leaveDelay) { [weak self] in
        self?.close()
      }
    case .loginRequired:
      show(.notice(title: strings.loginTitle, detail: strings.loginDesc, canRetry: false))
    case .unreachable:
      show(.notice(title: strings.unreachable, detail: nil, canRetry: true))
    case .invalid:
      show(.notice(title: strings.invalid, detail: nil, canRetry: false))
    case .readOnly:
      show(.notice(title: strings.readOnlySave, detail: nil, canRetry: false))
    case .failed:
      show(.notice(title: strings.failed, detail: nil, canRetry: true))
    }
  }

  /// 공유창을 닫는다. 저장한 뒤면 완료로, 아니면 취소로 알린다.
  private func close() {
    if finished { return }
    finished = true
    saver.cancel()
    if didSave {
      extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
    } else {
      let error = NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError, userInfo: nil)
      extensionContext?.cancelRequest(withError: error)
    }
  }

  @objc private func closeTapped() {
    close()
  }

  @objc private func retryTapped() {
    save()
  }

  /// VoiceOver의 "뒤로" 동작(두 손가락으로 Z)도 닫는 것이다.
  override func accessibilityPerformEscape() -> Bool {
    close()
    return true
  }

  // MARK: - 화면

  private func show(_ screen: Screen) {
    var title = ""
    var detail: String? = nil
    var note: String? = nil
    var waiting = false
    var showsButtons = false
    var canRetry = false

    switch screen {
    case .saving:
      title = strings.saving
      waiting = true
    case .saved(let savedTitle, let savedDetail, let savedNote):
      title = savedTitle
      detail = savedDetail
      note = savedNote
    case .notice(let noticeTitle, let noticeDetail, let noticeCanRetry):
      title = noticeTitle
      detail = noticeDetail
      showsButtons = true
      canRetry = noticeCanRetry
    }

    titleLabel.text = title
    detailLabel.text = detail
    detailLabel.isHidden = detail == nil
    noteLabel.text = note
    noteLabel.isHidden = note == nil
    buttonStack.isHidden = !showsButtons
    retryButton.isHidden = !canRetry
    if waiting {
      spinner.startAnimating()
    } else {
      spinner.stopAnimating()
    }

    // 상태가 바뀐 것을 VoiceOver에 알린다. 버튼이 생기는 화면은 제목으로 초점을 옮긴다.
    if showsButtons {
      UIAccessibility.post(notification: .layoutChanged, argument: titleLabel)
    } else {
      let spoken = [title, detail, note].compactMap { $0 }.joined(separator: ". ")
      UIAccessibility.post(notification: .announcement, argument: spoken)
    }
  }

  private func buildViews() {
    view.backgroundColor = .clear

    // 시트 밖을 누르면 닫는다.
    scrim.backgroundColor = Palette.scrim
    scrim.translatesAutoresizingMaskIntoConstraints = false
    scrim.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(closeTapped)))
    view.addSubview(scrim)

    sheet.backgroundColor = Palette.sheet
    sheet.layer.cornerRadius = 24
    sheet.layer.cornerCurve = .continuous
    sheet.layer.maskedCorners = [.layerMinXMinYCorner, .layerMaxXMinYCorner]
    sheet.translatesAutoresizingMaskIntoConstraints = false
    sheet.accessibilityViewIsModal = true
    view.addSubview(sheet)

    brandLabel.text = "Rebomi"
    brandLabel.font = ShareViewController.font(size: 13, weight: .bold, style: .footnote)
    brandLabel.textColor = Palette.textMuted
    brandLabel.adjustsFontForContentSizeCategory = true

    spinner.color = Palette.textSub
    spinner.hidesWhenStopped = true
    spinner.setContentHuggingPriority(.required, for: .horizontal)

    titleLabel.font = ShareViewController.font(size: 20, weight: .bold, style: .title3)
    titleLabel.textColor = Palette.textStrong
    titleLabel.numberOfLines = 0
    titleLabel.adjustsFontForContentSizeCategory = true
    titleLabel.accessibilityTraits = .header

    detailLabel.font = ShareViewController.font(size: 15, weight: .regular, style: .subheadline)
    detailLabel.textColor = Palette.textSub
    detailLabel.numberOfLines = 2
    detailLabel.lineBreakMode = .byTruncatingTail
    detailLabel.adjustsFontForContentSizeCategory = true

    noteLabel.font = ShareViewController.font(size: 13, weight: .regular, style: .footnote)
    noteLabel.textColor = Palette.textMuted
    noteLabel.numberOfLines = 0
    noteLabel.adjustsFontForContentSizeCategory = true

    let statusRow = UIStackView(arrangedSubviews: [spinner, titleLabel])
    statusRow.axis = .horizontal
    statusRow.alignment = .center
    statusRow.spacing = 12

    style(retryButton, title: strings.retry, background: Palette.brand, foreground: Palette.onBrand)
    retryButton.addTarget(self, action: #selector(retryTapped), for: .touchUpInside)
    style(closeButton, title: strings.close, background: Palette.fillWeak, foreground: Palette.textStrong)
    closeButton.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)

    buttonStack.axis = .vertical
    buttonStack.spacing = 8
    buttonStack.addArrangedSubview(retryButton)
    buttonStack.addArrangedSubview(closeButton)
    // 위 글과 16만큼 띄운다 (묶음의 간격 8 + 8).
    buttonStack.isLayoutMarginsRelativeArrangement = true
    buttonStack.layoutMargins = UIEdgeInsets(top: 8, left: 0, bottom: 0, right: 0)

    let content = UIStackView(
      arrangedSubviews: [brandLabel, statusRow, detailLabel, noteLabel, buttonStack]
    )
    content.axis = .vertical
    content.spacing = 8
    content.translatesAutoresizingMaskIntoConstraints = false
    sheet.addSubview(content)

    NSLayoutConstraint.activate([
      scrim.topAnchor.constraint(equalTo: view.topAnchor),
      scrim.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      scrim.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      scrim.trailingAnchor.constraint(equalTo: view.trailingAnchor),

      sheet.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      sheet.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      sheet.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      sheet.topAnchor.constraint(greaterThanOrEqualTo: view.safeAreaLayoutGuide.topAnchor),

      content.topAnchor.constraint(equalTo: sheet.topAnchor, constant: 20),
      content.leadingAnchor.constraint(equalTo: sheet.leadingAnchor, constant: 24),
      content.trailingAnchor.constraint(equalTo: sheet.trailingAnchor, constant: -24),
      content.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -24),

      statusRow.heightAnchor.constraint(greaterThanOrEqualToConstant: 32),
      retryButton.heightAnchor.constraint(greaterThanOrEqualToConstant: 48),
      closeButton.heightAnchor.constraint(greaterThanOrEqualToConstant: 48),
    ])
  }

  /// 화면 폭을 채우는 버튼. 이름은 글자 그대로 VoiceOver가 읽는다.
  private func style(_ button: UIButton, title: String, background: UIColor, foreground: UIColor) {
    button.setTitle(title, for: .normal)
    button.setTitleColor(foreground, for: .normal)
    button.backgroundColor = background
    button.layer.cornerRadius = 14
    button.layer.cornerCurve = .continuous
    button.titleLabel?.font = ShareViewController.font(size: 17, weight: .semibold, style: .body)
    button.titleLabel?.adjustsFontForContentSizeCategory = true
    button.titleLabel?.adjustsFontSizeToFitWidth = true
    button.titleLabel?.minimumScaleFactor = 0.7
    button.accessibilityLabel = title
  }

  /// 기기의 글자 크기 설정을 따르는 글꼴.
  private static func font(size: CGFloat, weight: UIFont.Weight, style: UIFont.TextStyle) -> UIFont {
    let base = UIFont.systemFont(ofSize: size, weight: weight)
    return UIFontMetrics(forTextStyle: style).scaledFont(for: base)
  }
}

/// 색. 메인 앱의 웜 페이퍼 톤(`apps/mobile/src/theme.ts`)과 같은 값이고, 기기의 밝은/어두운
/// 화면 설정을 따른다.
private enum Palette {
  /// 시트 뒤를 가리는 막 (`scrim`).
  static let scrim = dynamic(
    light: UIColor(white: 0, alpha: 0.4),
    dark: UIColor(white: 0, alpha: 0.6)
  )
  /// 시트의 바탕 (`surfaceFloating`).
  static let sheet = dynamic(light: rgb(251, 249, 244), dark: rgb(37, 34, 30))
  static let textStrong = dynamic(light: rgb(28, 25, 20), dark: rgb(245, 240, 230))
  static let textSub = dynamic(light: rgb(28, 25, 20, 0.74), dark: rgb(245, 240, 230, 0.74))
  static let textMuted = dynamic(light: rgb(28, 25, 20, 0.66), dark: rgb(245, 240, 230, 0.64))
  static let fillWeak = dynamic(light: rgb(28, 25, 20, 0.06), dark: rgb(245, 240, 230, 0.09))
  static let brand = dynamic(light: rgb(28, 25, 20), dark: rgb(245, 240, 230))
  static let onBrand = dynamic(light: rgb(245, 242, 234), dark: rgb(26, 24, 21))

  private static func rgb(
    _ red: CGFloat,
    _ green: CGFloat,
    _ blue: CGFloat,
    _ alpha: CGFloat = 1
  ) -> UIColor {
    return UIColor(red: red / 255, green: green / 255, blue: blue / 255, alpha: alpha)
  }

  private static func dynamic(light: UIColor, dark: UIColor) -> UIColor {
    return UIColor(dynamicProvider: { traits in
      traits.userInterfaceStyle == .dark ? dark : light
    })
  }
}
