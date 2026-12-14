/**
 * iOS 공유 확장의 Xcode 타깃 (capture.md CAP-3). `@bacons/apple-targets` 가 `expo prebuild` 때
 * 이 폴더를 타깃으로 만든다 — 폴더의 Swift 파일이 모두 타깃에 들어가고, `assets/` 의 파일은
 * 리소스로 실린다. `Info.plist` 는 손으로 쓴 것을 그대로 쓴다.
 *
 * 확장은 React Native 없이 Swift로만 돈다(메모리 120MB 제한) — `exportJs` 를 켜지 않는다.
 * 서명에는 `app.json` 의 `ios.appleTeamId` 가 있어야 한다. 아직 넣지 않았다.
 *
 * @type {import('@bacons/apple-targets/app.plugin').ConfigFunction}
 */
module.exports = (config) => ({
  type: 'share',
  name: 'RebomiShare',
  // 공유 메뉴에 보이는 이름.
  displayName: 'Rebomi',
  bundleIdentifier: '.share',
  deploymentTarget: '16.0',
  entitlements: {
    // 메인 앱과 같은 App Group. 갱신 토큰(키체인)과 API 주소·언어(UserDefaults)를 여기서 읽는다.
    'com.apple.security.application-groups':
      config.ios?.entitlements?.['com.apple.security.application-groups'] ?? [],
  },
})
