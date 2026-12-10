import { describe, expect, it } from 'vitest'
import { appUrl, loginUrl } from './login-url.js'

describe('loginUrl', () => {
  it('웹 오리진에 /login 을 붙인다', () => {
    expect(loginUrl('http://localhost:3000')).toBe('http://localhost:3000/login')
  })

  it('오리진 끝의 / 를 겹쳐 쓰지 않는다', () => {
    expect(loginUrl('https://rebomi.example/')).toBe('https://rebomi.example/login')
  })
})

describe('appUrl', () => {
  it('웹 오리진에 /app 을 붙이고 끝의 / 를 겹쳐 쓰지 않는다', () => {
    expect(appUrl('https://rebomi.example/')).toBe('https://rebomi.example/app')
  })
})
