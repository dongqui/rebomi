import type { WaitlistLocale } from '@rebomi/api-contract'
import { LEGAL_COPY, LEGAL_PATHS, type LegalDoc } from '@/legal/copy'

/** 푸터의 문서 링크. 디자인 RebomiLanding의 순서다. */
const FOOTER_DOCS: LegalDoc[] = ['pricing', 'terms', 'privacy', 'refund']

/**
 * 랜딩의 푸터 (디자인 RebomiLanding). 한 줄 안내 아래에 요금·약관·개인정보처리방침·환불 정책으로
 * 가는 링크가 있다 (billing BILL-12) — 로그인하지 않은 사람이 여기서 네 문서에 닿는다. 문서는
 * 랜딩과 같은 언어로 연다.
 */
export function LandingFooter({
  locale,
  note,
  wrap,
}: {
  locale: WaitlistLocale
  note: string
  /** 랜딩의 가로 폭 묶음. */
  wrap: string
}) {
  const legal = LEGAL_COPY[locale]

  return (
    <footer className="border-t border-line">
      <div className={`${wrap} pt-7 pb-10 text-sm text-muted`}>
        <div>{note}</div>
        <nav aria-label={legal.nav} className="mt-3.5 flex flex-wrap gap-x-[18px] gap-y-1.5">
          {FOOTER_DOCS.map((doc) => (
            <a
              key={doc}
              href={`${LEGAL_PATHS[doc]}?lang=${locale}`}
              className="underline underline-offset-2"
            >
              {legal.titles[doc]}
            </a>
          ))}
        </nav>
      </div>
    </footer>
  )
}
