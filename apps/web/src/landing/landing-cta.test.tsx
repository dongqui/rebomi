import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { writeSignedInHint } from '@/auth/signed-in-hint'
import { LandingCta } from './landing-cta'

afterEach(() => {
  window.localStorage.clear()
})

const cta = () => render(<LandingCta login="Log in" openApp="Open Rebomi" />)

describe('LandingCta (waitlist WAIT-14)', () => {
  it('로그인하지 않았으면 로그인 화면으로 가는 버튼이다', () => {
    cta()

    expect(screen.getByRole('link', { name: 'Log in' }).getAttribute('href')).toBe('/login')
  })

  it('이 브라우저에서 로그인해 있으면 앱으로 가는 버튼이다', () => {
    writeSignedInHint(true)
    cta()

    expect(screen.getByRole('link', { name: 'Open Rebomi' }).getAttribute('href')).toBe('/app')
  })

  it('보고 있는 동안 로그아웃하면 로그인 버튼으로 돌아간다', () => {
    writeSignedInHint(true)
    cta()

    act(() => writeSignedInHint(false))

    expect(screen.getByRole('link', { name: 'Log in' }).getAttribute('href')).toBe('/login')
  })
})
