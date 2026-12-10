/** 문서 아래에 적는 운영 주체와 연락처. 정해지지 않았으면 null이다. */
export type LegalOperator = { operator: string | null; contact: string | null }

const valueOf = (raw: string | undefined) => raw?.trim() || null

/**
 * 운영 주체와 연락처는 코드에 적지 않고 환경변수로 받는다 (루트 `.env.example`). 없어도 웹은
 * 뜨고, 문서에는 그 줄이 보이지 않는다 — 그래서 `PUBLIC_ENV_NAMES` 에 넣지 않았다.
 *
 * Next는 `process.env.NEXT_PUBLIC_*` 를 이름을 그대로 쓴 곳에서만 빌드 시 값으로 바꾼다.
 */
export function legalOperatorFromEnv(): LegalOperator {
  return {
    operator: valueOf(process.env.NEXT_PUBLIC_LEGAL_OPERATOR),
    contact: valueOf(process.env.NEXT_PUBLIC_LEGAL_CONTACT),
  }
}
