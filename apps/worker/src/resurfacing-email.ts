import type { Locale } from '@rebomi/core'

/** 메일에 싣는 콘텐츠 하나. 요약·설명·원문 주소는 받지 않는다 — 실을 수 없게 한다. */
export type ResurfacingEmailItem = {
  title: string | null
  /** 출처. 콘텐츠의 도메인이다. */
  domain: string
}

export type ResurfacingEmailInput = {
  locale: Locale
  /** 회차의 콘텐츠. 회차의 순서대로. 하나 이상이어야 한다. */
  items: readonly ResurfacingEmailItem[]
  /** Rebomi의 홈 — 그 회차의 카드가 있는 곳. */
  homeUrl: string
  /** 로그인 없이 한 번에 수신을 끄는 주소. */
  unsubscribeUrl: string
}

export type ResurfacingEmail = { subject: string; text: string; html: string }

const COPY = {
  ko: {
    subject: (count: number) => `오늘의 재발견 ${count}개`,
    intro: (count: number) => `저장해 둔 콘텐츠 ${count}개를 다시 꺼내 왔어요.`,
    open: 'Rebomi에서 보기',
    reason: '이 메일은 재노출 설정에서 “메일로도 받기”를 켠 분께 보내요.',
    unsubscribe: '수신 거부',
  },
  en: {
    subject: (count: number) => `Today’s finds: ${count} saved ${count === 1 ? 'item' : 'items'}`,
    intro: (count: number) =>
      count === 1
        ? 'Here is something you saved a while ago.'
        : `Here are ${count} things you saved a while ago.`,
    open: 'Open Rebomi',
    reason: 'You get this email because you turned on email in your resurfacing settings.',
    unsubscribe: 'Unsubscribe',
  },
} as const

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** 줄바꿈과 이어진 공백을 한 칸으로 편다. 비면 null. */
function oneLine(value: string | null): string | null {
  const flat = value?.replace(/\s+/g, ' ').trim()
  return flat ? flat : null
}

/**
 * 재노출 회차를 알리는 메일을 짓는다 (resurfacing.md §5 "이메일").
 *
 * 그 회차 콘텐츠의 제목과 출처, Rebomi를 여는 링크를 담는다. **요약은 담지 않는다** — 원문의
 * 주소도 넣지 않는다. 링크는 모두 Rebomi로 간다. 맨 아래에 수신 거부 링크가 있다.
 * 글자 본문과 HTML 본문은 같은 내용이다.
 */
export function composeResurfacingEmail(input: ResurfacingEmailInput): ResurfacingEmail {
  const copy = COPY[input.locale]
  const count = input.items.length
  const items = input.items.map((item) => {
    const title = oneLine(item.title)
    // 제목이 없으면 출처가 제목 자리에 온다. 출처를 두 번 적지 않는다.
    return title ? { title, source: item.domain } : { title: item.domain, source: null }
  })

  const text = [
    copy.intro(count),
    '',
    ...items.flatMap((item, index) => [
      `${index + 1}. ${item.title}`,
      ...(item.source ? [`   ${item.source}`] : []),
    ]),
    '',
    `${copy.open}: ${input.homeUrl}`,
    '',
    '--',
    copy.reason,
    `${copy.unsubscribe}: ${input.unsubscribeUrl}`,
    '',
  ].join('\n')

  const home = escapeHtml(input.homeUrl)
  const html = [
    `<!doctype html>`,
    `<html lang="${input.locale}">`,
    `<body style="margin:0;padding:24px;font-family:-apple-system,'Segoe UI',sans-serif;color:#1f1f1f;line-height:1.5">`,
    `<p style="margin:0 0 16px">${escapeHtml(copy.intro(count))}</p>`,
    `<ol style="margin:0 0 20px;padding-left:20px">`,
    ...items.map(
      (item) =>
        `<li style="margin:0 0 12px"><a href="${home}" style="color:#1f1f1f;font-weight:600;text-decoration:none">${escapeHtml(item.title)}</a>` +
        (item.source
          ? `<br><span style="color:#6b6b6b;font-size:13px">${escapeHtml(item.source)}</span>`
          : '') +
        `</li>`,
    ),
    `</ol>`,
    `<p style="margin:0 0 28px"><a href="${home}">${escapeHtml(copy.open)}</a></p>`,
    `<p style="margin:0;color:#6b6b6b;font-size:12px">${escapeHtml(copy.reason)}<br>` +
      `<a href="${escapeHtml(input.unsubscribeUrl)}" style="color:#6b6b6b">${escapeHtml(copy.unsubscribe)}</a></p>`,
    `</body>`,
    `</html>`,
  ].join('\n')

  return { subject: copy.subject(count), text, html }
}
