import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LandingFooter } from './landing-footer'

describe('LandingFooter', () => {
  it('요금·약관·개인정보처리방침·환불 정책으로 가는 링크가 있다 (billing BILL-12)', () => {
    render(<LandingFooter locale="en" note="note" wrap="" />)

    const nav = within(screen.getByRole('contentinfo')).getByRole('navigation')
    const links = within(nav)
      .getAllByRole('link')
      .map((link) => [link.textContent, link.getAttribute('href')])
    expect(links).toEqual([
      ['Pricing', '/pricing?lang=en'],
      ['Terms of service', '/terms?lang=en'],
      ['Privacy policy', '/privacy?lang=en'],
      ['Refund policy', '/refund?lang=en'],
    ])
  })

  it('한국어 랜딩은 한국어 문서로 간다', () => {
    render(<LandingFooter locale="ko" note="note" wrap="" />)

    const nav = within(screen.getByRole('contentinfo')).getByRole('navigation')
    expect(within(nav).getByRole('link', { name: '요금' }).getAttribute('href')).toBe(
      '/pricing?lang=ko',
    )
  })
})
