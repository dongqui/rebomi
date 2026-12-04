/**
 * 웹의 버전 (`apps/web/package.json` 의 `version`). `next.config.ts` 가 빌드할 때 넣는다.
 * 문의에 함께 보낸다 (mypage.md §5). Next 밖(테스트)에서는 없다.
 */
export const APP_VERSION: string | undefined = process.env.NEXT_PUBLIC_APP_VERSION || undefined
