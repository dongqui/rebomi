import { describe, expect, it, vi } from 'vitest'
import { APP_GROUP } from './constants'
import { createExtensionConfigWriter } from './extension-config'

const config = { apiBaseUrl: 'https://api.example.com', locale: 'ko' } as const

describe('createExtensionConfigWriter', () => {
  it('iOS에서 API 주소와 언어를 App Group에 적는다', () => {
    const native = { setString: vi.fn() }
    createExtensionConfigWriter({ os: 'ios', native })(config)
    expect(native.setString.mock.calls).toEqual([
      ['apiBaseUrl', 'https://api.example.com', APP_GROUP],
      ['locale', 'ko', APP_GROUP],
    ])
  })

  it('Android에서는 모듈이 있어도 아무것도 하지 않는다', () => {
    const native = { setString: vi.fn() }
    createExtensionConfigWriter({ os: 'android', native })(config)
    expect(native.setString).not.toHaveBeenCalled()
  })

  it('네이티브 모듈이 없는 빌드에서도 던지지 않는다', () => {
    expect(() => createExtensionConfigWriter({ os: 'ios', native: null })(config)).not.toThrow()
  })

  it('네이티브 모듈이 던져도 앱을 멈추지 않는다', () => {
    const native = {
      setString: vi.fn(() => {
        throw new Error('no app group')
      }),
    }
    expect(() => createExtensionConfigWriter({ os: 'ios', native })(config)).not.toThrow()
  })
})
