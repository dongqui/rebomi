/** 문서 아래에 적는 운영 주체와 연락처. null이면 그 줄을 그리지 않는다. */
export type LegalOperator = { operator: string | null; contact: string | null }

/** 정해진 값 (2026-12-23). 연락처는 랜딩이 이미 공개한 주소와 같다. */
export const DEFAULT_LEGAL_OPERATOR: LegalOperator = {
  operator: 'Project N (프로젝트엔)',
  contact: 'projectn.contact@gmail.com',
}

/** 변수가 없거나 비어 있으면(공백만 있어도) 기본값이다. */
const valueOf = (raw: string | undefined, fallback: string | null) => raw?.trim() || fallback

/**
 * 운영 주체와 연락처. 기본값은 위에 있고 환경변수로 바꿀 수 있다 (루트 `.env.example`).
 * `PUBLIC_ENV_NAMES` 에는 넣지 않았다 — 없어도 된다.
 *
 * Next는 `process.env.NEXT_PUBLIC_*` 를 이름을 그대로 쓴 곳에서만 빌드 시 값으로 바꾼다.
 */
export function legalOperatorFromEnv(): LegalOperator {
  return {
    operator: valueOf(process.env.NEXT_PUBLIC_LEGAL_OPERATOR, DEFAULT_LEGAL_OPERATOR.operator),
    contact: valueOf(process.env.NEXT_PUBLIC_LEGAL_CONTACT, DEFAULT_LEGAL_OPERATOR.contact),
  }
}
