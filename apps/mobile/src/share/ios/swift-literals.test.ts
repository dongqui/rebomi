import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CONTENT_SAVE_LIMITS,
  ERROR_CODES,
  contentSourceSchema,
  createContentStatusSchema,
  extractionLevelSchema,
} from '@rebomi/api-contract'
import { describe, expect, it } from 'vitest'
import { stringsFor } from '../../strings'
import {
  APP_GROUP,
  EXTENSION_API_PATHS,
  EXTENSION_DEFAULTS_KEYS,
  EXTENSION_PREPROCESSING_FILE,
  EXTENSION_SAVED_KEY,
  KEYCHAIN_SERVICE,
  REFRESH_TOKEN_KEY,
} from './constants'

/**
 * iOS 공유 확장(Swift)은 TypeScript를 불러오지 못해 이름·상한·문구를 한 번 더 적는다.
 * 여기서는 Swift 파일을 글로 읽어 그 글자들이 원본과 같은지만 본다 — Swift를 컴파일하거나
 * 돌려 보는 테스트가 아니다.
 */
const mobileRoot = fileURLToPath(new URL('../../../', import.meta.url))
const target = (name: string) => readFileSync(join(mobileRoot, 'targets/share', name), 'utf8')

/** `static let 이름 = "값"` 의 값. */
function swiftString(source: string, name: string): string | undefined {
  return new RegExp(`static let ${name} = "([^"]*)"`).exec(source)?.[1]
}

/** `static let 이름 = 1_000` 의 값. */
function swiftInt(source: string, name: string): number | undefined {
  const raw = new RegExp(`static let ${name} = ([\\d_]+)\\s*$`, 'm').exec(source)?.[1]
  return raw === undefined ? undefined : Number(raw.replaceAll('_', ''))
}

describe('ShareConstants.swift', () => {
  const swift = target('ShareConstants.swift')

  it('App Group과 키체인 항목의 이름이 메인 앱과 같다', () => {
    expect(swiftString(swift, 'appGroup')).toBe(APP_GROUP)
    expect(swiftString(swift, 'keychainService')).toBe(KEYCHAIN_SERVICE)
    expect(swiftString(swift, 'keychainKey')).toBe(REFRESH_TOKEN_KEY)
  })

  it('UserDefaults의 키가 메인 앱이 적는 것과 같다', () => {
    expect(swiftString(swift, 'defaultsApiBaseUrlKey')).toBe(EXTENSION_DEFAULTS_KEYS.apiBaseUrl)
    expect(swiftString(swift, 'defaultsLocaleKey')).toBe(EXTENSION_DEFAULTS_KEYS.locale)
    expect(swiftString(swift, 'defaultsSavedKey')).toBe(EXTENSION_SAVED_KEY)
  })

  it('API 경로와 출처가 계약과 같다', () => {
    expect(swiftString(swift, 'refreshPath')).toBe(EXTENSION_API_PATHS.refresh)
    expect(swiftString(swift, 'contentsPath')).toBe(EXTENSION_API_PATHS.contents)
    expect(swiftString(swift, 'contentSource')).toBe(contentSourceSchema.enum.mobile)
  })

  it('저장 요청의 상한이 CONTENT_SAVE_LIMITS와 같다', () => {
    expect({
      title: swiftInt(swift, 'titleLimit'),
      description: swiftInt(swift, 'descriptionLimit'),
      imageUrl: swiftInt(swift, 'imageUrlLimit'),
      body: swiftInt(swift, 'bodyLimit'),
      sharedText: swiftInt(swift, 'sharedTextLimit'),
    }).toEqual(CONTENT_SAVE_LIMITS)
  })
})

describe('메인 앱 쪽의 이름', () => {
  it('app.json의 App Group이 같고, 타깃을 만드는 플러그인이 등록돼 있다', () => {
    const app = JSON.parse(readFileSync(join(mobileRoot, 'app.json'), 'utf8')) as {
      expo: { ios: { entitlements: Record<string, string[]> }; plugins: unknown[] }
    }
    expect(app.expo.ios.entitlements['com.apple.security.application-groups']).toEqual([APP_GROUP])
    expect(app.expo.plugins).toContain('@bacons/apple-targets')
  })

  it('expo-secure-store가 키체인 항목에 붙이는 서비스 이름이 그대로다', () => {
    // 확장은 이 모듈이 만든 항목을 직접 찾는다. 모듈을 올려 이름 짓는 방법이 바뀌면 여기서 걸린다.
    const require = createRequire(import.meta.url)
    const module = readFileSync(
      join(
        dirname(require.resolve('expo-secure-store/package.json')),
        'ios/SecureStoreModule.swift',
      ),
      'utf8',
    )
    const [fallback, suffix] = KEYCHAIN_SERVICE.split(':')
    expect(module).toContain(`options.keychainService ?? "${fallback}"`)
    expect(module).toContain(`requireAuthentication ? "auth" : "${suffix}"`)
    expect(module).toContain('let encodedKey = Data(key.utf8)')
    expect(module).toContain('kSecAttrAccount as String: encodedKey')
    expect(module).toContain('kSecAttrGeneric as String: encodedKey')
  })
})

