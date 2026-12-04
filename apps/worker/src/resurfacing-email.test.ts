import { describe, expect, it } from 'vitest'
import { composeResurfacingEmail } from './resurfacing-email.js'

const HOME = 'https://rebomi.example/app'
const UNSUBSCRIBE = 'https://api.rebomi.example/resurfacing/email/unsubscribe?token=a.b&lang=ko'

const ITEMS = [
  { title: '느린 생각의 기술', domain: 'blog.example.com' },
  { title: 'Postgres 인덱스 정리', domain: 'db.example.org' },
]

describe('composeResurfacingEmail()', () => {
  it('한국어: 제목과 출처, Rebomi를 여는 링크, 수신 거부 링크가 있다', () => {
    const mail = composeResurfacingEmail({
      locale: 'ko',
      items: ITEMS,
      homeUrl: HOME,
      unsubscribeUrl: UNSUBSCRIBE,
    })

    expect(mail.subject).toBe('오늘의 재발견 2개')
    for (const body of [mail.text, mail.html]) {
      expect(body).toContain('느린 생각의 기술')
      expect(body).toContain('blog.example.com')
      expect(body).toContain('Postgres 인덱스 정리')
      expect(body).toContain('db.example.org')
      expect(body).toContain(HOME)
      expect(body).toContain('수신 거부')
    }
    expect(mail.text).toContain(UNSUBSCRIBE)
    // HTML에서는 주소의 &가 &amp;로 적힌다.
    expect(mail.html).toContain(UNSUBSCRIBE.replaceAll('&', '&amp;'))
    // 수신 거부는 맨 아래에 있다.
    expect(mail.text.indexOf(UNSUBSCRIBE)).toBeGreaterThan(mail.text.indexOf(HOME))
  })

  it('영어', () => {
    const mail = composeResurfacingEmail({
      locale: 'en',
      items: [
        { title: 'Thinking slowly', domain: 'blog.example.com' },
        { title: 'Notes on indexes', domain: 'db.example.org' },
      ],
      homeUrl: HOME,
      unsubscribeUrl: UNSUBSCRIBE,
    })

    expect(mail.subject).toBe('Today’s finds: 2 saved items')
    expect(mail.text).toContain('1. Thinking slowly\n   blog.example.com')
    expect(mail.text).toContain('Open Rebomi')
    expect(mail.text).toContain('Unsubscribe')
    expect(mail.html).toContain('Unsubscribe')
    expect(mail.text).not.toMatch(/[가-힣]/)
  })

  it('영어에서 하나일 때는 단수로 적는다', () => {
    const mail = composeResurfacingEmail({
      locale: 'en',
      items: ITEMS.slice(0, 1),
      homeUrl: HOME,
      unsubscribeUrl: UNSUBSCRIBE,
    })

    expect(mail.subject).toBe('Today’s finds: 1 saved item')
  })

  it('제목이 없으면 출처를 제목 자리에 적는다', () => {
    const mail = composeResurfacingEmail({
      locale: 'ko',
      items: [{ title: null, domain: 'untitled.example.com' }],
      homeUrl: HOME,
      unsubscribeUrl: UNSUBSCRIBE,
    })

    expect(mail.text).toContain('1. untitled.example.com')
    expect(mail.text.match(/untitled\.example\.com/g)).toHaveLength(1)
  })

  it('HTML에서 제목의 꺾쇠와 따옴표를 그대로 넣지 않는다', () => {
    const mail = composeResurfacingEmail({
      locale: 'ko',
      items: [{ title: '<script>alert("x")</script> & co', domain: 'x.example.com' }],
      homeUrl: HOME,
      unsubscribeUrl: UNSUBSCRIBE,
    })

    expect(mail.html).not.toContain('<script>')
    expect(mail.html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; co')
    // 글자 본문은 그대로다.
    expect(mail.text).toContain('<script>alert("x")</script> & co')
  })

  it('제목의 줄바꿈은 한 줄로 편다', () => {
    const mail = composeResurfacingEmail({
      locale: 'ko',
      items: [{ title: '첫 줄\n  둘째 줄', domain: 'x.example.com' }],
      homeUrl: HOME,
      unsubscribeUrl: UNSUBSCRIBE,
    })

    expect(mail.text).toContain('1. 첫 줄 둘째 줄')
  })
})
