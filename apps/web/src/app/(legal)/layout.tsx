import { headers } from 'next/headers'
import localFont from 'next/font/local'
import type { ReactNode } from 'react'
import { pickLocale } from '@/lib/locale'
import { themeScript } from '@/theme/theme-script'
import '../globals.css'

// Pretendard 가변 글꼴 한 파일 (SIL OFL 1.1). 영문과 한글을 같은 글꼴로 쓴다.
const pretendard = localFont({
  src: '../../fonts/PretendardVariable.woff2',
  weight: '45 920',
  display: 'swap',
  variable: '--font-pretendard',
})

/**
 * 개인정보처리방침·이용약관(`/privacy`, `/terms`)의 최상위 레이아웃. 누구에게나 보인다.
 *
 * `(product)` 와 달리 세션 제공자가 없다 — 이 문서들은 로그인 여부를 묻지 않고 API에 닿지
 * 않는다. `(site)`(랜딩)와 달리 언어가 영어로 고정돼 있지 않다.
 *
 * `<html lang>` 은 요청의 `Accept-Language` 로 정한다. 레이아웃은 주소의 `?lang=` 을 볼 수
 * 없어서, 주소로 언어를 고른 경우에는 본문의 언어와 다를 수 있다. 테마는 `/app` 에서 고른
 * 값이 브라우저에 있으면 그것을 따르고(`themeScript`), 없으면 기기 설정이다.
 */
export default async function LegalLayout({ children }: { children: ReactNode }) {
  const locale = pickLocale((await headers()).get('accept-language'))

  return (
    <html lang={locale} className={pretendard.variable} suppressHydrationWarning>
      <body>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        {children}
      </body>
    </html>
  )
}