describe('ShareSaver.swift', () => {
  const swift = target('ShareSaver.swift')

  it('분기하는 에러 코드가 계약에 있다', () => {
    const codes = [...swift.matchAll(/code == "([A-Z_]+)"/g)].map((match) => match[1])
    expect(codes.sort()).toEqual(
      [ERROR_CODES.PAID_PLAN_REQUIRED, ERROR_CODES.VALIDATION_FAILED].sort(),
    )
  })

  it('갱신 토큰을 쓰거나 지우지 않는다 — 읽기만 한다', () => {
    const all = ['ShareSaver.swift', 'ShareInput.swift', 'ShareViewController.swift']
      .map(target)
      .join('\n')
    expect(all).toContain('SecItemCopyMatching')
    expect(all).not.toMatch(/SecItem(Add|Update|Delete)/)
  })
})

describe('ShareViewController.swift', () => {
  const swift = target('ShareViewController.swift')

  it('비교하는 저장 결과와 추출 수준이 계약의 값이다', () => {
    const statuses = [...swift.matchAll(/status == "(\w+)"/g)].map((match) => match[1])
    for (const status of statuses) expect(createContentStatusSchema.options).toContain(status)
    expect(statuses).toEqual(expect.arrayContaining(['duplicate', 'restored']))

    const levels = [...swift.matchAll(/extractionLevel == "(\w+)"/g)].map((match) => match[1])
    for (const level of levels) expect(extractionLevelSchema.options).toContain(level)
    expect(levels.sort()).toEqual(['full', 'partial'])
  })
})

describe('ShareStrings.swift', () => {
  const swift = target('ShareStrings.swift')

  /** `static let ko = ShareStrings(...)` 안의 `이름: "값"` 들. */
  function table(locale: 'ko' | 'en'): Record<string, string> {
    const block = new RegExp(`static let ${locale} = ShareStrings\\(([\\s\\S]*?)\\n  \\)`).exec(
      swift,
    )?.[1]
    if (block === undefined) throw new Error(`${locale} 문구표를 찾지 못했다`)
    return Object.fromEntries(
      [...block.matchAll(/(\w+): "([^"]*)"/g)].map(([, name, value]) => [name, value]),
    )
  }

  it.each(['ko', 'en'] as const)('%s 문구가 strings.ts와 글자까지 같다', (locale) => {
    const strings = stringsFor(locale)
    expect(table(locale)).toEqual({
      saving: strings.share.saving,
      created: strings.share.created,
      duplicate: strings.share.duplicate,
      restored: strings.share.restored,
      partial: strings.share.partial,
      body: strings.share.body,
      loginTitle: strings.share.loginTitle,
      loginDesc: strings.share.loginDesc,
      noLinkTitle: strings.share.noLinkTitle,
      noLinkDesc: strings.share.noLinkDesc,
      invalid: strings.share.invalid,
      failed: strings.share.failed,
      close: strings.share.close,
      unreachable: strings.unreachable,
      retry: strings.home.retry,
      readOnlySave: strings.readOnly.save,
    })
  })

  it('문구표의 항목이 구조체의 필드와 같다', () => {
    const fields = [...swift.matchAll(/^ {2}let (\w+): String$/gm)].map((match) => match[1])
    expect(Object.keys(table('ko'))).toEqual(fields)
    expect(Object.keys(table('en'))).toEqual(fields)
  })

  it('확장은 메인 앱을 열 수 없어 "로그인하러 가기"와 "구독하기"가 없다', () => {
    for (const locale of ['ko', 'en'] as const) {
      const strings = stringsFor(locale)
      // 주석은 뺀다 — 왜 없는지를 주석이 말하고 있다.
      const all = ['ShareStrings.swift', 'ShareViewController.swift']
        .map(target)
        .join('\n')
        .replace(/^\s*\/\/.*$/gm, '')
      expect(all).not.toContain(strings.share.openToLogin)
      expect(all).not.toContain(`"${strings.readOnly.subscribe}"`)
    }
  })
})

describe('Info.plist', () => {
  const plist = target('Info.plist').replace(/<!--[\s\S]*?-->/g, '')

  it('Safari에서 페이지를 읽는 스크립트를 가리킨다', () => {
    expect(plist).toMatch(
      new RegExp(
        `<key>NSExtensionJavaScriptPreprocessingFile</key>\\s*<string>${EXTENSION_PREPROCESSING_FILE}</string>`,
      ),
    )
    // 그 이름의 파일이 실제로 있다.
    expect(target(`assets/${EXTENSION_PREPROCESSING_FILE}.js`)).toContain(
      'ExtensionPreprocessingJS',
    )
  })

  it('웹 주소·웹 페이지·글에만 뜬다 — TRUEPREDICATE를 쓰지 않는다', () => {
    expect(plist).not.toContain('TRUEPREDICATE')
    expect(plist).toMatch(
      /<key>NSExtensionActivationSupportsWebURLWithMaxCount<\/key>\s*<integer>1<\/integer>/,
    )
    expect(plist).toMatch(
      /<key>NSExtensionActivationSupportsWebPageWithMaxCount<\/key>\s*<integer>1<\/integer>/,
    )
    expect(plist).toMatch(/<key>NSExtensionActivationSupportsText<\/key>\s*<true\/>/)
  })

  it('스토리보드가 아니라 ShareViewController로 시작한다', () => {
    expect(plist).toMatch(
      /<key>NSExtensionPrincipalClass<\/key>\s*<string>\$\(PRODUCT_MODULE_NAME\)\.ShareViewController<\/string>/,
    )
    expect(plist).not.toContain('NSExtensionMainStoryboard')
    expect(target('ShareViewController.swift')).toMatch(/^final class ShareViewController: /m)
  })
})
