import type { Locale } from '@/lib/locale'
import { BUSINESS_INFO } from './business'
import { DATED_DOCS, LEGAL_COPY, LEGAL_DOCS, LEGAL_PATHS, type LegalDoc } from './copy'
import type { LegalOperator } from './operator'

/*
 * 개인정보처리방침·이용약관·환불 정책·요금 (디자인 RebomiLegal). 로그인 없이 열린다 — 세션도 API도 쓰지 않는
 * 서버 컴포넌트다. 구성과 치수는 디자인 그대로다: 워드마크와 홈 링크 → 제목 → 네 문서의 칩 →
 * 시행일(방침과 약관만) → 절 → 운영 주체와 연락처. 디자인의 문단은 구성과 어조를 보이는 자리 표시이고, 실제
 * 문구는 `copy.ts` 에 있다.
 *
 * 디자인과 다른 것: 디자인은 한 화면에서 칩으로 문서를 바꾸지만 여기서는 문서마다 각자의
 * 주소(`/privacy`, `/terms`, `/refund`, `/pricing`)를 갖는다 — 로그인 화면, 마이페이지의 고객센터 묶음, 스토어
 * 등록정보가 문서 하나를 가리켜야 해서다. 칩은 링크다.
 *
 * 운영 주체와 연락처는 값이 없으면 그 줄을 그리지 않는다 (디자인의 메모, 2026-12-10 결정).
 * 둘 다 없으면 아래 묶음을 통째로 그리지 않는다 — 빈 줄과 여백만 남지 않게.
 */

/** 디자인의 TDS Chip: 높이 36, 고른 것은 먹색으로 채운다. */
const chip =
  'inline-flex h-9 items-center rounded-full px-3.5 text-[15px] leading-none font-semibold'

const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)

export function LegalPage({
  doc,
  locale,
  lang = null,
  operator,
}: {
  doc: LegalDoc
  locale: Locale
  /** 주소의 `?lang=` 으로 고른 언어. 있으면 문서를 오가는 링크에 그대로 붙인다. */
  lang?: Locale | null
  operator: LegalOperator
}) {
  const c = LEGAL_COPY[locale]
  const query = lang === null ? '' : `?lang=${lang}`

  return (
    <>
      <header className="flex h-14 items-center justify-between px-5 roomy:h-16 roomy:px-10">
        <div className="text-xl font-bold tracking-[-0.01em] text-strong">Rebomi</div>
        <a href="/" className="text-[15px] leading-[1.252] font-medium text-muted">
          {c.toHome}
        </a>
      </header>

      <div className="mx-auto w-full max-w-[600px] px-5 pt-3 pb-14 roomy:pt-6 roomy:pb-[88px]">
        <main>
          <h1 className="mb-3 text-[30px] leading-[1.15] font-bold tracking-[-0.015em] text-strong roomy:text-[40px]">
            {c.titles[doc]}
          </h1>

          <nav aria-label={c.nav} className="mt-1 mb-5 flex flex-wrap gap-2">
            {LEGAL_DOCS.map((other) => (
              <a
                key={other}
                href={`${LEGAL_PATHS[other]}${query}`}
                aria-current={other === doc ? 'page' : undefined}
                className={`${chip} ${other === doc ? 'bg-brand text-on-brand' : 'bg-fill text-sub'}`}
              >
                {c.titles[other]}
              </a>
            ))}
          </nav>

          {DATED_DOCS.has(doc) && <p className="text-sm leading-normal text-muted">{c.date}</p>}

          {c.sections[doc].map((section) => (
            <section key={section.heading} className="mt-8">
              <h2 className="mb-2 text-xl leading-[1.35] font-bold text-strong">
                {section.heading}
              </h2>
              <div className="flex flex-col gap-3">
                {section.paragraphs.map((paragraph) => (
                  <p key={paragraph} className="text-base leading-[1.7] text-body">
                    {paragraph}
                  </p>
                ))}
              </div>
            </section>
          ))}
        </main>

        {/* 운영 주체·연락처 아래에 사업자 정보가 있다 (전자상거래법 제10조). 사업자 정보는 늘 보인다. */}
        <footer className="mt-10 border-t border-line pt-5 text-sm leading-[1.6] text-muted">
          {operator.operator !== null && (
            <p>
              {c.operator}: {operator.operator}
            </p>
          )}
          {operator.contact !== null && (
            <p>
              {c.contact}:{' '}
              {isEmail(operator.contact) ? (
                <a href={`mailto:${operator.contact}`} className="underline underline-offset-2">
                  {operator.contact}
                </a>
              ) : (
                operator.contact
              )}
            </p>
          )}
          <p data-testid="business-info" className="mt-2 text-[13px]">
            {BUSINESS_INFO[locale][0]}
            <br />
            {BUSINESS_INFO[locale][1]}
          </p>
        </footer>
      </div>
    </>
  )
}
