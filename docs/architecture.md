# Rebomi — 아키텍처 기준 문서

실제 스캐폴드(2026-11-10 기준)를 근거로 한다. 제품 요구사항은 [product.md](product.md)와 [기능 문서](features/)에 있다.
스캐폴드의 설계 근거는 [스캐폴드 설계 스펙](superpowers/specs/2026-11-05-rebomi-monorepo-scaffold-design.md)에 있다.

표기: **구현됨 / 골격만 / 없음 / 확인 필요**, **[제안]** 은 원문 PRD에 없는 설계 제안, **D-xx** 는 [product.md 미결정 사항](product.md#9-미결정-사항).

## 1. 구성과 현재 상태

pnpm 11 + Turborepo 모노레포, TypeScript strict ESM, Node 22.

| 경로 | 역할 | 기술 | 현재 상태 |
| --- | --- | --- | --- |
| `apps/api` | 공개 REST API | Fastify 5, Zod 4 | **골격만.** `GET /health`(DB 핑 포함)와 인증 경로(`POST /auth/login`·`/auth/refresh`·`/auth/logout`), `requireAuth`, 내 계정 정보 조회·이름 수정(`GET /me`·`PUT /me/name`), 데이터 내보내기(`GET /me/export` — §8), 계정·데이터 삭제(`POST /me/delete` — §8), 요금제 상태 조회(`GET /me/plan` — §7), 결제의 공개 설정·구독 동기화·RevenueCat 웹훅(`GET /billing/config`·`POST /billing/sync`·`POST /billing/webhooks/revenuecat` — §7 "구독 상태"), 행동 이벤트 기록(`POST /events` — §6), 문의 접수(`POST /inquiries` — §8), 푸시 기기 등록·해제(`PUT /push/devices`·`POST /push/devices/remove` — §6 "푸시 기기 등록"), 북마크 가져오기와 진행 상태(`POST /imports`·`GET /imports/:id` — §5), 재노출 설정과 콘텐츠별 중단·포함(`GET`·`PUT /resurfacing/settings`, `PUT /contents/:id/resurfacing` — §6), 홈 재노출 피드와 카드 액션, 카드 처리 되돌리기(`GET /resurfacing/feed`, `POST /resurfacing/cards/:contentId/:action`, `DELETE /resurfacing/cards/:contentId/action` — §6), 콘텐츠 저장·목록·단건 조회(`POST /contents`·`GET /contents`·`GET /contents/:id` — 목록은 `linkState=dead`로 링크 소멸 콘텐츠만 걸러 받고 그때 전체 개수를 싣는다, §5 "웹의 보관함 화면"), 가져온 폴더 목록(`GET /contents/folders` — §5), 삭제·복구(`POST /contents/:id/trash`·`/restore`), 한 줄 메모(`PUT`·`DELETE /contents/:id/note`), 일괄 삭제(`POST /contents/bulk-trash`), 완전 삭제·휴지통 비우기(`DELETE /contents/:id`·`/contents/trash`), 검색(`POST /search` — 키워드, 그리고 체험·유료 사용자에게는 의미 결과와의 결합. §5), 대기 명단 설문 응답 저장(`PUT /waitlist/responses/:id`, 인증 없음 — §8). 공통 에러 핸들러와 CORS 구현됨 |
| `apps/worker` | 잡 컨슈머 + 스케줄러 | pg-boss 12, @mozilla/readability, linkedom | **구현됨(범위 작음).** `content-process` 큐를 소비해 페이지를 가져오고 제목·설명·이미지·본문을 채운다(§5). `resurfacing-rounds` 큐와 15분 주기 스케줄로 재노출 회차를 만든다(§6). `content-summarize` 큐로 글이 있는 콘텐츠와 YouTube 영상을 요약한다(§5 "요약"). `link-check` 큐와 10분 주기 스케줄로 링크 생존을 확인한다(§5 "링크 생존 확인"). `content-embed` 큐로 저장한 콘텐츠를 청크로 나눠 임베딩한다(§5 "임베딩" — 제공자를 정한 환경에서만 소비한다). `inquiry-retention` 큐와 하루 주기 스케줄로 1년 지난 문의를 지운다(§8 "문의 접수"). `billing-reconcile` 큐와 1시간 주기 스케줄로 끝날 시각이 지난 구독을 다시 확인한다(§7 "구독 상태" — 결제 서비스의 키가 있는 환경에서만). `noop` 큐와 1분 주기 스케줄. `resurfacing-rounds` 잡이 회차를 만든 뒤 수신에 동의한 사용자에게 그 회차를 메일로 보낸다(§6 "재노출 이메일" — 메일 설정이 있는 환경에서만), 푸시를 받겠다고 한 기기에 Expo 푸시 서비스로 알린다(§6 "재노출 푸시") |
| `apps/web` | 웹 앱 | Next.js 16 (App Router), React 19 | **구현됨(범위 작음).** `/`는 누구에게나 보이는 랜딩이다 — 버튼은 로그인 화면이나 앱으로 간다(waitlist WAIT-14. 대기 명단은 2026-12-30에 없앴다, §8). `/privacy`·`/terms`는 로그인 없이 열리는 개인정보처리방침·이용약관이다(§8 "개인정보처리방침과 이용약관"). 로그인 화면(`/login`, Google·Apple)과 세션 유지·로그아웃(§3). 모바일 앱의 로그인을 중계하는 경로 `/login/app/start`·`/login/app/return`이 있다(§3). 로그인해야 보이는 `/app`은 디자인(RebomiWeb)의 틀을 갖는다: 넓은 화면은 사이드바, 860px 이하는 상단 바, 상단의 검색창과 "링크 저장"(대화상자), 설정 자리의 마이페이지 링크(넓은 화면은 사이드바 맨 아래의 줄, 좁은 화면은 상단 바의 아이콘). 홈은 재노출 카드("오늘의 재발견": 카드 넘기기와 목록 보기(resurfacing RES-10, Issue #209 — 고른 보기는 `localStorage`의 `rebomi.resurfacing.view`에만 있고, 목록으로 볼 때는 넓은 화면에서도 홈이 한 단이다), 네 액션, 자세히 보기 — `apps/web/src/resurfacing`)와 그 아래의 최근 저장 목록, 첫 사용 안내다(§5). 검색 화면(`/app/search`)은 키워드 검색 결과와 결과에서의 삭제·삭제 되돌리기다(§5). 마이페이지(`/app/account`, `apps/web/src/account`)는 이름·이메일·요금제 이름을 보이고 이름을 고치며(`GET /me`·`PUT /me/name`), 화면 테마 선택과 로그아웃이 여기에 있다 — 설정 화면은 따로 없고, 전에 설정 자리에 있던 메뉴는 없앴다. 마이페이지의 "고객센터" 묶음에서 문의 폼(`/app/contact`, `apps/web/src/account/contact-screen.tsx`)으로 가고, 폼은 `POST /inquiries`로 문의를 보낸다(§8 "문의 접수"). 마이페이지의 "내 데이터" 묶음에서 북마크 가져오기(`/app/import`, `apps/web/src/import/import-screen.tsx`)로 간다 — 북마크 파일을 올리고 진행 상태를 보며, 유료가 아니면 유료 기능이라는 안내를 보인다(§5 "웹의 북마크 가져오기 화면"). 마이페이지의 구독 카드와 그 안내에서 요금제 화면(`/app/plan`, `apps/web/src/billing`)으로 간다 — 지금 요금제와 AI 처리 수를 보이고 Paddle.js의 결제 화면으로 구독한다(§7 "웹의 요금제 화면"). 보관함 화면(`/app/library`, `apps/web/src/library/library-screen.tsx`)은 보관함·정리·휴지통 세 보기다 — 최근순·오래된 순 정렬, 가져온 폴더 필터, 삭제·복구, 휴지통에서 완전히 지우기와 비우기, 메모 쓰기·고치기, 여러 개를 골라 한 번에 삭제, 정리 보기에서 링크 소멸 콘텐츠를 모아 한 번에 삭제(§5 "웹의 보관함 화면"). 내비게이션에 보관함 항목이 있다. 스타일은 Tailwind CSS 4이고 랜딩과 `/app`에 적용돼 있다 — 로그인 화면은 토큰의 배경·글꼴만 따른다. 화면 언어(ko/en)는 `/app`·`/login`에서 요청의 `Accept-Language`로 정하고(랜딩은 영어 고정), 테마는 마이페이지에서 고른 값(기기 설정·라이트·다크)을 브라우저에 저장해 `<html data-theme>`로 적용한다(랜딩은 늘 기기 설정). 토큰은 `light-dark()`로 한 번만 정의한다(`apps/web/src/app/globals.css`). 재노출 설정 화면(`/app/resurfacing`, 디자인 RebomiSettings, Issue #101)이 있다 — 마이페이지의 "재노출" 묶음과 홈 "오늘의 재발견" 머리의 링크에서 들어온다. 빈도·가져온 폴더·메일 수신을 바꾸면 바로 저장하고, 저장하지 못하면 되돌린다(`apps/web/src/resurfacing/settings-store.ts`). 홈은 회차를 처음 보는 브라우저에서 메일로도 받을지 한 번 권한다 — 답했다는 표시는 `localStorage`(`rebomi-resurfacing-mail-ask`)에만 있다(§6) 넓은 화면의 배치(Issue #199): 머리(검색창·저장 버튼)와 본문이 최대 1120px의 한 축에 놓인다(`shell/app-shell.tsx`의 `AXIS`). 1161px(`desk`)부터 홈은 재발견과 최근 저장이 두 단이고, 설정 계열 화면(마이페이지·요금제·가져오기·재노출 설정·문의)은 제목 단과 내용 단이다(`ui/page-frame.tsx`). 860px 이하는 그대로다. 불러오는 동안에는 글 한 줄 대신 받을 내용과 같은 자리·크기의 뼈대를 보인다(`ui/skeleton.tsx`, Issue #197): 로그인 확인 중에는 앱 틀의 뼈대(`AppShellSkeleton`), 각 화면은 자기 내용의 뼈대. 움직이지 않는 옅은 막대이고 `role="status"`로 "불러오는 중"이라 읽힌다. 홈의 재발견 자리는 카드 덱과 안내 카드의 높이가 크게 달라, 지난번에 본 모양을 브라우저 `localStorage`(`rebomi.resurfacing.shape`)에 남겨 그 모양으로 잡는다 |
| `apps/extension` | Chrome 확장 | Vite 8 + @crxjs/vite-plugin, MV3, React 19 | **원클릭 저장.** 팝업을 열면 웹 로그인을 재사용해(§3) 지금 탭의 제목·설명·대표 이미지·본문을 뽑아 저장하고 결과와 추출 수준을 보인다(§5). 권한은 `activeTab`·`scripting`과 API 오리진. background·상시 content script·단축키·우클릭 메뉴 없음. 스토어에 올릴 운영 빌드는 `pnpm --filter @rebomi/extension build:store` 로 만든다 — 운영 주소로 빌드해 `dist-store/` 와 zip 을 낸다(Issue #63, `docs/workflow/extension-store.md`). 팝업은 디자인 `RebomiExtension` 을 따른다(Issue #202): 저장 결과에 사이트와 추출 수준을 보이고, "실행 취소"·"삭제"는 그 콘텐츠를 휴지통으로 보낸다(`POST /contents/:id/trash`). 글은 브라우저 언어가 한국어면 한국어, 아니면 영어다. 색 토큰은 웹과 같은 값을 `src/popup/popup.css` 에 따로 둔다. 스토어 스크린샷은 `store:shots` 로 찍는다. 아이콘은 임시다. 스토어에는 아직 올리지 않았다 |
| `apps/mobile` | iOS·Android | Expo SDK 58, React Native 0.88, expo-router | **로그인, 홈(오늘의 재발견·최근 저장), 검색, 보관함·휴지통, 마이페이지, Android 공유 메뉴로 저장, iOS 공유 확장(코드만 있고 빌드해 보지 않았다).** 로그인 화면(디자인 RebomiLogin, Google·Apple — 시스템 브라우저 창에서 웹을 거친다), 세션 유지·로그아웃(§3). 로그인한 뒤에는 아래 탭이 있는 앱 뼈대와 홈의 재노출 카드와 최근 저장 목록, 검색 화면, 보관함 화면이 있다(§3 "모바일의 앱 뼈대와 홈", "모바일의 검색", "모바일의 재노출", "모바일의 보관함"). 보관함 탭은 보관함과 휴지통 두 보기이고 하나씩 삭제·복구·완전히 지우며 휴지통을 비운다. 홈 머리의 버튼이 마이페이지를 연다: 이름·이메일·요금제 이름, 이름 수정, 문의 폼, 로그아웃(§3 "모바일의 마이페이지", "모바일의 문의 폼"). 마이페이지의 구독 카드가 요금제 화면(`app/plan.tsx`, `src/billing/`, 디자인 RebomiPlan의 앱 화면, Issue #99)을 연다: 요금제·한도·구독 정보를 보이고 RevenueCat SDK(`react-native-purchases`)로 앱 내 결제와 구매 복원을 한다(§3 "모바일의 요금제와 앱 내 결제" — 기기에서는 확인하지 못했다). Android에서는 다른 앱의 공유 메뉴로 저장한다(§3 "모바일의 공유 저장"). 화면은 `app/`(expo-router), 로직은 `src/`. 밝은/어두운 화면과 한국어/영어는 기기 설정을 따른다. 네이티브 프로젝트(`android/`·`ios/`)는 저장소에 두지 않고 `expo prebuild`로 만든다 — 앱 식별자 `app.rebomi`, 딥링크 scheme `rebomi`. Expo Go가 아니라 개발 빌드(`expo-dev-client`)로 띄운다. 재노출 설정 화면(`app/resurfacing-settings.tsx`, `src/resurfacing/settings-*`, 디자인 RebomiSettings의 앱 화면, Issue #101)은 마이페이지의 "재노출" 묶음에서 열고, 홈은 회차를 처음 보는 기기에서 메일로도 받을지 한 번 권한다(`src/resurfacing/mail-ask-*` — 답했다는 표시는 기기의 `expo-secure-store`에만 있다, §6). 푸시 권한 동의와 기기 등록(`src/push/`, 디자인 RebomiPushAsk, Issue #102, §6 "푸시 기기 등록")이 있다 — 앱에서 처음 저장한 직후에 한 번 설명하고, 받겠다고 하면 시스템 권한 창을 띄워 Expo 푸시 토큰을 서버에 등록한다. 푸시를 누르면 홈이 열린다. `expo-notifications`와 그 설정 플러그인을 쓴다. iOS의 공유 메뉴 저장은 Swift로 쓴 공유 확장(`targets/share/`, Issue #69 — §3 "모바일의 공유 저장 — iOS")이 하고 타깃은 `@bacons/apple-targets`가 `expo prebuild` 때 만든다 — **코드만 있고 빌드하거나 돌려 보지 않았다.** Android 에뮬레이터에서만 확인했다(푸시는 기기에서 확인하지 못했다) — iOS는 빌드해 보지 않았다 |
| `apps/e2e` | 연결 테스트 | Vitest | **구현됨(범위 작음).** 실제 api + worker + Postgres를 한 프로세스에 띄워 저장 → 목록(처리 중) → 워커 처리 → 목록(완료·추출 수준)을 `api-client`로 확인하는 테스트와, 본문과 함께 저장하면 워커가 페이지를 요청하지 않고 완료하는지 확인하는 테스트, 저장 → 보관 → 삭제 → 휴지통 목록 → 복구를 확인하는 테스트. 배포되지 않는다. api·worker는 이를 위해 `buildApp`·`startJobQueue`(api), `startWorker`·처리 핸들러(worker)를 패키지 입구로 내보낸다. 브라우저 E2E는 없음 |
| `packages/api-contract` | 요청·응답 Zod 스키마 | Zod 4 | **구현됨(범위 작음).** health 응답, 공통 에러 코드·에러 바디, 로그인·갱신·로그아웃 계약, 콘텐츠·저장 요청/응답·목록 쿼리/응답 스키마, 검색 요청/응답(매칭 근거와 그 종류, 검색 방식 포함) 스키마 |
| `packages/api-client` | 타입 세이프 HTTP 클라이언트 | fetch만 사용 | **구현됨(범위 작음).** `health()`, `login()`, `refresh()`, `logout()`, `getAccount()`·`updateAccountName()`, `recordEvent()`, `createImport()`·`getImport()`, `saveContent()`, `listContents()`, `getContent()`, `trashContent()`·`restoreContent()`, `saveNote()`·`deleteNote()`, `trashContents()`, `deleteContent()`·`emptyTrash()`, `searchContents()`. 타임아웃, `tokenStore`, 액세스 토큰 만료 시 자동 갱신, `ApiError` 변환 |
| `packages/core` | 순수 도메인 로직 | — | **구현됨(범위 작음).** `normalizeUrl`(트래킹 파라미터 제거·정규화), `domainOf`, 큐 이름(`QUEUES`)·잡 페이로드 타입·재시도 정책(`CONTENT_PROCESS_RETRY`), 북마크 HTML 파서(`parseBookmarksHtml` — §5), 행동 이벤트의 종류(`EVENT_TYPES`·`REUSE_EVENT_TYPES` — §6), 재노출 선정 규칙(`selectResurfacingRound` — §6), 임베딩용 청크 규칙(`chunkText`·`embeddingChunksOf` — §5 "임베딩"), 검색 결과의 결합 규칙(`rrfFuse`·`passageOf`와 그 수치 — §5 "의미 검색과 결합"), 문의의 보관 기간(`INQUIRY_RETENTION_YEARS`·`inquiryRetentionCutoff` — §8) |
| `packages/embedding` | 임베딩 모델 호출 | fetch만 사용 | **구현됨.** `Embedder` 인터페이스와 구현 셋(Gemini, bge-m3, 가짜), 환경 변수로 고르는 `embedderFromEnv`(§5 "임베딩"). 워커는 저장한 글을, api는 검색어를 이것으로 임베딩한다. DB를 모른다 |
| `packages/billing` | 구독 권한의 조회와 동기화 | fetch만 사용 | **구현됨.** `BillingProvider` 인터페이스와 구현 둘(RevenueCat, 가짜), 한 계정의 구독을 다시 읽어 맞추는 `syncSubscription`(§7 "구독 상태"). api와 워커가 쓴다 |
| `packages/db` | Drizzle 스키마·마이그레이션 | Drizzle 0.45, pg | **골격만.** `users(id, email, name, timezone, resurfacing_frequency, created_at)`, `auth_identities`·`refresh_tokens`(§3), `contents`·`content_bodies`(§4), `imports`(§5), `events`(§6), `resurfacing_folders`·`resurfacing_rounds`·`resurfacing_round_items`(§6), `waitlist_responses`(§8) 테이블, `content_chunks`(§5 "임베딩") 테이블, 키워드 검색용 PGroonga 인덱스 2개(§5), 임베딩용 HNSW 인덱스 1개, PGroonga·pgvector 확장 활성화. `resurfacing_rounds.email_status`·`email_attempts`·`email_sent_at`(회차의 메일 발송 상태 — §6 "재노출 이메일"). `users.resurfacing_email_enabled`(재노출 이메일 수신 동의, 기본 false — §6). `inquiries`(§8 "문의 접수"), `push_devices`(푸시를 받겠다고 한 기기 — §6 "푸시 기기 등록") 테이블, `resurfacing_round_pushes`(회차를 기기마다 푸시로 알리는 일과 그 상태 — §6 "재노출 푸시") 테이블, `subscriptions`(사용자마다의 구독 상태)·`billing_webhook_events`(처리한 결제 웹훅의 `id`) 테이블(§7 "구독 상태") |
| `packages/config` | tsconfig·eslint·prettier 공유 | — | 구현됨 |
| `docker/` | Postgres 이미지(PGroonga + pgvector) | compose | 구현됨 |

- **인증: 서버, `api-client`, 웹, 확장, 모바일이 구현됨(§3).** 콘텐츠 라우트는 `requireAuth`를 지난다.
- **테스트:** Vitest. `core`, `db`, `api`, `api-client`, `worker`에 있다. DB 테스트는 실제 Postgres를 쓴다. `web`은 컴포넌트 테스트(Testing Library + jsdom)가 있고 `fetch`만 가짜로 바꿔 실제 `api-client`를 통과시킨다. `extension`도 같은 방식의 팝업 테스트와 추출 함수 테스트(jsdom)가 있다. `mobile`은 React Native를 불러오지 않는 로직(토큰 저장소, 세션, 로그인 주소 해석, 화면마다의 상태 기계)만 Vitest로 테스트한다 — `fetch`와 보안 저장소만 가짜다. 화면 컴포넌트 테스트는 없다. E2E 없음.
- **CI:** `.github/workflows/ci.yml`이 PR마다 한 번, 그리고 `main`의 push에서 돈다(Issue #193). 잡 셋이 나란히 돈다 — `static`(lint → typecheck → build), `test`(Postgres 이미지 빌드 → migrate → test), `images`. `verify`가 그 결과를 모으며 병합 여부는 이 검사 하나로 본다. `docs/` 아래와 마크다운만 바뀐 PR은 세 잡을 건너뛴다. `images`가 api·워커의 운영 이미지(`apps/api/Dockerfile`, `apps/worker/Dockerfile`)를 빌드만 한다(올리지 않는다). 모바일 네이티브 빌드(EAS) 없음.
- **환경 설정:** 루트 `.env` 하나(`.env.example`). 값이 없으면 각 앱이 기동 시 실패한다. 예외는 `GOOGLE_CLIENT_IDS`·`APPLE_CLIENT_IDS`로, 비어 있어도 API는 뜨고 그 제공자의 로그인만 503이다. 웹은 `NEXT_PUBLIC_API_BASE_URL`·`NEXT_PUBLIC_GOOGLE_CLIENT_ID`·`NEXT_PUBLIC_APPLE_CLIENT_ID` 중 하나라도 없으면 dev·build가 실패한다(`next.config.ts`). CI는 두 클라이언트 ID를 자리 채움 값으로 준다. `NEXT_PUBLIC_LEGAL_OPERATOR`·`NEXT_PUBLIC_LEGAL_CONTACT`(개인정보처리방침·이용약관 아래에 적는 운영 주체와 연락처)는 없어도 웹이 뜬다 — 없으면 문서에 "준비 중"이라고 보인다(§8).
- **배포 (2026-11-19): 랜딩과 설문만.** `https://rebomi.app`(Vercel 프로젝트 `rebomi`, Root Directory `apps/web`, 빌드 명령은 `apps/web/vercel.json`)에 웹이 올라가 있다. API 서버·워커는 배포돼 있지 않아 `/login`·`/app`은 떠도 동작하지 않는다. 설문 응답은 Supabase 프로젝트 `rebomi`의 `waitlist_responses`에 쌓인다(§8). 그 DB에는 이 테이블 하나만 손으로 만들었다 — 마이그레이션 기록(`drizzle.__drizzle_migrations`)이 없으므로, 나머지 스키마를 그 DB에 올릴 때는 `pnpm db:migrate`를 그대로 돌리지 말고 이 테이블을 먼저 정리한다. 테이블에는 RLS를 켜고 정책을 두지 않아 Supabase Data API로는 읽거나 쓸 수 없다(웹은 DB에 직접 연결한다). Vercel 환경변수: `DATABASE_URL`(Supabase 연결 문자열), `NEXT_PUBLIC_API_BASE_URL=https://rebomi.app/api`, 두 로그인 클라이언트 ID는 자리 채움 값, `ENABLE_EXPERIMENTAL_COREPACK=1`(pnpm 버전을 `packageManager`로 맞춘다). Vercel 프로젝트는 GitHub 저장소에 연결돼 있다 — `main`에 병합하면 운영에, 다른 브랜치에 올리면 미리보기에 배포된다. 손으로 올릴 때는 저장소 루트에서 `npx vercel@latest deploy --prod`다. 올리지 않을 파일은 `.vercelignore`에 있다.
- **배포 (Issue #61) — API·워커는 Railway에 배포했고(2026-12-07, `https://api.rebomi.app`), 웹도 그 주소로 전환했다(2026-12-09 — 운영에서 로그인 → 저장 → 요약 완료 확인).** API·워커를 Railway에 올리고 운영 DB는 지금의 Supabase를 그대로 쓰기로 했다(2026-12-04 결정). 저장소에 준비된 것: 두 운영 이미지(`apps/api/Dockerfile`, `apps/worker/Dockerfile` — 빌드 컨텍스트는 저장소 루트, Node 22, 운영 의존성만, 루트가 아닌 사용자), 운영 마이그레이션 실행기(`packages/db/src/deploy-migrate.ts`, 입구 `node packages/db/dist/migrate-cli.js`, 루트 스크립트 `pnpm db:migrate:deploy`). 실행기는 `pnpm db:migrate`(drizzle-kit, 로컬·CI)와 같은 폴더와 기록을 쓰고 셋이 다르다: `DATABASE_URL`을 환경변수로만 받는다, 기록 없이 테이블이 있는 DB에서는 아무것도 바꾸지 않고 멈춘다(`--adopt-handmade-waitlist`를 붙이면 아래의 손으로 만든 `waitlist_responses`를 `waitlist_responses_handmade`로 옮기고 전체를 적용한 뒤 행을 새 테이블로 복사한다 — 옮긴 테이블은 지우지 않는다), 끝날 때마다 `public`의 모든 테이블에 RLS를 켠다(정책 없음 — Supabase Data API로 열리지 않게. 서버는 소유자로 직접 연결해 영향이 없다). 계정에서 할 순서, 환경변수 표, 도메인(`api.rebomi.app`), 되돌리기, 월 비용 추정, 실제 계정에서 확인하지 못한 것은 [배포 문서](workflow/deploy.md)에 있다. Railway 설정 파일은 저장소에 없다 — `railway.json`은 폐기 예정이라 새 서비스가 쓸 수 없어 서비스 설정을 그 문서의 표로 둔다.
- **확인 필요:** 스캐폴드 스펙 9장의 미결(Expo isolated 설치의 네이티브 빌드 동작, @crxjs 유지보수 상태)은 기능 개발 중 실제 빌드로 확인한다. 스캐폴드의 실행 가능 여부는 이 문서 작성 시 다시 실행해 보지 않았다 — README와 CI 구성에 근거한다.

## 2. 패키지 경계 (바꾸지 않는 규칙)

```
extension ─┐
web ───────┼─→ api-client ─→ api-contract ←─ api ─→ db ─→ Postgres
mobile ────┘                                  │ └→ core, embedding
                                              └─→ pg-boss ─→ worker ─→ db, core, embedding

embedding ─→ core            (외부 임베딩 API를 부른다. db를 모른다)
mail                         (api와 worker가 쓴다. 메일 발송 서비스를 부른다. db도 core도 모른다)
billing ─→ db, core          (api와 worker가 쓴다. 결제 서비스(RevenueCat)를 부른다)
```

- `api-contract`가 서버와 클라이언트 사이의 **유일한 계약**이다. 엔드포인트를 추가하면 여기에 Zod 스키마를 먼저 둔다.
- 세 클라이언트는 `api-client`만으로 서버와 통신한다. `api-client`는 `fetch` 외 플랫폼 API를 쓰지 않는다(React Native 번들 호환).
- `core`는 DB·HTTP를 모르는 순수 함수다. URL 정규화, 재노출 선정 규칙, RRF 결합처럼 입출력이 없는 로직이 여기 온다.
- `embedding`은 임베딩 모델을 부르는 코드다(Issue #76에서 `apps/worker`에서 옮겼다). 저장한 글을 임베딩하는 워커와 검색어를 임베딩하는 api가 **같은 구현**을 써야 해서 패키지로 뺐다 — 모델이나 지시 문구가 어긋나면 두 벡터를 비교할 수 없다. HTTP를 부르므로 `core`에 둘 수 없고, 앱끼리는 서로 의존하지 않는다. `core`에만 의존하고 DB를 모른다: 무엇을 임베딩하고 어디에 저장·기록할지는 부르는 앱이 정한다. 클라이언트(web·mobile·extension)는 이 패키지를 쓰지 않는다.
- `mail`은 메일을 보내는 코드와 수신 거부 토큰이다(Issue #104에서 `apps/api/src/mail`에서 옮겼다). 문의를 전달하는 api와 재노출 메일을 보내는 워커가 같은 발송기를 쓰고, 워커가 서명한 수신 거부 토큰을 api가 검증해야 해서 패키지로 뺐다 — 앱끼리는 서로 의존하지 않는다. `MailSender` 인터페이스, Resend 발송기, 테스트용 가짜 발송기, 토큰의 서명·검증이 있다. Node의 `crypto`를 쓰므로 `core`에 둘 수 없다. 누구에게 무엇을 보낼지는 부르는 앱이 정한다. 클라이언트는 이 패키지를 쓰지 않는다.
- `billing`은 구독 권한을 읽고 요금제에 맞추는 코드다(Issue #99). 결제 직후의 동기화와 웹훅을 받는 api, 끝난 구독을 주기적으로 확인하는 워커가 **같은 규칙**으로 맞춰야 해서 패키지로 뺐다 — 앱끼리는 서로 의존하지 않는다. `BillingProvider` 인터페이스, RevenueCat 구현, 테스트용 가짜, `syncSubscription`이 있다. `embedding`·`mail`과 달리 `db`를 안다: 맞추는 일이 곧 `subscriptions`와 `users.paid_since`를 한 트랜잭션으로 고치는 일이다. 언제 맞출지는 부르는 앱이 정한다. 클라이언트는 이 패키지를 쓰지 않는다.
- API 응답은 계약의 JSON 스키마로 직렬화해 계약에 없는 필드가 나가지 못하게 한다(`routes/health.ts`의 방식).
- 에러는 `{ error: { code, message, details? } }` 한 모양이고 클라이언트는 `code`로만 분기한다. 새 코드는 `api-contract`의 `ERROR_CODES`에 추가한다.

## 3. 인증과 기기 동기화

| 책임 | 위치 | 상태 |
| --- | --- | --- |
| Google·Apple 신원 토큰 검증, 계정 생성·조회, 액세스·갱신 토큰 발급·갱신·폐기 | `apps/api` — `routes/auth.ts`, `auth/*`. 외부 인증 서비스를 쓰지 않고 직접 구현한다 | 구현됨 |
| 요청의 사용자 식별 | `apps/api/src/auth.ts`의 `requireAuth`(`app.requireAuth`). 통과한 요청은 `request.userId`를 가진다. 서명·만료를 본 뒤 그 계정이 지금 있는지 DB에서 확인한다(요청마다 `users` 기본 키 조회 한 번, 2026-12-04 #66) — 삭제된 계정의 토큰은 만료 전이어도 401 `UNAUTHORIZED`다 | 구현됨. 콘텐츠 라우트에 적용 |
| 토큰 보관·전달, 만료 시 자동 갱신 | 각 클라이언트가 `api-client`의 `tokenStore`(`get`/`set`)를 구현 (모바일 `SecureStore`). 웹과 확장은 메모리 + 웹의 쿠키 | `api-client`, 웹(`apps/web/src/auth/token-store.ts`), 모바일(`apps/mobile/src/auth/token-store.ts`) 구현됨. 확장은 저장소가 없다(아래 "확장의 로그인") |
| 공유 확장과 메인 앱의 세션 공유 | iOS: App Group(`group.app.rebomi`)의 키체인 접근 그룹에 둔 갱신 토큰을 확장이 읽는다. Android: 공유를 메인 앱이 받아 같은 보안 저장소를 쓴다 (아래 "모바일의 공유 저장") | Android 구현됨. iOS는 코드만 있고 기기에서 확인하지 않았다(#69) |
| 기기 간 동기화 | 서버가 단일 원본. 클라이언트는 서버 상태를 조회한다 **[제안]** — 오프라인 편집·충돌 해결은 요구되지 않았다 | 없음 |

로그인은 Google·Apple 소셜 로그인이고, 검증된 이메일이 같으면 같은 계정이다. 제품 규칙은 [account](features/account.md) §4에 있다. 확장은 웹 로그인을 재사용한다(account ACC-9) — 방법은 아래 "확장의 로그인"에 있다. 모바일은 Google·Apple을 웹과 똑같이 제공하고, 로그인은 시스템 브라우저 창에서 하며 웹이 제공자와의 절차를 맡는다(account §4, 2026-11-24) — 아래 "모바일의 로그인과 세션". "동기화"는 다음에 불러올 때 반영된다는 뜻이다 — 실시간 연결은 두지 않는다(account §4, 2026-11-30).

**웹의 로그인과 세션 (2026-11-13)** — `apps/web/src/auth/`.

- 로그인 여부는 브라우저에서 판단한다. 갱신 쿠키가 API의 `/auth` 경로에만 붙어 Next 서버에는 보이지 않기 때문이다. 앱이 뜰 때 `refresh()`를 한 번 불러 세션을 복구하고(다시 방문하면 자동 로그인), 서버가 거부하면 `/login`으로 보낸다. 서버에 닿지 못한 경우는 로그아웃과 구분해 오류와 다시 시도를 보인다.
- 액세스 토큰은 메모리에만 둔다. 사용 중에 갱신이 거부되면 `api-client`가 토큰을 지우고, 웹은 토큰 저장소를 구독해 로그아웃 상태로 바꾼다.
- Google은 Google Identity Services 버튼, Apple은 Sign in with Apple JS 팝업으로 신원 토큰을 받는다. 두 스크립트는 로그인 화면에서 직접 불러오고 npm 의존성은 없다. Google 버튼 방식은 사용자가 창을 닫아 취소해도 신호를 주지 않는다. Apple은 취소를 알려 주지만 화면에 알리지 않는다 — 취소는 두 제공자 모두 조용히 로그인 화면에 머문다(2026-12-16 결정). 그 밖의 실패는 이유를 보인다.
- 로그인 수단은 목록(`LoginMethod[]`)이다. 수단은 자기 버튼을 그리고 `attempt`로 로그인을 실행할 뿐이고, 진행 표시·오류 문구·화면 이동은 로그인 화면이 맡는다. 새 수단(예: 이메일)은 항목 하나로 더한다.
- 로그아웃은 마이페이지(`/app/account`)에 있다. 로그인한 사용자 정보는 그 화면이 `GET /me`로 따로 받는다(갱신 응답에는 사용자 정보가 없다).
- 아직 없는 것: nonce 검증, 탭 사이의 로그아웃 동기화.

**모바일의 로그인 중계 (2026-11-24)** — `apps/web/src/server/app-login.ts`. 모바일 앱은 제공자의 로그인 SDK를 넣지 않고 시스템 브라우저 창에서 웹을 거쳐 로그인한다(account §4).

- `GET /login/app/start?provider=google|apple&state=…&nonce=…` — 제공자의 로그인 주소로 보낸다(302). `state`와 `nonce`는 앱이 만든 난수(base64url 16~128자)다. 신원 토큰만 요청하고(`response_type`은 Google `id_token`, Apple `code id_token`) 결과를 POST로 받는다(`response_mode=form_post` — Apple은 이름·이메일을 요청하면 이것만 허용한다). 요청 범위는 Google `openid email profile`(`profile`이 있어야 신원 토큰에 이름이 든다), Apple `name email`이다. 제공자에게 보내는 `state`는 `<수단>.<앱의 state>`다.
- `POST /login/app/return` — 제공자가 보낸 `id_token`(또는 `error`)을 `rebomi://login#provider=…&id_token=…&state=…` 딥링크로 넘긴다(303). Apple이 첫 로그인에만 함께 보내는 `user`(이름)가 있으면 한 줄로 만들어 `name=…`으로 같이 넘긴다(200자까지) — 앱이 로그인 요청의 `name`에 싣는다. 돌려보낼 주소는 고정이고 요청에서 받지 않는다. 아무것도 저장하지 않고 신원 토큰을 검증하지도 않는다 — 앱이 그 토큰으로 `POST /auth/login`을 부르고 검증은 API가 한다.
- 클라이언트 ID는 웹의 것(`NEXT_PUBLIC_GOOGLE_CLIENT_ID`·`NEXT_PUBLIC_APPLE_CLIENT_ID`)을 그대로 쓴다. 신원 토큰의 대상(audience)이 웹과 같아 서버의 `GOOGLE_CLIENT_IDS`·`APPLE_CLIENT_IDS`에 더할 것이 없다. 두 제공자에 돌아올 주소로 `<웹 오리진>/login/app/return`을 등록해야 한다(Google: 웹 클라이언트의 승인된 리디렉션 URI, Apple: Service ID의 Return URL).
- 아직 없는 것: nonce 검증(서버가 신원 토큰의 `nonce`를 확인하지 않는다 — 로그인 계약에 필드가 필요하다). 그때까지 딥링크를 가로챈 다른 앱을 막는 것은 `state` 비교뿐이다.

**확장의 로그인 (2026-11-17)** — `apps/extension/src/auth/`.

- 확장은 로그인하지 않는다. 같은 브라우저에서 웹이 받은 갱신 쿠키(`rebomi_refresh`)를 그대로 쓴다(account ACC-9). `api-client`를 웹과 같은 쿠키 방식으로 만들고, 팝업이 열릴 때 `refresh()`를 한 번 불러 액세스 토큰을 받는다.
- 확장이 가진 것은 액세스 토큰뿐이고 메모리에만 둔다. 갱신 토큰을 받지도 `chrome.storage`에 쓰지도 않는다. 팝업이 닫히면 토큰도 사라진다.
- 쿠키가 실리는 조건은 둘이다. 매니페스트의 `host_permissions`에 API 오리진이 있어야 Chrome이 확장 페이지의 요청에 `SameSite=Lax` 쿠키를 붙이고, 확장의 오리진(`chrome-extension://<id>`)이 `CORS_ORIGINS`에 있어야 서버가 쿠키로 온 갱신 요청을 받는다(아니면 403).
- 로그인돼 있지 않으면(갱신이 401·403) 팝업이 알리고, 버튼이 `VITE_WEB_BASE_URL`의 `/login`을 새 탭으로 연다. 서버에 닿지 못한 경우는 웹처럼 로그아웃과 구분한다.
- 웹에서 로그아웃하면 쿠키가 지워지고 갱신 토큰이 폐기되므로 확장도 다음에 열 때 로그인이 필요한 상태다. 확장에는 로그아웃이 없다.
- 저장도 팝업 안에서 끝나므로 팝업 밖(background)에서 토큰을 나눠 쓰지 않는다.
- 아직 없는 것: 확장 ID 고정(매니페스트 `key`) — 지금은 unpacked 경로에서 생긴 ID를 `CORS_ORIGINS`에 직접 넣는다.

**모바일의 로그인과 세션 (2026-11-24)** — `apps/mobile/src/auth/`.

- 앱에는 제공자의 로그인 SDK도 클라이언트 ID도 없다. 로그인 화면의 버튼이 시스템 브라우저 창(Android Custom Tab, iOS ASWebAuthenticationSession — 앱 안에 심는 웹뷰가 아니다)으로 웹의 `<EXPO_PUBLIC_WEB_BASE_URL>/login/app/start`를 열고, 웹이 제공자의 로그인을 거쳐 `rebomi://login#provider=…&id_token=…&state=…`로 돌려준다. 앱은 자기가 만든 `state`와 같을 때만 그 신원 토큰으로 `api-client`의 `login()`을 부른다(`session: 'body'`).
- 갱신 토큰은 기기의 보안 저장소(`expo-secure-store`, 키 `rebomi.refresh-token`)에만 둔다. iOS에서는 그 키체인 항목을 App Group의 접근 그룹에 둔다 — 공유 확장이 읽기 위해서다(아래 "모바일의 공유 저장 — iOS"). 액세스 토큰은 메모리에만 두고, 앱을 다시 열면 `refresh()`로 새로 받는다.
- 세션 상태는 웹과 같은 넷이다(`checking`·`signed-in`·`signed-out`·`unreachable`). 상태를 쥔 것은 React를 모르는 `session-store.ts`이고 화면은 그것을 구독한다. 갱신이 거부되면(401·403, 저장된 갱신 토큰 없음) 로그인 화면으로, 서버에 닿지 못하면 로그아웃시키지 않고 오류와 다시 시도를 보인다. 사용 중에 갱신이 거부되면 `api-client`가 토큰을 지우고, 세션이 토큰 저장소를 구독해 로그아웃 상태로 바꾼다.
- 화면 전환은 expo-router의 `Stack.Protected`가 한다 — `signed-in`일 때만 `(app)`의 화면이 있고, 그 밖의 상태는 모두 `login`이 그린다.
- 로그인 수단은 목록(`LoginMethod[]`)이다. 지금은 둘 다 브라우저 창 방식이고, 다른 방식(이메일, 기기의 네이티브 로그인)은 항목으로 더한다.
- 브라우저의 웹 로그인과 앱의 로그인은 서로 다른 세션이다(갱신 토큰이 따로다).
- 아직 없는 것: nonce 검증(위 "모바일의 로그인 중계"), 로그인 도중 앱 프로세스가 죽었을 때의 이어 받기(다시 눌러야 한다), iOS에서의 확인(공유 확장과의 세션 공유 포함).

**모바일의 앱 뼈대와 홈 (2026-12-03, Issue #44)** — `apps/mobile/src/shell/`, `apps/mobile/src/library/`.

- 아래 탭은 expo-router의 `Tabs`(`expo-router/js-tabs`)에 직접 그린 탭 바(`shell/tab-bar.tsx`)를 끼운 것이다. **화면이 있는 탭만 보인다** — 홈·검색·보관함이다(보관함은 #84에서 생겼다). 탭을 더할 때는 `app/(app)/`에 화면을 두고 `tab-bar.tsx`의 `TABS`에 항목을 더한다.
- 홈은 머리(워드마크, 설정 버튼)와 최근 저장 목록이다. 재노출 영역은 아직 없다. 설정 버튼은 로그아웃만 있는 임시 시트를 연다 — 마이페이지 화면이 생기면 그리로 바꾼다.
- 목록의 상태는 React를 모르는 `library/recent-store.ts`가 쥐고 화면은 구독한다(세션과 같은 방식). `GET /contents`를 커서로 이어 받고(끝에 닿으면 다음 쪽), 늦게 온 응답은 세대 번호로 버린다. 상태는 처음 불러오는 중·실패(다시 시도)·비어 있음(첫 사용 안내)·목록이고, 목록이 있는 채로 새로 받기나 다음 쪽이 실패하면 목록은 그대로 두고 오류만 보인다.
- 다른 클라이언트에서 저장한 것은 세 경로로 들어온다: 아래로 당겨 새로 받기, 앱이 다시 앞으로 왔을 때 조용히 새로 받기, 메타데이터가 `pending`인 항목을 3초마다 다시 읽기(앱이 앞에 있을 때만). 실시간 전달(푸시·소켓)은 없다.
- 행을 누르면 원문 주소를 기기의 기본 브라우저·앱으로 연다(`Linking.openURL`). 앱 안 자세히 보기는 없다.
- 문구와 저장 시각 표기는 클라이언트마다 따로 둔다(모바일 `src/strings.ts`, `library/labels.ts`의 `formatSaved`). 표현은 웹과 맞추되 코드를 공유하지 않는다 — Hermes에 `Intl.RelativeTimeFormat`이 없어 모바일은 직접 계산한다. 추출 수준·요약 상태는 서버가 준 축을 그대로 문구로 옮길 뿐 새 상태를 만들지 않는다(§4).
- 글꼴은 기기의 기본 글꼴이다(디자인의 Pretendard는 앱에 싣지 않았다).

**모바일의 검색 (2026-12-03, Issue #79)** — `apps/mobile/src/search/`.

- 검색 탭의 입력창에서 키보드의 검색을 눌렀을 때 `POST /search`를 부른다. 글자마다 찾지 않는다 — 서버가 검색 실행을 지표로 남기기 때문이다(§6). 검색어 길이는 입력창이 계약의 상한으로 막고, 단어 수 초과는 서버의 `VALIDATION_FAILED`를 "검색어가 너무 길어요"로 보인다.
- 상태는 React를 모르는 `search/search-store.ts`가 쥔다(웹의 `SearchProvider`와 같은 규칙): 입력 전·찾는 중·결과 없음·실패(다시 시도)·결과. 다음 쪽은 끝에 닿으면 같은 검색어와 커서로 이어 받고, 검색어가 바뀌면 늦게 온 응답은 버린다.
- 결과 하나에는 출처·저장 시각·추출 수준, 제목, 요약 자리, 매칭 근거 하나가 보인다. 근거를 고르는 순서와 강조 규칙(`search/evidence.ts`)은 웹과 같고 코드는 따로다. 의미 검색이 생겨도 서버가 주는 근거를 그대로 그린다.
- 결과에서 원문을 열면 `search_result_opened`(콘텐츠, 순위)를 기록하고 기기의 브라우저로 연다. 삭제는 기기의 확인 창을 거쳐 휴지통으로 보내고, 화면 아래 알림의 "되돌리기"로 6초 안에 복구할 수 있다.
- 탭끼리 이어지는 상태는 `shell/app-stores.tsx`가 만든다 — 검색에서 지운 것은 홈의 최근 저장에서도 바로 빠지고, 되돌리면 홈이 목록을 다시 받는다. 이 상태는 로그인해 있는 동안만 산다.

**모바일의 재노출 (2026-12-03, Issue #95)** — `apps/mobile/src/resurfacing/`.

- 홈의 "오늘의 재발견"이 `GET /resurfacing/feed`의 카드를 한 장씩 쌓아 보인다(디자인 RebomiMobile의 "카드 넘기기"). 받는 중·받지 못함(다시 시도)·회차 없음·카드·마침을 서로 다르게 보인다. 피드는 홈이 뜰 때와 당겨서 새로 고칠 때 받는다 — 앱이 앞으로 돌아올 때는 받지 않아 보던 자리가 바뀌지 않는다.
- 상태는 React를 모르는 `resurfacing/resurfacing-store.ts`가 쥔다: 남은 카드, 지금 자리, 이번에 한 일의 수, 알림. 카드를 처리하면 화면에서 먼저 빼고 `POST /resurfacing/cards/:id/:action`을 부르며, 실패하면 제자리에 되돌려 놓고 알린다.
- 손짓은 웹과 같다: 오른쪽으로 밀면 나중에 다시 보기(`snooze`), 왼쪽으로 밀면 삭제(`trash`, 기기의 확인 창을 거친다). 넘기기와 이전은 버튼으로만 하고 서버에 알리지 않는다. 재노출 중단(`stop`)은 ⋯ 메뉴에 있다. 원문 보기는 `open`을 기록하고 기기의 브라우저로 열며, 자세히 보기 시트는 `view`를 기록한다. 밀기는 React Native의 `PanResponder`·`Animated`로 만들었다 — 네이티브 의존성을 늘리지 않았다.
- 처리한 카드("나중에"·"재노출 중단"·삭제)는 화면 아래 알림의 "되돌리기"로 알림이 떠 있는 6초 안에 되돌릴 수 있다(Issue #208, 웹의 #207과 같은 규칙 — §6 "카드 처리 되돌리기"). 스토어의 `undo()`가 떠 있는 알림의 카드를 `DELETE /resurfacing/cards/:contentId/action`으로 되돌리고, 돌려받은 카드를 피드로 받은 회차의 순서에서 제자리에 넣어 그 카드를 맨 위에 보이며(마친 화면이 떠 있었으면 카드로 돌아온다), 마친 화면의 개수를 그만큼 줄인다. 삭제는 `POST /contents/:id/restore`가 성공한 다음에 부른다 — 복구는 됐는데 카드를 되돌리지 못하면 콘텐츠는 복구된 채로 두고 알린다. 되돌리지 못하면 카드는 처리된 채로 두고, `RESURFACING_ROUND_PASSED`는 그 이유를, 그 밖의 실패는 되돌리지 못했다고 알린다. 실패 알림에는 "되돌리기"가 다시 붙지 않는다.
- 삭제한 카드는 홈의 최근 저장에서도 바로 빠지고, 되돌리면 홈이 최근 저장을 다시 받는다. 검색에서 지운 콘텐츠의 카드도 바로 빠진다(`shell/app-stores.tsx`).
- 끝까지 보면 이번에 한 일(열어 봄·나중에·중단·삭제)의 수를 돌려주고, 넘긴 카드가 남아 있으면 처음부터 다시 볼 수 있다.
- 머리의 버튼으로 하나씩 넘기는 보기와 목록 보기를 오간다(Issue #210, resurfacing RES-10 — 웹의 #209와 같은 규칙, §6 "웹의 목록 보기"). 새 API는 없다. 보기(`deck`/`list`)는 `resurfacing/view-store.ts`가 쥐고 기기의 `expo-secure-store`(`rebomi.resurfacing-view`)에만 남긴다 — 읽기 전에는 뼈대를 둔다. 무엇을 보일지(뼈대·카드·목록·마친 화면, 버튼의 유무)는 React를 모르는 `resurfacing/section-view.ts`의 `sectionViewOf`가 정하고, 홈의 구성(`library/home-view.ts`)도 그것을 본다 — 목록으로 보는 동안에는 목록 아래에 최근 저장이 온다. 목록(`resurfacing/list.tsx`)은 스토어의 `cards`(처리하지 않은 카드, 넘긴 것 포함)를 모두 줄로 보이고 줄의 동작은 카드와 같은 스토어 함수를 부른다. 보던 카드보다 앞의 카드를 처리하면(또는 다른 화면에서 지워 빠지면) 스토어가 `index`를 하나 당기고, 실패해 카드가 돌아오면 다시 민다.

**모바일의 마이페이지 (2026-12-04, Issue #56)** — `apps/mobile/src/account/`, `apps/mobile/app/account.tsx`.

- 마이페이지는 탭이 아니라 탭 위에 쌓이는 화면이다(루트 Stack의 `account`, 로그인했을 때만 있다). 홈 머리의 버튼이 연다 — 그 자리에 있던 설정 시트(`shell/settings-sheet.tsx`)는 없앴고 로그아웃은 마이페이지로 옮겼다. 로그아웃하면 세션이 `signed-out`이 되어 화면이 로그인으로 바뀐다.
- 상태는 `account/account-store.ts`의 상태 기계다: `GET /me`로 받기(받는 중·받지 못함·받음), 이름 고치기(쓰던 이름, 저장 중, 서버가 돌려준 실패). 화면을 열 때마다 새로 만들어 서버에서 다시 받는다 — 다른 클라이언트에서 고친 이름이 이때 들어온다. 앱 전체가 함께 쓰는 계정 상태는 두지 않았다.
- 이름의 규칙(앞뒤 공백을 떼고 1~`ACCOUNT_NAME_MAX_LENGTH`자)은 보내기 전에 확인해 어긋나면 서버에 보내지 않는다. 서버가 `VALIDATION_FAILED`로 거부하면 `details[0].code`로 이유를 가르고, 서버에 닿지 못한 것과 그 밖의 실패를 구분해 알린다. 실패해도 쓰던 이름은 지우지 않는다.
- 이름이 없으면 이메일의 `@` 앞부분을 이름 자리에 보인다(`displayName`) — 웹과 같은 규칙이고 코드는 공유하지 않는다.
- 아직 없는 것: 내보내기(웹에만 있다 — #65), 푸시 설정(재노출 설정의 알림 스위치), 실제 기기·에뮬레이터에서의 확인. (문의 폼은 #58에서, 구독 카드와 요금제 화면은 #99에서 생겼다 — 아래.)
- **계정 삭제 (2026-12-04, Issue #66):** 로그아웃 아래의 붉은 글자 버튼 "계정 삭제"가 확인 창을 연다(계정 정보를 받은 뒤에만 있다 — 확인할 이메일이 있어야 한다). 확인 창은 화면 가운데의 `Modal`이고 디자인의 문구에 계정 이메일 입력을 더했다: 입력이 계정의 이메일과 같아야(앞뒤 공백·대소문자 무시) "삭제하기"가 켜진다. 상태는 `account-store`의 `removal`(`beginDelete`·`setDeleteDraft`·`cancelDelete`·`confirmDelete`)에 있고 React Native 없이 테스트한다. 지우는 동안에는 닫히지 않는다. 성공하면 `api-client`가 기기의 토큰을 지워 세션이 `signed-out`이 되고 화면이 로그인으로 바뀐다 — 로그아웃 요청은 따로 보내지 않는다. 실패하면 창과 입력을 그대로 두고 이유를 알린다(이메일 불일치, 연결 실패, 그 밖). 에뮬레이터·실제 기기에서는 확인하지 못했다.

**모바일의 문의 폼 (2026-12-04, Issue #58)** — `apps/mobile/src/account/contact-store.ts`·`contact-screen.tsx`, `apps/mobile/app/contact.tsx`.

- 문의 폼은 마이페이지 위에 쌓이는 화면이다(루트 Stack의 `contact`, 로그인했을 때만 있다). 마이페이지의 "고객센터" 묶음에 있는 "문의하기" 줄이 연다 — 이 줄은 계정 정보를 받지 못했을 때도 있다.
- 상태는 `account/contact-store.ts`의 상태 기계다: 쓰고 있는 글, 보내는 중, 서버가 돌려준 실패, 보냈다는 확인. 화면을 열 때마다 새로 만든다 — 다시 연 폼은 빈 입력란이고, 쓰던 글을 기기에 남기지 않는다.
- `POST /inquiries`(`api-client`의 `sendInquiry`)로 보낸다. 내용의 규칙(앞뒤 공백을 떼고 1~`INQUIRY_MESSAGE_MAX_LENGTH`자)은 보내기 전에 확인해 어긋나면 서버에 보내지 않는다. 보내는 중에는 다시 보내지 않고 글도 바뀌지 않는다.
- 함께 보내는 것: 클라이언트 종류는 `Platform.OS`가 `ios`면 `ios`, 아니면 `android`. 앱 버전은 `expo-constants`의 `expoConfig.version`(`app.json`의 `version`)이고, 읽지 못하면 버전 없이 보낸다.
- 실패는 넷으로 가른다: 서버에 닿지 못함(`NETWORK`), 너무 자주 보냄(`RATE_LIMITED`), 서버가 내용을 거부함(`VALIDATION_FAILED`의 `details[0].code`), 그 밖. 어느 경우에도 쓴 글은 지우지 않는다.
- 키보드가 올라오면 `KeyboardAvoidingView`(`padding`)가 그만큼 아래를 비워 보내기 버튼이 키보드 위에 남는다. 앱에서 키보드를 피하는 화면은 여기가 처음이다.
- 아직 없는 것: 에뮬레이터·실제 기기에서의 확인(키보드가 올라왔을 때의 모양 포함), iOS에서의 확인.

**모바일의 요금제와 앱 내 결제 (2026-12-07, Issue #99)** — `apps/mobile/src/billing/`, `apps/mobile/app/plan.tsx`.

- 요금제 화면은 마이페이지 위에 쌓이는 화면이다(루트 Stack의 `plan`, 로그인했을 때만 있다 — 디자인 RebomiPlan의 앱 화면). 마이페이지의 "구독" 카드(요금제 이름, 설명 줄, 유료면 이번 달 AI 처리 수, 버튼 — 읽기 전용 "구독하기", 체험 "플랜 보기", 유료 "구독 관리")와 읽기 전용 안내의 "구독하기"(홈의 안내 카드, 공유 메뉴 저장이 거부됐을 때 — #223, §7 "모바일의 읽기 전용 안내")가 연다. 카드는 `GET /me/plan`을 마이페이지가 앞에 올 때마다 다시 받는다(`plan-view.ts`의 `createPlanSummaryStore`) — 요금제 화면에서 결제하고 돌아오면 바뀐 요금제가 보인다. 받지 못하면 계정 정보(`GET /me`)의 요금제 이름만 보인다.
- **보이는 것은 서버가 준 것이다.** 요금제(체험·유료·읽기 전용), 체험의 남은 날, 유료면 이번 달 AI 처리 수와 한도, 구독 정보(다음 갱신일이나 끝나는 날, 해지 예약, 결제 문제, 결제한 곳)를 `GET /me/plan`에서 받아 문구로 옮긴다(`plan-view.ts`). 체험에는 한도가 없어 사용량을 보이지 않는다 — 요금제 화면에도 구독 카드에도(#223). 비교표는 체험·유료 두 열이고 다른 것은 AI 한도뿐이다("한도 없음" / "월 1,000개"). 유료의 월 한도는 유료면 서버가 준 수이고, 아니면 계약에 없어 앱에 적어 둔 수(`plan-view.ts`의 `PAID_AI_MONTHLY_LIMIT` = 1,000 — `@rebomi/core`의 `AI_LIMITS.paid`, 웹의 같은 상수와 같아야 한다)다.
- **결제는 RevenueCat SDK(`react-native-purchases`)가 한다.** SDK는 인터페이스(`PurchasesAdapter`) 뒤에 있고 기기에서는 `purchases.ts`, 테스트에서는 가짜다 — 푸시(`src/push/`)와 같은 방식이다. SDK 키와 권한 식별자는 `GET /billing/config`의 `revenueCat`에서 온다(앱에 박아 두지 않는다). 가격은 서버의 `monthlyPriceLabel`이 아니라 **스토어가 준 현지 가격 문자열**(지금 내놓은 offering의 월 구독 패키지)이다. 상품을 읽지 못하거나 기간이 한 달이 아니면 가격을 보이지 않고 다시 시도하게 한다.
- **SDK의 사용자는 우리 계정 ID다 (`purchases-session.ts`).** 세션이 `signed-in`이 되면 `GET /me`의 `id`로 SDK를 켜고(`configure`의 `appUserID`), 세션이 `signed-out`이 되면 — 로그아웃, 계정 삭제, 갱신 거부 모두 — `logOut`한다. 다른 계정으로 로그인하면 `logIn`으로 바꾼다. 구매·복원 직전에도 SDK의 사용자가 지금 계정인지 다시 본다: 다른 ID로 결제하면 서버가 그 구매를 이 계정의 것으로 읽지 못한다(§7 "구독 상태").
- **결제 뒤의 반영 (`plan-store.ts`).** 구매나 복원이 끝나면 `POST /billing/sync`를 부르고, 서버가 유료라고 답해야 화면이 유료가 된다 — SDK가 결제됐다고 해도 화면이 스스로 바꾸지 않는다. 아직 유료가 아니면 2초 간격으로 5번까지 다시 묻고(서버가 답하지 못한 것도 한 번으로 센다), 끝내 아니면 "결제는 됐고 반영 중"으로 두고 "다시 확인" 버튼을 보인다. 그동안에는 다시 결제하지 못한다. SDK가 이미 결제한 계정이라고 하는데 서버가 유료가 아닌 채로 화면을 열면 한 번 동기화해 본다.
- 사용자가 결제 창을 닫으면 아무 일도 없다. 실패하면 요금제는 그대로이고 알린다. 스토어가 승인을 미룬 결제(보호자 승인 등)는 기다린다고 알리고 동기화하지 않는다. 스토어 계정이 이미 가진 구독이면 복원으로 이어 간다. "구매 복원"은 사용자가 눌렀을 때만 한다(스토어의 로그인 창이 뜰 수 있다).
- **쓸 수 없는 환경에서는 준비 중이다.** 서버의 결제가 꺼져 있거나(`enabled: false`), 그 플랫폼의 SDK 키가 null이거나, 네이티브 모듈이 없으면(Expo Go, 웹, 모듈을 넣기 전의 빌드) SDK를 부르지 않고 구독 버튼 자리에 준비 중이라고 안내한다. SDK는 네이티브 모듈이 없는 곳에서 스스로 흉내 모드로 가짜 구매를 성공시키는데, 그 구매는 서버가 읽을 수 없어 쓰지 않는다 — `NativeModules.RNPurchases`가 있을 때만 SDK를 부른다.
- **구독 관리는 결제한 곳에서 한다.** 이 기기의 스토어에서 결제한 구독이면 "구독 관리"가 서버가 준 `managementUrl`(https일 때만)이나 스토어의 구독 관리 주소(`https://apps.apple.com/account/subscriptions`, `https://play.google.com/store/account/subscriptions`)를 연다. 웹(Paddle)이나 다른 스토어에서 결제한 구독은 앱에서 관리할 수 없어 어디서 하는지 글로만 알린다 — 링크를 두지 않는다. **앱 안에는 웹 결제로 보내는 문구나 링크가 없다**(App Store 심사 지침 3.1.1·3.1.3, Google Play 결제 정책).
- 구독 카드에는 스토어가 요구하는 것이 있다: 가격과 기간("월 ₩…"), 자동 갱신과 해지 방법, 구매 복원, 이용약관·개인정보 처리방침 링크(`src/legal-links.ts` — 웹의 문서를 기기의 브라우저로 연다).
- SDK는 `react-native-purchases` **11**이다. 12는 iOS에서 Swift Package Manager만 지원하고, Expo의 SPM 지원은 미리보기이며 `expo-router`가 아직 SPM을 지원하지 않는다 — RevenueCat 문서가 그런 앱에는 11을 쓰라고 한다. 11은 CocoaPods로 설치되고 React Native 0.80 이상을 요구한다(이 앱은 0.88). `expo-router`가 SPM을 지원하면 12로 올린다.
- 설정 플러그인은 더하지 않았다. `react-native-purchases`는 네이티브 모듈이라 **개발 빌드를 다시 만들어야** 한다(`expo prebuild` → 빌드). 계정과 빌드에서 할 일은 [결제 설정 문서 §9](workflow/billing-setup.md#9-모바일-앱--개발-빌드와-샌드박스-확인)에 있다.
- 아직 없는 것: **기기·에뮬레이터에서의 확인 전부**(네이티브 빌드, 실제·샌드박스 구매, 복원, 스토어의 구독 관리 화면 열기). 로직은 가짜 SDK와 가짜 서버로만 테스트했다. Android 메인 액티비티의 `launchMode`(지금 Expo 기본값 `singleTask`)를 RevenueCat 문서는 `standard`나 `singleTop`으로 두라고 한다 — 결제 중 다른 앱에서 확인하고 돌아오면 구매가 취소될 수 있다. 로그인 딥링크와 공유 수신이 같은 액티비티로 들어오고 Expo의 딥링크 scheme 설정이 `singleTask` 액티비티에만 붙어(`@expo/config-plugins`의 `Scheme`), 기기에서 확인하기 전에는 바꾸지 않았다. 스토어 상품의 첫 구매 할인·무료 체험(introductory offer)을 화면이 알리지 않는다 — 스토어 상품에 그런 혜택을 걸지 않는다. 계정을 지울 때 남은 구독의 안내도 없다(§8).

**모바일의 보관함 (2026-12-04, Issue #84)** — `apps/mobile/src/library/library-store.ts`·`library-screen.tsx`·`content-list.ts`, `apps/mobile/app/(app)/library.tsx`.

- 보관함은 세 번째 탭이다(디자인 RebomiLibrary의 앱 화면). 휴지통은 따로 된 화면이 아니라 이 화면의 보기다("전체 / 휴지통" 칩). 정렬·폴더 필터·메모 편집·여러 개 고르기·정리 보기는 앱에 없다(library §3).
- 커서로 이어 받는 목록은 `library/content-list.ts` 하나다 — 홈의 최근 저장(`recent-store.ts`)과 보관함·휴지통이 같은 것을 쓰고, 휴지통은 `GET /contents?archiveState=trashed`다. 처음 불러오는 중·실패(다시 시도)·비어 있음·목록, 당겨서 새로 받기, 끝에 닿으면 다음 쪽, 처리 중인 항목 3초마다 다시 읽기는 홈과 같다.
- `library/library-store.ts`가 두 목록과 보기, 알림, 확인을 기다리는 동작을 쥔다. 탭이 보일 때마다(`useFocusEffect` → `focus()`), 보기를 바꿀 때마다, 앱이 앞으로 돌아올 때마다 지금 보기를 조용히 새로 받는다 — 앱의 공유 저장이나 다른 클라이언트에서 저장·삭제한 것이 이때 들어온다. 이때 목록은 첫 쪽으로 돌아간다(이어 받은 쪽은 버린다).
- 줄의 ⋯가 시트(`ui/sheet.tsx`)를 연다. 보관함: "원문 열기"(기기의 브라우저, 원문이 사라진 콘텐츠에는 없다)와 "삭제". 휴지통: "복구"와 "완전히 지우기". 삭제는 기기의 확인 창을 거쳐 `POST /contents/:id/trash`를 부르고, 화면 아래 알림의 "되돌리기"로 6초 안에 제자리에 되돌릴 수 있다. 복구는 확인 없이 `POST /contents/:id/restore`다.
- 되돌릴 수 없는 둘(완전히 지우기 `DELETE /contents/:id`, 휴지통 비우기 `DELETE /contents/trash`)은 스토어에서 두 단계다: `askPurge`·`askEmptyTrash`가 확인을 기다리는 상태를 만들고, 기기의 확인 창에서 확인했을 때 부르는 `confirm()`만 서버에 보낸다. 묻지 않고 지우는 함수는 없다. 휴지통 비우기의 확인은 휴지통을 다 받았을 때만 개수를 적는다 — 서버가 전체 개수를 주지 않는다. 완전히 지우려는 것이 이미 없으면(`NOT_FOUND`) 실패로 보지 않고 목록에서 뺀다.
- 탭끼리의 이어짐은 `shell/app-stores.tsx`가 한다: 보관함에서 지운 것은 홈의 최근 저장과 재노출 카드에서 바로 빠지고, 검색·재노출에서 지운 것은 보관함에서 빠지며, 되돌리거나 복구하면 홈이 목록을 다시 받는다.
- 아직 없는 것: 에뮬레이터·실제 기기에서의 확인, iOS에서의 확인.

**모바일의 공유 저장 — Android (2026-12-04, Issue #68)** — `apps/mobile/src/share/`, `apps/mobile/modules/share-intent/`, `apps/mobile/plugins/with-share-intent.js`.

- 다른 앱이 글(`text/plain`)을 공유하면 Rebomi의 메인 액티비티가 받는다. 인텐트 필터는 설정 플러그인이 `expo prebuild` 때 매니페스트에 넣고, 인텐트를 읽는 것과 끝난 뒤 앱을 뒤로 보내는 것은 로컬 Expo 모듈(Kotlin, `RebomiShareIntent`)이 한다. 외부 공유 라이브러리는 쓰지 않는다. **네이티브 코드가 있어 이 모듈을 고치면 개발 빌드를 다시 만들어야 한다.**
- 공유 전용 액티비티를 따로 두지 않았다 — 메인 앱과 같은 프로세스·같은 보안 저장소라 로그인 세션이 그대로 쓰인다(capture CAP-11의 "Android 공유 저장소"). 저장 요청도 다른 화면과 같이 `packages/api-client`로 간다.
- 공유된 글의 해석은 `share/parse-shared.ts`가 한다: 처음 나오는 http(s) 주소가 저장할 주소, 나머지 글이 `sharedText`, 공유의 제목이 `title`이다. 주소가 없으면 저장하지 않는다. 출처는 `mobile`이다.
- 화면은 앱의 어느 화면 위에든 뜨는 아래쪽 시트 하나다(`share/share-overlay.tsx`, 상태는 `share/share-store.ts`). 저장 중 → 저장함 / 이미 저장함 / 휴지통에서 되살림을 보이고 1.6초 뒤 앱을 뒤로 보내 공유를 시작한 앱으로 돌아간다. 서버에 닿지 못함·실패·링크 없음·로그인 필요는 사용자가 닫을 때까지 남고, 성공으로 보이지 않는다. 로그아웃 상태에서는 저장하지 않고 공유를 버린다.
- 이 모듈이 없는 빌드(iOS)에서는 공유가 들어오지 않을 뿐 앱은 그대로 돈다. iOS는 아래의 공유 확장이 받는다.

**모바일의 공유 저장 — iOS (2026-12-14, Issue #69)** — `apps/mobile/targets/share/`(Swift), `apps/mobile/src/share/ios/`, `apps/mobile/src/auth/secure-storage.ts`. **이 기기(Windows)에서는 iOS를 빌드할 수 없어 Swift를 컴파일하지도, 시뮬레이터·기기에서 돌려 보지도 않았다.** 아래는 코드가 하려는 일이고, 확인한 것은 TypeScript 쪽 테스트와 Expo 설정이 풀리는 것뿐이다.

- **구조:** 공유 확장은 메인 앱과 다른 프로세스이고 메모리 한도가 120MB라 React Native를 싣지 않는다 — UIKit으로 쓴 Swift 타깃이다. 타깃은 저장소에 Xcode 프로젝트로 두지 않고 설정 플러그인 `@bacons/apple-targets`가 `expo prebuild` 때 `targets/share/`에서 만든다: `expo-target.config.js`(타입 `share`, 타깃 이름 `RebomiShare`, 번들 ID `app.rebomi.share`, iOS 16.0 이상, App Group 권한), 손으로 쓴 `Info.plist`, Swift 파일들, `assets/RebomiSharePage.js`. 스토리보드 없이 `NSExtensionPrincipalClass`가 `ShareViewController`를 가리킨다. 공유 메뉴에 뜨는 조건은 웹 주소 하나·Safari의 웹 페이지 하나·글이다(`TRUEPREDICATE`를 쓰지 않는다).
- **받는 것:** Safari에서는 `NSExtensionJavaScriptPreprocessingFile`로 지정한 `RebomiSharePage.js`가 페이지 안에서 돌아 주소·제목·설명·대표 이미지·본문(`document.body.innerText`)을 넘긴다 — 고르는 순서와 정리 방법은 Chrome 확장(`apps/extension/src/capture/extract.ts`)과 같되 Readability는 쓰지 않는다. 다른 앱에서는 주소 첨부와 글을 받고, 글에서 주소를 찾는 방법은 Android(`share/parse-shared.ts`)를 Swift로 옮긴 것이다(`ShareInput.swift`의 `ShareParser`): 처음 나오는 http(s) 주소가 저장할 주소, 나머지 글이 `sharedText`다. 본문이 있으면 공유 텍스트는 보내지 않는다. 값은 `CONTENT_SAVE_LIMITS`에 맞춰 잘라 보내고 대표 이미지는 절대 http(s) 주소만 보낸다. 주소가 없으면 저장하지 않는다. 출처는 `mobile`이다.
- **세션 공유 (capture CAP-11):** 메인 앱은 iOS에서 갱신 토큰을 `expo-secure-store`의 `accessGroup: 'group.app.rebomi'`로 쓴다 — 키체인 항목이 App Group의 접근 그룹에 들어가 같은 그룹 권한을 가진 확장이 읽는다. 확장(`ShareSaver.swift`의 `ShareSession`)은 `expo-secure-store`가 만드는 항목의 모양(일반 비밀번호, 서비스 `app:no-auth`, 계정·generic이 키의 UTF-8)을 그대로 찾아 **읽기만 한다** — 쓰거나 지우지 않는다. 접근 그룹이 생기기 전의 빌드가 쓴 항목은 메인 앱이 처음 읽을 때 한 번 그룹으로 옮긴다(그룹에 써지는 것을 확인한 뒤 예전 것을 지운다). 로그아웃은 두 자리를 모두 지운다. App Group 권한이 없는 빌드에서는 그룹에 쓰지 못하고 예전 자리를 쓴다 — 앱은 돌고 확장만 세션을 못 본다. Android는 접근 그룹이 없다.
- **설정 전달:** 확장은 앱의 환경변수와 화면 언어를 모른다. 메인 앱이 뜰 때와 기기 언어가 바뀔 때 App Group의 `UserDefaults`(묶음 `group.app.rebomi`)에 `apiBaseUrl`과 `locale`(`ko`·`en`)을 적는다(`share/ios/use-extension-config.ts` — `@bacons/apple-targets`가 싣는 네이티브 모듈 `ExtensionStorage`를 `requireOptionalNativeModule`로 찾는다. Android와 모듈이 없는 빌드에서는 아무것도 하지 않는다). 그래서 **앱을 설치하고 한 번은 열어야** 확장이 저장할 수 있다 — API 주소나 갱신 토큰이 없으면 확장은 로그인이 필요하다고 알린다.
- **푸시 권한 (resurfacing §5 알림):** 확장은 권한 창을 띄우지 못한다. 저장에 성공하면 App Group의 `UserDefaults`에 `savedByExtension`을 남기고, 메인 앱은 열릴 때와 앞으로 돌아올 때 로그인해 있으면 그것을 읽고 지운 뒤 권한 설명을 보인다(`src/share/ios/extension-saved.ts` → `pushStore.saved`). 한 기기에서 한 번만 묻는 것은 Android와 같은 저장소가 가린다.
- **저장:** 확장은 `packages/api-client`를 쓸 수 없어 `URLSession`(ephemeral, 요청마다 15초)으로 두 요청을 직접 보낸다: `POST /auth/refresh`(갱신 토큰 → 액세스 토큰. 갱신 토큰은 회전하지 않아 메인 앱의 세션은 그대로다), `POST /contents`. 요청·응답의 모양은 `packages/api-contract`를 따른다 — 계약이 바뀌면 Swift도 손으로 고쳐야 한다. 이름·경로·상한·문구가 TypeScript 쪽과 같은지는 Swift 파일을 글로 읽는 테스트(`share/ios/swift-literals.test.ts`)가 본다.
- **화면:** Android의 공유 저장 화면과 같은 아래쪽 시트이고 같은 말을 쓴다(`ShareStrings.swift` — `src/strings.ts`의 `share`를 옮겨 적은 것). 저장 중 → 저장함 / 이미 저장함 / 휴지통에서 되살림을 보이고 1.5초 뒤 공유창을 닫는다. 추출 수준을 함께 알린다(CAP-7): 본문을 보냈고 `full`이면 "본문을 함께 저장했어요.", 새로 저장했고 `partial`이면 "공유된 글을 함께 저장했어요.". 저장 전에는 아무것도 묻거나 알리지 않는다. 링크 없음·로그인 필요(갱신이 401·403으로 거부됐거나 토큰·API 주소가 없음)·서버에 닿지 못함·저장할 수 없는 링크(`VALIDATION_FAILED`)·읽기 전용(403 `PAID_PLAN_REQUIRED`)·그 밖의 실패는 사용자가 닫을 때까지 남고 성공으로 보이지 않는다. 서버에 닿지 못함과 그 밖의 실패에는 "다시 시도하기"가 있다. **공유 확장은 메인 앱을 열 수 없어 "로그인하러 가기"와 "구독하기"가 없다** — "닫기"뿐이다. 밝은/어두운 화면, 기기의 글자 크기, VoiceOver(상태가 바뀌면 알림)를 따른다.
- **빌드하려면 사용자가 정해야 하는 것:** (1) `app.json`의 `ios.appleTeamId` — 타깃 서명에 필요하다. 넣었다(2026-12-14). (2) Apple 개발자 계정에 App Group `group.app.rebomi`를 만들고 두 App ID(`com.projectn.rebomi`, `com.projectn.rebomi.share`)에 App Groups 기능으로 붙인다. 프로비저닝 프로파일도 둘 다 그 그룹을 포함해야 한다. (3) macOS에서 `expo prebuild` 뒤 빌드. 네이티브 코드가 바뀌었으므로 개발 빌드를 다시 만들어야 한다.
- **확인하지 못한 것 (전부 기기에서 봐야 한다):** Swift가 컴파일되는지, `@bacons/apple-targets`(Expo 52 이상을 받지만 내부 `@expo/prebuild-config`는 55다)가 Expo SDK 58에서 타깃을 제대로 만드는지와 `assets/`의 `.js`가 리소스로 실리는지, App Group ID가 키체인 접근 그룹으로 통하는지와 예전 항목의 이전, Safari가 스크립트 결과를 넘기는 모양, 공유창의 바탕이 비쳐 시트로 보이는지, 저장·중복·실패·로그아웃·네트워크 끊김의 실제 동작, 메모리 사용량. capture.md §6의 iOS 완료 조건은 그래서 아직 체크하지 않는다.

**토큰 (2026-11-11 결정)**

| | 형태 | 수명 | 저장 |
| --- | --- | --- | --- |
| 액세스 토큰 | JWT, HS256, 서버 비밀키 `AUTH_JWT_SECRET`(32자 이상). 클레임 `sub`(사용자 ID)·`iss=rebomi`·`aud=rebomi-api`·`iat`·`exp` | 15분 | 서버에 저장하지 않는다. 요청마다 서명만 검증한다 |
| 갱신 토큰 | 256비트 난수(base64url) | 60일. 갱신에 쓸 때마다 그 시점부터 60일로 연장 | `refresh_tokens`에 SHA-256 해시만. 원문은 클라이언트만 가진다 |

- 갱신 토큰은 **회전하지 않는다.** 로그아웃(폐기)이나 만료 전까지 같은 토큰을 쓴다 — 여러 탭이나 앱·공유 확장이 동시에 갱신해도 서로를 끊지 않게 하기 위해서다.
- 로그아웃은 그 갱신 토큰 하나만 폐기한다. 이미 발급된 액세스 토큰은 만료(최대 15분)까지 유효하다.
- 서명·검증 라이브러리는 `jose`다.

**제공자 신원 토큰** — 클라이언트가 Google·Apple에서 받은 신원 토큰(JWT)을 `POST /auth/login`으로 보내면, 서버가 제공자의 공개키(JWKS)로 서명·만료·발급자·대상(audience)을 검증한다. 대상은 `GOOGLE_CLIENT_IDS`·`APPLE_CLIENT_IDS`(쉼표 구분)에 있는 우리 앱의 클라이언트 ID여야 한다. 신원은 `auth_identities`에 `(provider, subject)`로 남고, 한 계정에 두 제공자의 신원이 붙을 수 있다. nonce 검증은 아직 없다 — 클라이언트의 로그인 흐름이 정해질 때 넣는다.

**가입할 때의 이름** — 계정을 처음 만들 때 제공자가 준 이름을 `users.name`에 넣는다(mypage MY-2). Google은 신원 토큰의 `name`이다. Apple은 신원 토큰에 이름이 없고 첫 로그인의 응답(`user`)으로만 주므로, 클라이언트가 로그인 요청의 `name`(선택, 200자까지)에 실어 보낸다 — **검증할 수 없는 값**이라 계정을 만드는 순간의 표시 이름으로만 쓰고, 신원 토큰에 이름이 있으면 보지 않는다. 앞뒤 공백을 떼고 50자(#52의 길이 규칙)를 넘으면 잘라 저장하며, 비면 null이다 — 이름 때문에 로그인을 막지 않는다. 이미 있는 계정의 이름은 로그인으로 바뀌지도 채워지지도 않는다(같은 이메일에 두 번째 제공자가 붙을 때도). 웹의 Apple 팝업도 `name email` 범위로 이름을 받아 같은 필드로 보낸다. 웹의 Google 버튼은 기본으로 이름이 든 신원 토큰을 준다.

**갱신 토큰 전달** — 로그인 요청의 `session`으로 고른다.

| `session` | 쓰는 곳 | 갱신 토큰 |
| --- | --- | --- |
| `body`(기본) | 모바일 | 응답 본문 |
| `cookie` | 웹 (확장은 로그인하지 않고 웹이 받은 쿠키를 쓴다) | `rebomi_refresh` 쿠키로만 — `HttpOnly`, `SameSite=Lax`, `Path=/auth`, `Max-Age` 60일, 운영(`NODE_ENV=production`)에서 `Secure`. 본문의 `refreshToken`은 `null` |

쿠키 방식은 웹과 API가 같은 사이트(같은 등록 도메인)에 배포되는 것을 전제로 한다. 쿠키로 온 갱신·로그아웃 요청은 `Origin`이 `CORS_ORIGINS`에 있을 때만 받는다(아니면 403).

**인증 에러 코드** — `api-contract`의 `ERROR_CODES`.

| 코드 | 상태 | 언제 | 클라이언트가 할 일 |
| --- | --- | --- | --- |
| `UNAUTHORIZED` | 401 | 액세스 토큰이 없거나 형식·서명이 틀림 | 로그인으로 |
| `ACCESS_TOKEN_EXPIRED` | 401 | 액세스 토큰 만료 | `api-client`가 갱신 후 원래 요청을 한 번 다시 보낸다 |
| `INVALID_PROVIDER_TOKEN` | 401 | 제공자 신원 토큰의 서명·만료·발급자·대상 검증 실패 | 로그인 실패 표시 |
| `REFRESH_TOKEN_EXPIRED` | 401 | 갱신 토큰 만료 | 로그인으로 |
| `REFRESH_TOKEN_INVALID` | 401 | 폐기되었거나 모르는 갱신 토큰, 또는 갱신 토큰 없음 | 로그인으로 |
| `EMAIL_NOT_VERIFIED` | 403 | 처음 보는 신원인데 제공자가 검증한 이메일이 없음 | 다른 계정으로 로그인하라고 안내 |
| `PROVIDER_NOT_CONFIGURED` | 503 | 그 제공자의 클라이언트 ID가 서버에 없음 | 그 로그인 수단을 쓸 수 없다고 표시 |
| `ACCOUNT_EMAIL_MISMATCH` | 400 | 계정 삭제의 확인 이메일이 계정의 이메일과 다름 (§8) | 이메일을 다시 입력하게 한다 |

거부 사유의 세부는 응답에 넣지 않고 서버 로그에만 남긴다. 토큰, `Authorization`·`Cookie` 헤더, 요청 본문은 로그에 쓰지 않는다.

모든 콘텐츠 데이터는 **비공개 기본값**이며 소유 사용자만 접근한다. 콘텐츠를 다루는 모든 쿼리는 사용자 ID로 범위를 제한한다. **[원문 11.8]**

## 4. 콘텐츠의 공통 상태

서로 다른 축을 한 필드에 섞지 않는다. 아래 축은 `contents` 테이블(`packages/db`)의 서로 다른 컬럼이고, 계약(`packages/api-contract`의 `contentSchema`)에서도 서로 다른 필드다. 계약의 필드 이름은 컬럼 이름의 camelCase이고 값 이름은 같다.

| 축 | 컬럼 | 값 (저장되는 이름) | 근거 |
| --- | --- | --- | --- |
| **보관 상태** | `archive_state` | 보관함 `saved` / 휴지통 `trashed`, 기본 `saved`(library §2, 2026-11-30 결정 — Inbox와 "보관하기"를 없앴다. 예전의 `inbox`·`archived`는 `saved`로 옮겼다) | [원문 4.5]. 시간이 지나도 저절로 바뀌지 않는다 — 원문의 30일 자동 보관과 30일 뒤 영구 삭제는 하지 않기로 했다(library §2, 2026-11-25) |
| **링크 상태** | `link_state` | 정상 `ok` / 링크 소멸 `dead`. 기본 `ok` | [원문 4.5] 링크 소멸은 "어느 상태에나 겹쳐 붙는 플래그". 판정 규칙은 import §5(2026-11-30 결정): 404·410·도메인 없음이 세 번(하루·3일·7일 간격) 이어져야 소멸이고, 그 밖의 실패는 소멸이 아니다. 값은 둘뿐이다 — 확인 중인 것은 `ok`이고, 확인의 진행은 따로 `link_gone_since`·`link_gone_checks`·`link_next_check_at`·`link_checked_at`에 둔다(계약에는 싣지 않는다 — §5 "링크 생존 확인") |
| **추출 수준** | `extraction_level` | 본문 `full` / 일부 `partial` / 메타데이터만 `metadata_only`. 기본 `metadata_only` (본문을 확보하면 올린다) | [원문 4.1] 콘텐츠마다 저장하고 화면에 표시 |
| **AI 처리 상태** | `summary_status` | 요약: 생성 중 `pending` / 완료 `done` / 실패 `failed` / 본문 없음 `no_content` / 유료 기능 `plan_required`(읽기 전용 계정이라 만들지 않음) / 한도 초과로 대기 `limit_waiting`. 기본 `pending` | [원문 4.2] 요약만 담는다. 임베딩은 아래의 다른 축이다 |
| **임베딩 처리 상태** | `embedding_status` | 큐에 있음 `pending` / 완료 `done` / 실패 `failed` / 임베딩할 글 없음 `no_content`(본문·제목·설명이 모두 없음) / 대기 `waiting`(지금은 만들지 않는다 — 읽기 전용 계정, 한도 초과, 휴지통, 링크 소멸, 본문이 바뀌어 다시 만들어야 함, 이 컬럼 전에 저장됨. 큐에 잡이 없고 `ai-backlog` 잡이 다시 본다). 기본 `pending` | 원문에 없는 축(Issue #75에서 추가). 사용자에게 보이지 않는 내부 상태라 **계약에 싣지 않는다.** 요약 상태와 값을 맞추지 않았다 — "유료 기능"과 "한도 초과로 대기"의 구분은 화면 안내를 위한 것이라 여기서는 `waiting` 하나다 |
| **재노출 포함 여부** | `resurfacing_included` | 포함 `true` / 제외 `false`. DB 기본값 없음 — 넣는 쪽이 정한다. 콘텐츠별로 직접 정한 것(`resurfacing_choice`: `included`/`stopped`/null)과 폴더 포함 설정을 반영한 결과이고, 그 둘을 바꾸는 API가 함께 맞춘다(§6) | [원문 4.4] "보관 상태와 별도로 관리". 기본값은 출처에 따라 다르다 → [resurfacing](features/resurfacing.md) |
| **메타데이터 처리 상태** | `metadata_status` | 처리 중 `pending` / 완료 `done` / 실패 `failed`. 기본 `pending` | 원문에 없는 축 — 서버 측 메타데이터 수집·보조 추출 잡의 진행을 담는다(Issue #1에서 추가). 추출 수준(결과)과 다르다: 처리가 `done`이어도 추출 수준은 `metadata_only`일 수 있다 |

값은 text 컬럼 + check 제약으로 저장한다(pg enum이 아니다 — 값 추가가 제약 교체로 끝난다). 값 목록은 `packages/db`의 스키마와 `packages/api-contract`에 각각 있고, 두 패키지는 서로 의존하지 않는다(§2). 어긋남은 DB 행을 계약 타입으로 옮기는 `apps/api`의 타입체크가 잡는다.

함께 저장하는 속성과 컬럼: 소유 사용자 `user_id`(사용자 삭제 시 함께 삭제), 원본 URL `url`, 정규화된 URL `normalized_url`, 제목 `title`, 설명 `description`(페이지가 스스로 밝힌 og:description 등 — 요약이 아니다), 도메인 `domain`, 대표 이미지 `image_url`, 출처 경로 `source`(확장 `extension` / 모바일 `mobile` / 웹 `web` / 가져오기 `import`), 저장일 `saved_at`(같은 URL을 다시 저장하면 지금으로 바뀐다 — §5), 처음 저장한 날 `first_saved_at`(바뀌지 않는다. 계약에는 싣지 않는다). `(user_id, normalized_url)`은 유일하다 — 중복 저장은 DB가 거부한다. 한 줄 메모 `note`(없으면 null — §5). 가져온 폴더 `imported_folder`와 가져오기 `import_id`(직접 저장한 콘텐츠는 둘 다 null — §5).

추출한 본문은 `content_bodies(content_id, text, origin, extracted_at)`에 콘텐츠당 하나로 둔다. `contents`와 가른 이유는 크기다 — 목록 질의가 본문을 함께 읽지 않는다. 콘텐츠를 지우면 본문도 지워진다. 본문은 API 응답에 싣지 않는다(검색·요약의 입력이다).

**본문의 출처 `content_bodies.origin` (Issue #74):** 저장한 쪽(확장·앱)이 보냄 `client` / 서버가 로그인 없이 그 URL에서 직접 가져옴 `server`. 추출 수준과 다른 축이다 — 둘 다 `full`일 수 있다. 기본은 `client`이고, `server`는 콘텐츠 처리 잡이 직접 가져온 본문을 넣을 때만 쓴다. api는 본문·공유 텍스트를 넣거나 바꿀 때 `client`로 적는다. 서버가 가져온 본문이 저장한 쪽이 보낸 글로 바뀌는 길은 없다(추출 수준이 이미 `full`이라 받지 않는다). 이 컬럼이 생기기 전의 본문은 어디서 왔는지 알 수 없어 `client`다. 계약에 싣지 않는다. 쓰는 곳은 사용자 간 재사용(§5 "사용자 간 재사용") 하나다.

휴지통에 있는 콘텐츠에는 삭제한 시각 `trashed_at`이 있다. 휴지통일 때만, 그리고 그때는 반드시 값이 있다(check 제약). 보관 상태 축에 딸린 값이고 계약에는 싣지 않는다 — 휴지통 화면을 만들 때 싣는다.

**[제안] 전이 규칙** — 원문에서 직접 읽히는 것만 적는다. 나머지는 해당 Issue의 설계에서 정하고 이 표에 추가한다.

| 전이 | 조건 |
| --- | --- |
| 보관함 → 휴지통 | 사용자의 삭제 액션(구현됨). 삭제한 시각을 남긴다 |
| 휴지통 → 보관함 | 삭제 복구(구현됨) |

두지 않는 전이: 시간 경과에 따른 전이(휴지통 → 영구 삭제. 2026-11-25 결정). 휴지통의 콘텐츠는 사용자가 하나씩 또는 휴지통 비우기로 완전히 지운다(library LIB-9, 2026-11-30 결정. API 구현됨, 화면은 구현 전). 보관 상태를 바꿔도 다른 축은 바뀌지 않는다.

추출 수준과 처리 상태의 전이:

| 전이 | 조건 |
| --- | --- |
| 추출 수준 `metadata_only` → `partial` (저장 시) | 저장 요청에 공유 텍스트(`sharedText`)만 옴. 새 저장이면 처음부터 `partial`. 이미 저장한 URL이면 기존이 `metadata_only`일 때만 올린다. `partial`인 콘텐츠에 본문이 오면 본문으로 바꾸고 `full`로 올린다. 낮추는 일은 없다 |
| 추출 수준 `metadata_only` → `full` (저장 시) | 저장 요청에 본문이 함께 옴. 새 저장이면 처음부터 `full`. 이미 저장한 URL이면 기존이 `metadata_only`일 때만 올리고, 요약 상태가 `no_content`였으면 `pending`으로 돌린다 |
| 메타데이터 처리 `pending` → `done` | 워커가 페이지를 받아 처리함. 본문을 뽑았으면 추출 수준 `full`, 요약 상태는 `pending` 유지. 본문이 없으면 추출 수준은 그대로(`metadata_only`), 요약 상태 `no_content` |
| 메타데이터 처리 `pending` → `failed` | 다시 해도 소용없는 오류, 또는 재시도 소진. 요약 상태 `no_content`. 콘텐츠는 남는다 |

## 5. 수집 → 처리 → 검색 흐름

```
[클라이언트]                       [api]                         [worker]
확장: DOM 본문 캡처 ─┐
iOS Safari: 본문 수신 ├─→ 저장 요청 ─→ URL 정규화·중복 감지 ─→ 잡 큐잉 ─→ 메타데이터 수집
모바일 공유: 텍스트   │   (본문 포함)    콘텐츠 행 생성(즉시 응답)          서버 보조 추출 (본문이 없을 때)
웹: URL만 ───────────┘                                                    링크 생존 확인
                                                                          요약 → 임베딩(청크)
                                       검색 요청 ←── 키워드(PGroonga) + 의미(pgvector) → RRF
```

- **저장은 동기, 처리는 비동기.** 저장 요청은 콘텐츠 행을 만들고 바로 응답한다. 요약·임베딩이 끝나지 않아도 목록과 키워드 검색에 나타나야 한다. **[원문 4.1, 4.3]**
- **본문 추출 우선순위:** 클라이언트 캡처 → 공유 텍스트 → 서버 fetch → 메타데이터만. 클라이언트가 본문을 보냈으면 서버 fetch는 하지 않는다(보조). **[원문 4.1]**
- **잡의 위치:** 메타데이터 수집, 서버 보조 추출, 링크 생존 확인, 요약, 임베딩, 재노출 선정은 모두 `apps/worker`의 pg-boss 잡이다. 큐 이름과 페이로드 타입은 한 곳(`packages/core`의 `QUEUES`, `ContentProcessPayload`)에 두고 api(보내는 쪽)와 worker(받는 쪽)가 같은 것을 쓴다. 저장된 콘텐츠의 서버 측 처리 큐는 `content-process`이고 페이로드는 `{ contentId }`다. 재시도 정책도 `core`의 `CONTENT_PROCESS_RETRY`에 있고 api가 잡에 실어 보낸다.
- **저장 API (`POST /contents`, 구현됨):** `core.normalizeUrl`로 정규화하고 `(user_id, normalized_url)` 유일 제약으로 중복을 판정한다. 새로 저장하면 201, 이미 있으면 200이고 본문은 `{ status: 'created' | 'duplicate' | 'restored', content }`다 — 중복은 오류가 아니며 기존 콘텐츠를 준다(두 번째 요청의 URL·출처로 덮어쓰지 않는다). http(s)가 아닌 입력은 400 `VALIDATION_FAILED`. `domain`은 호스트에서 앞의 `www.`만 뗀 값이다. **저장은 체험과 유료에서 된다 (Issue #218, billing BILL-7).** 서버 설정 `ENFORCE_READ_ONLY`가 켜져 있을 때 읽기 전용 계정의 요청은 본문을 검증하기 전에 403 `PAID_PLAN_REQUIRED`로 거부하고 아무것도 바꾸지 않는다 — 이미 저장한 URL이어도 저장일을 올리지 않고 휴지통에서 되살리지 않는다. 시도는 `save_blocked`로 남는다(§6, §7 "읽기 전용의 집행").
  - **함께 받는 값:** 저장하는 쪽은 `title`·`description`·`body`·`imageUrl`을 선택으로 보낼 수 있다. 상한은 제목 500자, 설명 2,000자, 본문 20만 자, 이미지 주소 2,048자이고(`api-contract`의 `CONTENT_SAVE_LIMITS`, 워커의 추출 상한과 같다) 이미지는 절대 http(s) 주소만 받는다. 넘거나 모양이 틀리면 자르지 않고 400 `VALIDATION_FAILED`로 거부한다 — 보내는 쪽이 잘라 보낸다. 이 경로의 요청 크기 제한은 2MB다. 앞뒤 공백은 떼고, 공백뿐인 값은 보내지 않은 것으로 본다.
  - **본문이 오면** `content_bodies`에 넣고 추출 수준을 `full`로 시작한다. 콘텐츠 행·본문·잡이 한 트랜잭션이다. 처리 상태는 본문이 있어도 `pending`으로 시작하고 잡도 넣는다 — 가져올지 말지는 워커가 정한다.
  - **다시 저장 (capture §5, 2026-11-30 결정):** 이미 저장한 URL이면 새로 만들지 않고 저장일 `saved_at`을 지금으로 바꾼다 — 최근순 목록의 맨 위로 온다. 보관함에 있었으면 `duplicate`, 휴지통에 있었으면 보관함으로 되살리고(`trashed_at`을 비운다) `restored`로 답한다. 처음 저장한 날 `first_saved_at`과 요약·링크 상태·재노출 포함 여부 같은 다른 축은 그대로다. 되살렸는지는 바꾸기 전의 보관 상태로 정하므로 행을 잠그고(`for update`) 한 트랜잭션에서 한다. 잡은 더 넣지 않는다.
  - **공유 텍스트가 오면 (`sharedText`, 20,000자까지, capture CAP-3·4):** 페이지를 볼 수 없는 모바일 앱 공유가 다른 앱이 넘긴 글을 싣는 자리다. 본문과 같은 `content_bodies`에 넣고 추출 수준을 `partial`로 시작한다 — 검색과 요약의 대상이 된다. 본문(`body`)이 함께 오면 본문이 이기고 `full`이다. 공백뿐이면 없는 것으로 본다. 응답에는 실리지 않는다. 다시 저장할 때는 추출 수준이 올라가는 경우에만 글을 받는다: `metadata_only` → `partial`(공유 텍스트), `metadata_only`·`partial` → `full`(본문). 같거나 낮으면 글과 제목·설명·이미지를 바꾸지 않는다.
  - **이미 저장한 URL에 본문이 오면** 기존 추출 수준이 `metadata_only`일 때만 그 본문을 넣고 `full`로 올린다. 이때 제목·설명·이미지는 비어 있는 것만 채우고, 요약 상태가 `no_content`였으면 `pending`으로 돌린다. 임베딩 상태는 `waiting`으로 돌려 다시 만들게 한다(아래 "임베딩"). 본문이 이미 있으면 본문과 제목·설명·이미지는 바꾸지 않는다. 본문을 받았으면 같은 트랜잭션에서 `content-process` 잡을 다시 넣는다 — 워커는 이미 처리된 콘텐츠면 페이지를 다시 가져오지 않고, 글이 있고 요약이 `pending`이면 요약 잡으로 넘긴다(메타데이터 수집이 실패였어도 같다). 넣지 않으면 `pending`으로 돌린 요약을 만들 잡이 없다(Issue #185). 본문을 받지 않았으면 잡을 더 넣지 않는다. 어느 쪽이든 위의 다시 저장 규칙(저장일 갱신, `duplicate` / `restored`)은 그대로 적용된다. 공유 텍스트로 저장한 콘텐츠는 페이지를 가져오지 못해도 그 글로 요약 잡을 넣는다.
- **행과 잡은 한 트랜잭션이다.** api는 콘텐츠 행 삽입과 `content-process` 잡 삽입을 같은 DB 트랜잭션에서 한다(`Db.transaction` + pg-boss `send`의 `db` 옵션). 잡을 넣지 못하면 행도 남지 않는다 — 행만 남으면 그 콘텐츠는 영원히 처리 중이고, 다시 저장해도 중복이라 고칠 길이 없다. api의 pg-boss는 보내기 전용이고(유지보수·스케줄 꺼짐) 소비는 worker가 한다.
- **콘텐츠 처리 잡 (`content-process`, 구현됨):** 워커가 저장된 URL을 가져와 제목(`og:title` → `<title>`), 설명(`og:description` → meta description), 이미지(`og:image` → `twitter:image`, 절대 http(s) 주소)와 본문을 채운다. 저장한 쪽이 먼저 채운 값은 덮어쓰지 않는다. 처리 중인(`metadata_status = pending`) 행만 고치므로 같은 잡이 두 번 돌아도 결과가 같다. 본문이 이미 있는 콘텐츠(추출 수준 `full` — 저장한 쪽이 본문을 보냈다)는 가져오지 않고 처리 상태만 완료로 바꾼다. 제목·설명·이미지가 비어 있어도 가져오지 않는다 — 서버가 받으면 로그인 화면 같은 다른 내용이 나올 수 있다. 공유 텍스트만 있는 콘텐츠(`partial`)는 페이지를 가져오되 제목·설명·이미지만 채운다 — 서버가 뽑은 본문으로 공유 텍스트를 바꾸지 않고 추출 수준도 `partial` 그대로다. 가져오지 못하면 처리 상태만 `failed`이고 글과 요약 상태는 그대로다.
  - **본문 추출은 규칙 기반이다(AI를 쓰지 않는다).** Readability(`@mozilla/readability` + `linkedom`)가 비어 있지 않은 결과를 내면 길이와 무관하게 본문으로 본다. 원본 HTML은 저장하지 않고 텍스트만 20만 자까지 저장한다. AI로 본문을 뽑는 보완은 서버 추출 성공률(H4)을 재 본 뒤에 판단한다.
  - **재시도:** 연결 실패·시간 초과·5xx·429 같은 일시 오류만 최대 3번(30초부터 두 배씩) 다시 한다. 그 밖의 4xx, HTML이 아닌 응답, 5MB 초과, 리다이렉트 5번 초과, 차단된 주소는 바로 실패로 기록한다. 마지막 시도까지 실패하면 실패로 기록하고 잡은 끝낸다 — 워커는 계속 돈다.
  - **가져온 콘텐츠의 처리 순서 (구현됨, import IMP-6):** 새 큐를 두지 않고 같은 `content-process` 큐에 우선순위를 달아 넣는다. 직접 저장한 콘텐츠의 잡은 0(`DIRECT_SAVE_JOB_PRIORITY`), 가져온 북마크의 잡은 음수(`importJobPriority(순번)` — 그 가져오기에서 저장일이 최근인 것부터 -1, -2, …, 저장일이 같으면 파일 순서)다. pg-boss는 큰 값부터 꺼내므로 수천 개를 가져오는 중에도 방금 저장한 콘텐츠가 다음 차례에 처리되고, 가져온 것은 최근 북마크부터 처리된다. 워커는 한 번에 하나씩 처리한다. 가져오기가 둘 겹치면 같은 순번끼리 섞인다. 진행 상태는 따로 적지 않는다 — 워커가 `metadata_status`를 바꾸면 `GET /imports/:id`의 `processed`가 그만큼 오른다.
  - **같은 도메인으로의 요청 간격 (구현됨):** 워커는 같은 호스트에 페이지를 요청할 때 요청 시작 사이에 최소 1초(`core`의 `DOMAIN_FETCH_INTERVAL_MS`)를 둔다(`apps/worker`의 `throttleByDomain`). 호스트가 다르면 기다리지 않는다. 직접 저장에도 똑같이 적용된다. 기억은 워커 프로세스 안에만 있어 워커를 여러 대 띄우면 대수만큼 늘고, 리다이렉트로 옮겨 간 호스트는 세지 않는다.
  - **나가는 요청의 제한:** 주소는 사용자 입력이라 믿지 않는다. 사설·루프백·링크 로컬 주소로는 연결하지 않고(연결 직전의 DNS 결과로 판정), 리다이렉트는 직접 따라가며 매번 다시 검사한다. 요청 전체 10초, 응답 5MB(압축을 푼 크기). User-Agent는 `Mozilla/5.0 (compatible; RebomiBot/0.1)`로 봇임을 밝힌다. robots.txt는 확인하지 않는다 — 사용자가 저장한 주소 하나만 가져온다. 로그에는 콘텐츠 ID와 실패 사유만 남기고 주소는 남기지 않는다.
- **확장의 저장 (`apps/extension/src/capture/`, 구현됨):** 팝업을 열면 로그인 확인 뒤 바로 저장한다 — 저장 버튼도, 캡처 전 안내도 없다(capture CAP-2, §5 본문 저장 고지).
  - **페이지 읽기:** `activeTab` + `scripting` 권한으로, 사용자가 확장 버튼을 누른 그 탭에 그때 한 번 추출 스크립트를 넣는다(`chrome.scripting.executeScript`). 스크립트는 페이지와 분리된 세계에서 돌고 결과를 팝업이 읽어 간다. 상시 content script와 모든 사이트 권한은 없다. 빌드는 스크립트를 한 파일(IIFE)로 묶고, crxjs가 자동으로 넣는 `web_accessible_resources`는 뺀다 — 남기면 웹 페이지가 확장의 설치 여부를 알아낼 수 있다.
  - **추출:** 제목·설명·이미지는 워커와 같은 순서로 고른다. 본문은 문서의 복사본에 Readability를 돌리고(보고 있는 페이지를 고치지 않는다), 결과가 없으면 화면에 보이는 텍스트(`innerText`)로 대체한다 — SNS처럼 기사 구조가 없는 페이지를 위한 것이고 메뉴 같은 잡음이 섞일 수 있다. 화면에 텍스트가 없으면 본문 없이 저장한다. 값은 `CONTENT_SAVE_LIMITS`에 맞춰 잘라 보낸다.
  - **저장할 수 없는 탭:** http(s)가 아닌 탭(브라우저 내부 페이지, 파일)은 이유를 보이고 서버에 보내지 않는다. 스크립트를 넣을 수 없는 http(s) 페이지(Chrome 웹 스토어 등)는 URL과 탭 제목만 저장한다.
  - **결과:** 저장됨 / 이미 저장됨, 제목, 추출 수준을 보인다. 서버에 닿지 못하거나 서버가 거부하면 실패와 다시 시도를 보인다. 읽기 전용 계정이라 거부된 것만 다르다 — 이유와 "구독하기"를 보인다(§7 "확장의 읽기 전용 안내"). 요청은 팝업을 한 번 열 때 한 번만 보낸다.
- **목록 API (`GET /contents`, 구현됨):** 요청한 사용자의 콘텐츠를 저장일순으로 준다. `limit`(기본 50, 최대 100)과 `cursor`를 받고 `{ items, nextCursor }`를 준다. 커서는 `(saved_at, id)` 키셋이고 클라이언트에게는 불투명한 문자열이다 — 중간에 새 저장이 끼어도 건너뛰거나 겹치지 않는다.
  - **보관 상태 조건 `archiveState`:** `saved` / `trashed` 중 하나를 주면 그 상태만 준다. 생략하면 보관함(`saved`)이다. 휴지통은 `trashed`를 지정해야만 온다.
  - **정렬 `sort`:** 최근순 `recent`(기본) / 오래된 순 `oldest`. 기준은 어느 목록이든 저장일이다(휴지통도 — 삭제한 시각순은 휴지통 화면에서 정한다). 커서는 받은 정렬을 담고 있어, 다른 정렬에 넘기면 400 `VALIDATION_FAILED`다.
- **단건 조회 API (`GET /contents/:id`, 구현됨):** 요청한 사용자의 콘텐츠 하나를 목록과 같은 모양으로 준다. 없는 ID, 남의 콘텐츠, 휴지통의 콘텐츠, UUID 모양이 아닌 ID는 구분하지 않고 404 `NOT_FOUND`다 — 구분하면 ID가 존재하는지 알려 주게 된다. 클라이언트가 처리 상태를 다시 확인하는 데 쓴다.
- **삭제·복구 API (`POST /contents/:id/trash` · `/restore`, 구현됨):** 본문 없이 부르고 바뀐 콘텐츠를 받는다. 상태 값을 직접 지정하는 요청은 없다. 전이는 §4의 표를 따른다. 보관 API(`/archive`)는 없앴다(2026-11-30 결정).
  - **같은 요청의 반복은 오류가 아니다.** 이미 휴지통인 것을 삭제, 휴지통이 아닌 것을 복구하면 바꾸지 않고 200으로 지금의 콘텐츠를 준다(삭제한 시각도 그대로다). 응답을 받지 못해 다시 보내도 안전하다.
  - **허용하지 않는 전이는 없다.** 상태가 둘뿐이라 에러 코드 `INVALID_STATE_TRANSITION`도 계약에서 지웠다.
- **북마크 가져오기 API (`POST /imports` · `GET /imports/:id`, 구현됨, import IMP-1~4·7·9):**
  - 요청은 `{ html }` — 브라우저가 내보낸 북마크 HTML 파일(Netscape Bookmark File — Chrome·Edge·웨일·Brave·Firefox·Safari가 같은 형식으로 내보낸다, import IMP-10)의 내용 그대로(1,000만 자까지, `IMPORT_HTML_MAX_LENGTH`). 해석은 서버가 한다(`packages/core`의 `parseBookmarksHtml` — HTML 파서 없이 `<H3>`·`<DL>`·`<A>`만 읽는 순수 함수).
  - **등록은 요청 안에서 끝난다.** 콘텐츠 행과 처리 잡만 만들고(500개씩 묶어 INSERT) 페이지를 가져오지 않는다. 가져오기 기록·콘텐츠·잡이 한 트랜잭션이라 잡을 넣지 못하면 아무것도 남지 않는다. 등록된 콘텐츠는 출처 `import`, `metadata_status = pending`, 재노출 포함 여부 `false`로 시작하고 바로 목록과 키워드 검색(제목·주소)에 나온다. 메타데이터 수집은 워커가 최근 북마크부터 차례로 한다(아래 "가져온 콘텐츠의 처리 순서").
  - 저장일(`saved_at`·`first_saved_at`)은 북마크의 `ADD_DATE`다. 없거나 앞날이면 가져온 시점이다.
  - 가져온 폴더는 `contents.imported_folder`에 경로로 남는다 — 바깥 폴더부터 ` / `로 잇는다(`Bookmarks bar / 개발`). 폴더 밖의 북마크는 null. 콘텐츠는 `contents.import_id`로 그 가져오기를 가리킨다(가져오기 기록이 지워지면 null).
  - 중복은 정규화한 URL로 본다. 파일 안에서 겹치면 먼저 나온 것만, 이미 저장한 URL(휴지통 포함)은 등록하지 않고 **기존 콘텐츠를 바꾸지 않는다**(저장일도 보관 상태도 그대로 — 직접 다시 저장할 때와 다르다). http(s)가 아닌 주소(북마클릿, `chrome://`)와 2,048자를 넘는 주소는 건너뛴다.
  - 응답(`importSchema`)은 `{ id, createdAt, total, registered, duplicates, skipped, processed }`. `total = registered + duplicates + skipped`이고 `imports` 테이블에 남는다. `processed`는 저장하지 않고 조회할 때 센다(그 가져오기의 콘텐츠 가운데 `metadata_status`가 `pending`이 아닌 수) — 진행 상태는 `processed / registered`다.
  - 거부: 형식 표시(`<!DOCTYPE NETSCAPE-Bookmark-file-1>`)가 없으면 400 `NOT_BOOKMARKS_FILE`, 형식은 맞는데 가져올 주소가 없으면 400 `NO_BOOKMARKS_FOUND`. 둘 다 아무것도 만들지 않는다. 남의 가져오기 조회는 404.
  - **가져온 폴더 목록과 필터 (구현됨, library LIB-6):** `GET /contents/folders`는 `{ folders: [{ path, count }] }`를 준다 — 보관함(`saved`)에 콘텐츠가 하나라도 있는 폴더만, 경로의 글자순으로. 휴지통의 콘텐츠는 세지 않으므로 다 지운 폴더는 목록에서 빠진다. 페이지를 나누지 않는다. `GET /contents`의 `folder`에 그 `path`를 넣으면 그 폴더의 콘텐츠만 온다(정확히 같은 경로만 — 하위 폴더는 포함하지 않는다). 다른 조건·정렬·커서와 함께 쓴다. 폴더 경로는 1,000자까지 저장한다(넘으면 잘라 저장).
  - **체험과 유료 사용자가 한다 (구현됨, Issue #97·#218, billing BILL-2).** 요청을 받자마자 `planAt`으로 요금제를 정하고, 읽기 전용이면 파일을 읽지 않고 403 `PAID_PLAN_REQUIRED`를 낸다(§7 "읽기 전용의 집행") — `ENFORCE_READ_ONLY`와 무관하게 늘 그렇다. 횟수·개수 제한은 없다. 이미 가져온 콘텐츠와 가져오기 기록은 읽기 전용이 돼도 그대로이고 `GET /imports/:id`도 요금제를 보지 않는다. 거부하면 `import_blocked`, 실행하면 `import_executed` 이벤트가 남는다(§6). 2026-12-10 전에는 유료 전용이었다. **웹의 가져오기 화면은 아직 체험 사용자에게 "유료 기능" 안내를 보인다** — 화면은 #221에서 고친다.
  - **웹의 북마크 가져오기 화면 (구현됨, Issue #90·#97, 디자인 RebomiImport):** `/app/import`, `apps/web/src/import/import-screen.tsx`. 마이페이지 "내 데이터" 묶음의 줄에서 들어온다. 고른(또는 끌어다 놓은) 파일을 브라우저에서 글자로 읽어 `createImport(html)`로 올린다 — 형식은 서버가 가리고, 화면은 빈 파일과 상한(`IMPORT_HTML_MAX_LENGTH`)을 넘는 파일만 미리 돌려보낸다. 거부 이유는 코드로 가른다: `NOT_BOOKMARKS_FILE`, `NO_BOOKMARKS_FOUND`, 너무 큰 파일(413 또는 `VALIDATION_FAILED`). 연결 실패와 그 밖의 실패는 화면에 남아 같은 파일로 다시 시도한다. 등록이 끝나면 등록·중복·건너뜀 수를 보이고 `getImport(id)`를 3초마다 불러 `processed / registered`를 갱신한다 — 다 읽었거나 화면을 떠나면 멈춘다. 읽는 중인 가져오기의 id를 브라우저의 `localStorage`(`rebomi.import.id`)에 적어 두어 돌아오면 이어서 보인다(서버에 가져오기 목록이 없어 다른 기기에서는 이어지지 않는다). 마치면 정리 화면(`libraryHref({ view: 'tidy' })`)과 보관함으로 이끈다. **읽기 전용 안내 (#221):** `GET /me`의 요금제가 읽기 전용이면 파일을 받지 않고 이유와 "구독하기"(요금제 화면)만 보인다 — 체험과 유료는 올린다. 이것은 편의이고 판정은 서버가 한다 — 요금제를 모르거나 잘못 알아도 `PAID_PLAN_REQUIRED`를 받으면 같은 안내로 간다. 읽는 중과 다 읽은 화면에 요약은 시간을 두고(하루쯤) 만들어진다고 적는다. `api-client`의 `createImport()`는 다른 요청(10초)과 달리 제한 시간이 120초다 — 파일이 수 MB이고 등록이 요청 안에서 끝나기 때문이다.
- **요약 (구현됨, Issue #72·#70, summary SUM-1·2·6·7·8):**
  - **흐름:** 콘텐츠 처리 잡이 끝났을 때 글(본문·공유 텍스트)이 있으면 워커가 `content-summarize` 큐에 `{ contentId }`를 넣는다. 처리는 끝났는데 요약 잡이 빠진 콘텐츠는 처리 잡이 다시 오면 넣는다. 재시도는 `CONTENT_SUMMARIZE_RETRY`(3번, 1분부터 두 배씩).
  - **두 단계를 한 번의 호출로 만든다.** `contents.summary`(한눈에 보기, 1~3문장)와 `contents.summary_points`(좀 더 보기, 핵심 포인트 3~5개의 JSON 배열). 본문이 `SUMMARY_POINTS_MIN_CHARS`(1,500자)보다 짧으면 포인트를 청하지 않고 빈 배열로 둔다. 모델이 3개 미만을 주어도 빈 배열이다. 요약 상태는 두 단계에 하나다.
  - **상태 전이:** 링크 소멸·글 없음은 호출 없이 `no_content`, 요약되면 `done`, 다시 해도 같은 오류(잘못된 키, 안전 정책)와 재시도 소진은 `failed`. `pending`이 아닌 행은 건드리지 않는다.
  - **입력 상한:** 글은 앞에서부터 `SUMMARY_INPUT_MAX_CHARS`(8,000자)까지만 넣는다 — 토큰 상한의 근사다. 실제 토큰 수는 호출마다 남는다.
  - **언어:** `users.locale`(`ko`/`en`, 없으면 `ko`)로 요약하고 만든 언어를 `contents.summary_language`에 남긴다. 클라이언트가 `PUT /me/locale`로 알린다 — 웹은 로그인된 화면을 열 때마다 지금의 화면 언어를 보낸다(`apps/web/src/auth/account-locale-sync.tsx`). 화면 언어를 바꿔도 이미 만든 요약은 그대로다.
  - **LLM은 인터페이스 뒤에 있다:** `apps/worker/src/summarizer`의 `Summarizer`. 실제 구현은 `createGeminiSummarizer`(Gemini `generateContent`, JSON 스키마 응답), 자동 테스트는 가짜 구현으로 돈다. 지시문은 글 안의 지시를 따르지 말라고 한다. 오류는 `SummarizerError`의 `transient`/`permanent`/`unreadable`(영상만)로 갈린다.
  - **키가 없으면** (`GEMINI_API_KEY`) 워커는 뜨지만 요약 큐를 소비하지 않는다. 잡은 쌓여 있다가 키가 생기면 처리된다. 모델은 `SUMMARY_MODEL`로 바꾼다(기본 `gemini-3.5-flash-lite`).
  - **비용 기록:** 성공한 호출마다 `llm_calls`에 모델, 입력·출력 토큰 수, 비용(100만분의 1달러)이 한 행 남는다. 글과 요약은 싣지 않는다. 콘텐츠·계정이 지워져도 행은 남고 참조만 빈다. 로그에도 글과 요약을 남기지 않는다.
  - **계약:** 콘텐츠 응답에 `summary`(없으면 null)와 `summaryPoints`(없으면 빈 배열)가 있다.
  - **요금제 집행:** §7 "AI 처리의 집행".
  - **YouTube 영상 (구현됨, Issue #70, SUM-8):** 주소가 YouTube 동영상이면(`packages/core`의 `youtubeVideoIdOf` — `youtube.com`의 `/watch?v=`·`/shorts/`·`/live/`·`/embed/`와 `youtu.be/`) 글이 아니라 **영상 주소**를 모델에 넘긴다(`Summarizer.summarizeVideo`).
    - 저장한 쪽이 보낸 글이 있어도 영상으로 요약한다 — YouTube 페이지의 글은 댓글·추천 목록이다. 모델에는 `https://www.youtube.com/watch?v=<id>`로 고쳐 보낸다(저장된 주소의 다른 쿼리를 싣지 않는다).
    - 콘텐츠 처리 잡은 YouTube 페이지에서 제목·설명·이미지만 채우고 서버가 뽑은 글을 본문으로 저장하지 않는다. 추출 수준은 그대로다(대개 `metadata_only`). 글이 없어도 요약 잡을 넣고, 페이지를 가져오지 못해도 사라진 것(404·410)이 아니면 넣는다.
    - **비용 안전선:** `VIDEO_SUMMARY_MAX_SECONDS`(10,800초 = 3시간)까지는 영상을 통째로 읽고, 그보다 긴 영상만 앞 3시간에서 자른다(2026-12-04 사용자 결정 — 처음의 15분 상한을 바꿨다). 초당 `VIDEO_SUMMARY_FPS`(0.2)프레임, 낮은 해상도로 읽는다. 2026-12-04 실제 호출: 4시간 26분 영상을 3시간까지 읽어 입력 412,593토큰·출력 199토큰, 약 12.4센트, 71초. 19분 영상을 15분까지 읽으면 34,531토큰, 약 1.07센트. 19초 영상은 881토큰, 0.05센트. 초당 약 38토큰이다. 영상 요약도 AI 처리 한도는 1건으로 센다. 요청 시간 제한은 5분이고, 요약 큐는 한 번에 한 건씩 처리하므로 긴 영상 한 건이 뒤의 요약을 1분쯤 늦춘다.
    - **실패:** 모델이 영상을 읽지 못하면(비공개·삭제 — 없는 영상은 HTTP 403이었다, 막힌 입력) `SummarizerError`의 `unreadable`이고 요약 상태는 `no_content`다. 저장은 그대로이고 제목·설명이 남으며 AI 처리 한도를 쓰지 않는다. 키가 틀린 것은 `permanent`(→ `failed`), 일시 오류는 글과 같게 재시도한다.
    - 핵심 포인트를 만들지는 모델이 정한다(영상 길이를 미리 알 수 없다). 3개 미만이면 글과 같게 버린다. 호출의 제한 시간은 120초다(글은 30초).
    - 요청 형식: `contents[0].parts`에 `{ fileData: { fileUri }, videoMetadata: { endOffset: "10800s", fps } }`와 글 파트, `generationConfig.mediaResolution: "MEDIA_RESOLUTION_LOW"`. 영상보다 긴 `endOffset`은 오류가 아니다.
  - **사용자 간 재사용:** 아래 "요약·임베딩의 사용자 간 재사용"(Issue #74). YouTube 영상의 요약은 재사용하지 않는다.
- **임베딩 (구현됨, Issue #75, search SRCH-2):**
  - **흐름:** 콘텐츠 처리 잡이 끝나면 — 본문을 얻었든 못 얻었든, 가져오기에 실패했든 — 워커가 `content-embed` 큐에 `{ contentId }`를 넣는다. **요약을 기다리지 않는다**: 임베딩의 입력은 요약이 아니라 본문이고, 요약이 실패하거나 요약 키가 없어도 의미 검색은 돼야 하며, 영상 요약은 몇 분이 걸린다. 위 그림의 "요약 → 임베딩"은 순서가 아니라 둘 다 처리 뒤에 온다는 뜻이다. 재시도는 요약과 같다(`CONTENT_EMBED_RETRY` — 일시 오류에 최대 3번, 1분부터 두 배씩). 실패해도 콘텐츠와 키워드 검색은 그대로다.
  - **무엇을 임베딩하나 (`packages/core`의 `embeddingChunksOf`, 순수 함수):** 본문(본문·공유 텍스트)이 있으면 본문을 청크로 나누고, 없으면 제목과 설명을 한 청크로 만든다. 셋 다 없으면 부르지 않고 `no_content`다. YouTube 영상은 저장한 쪽이 보낸 글이 있어도 제목·설명만 쓴다(그 글은 댓글·추천 목록이다 — 요약과 같은 이유). 영상 요약을 임베딩 입력에 넣는 것은 아직 없다.
  - **청크 규칙 (`chunkText`):** 문장을 쪼개지 않고 1,000자(`EMBEDDING_CHUNK_MAX_CHARS`)까지 채운다. 문장의 끝은 마침표·물음표·느낌표 뒤의 공백, 전각 마침표, 줄바꿈으로 본다(형태소 분석 없이 한국어와 영어에 같은 규칙). 청크가 반 이상 찼으면 문단의 끝에서 끊는다. 다음 청크는 앞 청크의 마지막 문장들(150자까지, `EMBEDDING_CHUNK_OVERLAP_CHARS`)로 시작한다. 한 문장이 1,000자를 넘으면 공백에서, 공백도 없으면 글자 수로 자른다. **한 콘텐츠는 40청크까지**(`EMBEDDING_MAX_CHUNKS`, 본문 앞 약 3만 4천 자) — 넘는 뒷부분은 임베딩하지 않는다(키워드 검색은 본문 전체를 본다). 수치는 시작 값이다. 평가(#77)의 문서 묶음은 긴 글이 11개뿐이라 이 수치들을 가리지 못했다 — 그대로 둔다([평가 결과](../eval/search/results/2026-12-04.md)).
  - **모델에 넣는 글:** 본문 청크에는 제목(200자까지)을 앞에 붙인다 — 글의 가운데 토막만으로는 무엇에 관한 글인지 드러나지 않는다. 저장하는 청크의 글에는 제목이 없다.
  - **저장 (`content_chunks`):** 청크마다 한 행 — `content_id`·`user_id`(둘 다 cascade), `chunk_index`, `source`(`body`/`metadata`), `text`, `start_offset`·`end_offset`(본문에서의 위치, JS 문자열 `slice` 기준 — 검색 #76이 일치한 구절을 보여 주는 데 쓴다), `embedding vector(1024)`, `model`, `created_at`. 다시 임베딩하면 그 콘텐츠의 행을 한 트랜잭션에서 전부 지우고 새로 넣는다. 인덱스는 HNSW(`vector_cosine_ops`, 기본 파라미터)와 `user_id` btree. 벡터는 길이 1로 맞춰 넣는다.
  - **벡터는 1024차원 하나로 고정한다(`EMBEDDING_DIMENSIONS`).** bge-m3의 밀집 벡터가 1024차원이고 Gemini는 출력 차원을 128~3072에서 고를 수 있어 1024로 맞춘다 — 두 제공자의 벡터가 같은 컬럼과 인덱스에 들어간다. **모델이 다른 벡터는 서로 비교할 수 없다.** 행마다 `model`이 있고, 검색(#76)은 검색어를 임베딩한 모델과 같은 행만 봐야 한다. 모델을 바꾸면 전부 다시 임베딩한다.
  - **임베딩 호출은 인터페이스 뒤에 있다 (`packages/embedding`의 `Embedder` — §2. Issue #76에서 워커에서 옮겼고 동작은 같다):** `embed(texts, { kind: 'document' | 'query', signal? })`가 벡터·입력 토큰 수·비용을 준다. `signal`은 부른 쪽이 호출을 끊는 신호다(검색이 쓴다). 구현은 셋이다.
    - `createGeminiEmbedder` — Gemini `gemini-embedding-2`의 `batchEmbedContents`를 REST로 부른다(32개씩). 이 모델은 작업의 종류를 파라미터가 아니라 글 앞의 문구로 받는다: 저장하는 글은 `title: none | text: …`, 검색어는 `task: search result | query: …`. 요청마다 `outputDimensionality: 1024`. 2026-12-04에 실제 호출로 확인했다: 1024차원이 길이 1로 오고, 응답의 `usageMetadata.promptTokenCount`가 입력 토큰 수다.
    - `createBgeM3Embedder` — 직접 띄운 서버의 OpenAI 호환 경로(`POST /v1/embeddings`)를 부른다(8개씩, 제한 시간 120초). `docker/compose.yml`의 `embeddings` 프로필이 Hugging Face text-embeddings-inference로 `BAAI/bge-m3`를 `http://localhost:8081`에 띄운다 — 프로필이라 기본으로는 뜨지 않는다. 평가(#77)에서 실제 서버로 돌렸다(2026-12-04, 12 vCPU): 청크당 0.27초, 검색어 하나에 0.04초, 메모리는 기본 설정으로 모델을 올린 직후 12GiB 남짓이었다. 운영 호스팅은 정하지 않았다 — 평가의 권고는 Gemini다(§9).
    - `createFakeEmbedder` — 글자에서 벡터를 만드는 가짜. 자동 테스트가 쓴다.
  - **설정:** `EMBEDDING_PROVIDER`(`gemini`/`bge-m3`), `EMBEDDING_MODEL`(없으면 제공자의 기본 모델), `BGE_M3_URL`. 제공자를 정하지 않았거나 필요한 값(`GEMINI_API_KEY`, `BGE_M3_URL`)이 없으면 워커는 뜨지만 임베딩 큐를 소비하지 않는다 — 잡은 쌓여 있다가 설정이 생기면 처리된다.
  - **대기와 재처리:** 임베딩 잡은 `embedding_status`가 `pending`인 콘텐츠만 처리한다. 만들지 않기로 한 콘텐츠는 `waiting`으로 두고(§4), `ai-backlog` 잡(매시 5분)이 읽기 전용이 아닌 사용자의 보관함에 있고 링크가 살아 있는 `waiting` 콘텐츠를 최근에 저장한 것부터 `pending`으로 돌려 큐에 넣는다(한 번에 사용자당 500개). 그래서:
    - **휴지통:** 휴지통에 있는 콘텐츠는 임베딩하지 않는다(`waiting`). 이미 만든 청크는 휴지통에 가도 지우지 않는다 — 복구하면 바로 의미 검색에 쓰인다. 임베딩 전에 휴지통에 갔다가 복구된 콘텐츠는 다음 `ai-backlog` 실행에서 임베딩된다. 완전 삭제하면 청크도 함께 지워진다(cascade). 휴지통의 콘텐츠를 결과에서 빼는 것은 검색(#76)이 한다.
    - **링크 소멸:** 임베딩하지 않는다(`waiting`). 되살아나면 다음 실행에서 임베딩된다. 소멸 전에 만든 청크는 그대로 둔다.
    - **본문이 나중에 채워지면:** 이미 저장한 URL에 본문이 와서 추출 수준이 오르면 api가 `waiting`으로 돌린다. 되살아난 링크를 다시 처리해 본문을 얻으면 처리 잡이 `pending`으로 돌리고 큐에 넣는다. 어느 쪽이든 옛 청크는 새 청크로 바뀐다.
    - **이 기능 전에 저장된 콘텐츠:** 마이그레이션이 `waiting`으로 둔다. 따로 돌리는 채우기 명령 없이 `ai-backlog`가 요금제 안에서 처리한다.
  - **요금제 집행:** §7 "AI 처리의 집행".
  - **비용 기록:** 성공한 임베딩마다 `llm_calls`에 `purpose: 'embedding'`으로 모델·입력 토큰 수·비용이 한 행 남는다(출력 토큰은 0). 글과 벡터는 싣지 않는다.
  - **계약:** 임베딩 상태·청크·벡터는 계약에 없고 응답에 실리지 않는다.
  - **아직 없는 것:** 메모·요약을 임베딩 입력에 넣는 것. 모델 평가는 했다(#77 — §9). 검색어 임베딩과 의미 검색 질의는 아래 "의미 검색과 결합"에 있다(#76).
- **요약·임베딩의 사용자 간 재사용 (구현됨, Issue #74, summary SUM-6·§5):** 공개 페이지의 같은 URL은 요약과 임베딩을 한 번만 만든다.
  - **무엇을 재사용하나:** 서버가 로그인 없이 그 URL에서 직접 가져온 본문(`content_bodies.origin = 'server'`, §4)으로 만든 요약과 본문 청크의 벡터뿐이다. 저장한 쪽이 보낸 본문·공유 텍스트로 만든 것은 재사용 테이블에 넣지도, 거기서 읽지도 않는다 — 그 사용자의 콘텐츠에만 있다. 판정은 `apps/worker/src/shared-cache.ts`의 `sharedCacheKeyOf` 한 곳이고, 열쇠가 없으면 두 잡 모두 재사용 테이블에 닿지 않는다.
  - **열쇠:** 요약은 (주소 해시, 언어, 입력 해시, 요약 규칙의 판 `SUMMARY_CACHE_VERSION`), 임베딩은 (주소 해시, 입력 해시, 모델, 청크 규칙의 판 `EMBEDDING_CHUNKING_VERSION`)이고 각각 유일 제약이다. 주소 해시는 `contents.normalized_url`의 SHA-256, 입력 해시는 제목과 본문 전체의 SHA-256이다.
    - **입력 해시를 넣은 이유:** 페이지가 바뀌어 서버가 가져온 본문이 달라졌으면 맞지 않는다 — 옛 요약이 새 저장에 나가지 않고, 유효 기간이나 지우는 잡 없이도 낡지 않는다. 받는 쪽은 자기 콘텐츠의 본문으로 만들었을 것과 같은 결과만 받고, 임베딩 청크의 글과 위치도 자기 본문과 맞는다. 대신 저장할 때마다 본문이 조금씩 달라지는 페이지(날짜, 추천 글이 본문에 섞이는 곳)는 재사용되지 않는다.
    - **제목도 입력 해시에 있다.** 제목은 요약과 임베딩의 입력이고 저장한 쪽이 보낸 것일 수 있다. 제목이 다른 콘텐츠끼리는 재사용하지 않는다.
    - 요약 모델은 열쇠가 아니다(행에 기록만 한다) — 모델을 바꿔도 이미 만든 요약을 다시 만들지 않는 것과 같다. 요약이 달라지게 규칙을 바꾸면 `SUMMARY_CACHE_VERSION`을 올린다. 임베딩은 모델이 열쇠다: 모델이 다르면 벡터 공간이 다르다. 차원은 컬럼(`vector(1024)`)이 하나로 묶는다.
  - **테이블 (`packages/db`):** `shared_summaries`(열쇠, `summary`, `summary_points`, `model`, `created_at`), `shared_embeddings`(열쇠, `chunk_count`, `created_at`)와 그 벡터 `shared_embedding_chunks`(`shared_embedding_id` cascade, `chunk_index`, `embedding vector(1024)`). **주소·본문·청크의 글·사용자 ID·콘텐츠 ID가 없다** — 해시와 요약 글, 벡터뿐이다. 청크의 글을 두지 않아도 되는 것은 입력 해시가 같으면 받는 쪽이 자기 본문을 나눈 청크가 같기 때문이다. 검색하지 않는 표라 벡터 인덱스가 없다.
  - **요약 잡:** 요금제와 한도를 본 뒤, 모델을 부르기 전에 찾는다. 있으면 `summary`·`summary_points`를 콘텐츠에 옮기고 `done`이다 — 모델을 부르지 않고 `llm_calls` 행도 없다(로그 `worker: content-summarize reused`). 없으면 부르고, 콘텐츠를 고치는 같은 트랜잭션에서 재사용 테이블에 넣는다.
  - **임베딩 잡:** 같다. 있으면 그 벡터로 이 콘텐츠의 `content_chunks`를 만든다(청크의 글·위치는 자기 본문에서, `user_id`·`content_id`는 자기 것). 저장된 벡터 수가 자기 청크 수와 다르면 쓰지 않는다. 제목·설명 청크(본문 없는 콘텐츠)와 YouTube 영상은 대상이 아니다 — 설명은 저장한 쪽이 보낸 것일 수 있고 한 청크라 아낄 것도 없다.
  - **동시에 도는 잡:** 같은 열쇠의 잡 둘이 함께 돌면 둘 다 모델을 부를 수 있다(잠그지 않는다). 넣을 때 `on conflict do nothing`이라 먼저 넣은 것이 남고, 임베딩은 머리 행을 넣은 쪽만 벡터를 넣어 두 벌이 섞이지 않는다. 각자의 콘텐츠에는 각자 받은 결과가 들어간다.
  - **요금제가 앞선다:** 읽기 전용 계정은 재사용할 것이 있어도 받지 않는다(`plan_required`·`waiting`). 한도를 다 쓴 사용자도 기다린다. **재사용한 요약도 AI 처리 수에 1건으로 센다** — 세는 방식을 바꾸지 않았다(§7).
  - **YouTube 영상의 요약은 재사용하지 않는다.** summary §5는 "서버가 가져온 본문으로 만든 것"만 정했고, 영상은 본문이 아니라 영상 주소로 요약한다. 정해지면 넣는다.
  - **이 기능 전에 저장된 본문**은 출처를 알 수 없어 재사용에 들어가지 않는다. 채우는 작업은 없다.
  - **보관:** 재사용 행을 지우는 잡은 없다. 낡은 행은 입력 해시가 맞지 않아 쓰이지 않을 뿐 남는다. 계정 삭제와의 관계는 §8.
- **가져온 콘텐츠의 요약·임베딩은 배치로 간다 (구현됨, Issue #217, billing BILL-6):** 북마크 가져오기로 들어온 콘텐츠(`source = 'import'`)는 요약 잡과 임베딩 잡이 모델을 부르는 대신 대기열(`ai_batch_items`)에 넣고, 5분마다 도는 `ai-batch` 잡이 Gemini Batch API로 묶어 보낸 뒤 결과를 같은 코드로 반영한다. 그동안 상태는 `pending`이다. 직접 저장한 콘텐츠는 전과 같이 바로 처리한다. 서버 설정 `AI_BATCH_IMPORTS`가 켜져 있을 때이고(기본 꺼짐), 규칙은 §7 "가져온 콘텐츠의 배치 처리"에 있다.
- **내 계정 API (`GET /me` · `PUT /me/name` · `PUT /me/locale`, 구현됨, mypage MY-2~5, MY-8):** 응답은 `{ id, email, name, plan, locale, loginProviders }`이다. `locale`은 클라이언트가 알린 화면 언어이고 알린 적이 없으면 null이다. `loginProviders`는 계정에 붙은 로그인 수단(`google`·`apple`)의 목록이다(Issue #211) — `auth_identities`에서 붙은 순서(`created_at`)로 읽고 같은 수단은 한 번만 싣는다. 수단의 이름뿐이고 제공자가 준 식별자(`subject`)와 이메일은 싣지 않는다. 마이페이지가 이메일 아래에 "Google로 로그인함"으로 보인다. 대상은 늘 액세스 토큰의 사용자이고 경로에 사용자 ID가 없다. `name`은 `users.name`이며 정한 적이 없으면 null이다 — 대신 무엇을 보여줄지는 화면이 정한다. 이름 수정은 본문 `{ name }` — 앞뒤 공백을 뗀 뒤 1~50자(`ACCOUNT_NAME_MAX_LENGTH`)이고, 어기면 400 `VALIDATION_FAILED`이며 `details[0].code`가 빈 이름은 `too_small`, 긴 이름은 `too_big`이다. `plan`은 `free`/`trial`/`paid`이고 §7의 규칙으로 정한다(가입 직후는 `trial`). 가입할 때 제공자의 이름을 저장하는 것은 아직 없다(Issue #53).
- **메모 API (`PUT` · `DELETE /contents/:id/note`, 구현됨, library LIB-5):** 한 줄 메모를 `contents.note`에 둔다(없으면 null). 계약의 콘텐츠에 `note`로 실린다. 저장은 본문 `{ note }` — 앞뒤 공백을 뗀 뒤 1~200자(`CONTENT_NOTE_MAX_LENGTH`)이고 줄바꿈을 받지 않는다. 어기면 400 `VALIDATION_FAILED`. 둘 다 바뀐 콘텐츠를 준다. 없는 메모를 지워도 오류가 아니다. 휴지통의 콘텐츠는 단건 조회와 같게 404다. 메모는 삭제·복구·다시 저장을 거쳐도 그대로이고, 콘텐츠를 완전히 지우면 함께 지워진다. 서버 설정 `ENFORCE_READ_ONLY`가 켜져 있을 때 읽기 전용 계정은 메모를 달거나 고치거나 지우지 못한다 — 403 `PAID_PLAN_REQUIRED`(§7 "읽기 전용의 집행").
- **일괄 삭제 API (`POST /contents/bulk-trash`, 구현됨, library LIB-8):** 본문 `{ ids }`로 1~100개(`api-contract`의 `BULK_TRASH_MAX_IDS`, 목록 한 페이지의 상한과 같다)를 받아 한 번에 휴지통으로 보낸다. 응답은 `{ trashed, notFound }`다. 없거나 남의 것인 ID는 바꾸지 않고 `notFound`로 알리며 나머지는 삭제한다 — 일부 때문에 전체를 실패시키지 않는다. 이미 휴지통인 것은 삭제 시각을 그대로 두고 `trashed`에 넣는다. 개수가 넘거나 UUID가 아닌 값이 섞이면 400이고 아무것도 바뀌지 않는다. 복구는 하나씩 한다.
- **완전 삭제 API (구현됨, library LIB-9):** `DELETE /contents/:id`는 휴지통의 콘텐츠 하나를 지우고 204를 준다. `DELETE /contents/trash`는 요청한 사용자의 휴지통 전부를 지우고 `{ deleted: 개수 }`를 준다. 본문(`content_bodies`)은 참조 제약으로 함께 지워진다 — 요약·메모처럼 콘텐츠에 딸린 것을 새로 만들 때도 같은 제약을 둔다.
  - **휴지통에 있는 것만 지운다.** 보관함의 콘텐츠면 409 `NOT_IN_TRASH`이고 지워지지 않는다 — 먼저 삭제(휴지통)를 거친다. 조건을 DELETE 문에 두어, 그 사이 복구된 콘텐츠를 지우지 않는다. 없거나 남의 콘텐츠는 404이고, 이미 지운 것을 다시 지워도 404다.
  - **지운 뒤 같은 URL을 저장하면 새 콘텐츠다.** 처음 저장한 날도 새로 시작한다. 큐에 남은 잡은 콘텐츠가 없으면 워커가 그냥 끝낸다.
  - 되돌릴 수 없으므로 확인은 부르는 화면이 받는다. 브라우저가 보낼 수 있게 CORS 허용 메서드에 `DELETE`가 있다.
  - 없는 ID와 남의 콘텐츠는 단건 조회와 같게 404다. 단, 자기 휴지통의 콘텐츠는 이 경로들로 다룰 수 있다.
  - 판정은 조건을 건 UPDATE 한 번이다 — 읽고 나서 바꾸지 않으므로 동시에 온 요청이 서로를 덮어쓰지 않는다.
- **웹의 처리 상태 갱신 (`apps/web/src/library/`):** 저장은 즉시 응답하고 처리는 워커가 나중에 하므로, 웹은 처리 중(`metadataStatus: pending`)인 항목만 3초마다 단건 조회로 다시 확인한다. 처리 중인 항목이 없거나 탭이 숨겨져 있으면 묻지 않는다. 확인에 실패하면 항목을 그대로 두고 다음 차례에 다시 묻고, 404면 목록에서 뺀다. 서버가 변경을 밀어 주는 방식(SSE·웹소켓)은 쓰지 않는다. 목록은 첫 페이지 50개와 "더 보기"다. 목록 상태는 `/app` 레이아웃의 `LibraryProvider`에 있어, 앱 틀의 링크 저장 결과가 홈 목록에 바로 나타난다.
- **검색 대상:** 제목, URL·도메인, 요약, 메모, 추출된 본문. 긴 본문은 청크 단위로 임베딩해 매칭 근거 문장을 제시한다. **[원문 8장]**
- **키워드 검색 API (`POST /search`, 구현됨):** 요청한 사용자의 콘텐츠를 키워드로 찾는다. 지금 대상은 제목, URL·도메인, 설명, 메모, 요약(한 줄 요약과 핵심 포인트), 추출된 본문이다. 같은 경로가 의미 결과도 합쳐 준다 — 아래 "의미 검색과 결합".
  - **요청은 본문으로 보낸다:** `{ query, limit?, cursor? }`. 조회지만 POST다 — 검색어를 주소에 실으면 서버 로그와 프록시에 남는다.
  - **검색어:** 앞뒤 공백을 뗀 뒤 1~200자, 공백으로 나눈 단어는 10개까지다. 넘거나 비면 400 `VALIDATION_FAILED`다. 단어가 **모두** 들어 있는 콘텐츠만 결과다. 단어마다 어느 대상에 있어도 된다. `OR`·`-`·따옴표 같은 검색 문법은 없고 글자 그대로 찾는다. 단어의 일부로도 찾고(한국어·영어 모두), 대소문자와 전각·반각을 가리지 않는다.
  - **범위:** 휴지통은 빠지고 보관함이 대상이다. 남의 콘텐츠는 나오지 않는다(§3).
  - **응답:** `{ items: [{ content, matches }], nextCursor }`. `content`는 목록과 같은 모양이다. `matches`는 일치한 곳마다 `{ field, text, ranges }`다 — `field`는 `title`/`url`/`description`/`note`/`summary`/`body`(도메인 일치는 `url`, `note`는 사용자의 메모, `summary`는 AI 요약 — 한 줄 요약에서 일치하면 그것을, 아니면 일치한 핵심 포인트 하나를 싣는다), `text`는 HTML이 아닌 글(본문은 일치한 곳 주변의 조각으로 2개까지, 나머지는 값 전체), `ranges`는 `text` 안의 일치 구간(`start`부터 `end` 앞까지, UTF-16 위치)이다. 화면이 그 구간을 강조한다. 일치가 없으면 `items`가 빈 배열이다.
  - **정렬:** 관련도순이다. 단어마다 제목 일치를 가장 높게, 그다음 설명·주소·도메인·메모·요약, 그다음 본문으로 점수를 더한다. 점수가 같으면 최근 저장이 먼저다.
  - **페이지:** `limit` 기본 20, 최대 50. 커서는 "몇 번째부터"를 담은 불투명한 값이다(최대 10,000번째). 관련도순에는 키셋으로 삼을 고정된 기준이 없어서다 — 페이지 사이에 새 콘텐츠가 저장되면 한 항목이 겹칠 수 있다.
  - **인덱스:** PGroonga 인덱스 둘 — `contents_search_idx`(제목·설명·URL·도메인·메모·한 줄 요약·핵심 포인트를 한 배열로. 핵심 포인트는 JSON 배열을 글로 바꿔 넣는다)와 `content_bodies_search_idx`(본문). 토크나이저는 알파벳·숫자·기호를 단어로 묶지 않는 N-gram, 정규화는 `NormalizerNFKC150`이다. Drizzle 스키마로 표현할 수 없어 마이그레이션 `0007_search_indexes`, `0012_content_note`(메모를 넣어 다시 만듦), `0021_summary_search`(요약을 넣어 다시 만듦)에 직접 쓴 SQL로 있다. 인덱스는 사용자별로 나뉘어 있지 않다 — 일치를 찾은 뒤 사용자로 거른다.
  - **엔진에 묶인 SQL은 `apps/api/src/search/keyword.ts` 한 파일에만 있다.** 경로(`routes/search.ts`)는 그 함수의 입력과 결과만 본다. Phase 2 평가에서 엔진을 바꾸면 그 파일만 바꾼다. 순위(`keywordRank`)와 근거(`keywordEvidence`)가 따로 있고 `keywordSearch`가 둘을 잇는다 — 결합한 검색이 순위만 먼저 쓴다.
- **의미 검색과 결합 (`POST /search`, 구현됨, Issue #76, search SRCH-2~4):** 같은 요청에 대해, 체험·유료 사용자에게는 검색어와 뜻이 가까운 콘텐츠도 찾아 키워드 결과와 합친다. 요청의 모양은 그대로다.
  - **흐름:** 검색어를 임베딩한다(`kind: 'query'`) → 키워드 순위의 위 100개와 의미 결과(많아야 50개)를 함께 구한다 → RRF로 합친다 → 그 쪽에 실릴 콘텐츠의 근거를 만든다. 코드는 `apps/api/src/search/`의 `query-embedding.ts`(검색어 임베딩), `semantic.ts`(pgvector 질의 — 이 엔진의 SQL은 이 파일에만 있다), `hybrid.ts`(결합과 페이지), 규칙과 수치는 `packages/core`의 `search.ts`다.
  - **키워드 결과만 주는 경우 (`mode: 'keyword'`):** 읽기 전용 계정(§7), 임베딩 설정이 없는 서버, 공백을 뺀 글자가 2자 미만인 검색어(`SEMANTIC_MIN_QUERY_CHARS`), 검색어 임베딩의 실패·지연, 키워드 순서로 시작한 검색의 다음 쪽. **검색은 임베딩 때문에 실패하지 않는다** — 어느 경우든 200이고 키워드 결과가 지금과 같게 온다.
  - **검색어 임베딩:** 2초(`QUERY_EMBED_TIMEOUT_MS`)를 넘으면 호출을 끊고 키워드 결과로 답한다. 같은 검색어의 벡터는 서버 프로세스가 5분 동안(500개까지) 기억해, 다음 쪽을 받을 때 다시 임베딩하지 않는다 — 키는 검색어의 해시이고 원문을 쥐고 있지 않는다. 검색어의 길이는 계약이 이미 200자로 막는다. 성공한 호출마다 `llm_calls`에 `purpose: 'query_embedding'`으로 모델·입력 토큰 수·비용이 남는다(콘텐츠 참조 없음, 검색어와 벡터는 싣지 않는다). 기록에 실패해도 검색은 답한다. 로그에도 검색어를 남기지 않는다(실패의 짧은 이유와 모델 이름만).
  - **의미 질의 (`semanticSearch`):** 그 사용자의, 검색어를 임베딩한 모델과 **같은 `model`**의 청크 가운데 휴지통이 아닌 콘텐츠의 것만 본다(청크의 `user_id`와 콘텐츠의 `user_id`를 둘 다 건다). 코사인 유사도가 그 모델의 기준(`semanticMinSimilarityOf` — `gemini-embedding-2` 0.625, `BAAI/bge-m3` 0.525, 그 밖의 모델 0.65. 설정 `SEARCH_SEMANTIC_MIN_SIMILARITY`가 있으면 모델과 무관하게 그 값) 이상인 것을 가까운 순서로, 콘텐츠마다 가장 가까운 청크 하나만, 50개(`SEMANTIC_MAX_CONTENTS`)까지 준다. 기준이 없으면 어떤 검색어에도 저장한 것이 전부 딸려 나온다.
    - **기준은 모델마다 다르고 평가(#77)로 맞췄다 (2026-12-04, [평가 결과](../eval/search/results/2026-12-04.md)).** 문서 218개·쿼리 100개의 평가 세트에서 콘텐츠마다 가장 가까운 청크의 유사도를 쟀다. `gemini-embedding-2`: 정답 글 0.63~0.87, 관련 글이 없는 쿼리의 가장 가까운 글 0.56~0.61 — 두 범위 사이에 틈이 있어 **0.625**로 잡았다(시작 값 0.65에서는 정답 글 하나가 빠졌다). `BAAI/bge-m3`: 정답 글 0.45~0.77, 관련 글이 없는 쿼리 0.38~0.51 — 겹친다. 없는 것에 결과를 내지 않는 값 가운데 가장 나은 **0.525**로 잡았고 이 값에서 정답 글의 5%가 빠진다(0.65였다면 3분의 2가 빠진다). 기준은 순위가 아니라 딸려 나오는 양을 정한다: Gemini 0.625에서 쿼리당 결과는 평균 4.1개이고 그 가운데 세 개쯤은 무관한 글이다. **작은 묶음에서 잰 값이다** — 보관함이 크면 기준을 넘는 무관한 글이 늘어난다. 표에 없는 모델은 0.65를 쓰는데 맞는다는 근거가 없다.
    - **HNSW 인덱스를 쓰지 않고 그 사용자의 청크를 전부 비교한다.** 인덱스에는 모든 사용자의 청크가 섞여 있어, 가까운 것부터 읽고 그 뒤에 사용자로 거르면 남의 청크가 많을 때 내 것을 놓친다. 2026-12-04에 로컬에서 확인했다: 남의 가까운 청크 3,000개 뒤에 있는 내 청크 하나는 `hnsw.iterative_scan`(pgvector 0.8)을 켜도 나오지 않았다. 한 사람의 청크는 콘텐츠 수 × 40개 이하라 지금 규모에서는 전부 비교해도 된다(`user_id` 인덱스로 고른다). 사용자의 보관함이 아주 커지면 다시 본다 — 인덱스(`content_chunks_embedding_idx`)는 그때를 위해 남겨 둔다.
  - **결합 (`hybrid.ts`, `core`의 `rrfFuse`):** 순서는 두 부분이다. ① 앞부분 — 키워드 순위의 위 100개(`HYBRID_KEYWORD_WINDOW`)와 의미 결과를 RRF로 합친 것. 항목의 점수는 그 항목이 든 목록마다 `1 / (60 + 순위)`를 더한 값이다(`RRF_K` 60). 점수가 같으면 키워드 결과가 먼저다 — 의미로만 찾은 콘텐츠는 키워드 1위보다 위에 오지 못하고(키워드 1위 위에는 양쪽에서 다 찾은 것만 온다), 양쪽에서 찾은 것이 가장 위다. ② 뒷부분 — 키워드 순위 101번째부터를 키워드 순서대로 잇는다(앞부분에 이미 나온 것은 뺀다). 뒷부분의 키워드 결과는 RRF 점수로도 앞부분의 어느 의미 결과보다 낮아 순서가 어긋나지 않는다.
  - **페이지:** 커서는 여전히 "몇 번째부터"이고(최대 10,000번째) 어느 순서의 위치인지(키워드 / 결합)를 함께 담는다. 앞부분은 요청마다 처음부터 다시 구하므로 어느 쪽을 요청해도 같은 순서에서 잘라 준다. 키워드 순서로 시작한 검색(첫 쪽에서 임베딩이 실패한 경우 등)의 다음 쪽은 임베딩하지 않고 키워드 순서를 잇는다. 결합한 순서의 커서인데 그 쪽에서 임베딩하지 못하면 같은 위치의 키워드 결과로 잇는다 — 항목이 겹치거나 빠질 수 있지만 오류보다 낫다. 페이지 사이에 콘텐츠가 저장되거나 임베딩이 끝나도 겹칠 수 있다(키워드와 같다).
  - **근거:** 키워드로 찾은 결과(앞부분의 키워드 100개 안이거나 뒷부분)의 `matches`는 키워드만 쓸 때와 같다. 의미로만 찾은 결과는 근거가 하나다: `{ field, text, ranges: [], kind: 'semantic' }` — `text`는 가장 가까운 청크의 앞부분(300자 안에서 마지막 문장 끝까지, `passageOf`)이고, `field`는 본문 청크면 `body`, 제목·설명으로 만든 청크면 `description`이다. 청크의 어느 문장이 가까운지는 알 수 없어(임베딩이 청크 단위다) 앞부분을 싣는다.
  - **계약의 변경 (뒤로 호환):** 응답에 `mode`(`keyword`/`hybrid`)가, 근거에 `kind`(`keyword`/`semantic`, 없으면 `keyword`)가 생겼다. 둘 다 선택 필드다. 새 `field` 값을 더하지 않았다 — 이 변경을 모르는 클라이언트(이미 배포된 앱)도 응답을 그대로 읽고, 의미 근거를 본문·설명 근거로 그린다(일치 구간이 없을 뿐이다). 웹과 모바일의 검색 화면은 고치지 않았다: 의미 근거가 "관련 문장" 상자에 그대로 보인다. `mode`와 `kind`로 "뜻이 비슷해요"를 따로 표시하는 것은 화면 작업이다.
  - **설정 (api):** 워커와 같은 `EMBEDDING_PROVIDER`·`EMBEDDING_MODEL`·`GEMINI_API_KEY`·`BGE_M3_URL`를 읽는다. **api와 워커의 제공자·모델이 같아야 한다** — 다르면 `model`이 맞는 청크가 없어 의미 결과가 비고 키워드 결과만 나온다(오류는 아니다). 모델을 바꾼 뒤 다시 임베딩하는 동안에도 같다.
  - **화면 (웹, 2026-12-10):** 뜻으로 찾은 근거(`kind: 'semantic'`)는 근거 상자의 이름표가 "뜻이 비슷한 문장"이다. 받은 결과 가운데 요약을 아직 만드는 것이 있으면 제목 옆에 "요약을 준비 중인 콘텐츠는 제목과 주소로 찾았어요."라고 알린다. 입력 전 화면의 안내는 요금제를 따른다: 체험·유료에는 문장으로 적어 보라는 설명과 예시 검색어(누르면 그 문장으로 찾는다)를, 무료와 요금제를 모를 때는 단어로 찾는다는 설명만 보인다. 요금제는 `SearchProvider`가 입력 전 화면에 들어설 때 `GET /me`로 한 번 받는다. 링크 소멸인 결과에도 "원문 보기"가 있고, 열면 `requestLinkCheck`를 함께 부른다(실패는 알리지 않는다).
  - **아직 없는 것:** 검색어 임베딩의 사용자별 횟수 제한(정해진 정책이 없다 — search §8).
- **웹의 보관함 화면 (`apps/web/src/library/library-screen.tsx`, `/app/library`, Issue #82):** 한 화면의 세 보기(전체·정리·휴지통)다. 보기·정렬·폴더는 주소의 `?` 뒤에 있다(`?view=tidy`, `?view=trash`, `?sort=oldest`, `?folder=<경로>` — 기본값은 적지 않는다). 바꿀 때마다 기록이 쌓여 새로고침과 뒤로 가기에서 유지된다. 주소는 화면이 브라우저에서 직접 읽는다(`library-query.ts`, 검색 화면과 같은 방식).
  - **목록:** 화면이 자기 목록을 따로 갖는다(`use-library-list.ts`) — `GET /contents`를 보기에 맞는 `archiveState`·`sort`·`folder`로 부르고 "더 보기"로 다음 페이지를 받는다. 전체 개수는 서버가 주지 않으므로 다 받았을 때만 적는다. 앱 틀에서 링크를 저장하면(`LibraryProvider`의 `saves`) 첫 페이지를 조용히 다시 받아 새 콘텐츠가 나타난다. 처리 중인 항목은 `LibraryProvider`가 다시 확인하고 있는 값을 가져다 쓴다. 폴더를 고르는 자리는 `GET /contents/folders`가 폴더를 하나라도 줄 때만 보인다.
  - **삭제·복구:** 보관함의 삭제는 확인을 거쳐 휴지통으로 보내고, 알림이 떠 있는 동안 되돌리면 제자리로 돌아온다. 휴지통의 복구는 확인 없이 바로 한다. 완전히 지우기(`DELETE /contents/:id`)와 휴지통 비우기(`DELETE /contents/trash`)는 되돌릴 수 없다는 확인을 거치고 되돌리기가 없다. 삭제·복구는 홈의 최근 저장에도 반영한다.
  - **메모 (Issue #83, `memo-editor.tsx`):** 보관함의 줄에서 한 줄 메모를 쓰고 고친다. 저장은 `PUT /contents/:id/note`, 비우고 저장하면 `DELETE /contents/:id/note`이고, 서버가 돌려준 콘텐츠로 그 줄을 바꾼다. 길이 상한은 계약의 `CONTENT_NOTE_MAX_LENGTH`를 쓴다. 쓰던 것은 입력란이 열려 있는 동안만 있고, 실패하면 그대로 둔 채 이유를 보인다. 휴지통에서는 메모가 보이기만 한다(서버가 휴지통의 메모 수정을 404로 답한다).
  - **여러 개 고르기 (Issue #83):** "고르기"를 누르면 줄마다 고르는 칸이 생긴다. 삭제는 확인을 거쳐 `POST /contents/bulk-trash`로 보낸다 — `BULK_TRASH_MAX_IDS`(100)를 넘으면 그만큼씩 나눠 보낸다. 응답의 `trashed`와 `notFound`를 모두 목록에서 빼고 알림에는 `trashed`의 개수만 적는다. 되돌리기는 `POST /contents/:id/restore`를 하나씩 불러 제자리에 넣는다. 고르는 중과 메모를 고치는 중은 화면의 상태이고 주소에 두지 않는다 — 보기·정렬·폴더가 바뀌면 끝난다.
  - **정리 (Issue #85, library LIB-7):** `?view=tidy`. 목록은 `GET /contents?linkState=dead`다 — 링크 상태가 `dead`이고 휴지통에 있지 않은 내 콘텐츠가 최근순으로 오고, 다른 목록처럼 커서로 넘긴다. 소멸 후보로 확인 중인 링크는 링크 상태가 아직 `ok`라 오지 않는다(§4). **무엇이 소멸인지는 서버만 정한다** — 화면은 다시 판정하지 않는다. `linkState`가 받는 값은 `dead` 하나이고(다른 값은 400), 이 조건을 준 응답에만 조건에 맞는 전체 개수 `total`이 실린다(페이지마다 한 번 더 센다). 화면은 그 개수로 "열리지 않는 링크가 n개 있어요"를 적는다. "모두 삭제"는 확인을 거친 뒤, 화면에 받아 둔 줄이 아니라 서버에 같은 조건으로 끝까지 물어 ID를 모으고(한 번에 `CONTENT_LIST_MAX_LIMIT`개) `POST /contents/bulk-trash`로 `BULK_TRASH_MAX_IDS`개씩 나눠 보낸다. 되돌리기는 여러 개 고르기와 같이 하나씩 복구한다. 줄에는 "삭제"만 있다 — 정렬·폴더·고르기·메모 고치기가 없다. 정리로 이끄는 주소는 `libraryHref({ view: 'tidy' })`(`library-query.ts`)이고, 가져오기 화면(#90)이 끝난 뒤의 안내에 쓴다. 보기에 들어오면 `POST /events`로 `tidy_viewed`를 남긴다(§6).
- **웹의 검색 화면 (`apps/web/src/search/`, `/app/search`):** 상단 검색창은 `/app`의 어느 화면에서나 보이고, Enter를 눌렀을 때 찾는다(입력하는 동안에는 묻지 않는다).
  - **검색어는 주소의 `#` 뒤에 둔다:** `/app/search#q=단어`. 새로고침과 뒤로 가기에서 결과가 유지된다. `?q=`를 쓰지 않는 이유는 검색 API가 검색어를 본문으로 받는 이유와 같다 — `#` 뒤는 서버로 가지 않아 Vercel 로그에 남지 않는다. 주소가 검색어의 유일한 출처이고(`search/query.ts`), 서버는 검색어를 모르므로 화면은 브라우저에서 그린다.
  - **상태:** 입력 전 / 찾는 중 / 결과 / 결과 없음 / 실패(다시 시도) / 서버가 검색어를 받지 않음(400, 다시 시도 없음). 받지 못한 것을 결과 없음처럼 보이지 않는다. 전체 개수는 API가 주지 않아, 다 받았을 때만 "N개를 찾았어요"로 세고 더 남았으면 "결과 더 보기"로 이어 받는다.
  - **일치 근거는 결과마다 하나**만 보인다. `matches`에서 메모 → 본문 → 요약 → 설명 → 제목 → 주소 순으로 먼저 있는 것을 고른다(`search/evidence.ts`). 본문·설명·주소는 `ranges`를 강조한 글을, 제목은 일치한 단어를 보인다. 한 줄 요약에서 일치하면 화면의 요약 안에서 강조하고 근거 상자에 다시 싣지 않는다. "뜻이 비슷해요" 근거는 의미 검색이 생길 때 붙인다.
  - **결과에서의 삭제:** 삭제는 확인을 거쳐 휴지통으로 보내고, 알림이 떠 있는 동안(4.5초) 되돌리면 복구 API로 보관함과 결과의 제자리로 돌아온다. "보관" 버튼은 없다. 삭제·복구는 홈의 목록에도 반영한다(`LibraryProvider`). 검색 상태는 `/app` 레이아웃의 `SearchProvider`에, 알림은 `ToastProvider`에 있다.
- **링크 소멸 콘텐츠는 요약·임베딩을 건너뛴다.** **[원문 4.1]** 요약은 `no_content`로, 임베딩은 `waiting`으로 남는다.
- **링크 생존 확인 (구현됨, import IMP-5):** 판정은 `core.nextLinkWatch`(순수 함수)가 한다.
  - **처음 보는 곳:** 콘텐츠 처리 잡이 페이지를 가져오다 404·410·도메인 없음(DNS `ENOTFOUND`)을 만나면 소멸 후보로 둔다 — `link_gone_since`에 그 시각을, `link_next_check_at`에 하루 뒤를 적는다. 링크 상태는 아직 `ok`다. 실패가 무엇을 뜻하는지는 `apps/worker/src/link-probe.ts`가 가른다: 403·429·5xx·시간 초과·연결 실패·차단된 주소는 "확인하지 못함", 응답은 왔는데 HTML이 아니거나 너무 큰 것은 살아 있음이다.
  - **세 번의 확인:** `link-check` 잡(10분 주기, 한 번에 50개)이 `link_next_check_at`이 지난 보관함의 콘텐츠를 확인한다. 처음 본 때부터 하루·3일·7일째에 확인하고(워커가 늦어도 확인 사이는 하루 이상), 세 번 모두 사라져 있으면 `link_state = dead`가 된다. 한 번이라도 살아 있거나 확인하지 못하면 후보에서 빼고 더 확인하지 않는다. 휴지통의 콘텐츠는 확인하지 않는다.
  - **되살리기 (`POST /contents/:id/link-check`):** 링크 소멸인 콘텐츠의 원문을 사용자가 열었을 때 클라이언트가 부른다(`api-client`의 `requestLinkCheck`). API는 `link_next_check_at`을 지금으로 잡기만 하고, 다음 `link-check` 실행이 주소를 확인해 살아 있으면 `ok`로 되돌린다. 처음부터 가져오지 못했던 콘텐츠는 처리 잡을, 글은 있는데 소멸이라 요약을 건너뛴 콘텐츠는 요약 잡을 다시 넣는다. 마지막 확인에서 10분이 지나지 않았으면 다시 잡지 않는다. 응답은 요청한 때의 콘텐츠다 — 되살아났는지는 나중에 콘텐츠를 다시 읽어야 안다.
  - **재노출 직전의 확인 (구현됨, Issue #150, resurfacing RES-9):** 한 번 가져오는 데 성공한 링크와 확장·앱이 본문을 보낸 콘텐츠는 주기적으로 다시 확인하지 않는다. 대신 `resurfacing-rounds` 잡이 회차에 넣으려고 고른 콘텐츠(많아야 5개)의 주소를 넣기 직전에 확인한다. 사라진 것은 빼고 소멸 후보로 둔 뒤(위 "처음 보는 곳"과 같은 값) 남은 후보에서 다시 고른다 — 세 번까지. 세 번 뒤에도 확인하지 못한 대체 후보는 넣지 않으므로 사용자 한 명에 요청은 15번을 넘지 않는다. 확인하지 못한 것은 살아 있는 것으로 본다. 이미 소멸 후보인 콘텐츠가 또 사라져 있으면 회차에서만 빼고 확인 일정은 그대로 둔다.

## 6. 재노출의 책임

| 책임 | 위치 |
| --- | --- |
| 선정 규칙(순수 함수: 후보와 설정을 받아 회차를 돌려준다) | `packages/core`의 `selectResurfacingRound` (구현됨) |
| 주기 실행, 회차 저장 | `apps/worker`의 `resurfacing-rounds` 잡 (구현됨) |
| 회차를 만들 때인지 판정(빈도의 요일, 사용자 시간대의 오전 8시) | `packages/core`의 `resurfacingRoundDateFor` (구현됨) |
| 재노출 설정, 콘텐츠별 중단·포함 | `apps/api` (구현됨) |
| 홈 피드 조회, 카드 액션 반영 | `apps/api` (구현됨) |
| 피드 표시와 액션 UI | `apps/web`, `apps/mobile` |
| 푸시 권한 동의, 기기 등록·해제 | `apps/mobile`의 `src/push/` → `apps/api`의 `PUT /push/devices`·`POST /push/devices/remove` (구현됨, Issue #102) |
| 푸시 발송 | `apps/worker`의 `resurfacing-rounds` 잡 → Expo 푸시 서비스 → `apps/mobile` (구현됨, Issue #103 — 아래 "재노출 푸시") |
| 재노출 이메일 발송 | `apps/worker`의 `resurfacing-rounds` 잡 → Resend (구현됨, Issue #104 — 아래 "재노출 이메일") |
| 메일의 수신 거부 | `apps/api`의 `GET`·`POST /resurfacing/email/unsubscribe` (구현됨, Issue #104) |
| 노출·액션 이벤트 기록(H2 판단 지표) | `apps/api` — 자체 DB의 이벤트 테이블에 기록한다(2026-11-30 결정, 구현 전). 외부 분석 도구로 보내지 않는다. 1년 보관하고 계정을 삭제하면 함께 지운다. 재활용은 사용자·콘텐츠·주 단위로 1건으로 집계한다(product §8) |

선정은 규칙 기반이다(P0). 규칙은 [resurfacing](features/resurfacing.md)에 있다.

**선정 함수 (`packages/core/src/resurfacing.ts`, 구현됨):** `selectResurfacingRound(candidates, { now, includedFolders, size })`는 DB도 시계도 모른다. 부르는 쪽(워커)이 콘텐츠마다 선정에 필요한 사실을 채워 넘긴다 — 도메인, 가져온 것인지와 폴더, 콘텐츠별로 정한 것(`included`/`stopped`/없음), 휴지통·링크 소멸 여부, 저장일, 마지막 재노출·확인·"나중에 다시 보기" 시각. 저장 위치는 아래 "회차와 설정"에 있다.

- 대상 풀(`isInResurfacingPool`)과 때(`isDueForResurfacing`)를 따로 판정한다. 날짜 기준의 "N일"은 24시간 × N이고, 꼭 N일째부터 만족한다.
- "나중에 다시 보기"는 마지막 재노출 뒤에 누른 것만 유효하다. 그 뒤 다시 재노출되면 14일 기준으로 돌아간다.
- 고르는 순서는 재노출된 적 없는 것 → 오래전에 재노출된 것 → 오래전에 저장한 것이다(같으면 ID순 — 같은 입력이면 같은 회차). 문서에 순서 규칙이 없어 구현에서 정했다.
- 같은 도메인이 2개를 채우면 그 도메인의 나머지는 건너뛰고 다음 후보로 자리를 채운다. 회차는 최대 5개(`RESURFACING_ROUND_SIZE`)이고 후보가 없으면 빈 배열이다.

### 회차와 설정 (구현됨, Issue #92)

- **저장 위치:**

  | 무엇 | 어디 |
  | --- | --- |
  | 빈도 | `users.resurfacing_frequency` — `off`/`weekly`/`thrice_weekly`(기본)/`daily` |
  | 이메일 수신 동의 | `users.resurfacing_email_enabled` — 기본 false. 빈도와 다른 축이다: 재노출을 꺼도 이 값은 남는다(Issue #101) |
  | 시간대 | `users.timezone` — 기기가 알려 준 IANA 이름. 받기 전에는 null이고 `Asia/Seoul`(`core`의 `DEFAULT_TIMEZONE`)로 본다 |
  | 재노출에 포함한 가져온 폴더 | `resurfacing_folders(user_id, folder)` — `folder`는 `contents.imported_folder`와 같은 경로 문자열 |
  | 콘텐츠별로 직접 정한 것 | `contents.resurfacing_choice` — `included`/`stopped`/null |
  | 회차 | `resurfacing_rounds(id, user_id, round_date, created_at)` — `(user_id, round_date)` 유일. `round_date`는 사용자 시간대의 날짜다 |
  | 노출 기록(카드) | `resurfacing_round_items(round_id, content_id, position, opened_at, handled_at, handled_action, prev_snoozed_at, prev_choice, prev_included)` — 콘텐츠를 완전히 지우면 함께 지워진다. `handled_action`은 `snoozed`/`stopped`/`trashed`. `prev_*`는 처리하기 전의 값이다(다시 볼 날, 직접 정한 것, 재노출 포함 여부) — 되돌릴 때 쓰고, 처리하지 않은 카드와 Issue #206 전에 처리한 카드는 null이다 |
  | 마지막 재노출 시각 | `contents.last_resurfaced_at` — 회차를 저장할 때 같은 트랜잭션에서 적는다 |

  | 마지막 확인 시각 | `contents.resurfacing_confirmed_at` — 카드 액션이 적는다 |
  | 마지막 "나중에 다시 보기" 시각 | `contents.resurfacing_snoozed_at` |

- **주기 실행:** 워커가 `resurfacing-rounds` 큐를 15분마다(`*/15 * * * *`) 돌린다. 시간대의 차이가 15분 단위까지 있어서다. 한 번 돌 때마다 재노출을 켠 사용자를 모두 훑어, `resurfacingRoundDateFor(빈도, 시간대, 지금)`가 날짜를 주고 그 날짜의 회차가 아직 없으면 만든다. **서버 설정 `ENFORCE_READ_ONLY`가 켜져 있으면 읽기 전용 계정은 건너뛴다 (Issue #219)** — 회차를 만들지 않고, 푸시·이메일도 보내지 않으며, 읽기 전용이 되기 전에 만든 회차의 남은 발송은 닫는다(메일 `none`, 푸시 `skipped`). 요금제는 실행할 때마다 `planAt`으로 정하므로 유료가 되면 다음 회차부터 다시 만들어진다. 꺼져 있으면(기본) 요금제를 보지 않는다(§7 "읽기 전용의 집행").
  - 회차를 만드는 요일: 주 1회는 월, 주 3회는 월·수·금, 매일. 요일과 시각은 사용자의 시간대로 본다.
  - 오전 8시부터 그날 자정 전까지가 만들 때다. 워커가 8시에 돌지 못했어도 같은 날 안에는 만들고, 날이 바뀌면 그 회차는 건너뛴다.
  - 후보가 없으면 회차를 만들지 않는다(행이 없다). 같은 날 뒤의 실행에서 다시 본다.
  - 회차·노출 기록·`last_resurfaced_at`이 한 트랜잭션이고, 유일 제약이 같은 회차가 두 번 만들어지는 것을 막는다 — 워커가 여럿이어도 같다.
  - 한 사용자에서 실패해도 다른 사용자는 계속한다. 로그에 무엇을 골랐는지는 남기지 않는다.
- **설정 API (`GET`·`PUT /resurfacing/settings`):** 응답은 `{ frequency, includedFolders, timezone, emailEnabled }`. `PUT`은 보낸 항목만 바꾸고(하나도 없으면 400) 바뀐 설정 전체를 준다. `includedFolders`는 통째로 바꾼다(500개까지, 경로는 `GET /contents/folders`의 `path`). `timezone`은 IANA 이름만 받는다 — 클라이언트가 앱을 열 때 기기의 시간대를 보낸다. `emailEnabled`는 회차를 이메일로도 받겠다는 동의다(RES-8, Issue #101에서 더했다) — 켠 적이 없으면 false이고, 재노출을 꺼도(`off`) 지우지 않는다. 메일을 보내는 것은 워커다(아래 "재노출 이메일"). 켜져 있던 것을 끄면 `resurfacing_email_disabled`(`via: settings`)가 남는다. 바꾼 것은 다음 회차부터 반영되고, 끄면(`off`) 회차가 더 만들어지지 않는다. 서버 설정 `ENFORCE_READ_ONLY`가 켜져 있을 때 읽기 전용 계정의 `PUT`은 403 `PAID_PLAN_REQUIRED`다(§7 "읽기 전용의 집행"). 조회는 된다.
- **설정 화면과 메일 수신 권유 (Issue #101):** 웹과 모바일의 재노출 설정 화면은 `GET /resurfacing/settings`와 `GET /contents/folders`를 함께 받아 빈도·가져온 폴더·메일 수신을 보인다. 저장 버튼이 없다 — 바꾸면 화면에 먼저 반영하고 바뀐 항목만 `PUT`으로 보내며, 실패하면 그 항목을 서버가 아는 값으로 되돌리고 이유를 보인다. 보내는 동안 또 바꾼 것은 앞의 요청이 끝난 뒤에 이어서 보낸다(요청이 겹쳐 순서가 뒤바뀌지 않는다). 재노출을 끄면 메일 스위치가 잠기고 꺼진 것으로 보이지만 서버의 동의 값은 그대로다. 홈은 회차가 있을 때 메일로도 받을지 한 번 권한다: 받겠다고 하면 `emailEnabled`를 켜고, 거절하면 다시 묻지 않는다. **"한 번"은 서버가 아니라 기기에 남긴다**(웹은 `localStorage`, 모바일은 `expo-secure-store`) — 권했다는 기록을 두는 계약을 새로 만들지 않았다. 그래서 다른 기기에서는 한 번 더 물을 수 있고, 이미 수신을 켠 사용자와 재노출을 끈 사용자에게는 묻지 않는다.
- **콘텐츠별 중단·포함 (`PUT /contents/:id/resurfacing`, 본문 `{ included }`):** `false`가 "재노출 중단"이다. `resurfacing_choice`와 `resurfacing_included`를 함께 바꾸고 바뀐 콘텐츠를 준다. 같은 요청의 반복은 오류가 아니다. 휴지통·남의 것·없는 것은 404. 직접 정한 것을 "정한 적 없음"으로 되돌리는 요청은 없다. 서버 설정 `ENFORCE_READ_ONLY`가 켜져 있을 때 읽기 전용 계정은 바꾸지 못한다 — 403 `PAID_PLAN_REQUIRED`(§7).
- **`resurfacing_included`를 맞추는 곳:** ① 콘텐츠별 중단·포함 ② 폴더 설정 변경 — 직접 정한 적 없는(`resurfacing_choice`가 null) 가져온 콘텐츠를 폴더 포함 여부로 맞춘다 ③ 가져오기 — 이미 포함시킨 폴더로 들어오는 콘텐츠는 포함으로 시작한다. 선정의 판정은 이 값이 아니라 `core.isInResurfacingPool`이 원래 사실(직접 정한 것, 폴더, 출처, 링크 상태)로 한다 — 이 값은 클라이언트에 보여 주는 결과다. 링크 소멸은 이 값에 반영하지 않는다.
- **홈 피드 (`GET /resurfacing/feed`, Issue #93):** 응답은 `{ round, cards }`. `round`는 가장 최근 회차(`{ id, date, createdAt, total }`)이고 만들어진 적이 없으면 null이다. `cards`는 그 회차에서 아직 처리하지 않은 카드(`{ content, openedAt }`)를 회차의 순서대로 준다 — 모두 처리했으면 빈 배열이다. 카드에서 처리하지 않았어도 그 사이 휴지통으로 갔거나 재노출을 중단한 콘텐츠는 주지 않는다.
- **카드 액션 (`POST /resurfacing/cards/:contentId/:action`):** 본문 없이 부르고 바뀐 콘텐츠를 받는다. 대상은 그 콘텐츠가 들어간 가장 최근 회차의 카드다. 회차에 들어간 적 없는 콘텐츠·남의 것·모르는 액션은 404. 서버 설정 `ENFORCE_READ_ONLY`가 켜져 있을 때 읽기 전용 계정은 `trash`만 한다 — 나머지는 403 `PAID_PLAN_REQUIRED`(§7).
- **카드 처리 되돌리기 (`DELETE /resurfacing/cards/:contentId/action`, Issue #206):** 본문 없이 부르고 되돌린 뒤의 그 카드를 피드의 카드와 같은 모양(`{ content, openedAt }`)으로 받는다. 대상은 카드 액션과 같게 그 콘텐츠가 들어간 가장 최근 회차의 카드다. `snooze`·`stop`·`trash`가 적은 처리 기록(`handled_at`·`handled_action`)을 지워 카드가 피드에 제자리로 다시 나오게 하고, 처리하며 바꾼 것을 처리 전으로 돌린다 — 카드 액션이 처리할 때 카드 행의 `prev_*`에 남겨 둔 값이다.
  - **`snooze`:** `resurfacing_snoozed_at`을 처리 전 값으로. **`stop`:** `resurfacing_choice`와 `resurfacing_included`를 처리 전 값으로. 처리 전이 "정한 적 없음"인 가져온 콘텐츠는 포함 여부를 남겨 둔 값이 아니라 지금의 폴더 설정에서 다시 정한다 — 중단해 둔 동안에는 폴더 설정의 변경을 따라가지 못했기 때문이다. **`trash`:** 처리 기록만 지운다. 콘텐츠는 사용자가 먼저 복구한다(`POST /contents/:id/restore` — 복구만으로는 카드가 돌아오지 않는다).
  - **처리한 뒤에 따로 바뀐 값은 건드리지 않는다.** 다시 볼 날은 그 카드가 정한 시각 그대로일 때만, 중단은 여전히 중단일 때만 돌린다(그 사이 다른 화면에서 다시 포함시켰으면 그대로 둔다). 카드는 어느 쪽이든 되돌아온다.
  - **되돌리지 않는 것:** 확인한 시각(`resurfacing_confirmed_at`)과 원문을 연 시각 — 카드를 본 것은 사실이라 7일 동안 다시 고르지 않는 것은 그대로다. `open`·`view`는 처리가 아니라 되돌릴 것이 없다. 처리할 때 남긴 계측 기록도 지우지 않고, 되돌린 것은 따로 기록하지 않는다.
  - **#206 전에 처리한 카드**는 남겨 둔 값이 없다: 다시 볼 날을 비우고, 중단은 "정한 적 없음"으로 돌려 포함 여부를 기본값(직접 저장한 것은 포함, 가져온 것은 폴더 설정)으로 둔다.
  - **응답:** 처리한 적 없는 카드(이미 되돌린 것 포함)는 아무것도 바꾸지 않고 그 카드를 200으로 준다 — 같은 요청을 두 번 보내도 결과가 같다. 사용자의 가장 최근 회차(피드가 보여 주는 회차)의 카드가 아니면 409 `RESURFACING_ROUND_PASSED`. 콘텐츠가 휴지통에 있으면 어느 액션으로 처리했든 409 `RESURFACING_CARD_IN_TRASH`. 회차에 들어간 적 없는 콘텐츠·남의 것·없는 것은 구분 없이 404 `NOT_FOUND`. 오류일 때는 아무것도 바뀌지 않는다.
  - **읽기 전용 계정도 되돌린다**(`ENFORCE_READ_ONLY`와 무관) — 삭제·복구와 같은 정리 동작으로 본다(§7).
  - `api-client`의 `undoResurfacingCard(contentId)`다. 웹이 부른다(아래, #207). 모바일은 아직 부르지 않는다(#208).
  - **웹의 되돌리기 (Issue #207, `apps/web/src/resurfacing/use-resurfacing.ts`):** "나중에"·"재노출 중단"·삭제의 알림에 "되돌리기"가 있다. 돌려받은 카드를 피드로 받은 회차의 순서에서 제자리에 넣고 그 카드를 맨 위에 보이며(마친 화면이 떠 있었으면 카드로 돌아온다), 마친 화면의 개수를 그만큼 줄인다. 삭제는 `POST /contents/:id/restore`가 성공한 다음에 부른다 — 휴지통에 있는 동안은 409이기 때문이다. 복구는 됐는데 카드를 되돌리지 못하면 콘텐츠는 복구된 채로 두고 알린다. 되돌리지 못하면 카드는 처리된 채로 두고, `RESURFACING_ROUND_PASSED`는 그 이유를, 그 밖의 실패는 되돌리지 못했다고 알린다. 알림(`ui/toast.tsx`)은 초점이 있거나 포인터가 올라가 있는 동안 사라지지 않는다.
  - **웹의 목록 보기 (Issue #209, resurfacing RES-10, `apps/web/src/resurfacing/view-store.ts`·`resurfacing-section.tsx`):** 새 API는 없다 — 같은 피드, 같은 카드 액션, 같은 되돌리기를 쓴다. 보기(`deck`/`list`)는 서버에 없고 그 브라우저의 `localStorage`(`rebomi.resurfacing.view`)에만 있으며, 서버에서 그릴 때는 `deck`이다(`useSyncExternalStore`). 목록은 `useResurfacing`의 `cards`(처리하지 않은 카드, 넘긴 것 포함)를 모두 줄로 보이고, 카드가 하나도 없을 때 마친 화면을 보인다. 지금 보던 카드보다 앞의 카드를 목록에서 처리하면 `index`를 하나 당긴다(실패해 카드가 돌아오면 다시 민다) — 하나씩 보기로 돌아가도 보던 카드가 그대로다.

  | 액션 | 하는 일 | 카드 |
  | --- | --- | --- |
  | `open` (원문 열기) | 확인 시각을 적고 카드에 처음 연 시각을 남긴다 | **남는다** |
  | `view` (자세히 보기) | 확인 시각만 적는다 | 남는다 |
  | `snooze` (나중에 다시 보기) | 누른 시각과 확인 시각을 적는다. 7일 뒤부터 다시 후보다 | 처리됨 |
  | `stop` (재노출 중단) | `resurfacing_choice = stopped` | 처리됨 |
  | `trash` (삭제하기) | 휴지통으로 보낸다 | 처리됨 |

  - **원문 열기는 카드를 처리하지 않는다.** 원문을 열었다고 다 읽었다고 보지 않는다(resurfacing §5). 콘텐츠는 풀에 남고 14일 뒤 다시 후보가 된다. 연 카드를 어떻게 보일지는 화면이 `openedAt`으로 정한다 — 문서에 없어 구현에서 정했다.
  - 처리한 카드에 다시 보내면 아무것도 바꾸지 않고 지금의 콘텐츠를 준다. 다른 액션을 보내도 같다(나중에 다시 보기 한 카드를 삭제할 수 없다 — 삭제는 콘텐츠의 삭제 API로 한다).
  - 모든 액션이 "확인"이다. 확인한 뒤 7일은 다시 고르지 않는다.
### 재노출 이메일 (구현됨, Issue #104, resurfacing RES-8)

회차가 만들어지면 수신에 동의한 사용자에게 그 회차를 메일 한 통으로 알린다. 따로 선정하지 않고, 요금제를 보지 않는다.

- **언제:** `resurfacing-rounds` 잡이 그 실행의 회차를 모두 만든 뒤에 보낸다 — 회차를 만드는 때(사용자 시간대의 오전 8시)와 같은 실행이다. 발송 서비스가 느리거나 죽어도 회차는 제때 생기고, 메일의 실패는 잡을 실패시키지 않는다. 메일 사이에는 0.6초를 둔다(Resend의 기본 한도가 초당 2건이다).
- **누구에게:** 회차를 만드는 순간에 `users.resurfacing_email_enabled`가 켜져 있던 사용자. 그때 꺼져 있었으면 그 회차는 `email_status = none`으로 만들어지고, 나중에 수신을 켜도 그 회차는 가지 않는다 — 바꾼 설정은 다음 회차부터다. 보내기 직전에 동의와 빈도를 다시 읽어, 그 사이 수신을 껐거나 재노출을 껐으면 보내지 않는다. 재노출을 끈 사용자는 회차가 없으므로 메일도 없다.
- **무엇을:** 그 회차 콘텐츠의 제목과 출처(도메인), Rebomi를 여는 링크(`<WEB_BASE_URL>/app` — 홈의 "오늘의 재발견"), 맨 아래의 수신 거부 링크. **요약·설명·메모·원문 주소는 넣지 않는다** — 메일을 짓는 함수(`apps/worker/src/resurfacing-email.ts`)가 제목과 도메인만 받는다. 제목이 없으면 도메인을 제목 자리에 적는다. 글자 본문과 HTML 본문이 같은 내용이고, 언어는 `users.locale`(없으면 한국어)이다. 제목은 "오늘의 재발견 N개" / "Today’s finds: N saved items". 다시 보내는 경우에는 그 사이 처리했거나 휴지통으로 갔거나 재노출을 중단한 콘텐츠를 빼고, 남은 것이 없으면 보내지 않는다.
- **한 회차에 한 통 (`resurfacing_rounds.email_status`):** `none`(보내지 않는 회차) / `pending`(보낼 차례) / `sending`(한 실행이 맡아 보내는 중) / `sent` / `failed`(그만둠). 보내기 전에 `pending → sending`으로 바꾸는 한 문장(`update … where email_status = 'pending'`)이 성공한 실행만 보낸다 — 잡이 다시 돌아도, 워커 둘이 동시에 돌아도 한 통이다. 이 컬럼이 생기기 전의 회차는 모두 `none`이라 배포한다고 지난 회차가 메일로 가지 않는다.
  - **보내다 실패하면(발송기가 던지면)** `pending`으로 되돌리고 다음 실행(15분 뒤)이 다시 보낸다. 한 회차에 세 번까지(`RESURFACING_EMAIL_MAX_ATTEMPTS`, `email_attempts`)이고 다 쓰면 `failed`다. 다시 보는 것은 그 회차의 날 안에서뿐이다 — 날이 바뀌면 남은 `pending`은 보내지 않는다.
  - **던졌지만 실제로는 간 경우**(응답을 놓친 시간 초과)에 두 번 가지 않도록 회차마다 같은 중복 방지 키(`Idempotency-Key: resurfacing-round/<회차 ID>`)를 싣는다. Resend는 같은 키의 요청을 24시간 동안 한 번만 보낸다 — 다시 시도하는 기간(그날 안, 길어야 16시간)이 그 안에 든다. **이 부분은 발송 서비스의 동작에 기대고, 실제 Resend로 확인하지 않았다.**
  - **보내는 도중에 프로세스가 죽으면** `sending`에 남고 다시 보내지 않는다. 갔는지 알 수 없는 메일을 한 번 더 보내느니 한 번 빠뜨리는 쪽을 골랐다(많아야 한 번). 그 회차는 홈에 그대로 있다. `sending`에 오래 남은 회차를 되살리는 작업은 없다.
- **수신 거부 (`apps/api/src/routes/resurfacing-unsubscribe.ts`):** 메일 아래의 링크는 `<API_BASE_URL>/resurfacing/email/unsubscribe?token=…&lang=ko|en`이다. 로그인이 없고 토큰이 권한이다.
  - **토큰:** `<사용자 ID 16바이트의 base64url>.<HMAC-SHA256의 base64url>`. 서버의 비밀키 `MAIL_UNSUBSCRIBE_SECRET`로 서명하고(용도 문자열을 함께 서명한다) 시간 차가 드러나지 않게 비교한다. 만료가 없다 — 오래된 메일의 링크도 끌 수 있어야 한다. 이 토큰으로 할 수 있는 일은 그 사용자의 메일 수신을 끄는 것 하나다. `AUTH_JWT_SECRET`을 함께 쓰지 않았다 — 워커가 로그인 토큰의 서명 키를 갖지 않게 하려는 것이다.
  - **`GET`:** 누르면 바로 `resurfacing_email_enabled`를 끄고 껐다는 작은 HTML 화면(한국어·영어, `WEB_BASE_URL`이 있으면 재노출 설정으로 가는 링크)을 api가 직접 준다. 확인 단계가 없다(한 번에 꺼져야 한다 — resurfacing §5). 그래서 **링크를 미리 열어 보는 메일 보안 검사가 수신을 끌 수 있다** — 다시 켜는 길이 설정에 있고, 끄지 못하는 쪽보다 낫다고 봤다. `HEAD`는 받지 않는다. 응답은 `Cache-Control: no-store`·`Referrer-Policy: no-referrer`다.
  - **`POST`:** 메일 프로그램의 "수신 거부" 버튼이다(RFC 8058). 메일에 `List-Unsubscribe: <같은 주소>`와 `List-Unsubscribe-Post: List-Unsubscribe=One-Click` 헤더를 싣는다. 본문은 읽지 않고(폼·multipart·빈 본문 모두 받는다) 성공은 204다.
  - 다시 눌러도 같은 답이다. 서명이 맞으면 이미 꺼져 있어도, 계정이 지워졌어도 "껐다"고 답한다 — 계정이 있는지 알려 주지 않는다. 서명이 틀리거나 모양이 다르면 이유를 가르지 않고 400이다(`GET`은 같은 안내 화면, `POST`는 `VALIDATION_FAILED`). IP당 분당 30번으로 제한한다. 다시 켜는 것은 로그인한 재노출 설정에서만 한다.
  - 클라이언트가 부르는 경로가 아니라서 `api-contract`에 없다. 경로와 토큰은 `packages/mail`에 한 번만 있고 워커와 api가 함께 쓴다.
- **환경 변수:** 워커는 `RESEND_API_KEY`·`MAIL_FROM`·`MAIL_UNSUBSCRIBE_SECRET`(32자 이상)·`WEB_BASE_URL`·`API_BASE_URL`이 모두 있어야 보낸다. 하나라도 없으면 워커는 뜨고 회차도 만들지만 메일은 보내지 않는다(기동할 때 로그, 회차는 `none`). api는 `MAIL_UNSUBSCRIBE_SECRET`이 없으면 뜨지만 수신 거부 링크를 받지 못한다(400, 기동할 때 경고) — **워커와 api의 값이 같아야 한다.** 이 키를 바꾸면 이미 보낸 메일의 링크가 모두 죽는다.
- **로그:** 주소, 제목, 토큰은 남기지 않는다. 실패는 `worker: resurfacing email failed`와 사용자 ID·시도 횟수·발송기의 오류(상태 코드뿐)다.
- **계측:** 메일 수신이 실제로 꺼질 때 `resurfacing_email_disabled`가 남는다(`via`: `mail_link` / `mail_client` / `settings`). 메일을 보낸 기록은 `resurfacing_rounds.email_status`·`email_sent_at`이다. 메일을 열었는지, 링크를 눌렀는지는 재지 않는다.

- **계측:** 카드 액션은 `resurfacing_original_opened`(열 때마다), `resurfacing_snoozed`, `resurfacing_stopped`, `content_trashed`를 `fromResurfacing: true`와 함께 남긴다. 카드 펼침과 체류 시간은 클라이언트가 알릴 일이고 아직 받는 곳이 없다. 빈도가 실제로 바뀌면 `resurfacing_frequency_changed`(`from`, `to`), 재노출을 중단하면 `resurfacing_stopped`(그 콘텐츠)가 남는다. 회차의 노출은 `resurfacing_round_items`가 기록이다.

### 푸시 기기 등록 (구현됨, Issue #102)

푸시는 Expo 푸시 서비스로 보낸다(§9). 이 절은 받는 쪽이다 — 누가 받을지를 정하는 동의와 기기 등록. 발송은 아래 "재노출 푸시"에 있다.

- **`push_devices` 테이블:** `id`, `user_id`(→ `users`, cascade), `token`(Expo 푸시 토큰, 유일), `platform`(`ios`/`android`, check 제약), `created_at`, `updated_at`(마지막으로 등록한 때). **행이 있다는 것이 동의다** — 권한을 허용한 기기만 등록하고, 로그아웃하거나 권한을 거두면 지운다. 동의 여부를 따로 두는 컬럼은 없다. 한 사용자가 여러 기기를 가질 수 있고, 토큰 하나는 한 계정에만 속한다.
- **`PUT /push/devices`** (본문 `{ token, platform }`, 204): 토큰마다 한 행이다. 같은 토큰을 다시 보내면 `updated_at`만 새로 적고, 다른 계정이 등록했던 토큰이면 지금 계정의 것으로 옮긴다 — 한 기기는 마지막으로 등록한 계정의 푸시만 받는다. 토큰은 Expo 토큰의 모양(`ExponentPushToken[…]`·`ExpoPushToken[…]`, `pushTokenSchema`)만 받고 아니면 400 `VALIDATION_FAILED`다. 모양만 본다 — 실제로 살아 있는 토큰인지는 보낼 때 Expo가 알려 준다.
- **`POST /push/devices/remove`** (본문 `{ token }`, 204): 내가 등록한 토큰만 지운다. 등록이 없거나 남의 것이면 아무것도 지우지 않고 같은 204다. 토큰을 주소가 아니라 본문으로 받는다 — 주소는 로그에 남는다.
- **토큰은 로그에 남기지 않는다.** 두 경로는 로그를 쓰지 않고, 거부된 요청의 로그에도 토큰이 없다(테스트가 본다).
- `api-client`: `registerPushDevice(token, platform)`, `removePushDevice(token)`.
- **앱 (`apps/mobile/src/push/`):** 판단은 `push-store.ts`의 상태 기계에 있고 권한·토큰·저장소·서버는 주입받는다(React Native 없이 테스트한다). 기기와 닿는 곳은 `notifications.ts`(`expo-notifications`)와 `push-storage.ts`(`expo-secure-store`), 화면은 `push-ask.tsx`다.
  - **언제 묻는가:** 앱에서 저장한 직후, 이 기기에서 아직 묻지 않았을 때 한 번. 지금 앱 안의 저장은 Android 공유 메뉴뿐이라, 공유 저장의 결과를 보인 뒤 원래 앱으로 돌아가는 대신 앱에 남아 설명 시트를 보인다(그 한 번만). iOS의 저장은 메인 앱 밖의 공유 확장에서 끝나므로(#69) 앱이 묻는 자리가 아직 없다.
  - **"한 번"은 기기에 남긴다**(`expo-secure-store`의 `rebomi.push`, 메일 수신 권유와 같은 방식). 설명을 보인 순간에 남기므로 '나중에'도, 답 없이 앱을 끈 것도 물은 것이다. 계정이 아니라 기기에 남아, 다른 계정으로 로그인해도 다시 묻지 않는다. 저장소를 읽지 못하면 묻지 않는다.
  - **'알림 받기'를 눌렀을 때만 시스템 권한 창을 띄운다.** 허용하면 Expo 푸시 토큰을 받아 등록하고, 거부하거나 '나중에'면 등록하지 않는다. Android 13부터는 알림 채널이 있어야 권한 창이 떠서 그 전에 `default` 채널을 만든다.
  - **기기 등록은 이 기기에서 동의했을 때만 한다.** 시스템 권한이 처음부터 허용인 기기(Android 12 이하)도 묻기 전에는 등록하지 않는다.
  - **앱을 켤 때(로그인해 있을 때)와 로그인한 직후:** 동의했고 권한이 있으면 다시 등록한다 — 토큰은 바뀔 수 있다. 토큰이 바뀌었으면 예전 토큰의 등록을 지운다. 기기 설정에서 권한을 거뒀으면 등록을 지운다(다시 허용하면 다음에 켤 때 다시 등록한다). 실패하면 조용히 넘어가고 다음에 켤 때 다시 한다.
  - **로그아웃:** 세션이 토큰을 지우기 전에(`createSessionStore`의 `beforeSignOut`) 등록을 지운다. 실패해도 로그아웃은 그대로 하고, 서버가 답하지 않으면 3초만 기다린다. 동의는 기기에 남아 다시 로그인하면 묻지 않고 등록한다.
  - **푸시를 누르면 홈이다**(`openHomeFromPush`). 푸시는 홈의 회차를 알리는 것이라 푸시가 무엇을 싣든 홈을 열고, 위에 쌓인 화면은 걷어 낸다. 로그인해 있지 않으면 로그인 화면이 그대로다.
- **아직 없는 것:** 재노출 설정 화면의 알림 스위치('나중에'를 고른 사용자가 다시 켜는 곳 — 설명 뒤의 알림은 "나중에 설정에서 켤 수 있어요"라고 말하지만 그 스위치가 아직 없다). 세션이 만료되어 로그아웃된 기기의 등록은 지우지 못한다(지우려면 로그인해 있어야 한다) — 그 기기에 다른 계정이 로그인해 등록하면 옮겨지고, 아니면 남는다. 앱이 앞에 떠 있을 때 온 푸시를 어떻게 보일지는 정하지 않았다(지금은 `expo-notifications`의 기본 동작).
- **발송(#103)이 알아야 할 것:** 받는 사람은 `push_devices`에 행이 있는 사용자다. Expo의 답이 `DeviceNotRegistered`인 토큰은 더 쓸 수 없으니 그 행을 지운다. `updated_at`은 앱이 마지막으로 켜진 때에 가깝다.

### 재노출 푸시 (구현됨, Issue #103, resurfacing RES-7)

회차가 만들어지면 푸시를 받겠다고 한 기기에 그 회차를 알린다. 따로 선정하지 않고, 요금제를 보지 않는다.

- **언제:** `resurfacing-rounds` 잡이 그 실행의 회차를 모두 만든 뒤에 보낸다 — 회차를 만드는 때(사용자 시간대의 오전 8시)와 같은 실행이다. 메일보다 먼저 보낸다(메일은 한 통씩 간격을 두고 가서 오래 걸린다). 푸시의 실패는 잡을 실패시키지 않고, 회차와 메일은 그대로 간다.
- **누구에게:** 회차를 만드는 순간에 `push_devices`에 있던 그 사용자의 기기 전부. 행이 있다는 것이 동의다 — 기기가 없으면 아무것도 가지 않는다. 회차가 만들어진 뒤에 등록한 기기는 그 회차를 받지 않고 다음 회차부터 받는다(메일의 수신 동의와 같은 규칙). 보내기 직전에 다시 본다: 그 사이 등록이 지워졌으면(로그아웃, 권한 거둠) 발송 기록도 함께 지워져 가지 않고, 그 기기에 다른 계정이 로그인했으면 보내지 않으며(`skipped`), 재노출을 끈 사용자는 그 실행에서 보지 않는다. 재노출을 끈 사용자는 회차가 없으므로 푸시도 없다.
- **무엇을:** 제목 "오늘의 재발견" / "Today’s finds", 본문 "저장해 둔 콘텐츠 N개를 다시 꺼내 왔어요." / "Here are N things you saved a while ago."(`apps/worker/src/resurfacing-push.ts`의 `composeResurfacingPush`). **개수만 싣는다 — 콘텐츠의 제목·출처·요약·주소는 넣지 않는다.** 잠금 화면에 저장한 것이 드러나지 않게 하려는 것이고, 문서에 푸시의 문구가 없어 구현에서 정했다. 언어는 `users.locale`(없으면 한국어)이다. `data`는 `{ type: 'resurfacing_round' }`뿐이다 — 앱은 푸시가 무엇을 싣든 홈을 연다. iOS의 소리(`sound: 'default'`)와 앱이 만들어 둔 Android 채널(`channelId: 'default'`)을 싣는다. N은 보내는 순간에 아직 알릴 수 있는 콘텐츠의 수다(그 사이 처리했거나 휴지통으로 갔거나 재노출을 중단한 것은 뺀다). 남은 것이 없으면 보내지 않는다(`skipped`).
- **한 회차는 한 기기에 한 번 (`resurfacing_round_pushes`):** 회차와 기기마다 한 행이다 — `round_id`(→ `resurfacing_rounds`, cascade), `device_id`(→ `push_devices`, cascade), `status`, `attempts`, `sent_at`. `(round_id, device_id)`가 유일하다. 회차를 만드는 트랜잭션이 기기마다 `pending`으로 넣는다. 토큰은 이 테이블에 없다. 메일처럼 회차의 컬럼 하나로 두지 않은 것은 기기가 여럿일 때 하나만 실패해도 나머지에 다시 보내지 않으려는 것이다 — 기기마다 결과가 따로다.
  - 상태: `pending`(보낼 차례) / `sending`(한 실행이 맡아 보내는 중) / `sent`(Expo가 받음) / `failed`(그만둠) / `skipped`(보내지 않기로 함).
  - 보내기 전에 그 회차의 `pending`을 `sending`으로 바꾸는 한 문장(`update … where status = 'pending' returning`)이 돌려준 행만 보낸다 — 잡이 다시 돌아도, 워커 둘이 동시에 돌아도 한 번이다.
  - **Expo가 받지 않았다고 분명히 답한 경우**(그 푸시의 오류 답, 요청 전체의 4xx·429)는 `pending`으로 되돌려 다음 실행(15분 뒤)이 다시 보낸다. 한 기기에 세 번까지(`RESURFACING_PUSH_MAX_ATTEMPTS`)이고 다 쓰면 `failed`다. 다시 보는 것은 그 회차의 날 안에서뿐이다.
  - **갔는지 알 수 없는 경우**(시간 초과, 연결 끊김, 5xx, 읽을 수 없는 응답)는 **다시 보내지 않고 `failed`로 닫는다.** Expo에는 메일의 중복 방지 키 같은 것이 없어 다시 보내면 두 번 갈 수 있다. 두 번 보내느니 한 번 빠뜨리는 쪽을 골랐다 — Expo가 잠깐 죽은 때의 회차는 푸시 없이 지나간다. 그 회차는 홈에 그대로 있다.
  - **보내는 도중에 프로세스가 죽으면** `sending`에 남고 다시 보내지 않는다(같은 이유, 많아야 한 묶음 100개). `sending`에 오래 남은 것을 되살리는 작업은 없다.
- **죽은 토큰:** Expo가 그 푸시에 `DeviceNotRegistered`로 답하면 그 `push_devices` 행을 지운다(딸린 발송 기록도 함께 지워진다). 앱이 다시 켜져 등록하면 새 행이 생긴다. **receipt는 읽지 않는다** — Expo는 보낼 때의 답(ticket) 말고도 15분쯤 뒤에 기기까지 갔는지를 알려 주는 receipt(`/push/getReceipts`)를 주는데, Google·Apple이 뒤늦게 알려 주는 죽은 토큰은 거기에만 나온다. 그런 토큰은 지금은 남아 있다가, 다음에 보낼 때 Expo가 ticket으로 알려 주면 지워진다. receipt에만 나오는 다른 실패(자격 증명 오류 등)도 보이지 않는다.
- **발송기 (`apps/worker/src/push/`):** `PushSender` 인터페이스 뒤에 Expo 구현(`createExpoPushSender` — SDK 없이 `fetch`)과 테스트용 가짜(`createFakePushSender`)가 있다. 한 요청에 100개까지 묶고(`PUSH_MAX_BATCH`), 여러 사용자의 푸시가 한 묶음에 섞인다. 묶음 사이에 간격은 두지 않는다(Expo의 한도는 프로젝트당 초당 600개). 워커만 쓰므로 패키지로 빼지 않았다.
- **환경 변수:** 필요한 값이 없다 — Expo의 발송 API는 인증 없이 받는다. `EXPO_ACCESS_TOKEN`(선택)은 Expo 프로젝트에서 "enhanced push security"를 켰을 때만 넣고, 있으면 `Authorization: Bearer`로 싣는다. 워커는 항상 푸시를 보내려 하고, 등록된 기기가 없으면 Expo를 부르지 않는다.
- **로그:** 토큰과 문구는 남기지 않는다. `worker: resurfacing push failed`(묶음의 크기, 다시 볼지, 상태 코드뿐인 오류), `worker: resurfacing push refused`(수와 오류 종류), `worker: resurfacing push removed dead devices`(수), `worker: resurfacing pushes sent`(수). Expo의 오류 답에 든 `message`는 토큰이 들어 있어 읽지 않는다.
- **아직 없는 것:** receipt 확인, 푸시를 열었는지의 계측, 재노출 설정의 알림 스위치(기기 등록 쪽 — 위 "푸시 기기 등록"), 실제 Expo·기기로의 확인.

### 행동 이벤트 기록 (구현됨, Issue #71)

지표(product §8)는 `events` 테이블에서 집계한다. 외부 분석 도구로 보내지 않는다.

- **테이블:** `events(id, user_id, type, content_id, properties jsonb, occurred_at)`. `user_id`는 계정 삭제에 딸려 지워진다. `content_id`에는 참조 제약이 없다 — 콘텐츠를 완전히 지워도 그 콘텐츠에 한 행동의 기록은 남는다. `type`은 `packages/core`의 `EVENT_TYPES`이고 기능마다 늘어나므로 DB check 제약을 두지 않는다.
- **기록 수단:** `apps/api/src/events.ts`의 `recordEvents(db, [...])`. **던지지 않는다** — 계측이 실패해도 저장·검색·삭제는 성공하고, 실패는 로그로만 남는다. 요청을 처리한 뒤 응답 전에 남긴다. 새 기능의 계측은 `EVENT_TYPES`에 종류를 더하고 그 기능의 코드에서 이 함수를 부른다.
- **무엇이 남는가:**

  | 종류 | 언제 | `content_id` | `properties` |
  | --- | --- | --- | --- |
  | `save_attempted` | 로그인한 저장 요청이 서버에 닿았을 때. 거부돼도(잘못된 주소, 읽기 전용 계정) 남는다 | 없음 | `source`(계약에 없는 값이면 null) |
  | `save_completed` | 저장이 끝났을 때 | 그 콘텐츠 | `status`(`created`/`duplicate`/`restored`), `source`, `extractionLevel`(저장 직후의 값) |
  | `search_executed` | 검색을 실행했을 때(다음 쪽 포함) | 없음 | `resultCount`(그 쪽의 개수), `hasMore`, `offset`(0이면 새 검색), `termCount`, `queryLength`, `mode`(`keyword`/`hybrid` — Issue #76) |
  | `search_result_opened` | 검색 결과에서 원문을 열었을 때 — 클라이언트가 `POST /events`로 알린다 | 그 콘텐츠 | `position`(보이는 목록에서의 순위, 1부터) |
  | `tidy_viewed` | 웹의 정리 보기에 들어왔을 때 — 클라이언트가 `POST /events`로 알린다 | 없음 | 없음 |
  | `import_executed` | 북마크 가져오기를 실행했을 때 | 없음 | `total`, `registered`, `duplicates`, `skipped` |
  | `save_blocked` | 읽기 전용 계정의 저장이 거부됐을 때 (Issue #218. `ENFORCE_READ_ONLY`가 켜져 있을 때만 거부한다) | 없음 | `plan`(`read_only`) |
  | `import_blocked` | 읽기 전용 계정의 가져오기가 거부됐을 때 | 없음 | `plan`(`read_only`. 2026-12-10 전의 기록에는 `free`·`trial`) |
  | `resurfacing_stopped` | 콘텐츠의 재노출을 중단했을 때(이미 중단한 것이면 남기지 않는다) | 그 콘텐츠 | 없음 |
  | `resurfacing_frequency_changed` | 재노출 빈도가 바뀌었을 때 | 없음 | `from`, `to` |
  | `resurfacing_email_disabled` | 켜져 있던 재노출 메일 수신이 꺼졌을 때(이미 꺼져 있으면 남기지 않는다) | 없음 | `via`(`mail_link` 메일의 링크 / `mail_client` 메일 프로그램의 수신 거부 버튼 / `settings` 재노출 설정) |
  | `content_trashed` | 실제로 휴지통으로 갔을 때(이미 휴지통이면 남기지 않는다) | 그 콘텐츠 | `bulk`(일괄 삭제인지) |
  | `content_deleted` | 완전히 지웠을 때. 휴지통 비우기는 콘텐츠마다 | 그 콘텐츠 | `emptiedTrash` |

- **무엇이 남지 않는가:** 본문, 공유 텍스트, **검색어 원문**(단어 수와 길이만), 제목, 설명, 주소·도메인, 메모, 이메일, IP·기기 정보. 서버에 닿지 못한 저장 시도(네트워크 오류)와 로그인하지 않은 요청도 남지 않는다. 첫 클릭까지 시간과 재검색은 따로 기록하지 않고 `search_executed`와 `search_result_opened`의 시각 차이·순서로 구한다.
- **`POST /events` (`recordEventRequestSchema`):** 서버를 거치지 않는 행동만 받는다(`search_result_opened`와 `tidy_viewed`). 콘텐츠가 있는 이벤트는 내 콘텐츠가 아니면 404이고 남기지 않는다. `tidy_viewed`는 콘텐츠 없이 종류만 온다 — 정리 보기의 "모두 삭제"는 따로 남기지 않고 `content_trashed`(`bulk: true`)로 남는다. 서버가 스스로 남기는 종류는 400으로 거부한다. 성공은 본문 없는 204. 웹 검색 화면이 "원문 보기"를 누를 때(가운데 클릭 포함) 부르고, 실패해도 사용자에게 알리지 않는다.
- **재활용 집계 (`countReuse(db, { from, to })`):** `REUSE_EVENT_TYPES`(검색 결과 원문 열기, 재노출 카드의 원문 열기·나중에 다시 보기·요약 읽기)를 사용자·콘텐츠·주 단위로 묶어 센다. 주는 UTC 기준 월요일 시작이다. 삭제는 재활용이 아니다. 재노출 쪽 세 종류는 이름만 있고 기록은 재노출 피드 작업(Issue #93)이 한다.
- **보관:** 1년(`EVENT_RETENTION_DAYS`). `purgeExpiredEvents(db, now)`가 지난 것을 지운다. **이 함수를 주기적으로 부르는 잡은 아직 없다** — 워커에 주기 잡이 생길 때 건다(1년이 지난 기록이 생기기 전에). 문의를 지우는 하루 주기 잡(`inquiry-retention`, §8)은 생겼지만 이벤트는 거기에 걸지 않았다 — 함수가 `apps/api`에 있다.

## 7. 비용 통제와 사용량 집행

상품 정책(한도 수치)은 [billing](features/billing.md)에 있다. 여기는 **어디서 집행하는가**만 적는다.

| 장치 | 집행 위치 |
| --- | --- |
| 저장·가져오기·메모 수정·재노출 설정 변경: 읽기 전용 계정은 하지 못함 | `apps/api` — 요청을 받은 시점, 본문을 읽기 전(`blockReadOnly`). 가져오기는 늘, 나머지는 서버 설정 `ENFORCE_READ_ONLY`가 켜져 있을 때만 거부한다(기본 꺼짐). 저장 개수의 한도는 없다 |
| AI 요약·임베딩: 읽기 전용 계정은 하지 않음, 체험은 한도 없이, 유료는 한도까지 | `apps/worker` — 잡을 실행하기 직전. 하지 않은 것은 메타데이터만 유지하고, 유료의 한도 초과분은 다음 달에 이어서 처리 |
| 의미 검색: 읽기 전용 계정은 키워드 결과만 | `apps/api` — 검색 요청마다 그 시각의 요금제를 본다(`planAt`). 읽기 전용이면 검색어를 임베딩하지 않는다(§5 "의미 검색과 결합") |
| 검색어 임베딩의 비용 안전선 | `apps/api` — 검색어 200자 상한(계약), 호출 제한 시간 2초, 같은 검색어 5분 기억, 의미 결과 50개 상한. 호출마다 `llm_calls`에 `query_embedding`으로 남는다 |
| 본문 입력 토큰 상한(예: 4,000) | `apps/worker` — 요약 잡 |
| 링크 소멸 콘텐츠 AI 생략 | `apps/worker` — 링크 생존 확인이 요약보다 앞선다 |
| 동일 URL 요약·임베딩 캐시 공유(공개 페이지 한정) | `apps/worker` — 요약 잡과 임베딩 잡이 모델을 부르기 직전(구현됨, Issue #74 — §5 "요약·임베딩의 사용자 간 재사용"). 서버가 로그인 없이 직접 가져온 본문으로 만든 것만 공유한다. 클라이언트가 보낸 본문으로 만든 것은 그 사용자만 쓴다(summary §5, 2026-11-30 결정) |
| 대량 가져오기 순차 처리(최근 북마크부터) | `apps/worker` — 큐 우선순위 |
| 가져온 콘텐츠의 요약·임베딩: 배치로(표준 가격의 절반), 유료 한도에 세지 않음 | `apps/worker` — 요약 잡과 임베딩 잡이 모델을 부르기 직전에 대기열(`ai_batch_items`)에 넣고, `ai-batch` 잡이 묶어 보낸다(구현됨, Issue #217 — 아래 "가져온 콘텐츠의 배치 처리"). 서버 설정 `AI_BATCH_IMPORTS`가 켜져 있을 때다(기본 꺼짐) |

한도는 클라이언트가 아니라 서버에서만 집행한다. 클라이언트는 남은 한도를 표시할 뿐이다. 한도와 초과 시의 동작은 [billing](features/billing.md) §5에 있다(2026-11-30 결정).

**요금제 상태와 AI 처리 수 (구현됨, Issue #96).** 가져오기의 집행은 §5(Issue #97), AI 처리의 집행은 아래(Issue #98)에 있다.

**AI 처리의 집행 (구현됨, Issue #98, billing BILL-3).**

- **어디서:** 요약 잡이 LLM을 부르기 직전. 글이 없거나 링크가 죽은 콘텐츠는 그 전에 걸러져 한도를 쓰지 않는다.
- **읽기 전용:** 부르지 않고 `summary_status`를 `plan_required`로 둔다.
- **체험 (Issue #218):** 한도가 없다. `ai_usage.count`를 조건 없이 +1 하고 부른다 — `limit_waiting`이 되지 않는다. 수는 그대로 세고(`trial` 기간), 호출이 실패하면 되돌린다.
- **유료:** 그 집계 기간의 `ai_usage.count`를 한 문장으로 "한도 미만일 때만 +1" 한다. 올리지 못하면 부르지 않고 `limit_waiting`으로 둔다. 잡이 동시에 돌아도 한도를 넘지 않는다. 호출이 실패하면 올린 수를 되돌린다 — 만들어진 요약만 센다.
- **한도 수치**는 `AI_LIMITS`이고 유료의 수치는 핸들러에 주입할 수 있다(테스트용). 체험은 주입할 한도가 없다.
- **기다리는 콘텐츠의 재처리 (`ai-backlog` 큐, 매시 5분):** 보관함에 있고 `plan_required`·`limit_waiting`인 콘텐츠를 가진 사용자마다 지금의 요금제와 남은 한도를 본다. 한도가 남았으면(유료의 달이 바뀜, 읽기 전용에서 유료가 됨. 체험은 한도가 없어 늘 남았다 — 예전의 체험 한도로 밀려 있던 것도 여기서 모두 다시 보낸다) 최근에 저장한 것부터 남은 한도만큼 `pending`으로 되돌려 요약 큐에 넣는다. 읽기 전용이면 `limit_waiting`을 `plan_required`로, 유료가 한도를 다 썼으면 그 반대로 바꿔 화면의 안내가 맞게 한다. 휴지통의 콘텐츠는 보내지 않는다.
- 이미 만든 요약은 요금제가 바뀌어도 건드리지 않는다.
- **임베딩의 집행 (구현됨, Issue #75).** AI 처리 수는 콘텐츠 단위다 — **요약 잡이 콘텐츠마다 한 번 세고, 임베딩은 수를 올리지 않는다**(같은 콘텐츠를 두 번 세지 않는다). 임베딩 잡은 부르기 직전에 같은 요금제와 같은 집계를 읽기만 한다:
  - 읽기 전용: 만들지 않고 `embedding_status`를 `waiting`으로 둔다.
  - 체험·유료: 그 콘텐츠의 요약이 요금제·한도로 기다리면(`plan_required`·`limit_waiting`) 임베딩도 함께 기다린다. 유료의 한도가 찼으면 기다리되(체험은 한도가 없어 보지 않는다), 요약이 이미 만들어진 콘텐츠(이미 센 콘텐츠)는 임베딩한다. 그 밖에는 임베딩한다.
  - 요약할 글이 없어 세지 않은 콘텐츠(제목·설명만 있는 것)의 임베딩은 한도가 남아 있는 동안 세지 않고 만든다 — 한 청크라 비용이 거의 없다(아래 측정). 요약이 실패한 콘텐츠의 임베딩도 세지 않는다.
  - 임베딩과 요약은 따로 돌므로, 한도의 마지막 몇 건에서는 임베딩만 되고 요약은 기다리는 콘텐츠가 생길 수 있다. 다음 달에 요약이 이어진다.
  - 기다리는 임베딩은 `ai-backlog` 잡이 다시 보낸다: 읽기 전용이 아니고 한도가 남았으면(체험은 늘 남았다) 요약이 기다리지 않는 것 전부를, 한도가 찼으면 요약이 만들어진 것만 보낸다. 요약을 다시 연 콘텐츠의 임베딩도 같은 실행에서 함께 보낸다.
  - 이미 만든 청크는 요금제가 바뀌어도 지우지 않는다. 읽기 전용 계정에게 의미 검색을 끄는 것은 검색이 한다(Issue #76): 체험이 끝나거나 구독이 끝나 읽기 전용이 되면 그 사용자의 검색은 검색어를 임베딩하지 않고 키워드 결과만 준다. 다시 유료가 되면 남아 있던 청크가 바로 쓰인다.
- **재사용과 AI 처리 수 (Issue #74).** 재사용은 요금제와 한도 **뒤에** 온다: 읽기 전용 계정은 재사용도 받지 않고, 한도가 찬 사용자는 재사용할 것이 있어도 기다린다. 재사용한 요약은 지금 **AI 처리 수에 1건으로 센다** — AI 처리 수는 콘텐츠 단위이고(billing §2), 재사용을 세지 않는다는 결정이 없어 세는 방식을 그대로 뒀다. 세지 않기로 하면 요약 잡에서 수를 올리는 자리를 재사용 확인 뒤로 옮기면 된다. 비용 기록(`llm_calls`)은 모델을 실제로 부른 것만 남으므로, 재사용한 콘텐츠에는 행이 없다 — 건당 비용을 낼 때 재사용분은 0이 아니라 "없음"이다.
- **검색어 임베딩은 AI 처리 수에 세지 않는다 (Issue #76).** AI 처리 수는 콘텐츠 단위다(billing §2). 검색어 하나는 수십 토큰이라 `gemini-embedding-2`(100만 토큰당 $0.20)로 1,000번에 약 0.6센트(검색어 30토큰 기준), 상한인 200자여도 약 3센트다. 사용자별 검색 횟수 제한은 없다 — 정책이 정해지지 않았다.

- **요금제는 저장하지 않고 그때그때 정한다.** 저장하는 것은 사실 둘이다: `users.trial_started_at`(가입 시각, 기본 `now()`)과 `users.paid_since`(유료가 된 시각, 아니면 null). `@rebomi/core`의 `planAt(state, now)`가 유료 → 체험(시작에서 14일 미만, `TRIAL_DAYS`) → 읽기 전용(`read_only`) 순으로 정한다. 요금제 값은 `trial`·`paid`·`read_only` 셋이고 `free`는 없다(Issue #218 — 계약의 `planNameSchema`, `core`의 `PLAN_NAMES`). DB에는 요금제 값을 저장하지 않으므로 이름을 바꾸는 마이그레이션이 없었다. 체험이 끝났다고 행을 고치는 잡이 없다. `paid_since`는 구독 동기화가 넣고 구독이 끝나면 비운다(아래 "구독 상태").
- **체험이 생기기 전에 가입한 계정**은 컬럼이 생긴 시각(마이그레이션 적용 시각)부터 14일을 센다(2026-12-03 결정 — 그때 실사용자가 없었다).
- **AI 처리 수는 `ai_usage` (user_id, period, count)** 에 사용자와 집계 기간마다 한 행으로 센다. 기간은 `aiUsagePeriod(plan, now)`가 정한다: 체험은 기간 전체가 `trial` 하나, 유료는 UTC 기준의 달(`2026-12`), 읽기 전용은 세지 않는다(null). 체험은 한도가 없지만 수는 센다. 달이 바뀌면 기간 이름이 바뀌어 0부터 세므로 **월 초기화 잡이 없다.** 체험 때 쓴 수는 유료의 월 집계에 들어가지 않는다. 수를 올리는 쪽은 요약 잡이다(아래 "AI 처리의 집행").
- **한도 수치**는 `AI_LIMITS`(체험은 한도 없음 `null`, 유료 월 1,000 — 2026-12-07 결정, 체험 한도 300은 2026-12-10에 없앴다. billing §2)에 있다.
- **읽기 전용의 집행 (구현됨, Issue #218, billing BILL-1·2·7).** 체험이나 구독이 끝나고 결제하지 않은 계정은 `read_only`다. `apps/api`의 `blockReadOnly(db, userId, at)`(`plan-gate.ts`)가 요청의 맨 앞에서 — 본문을 검증하기 전에 — 요금제를 정하고, 읽기 전용이면 403 `PAID_PLAN_REQUIRED`로 거부한다. 새 에러 코드는 만들지 않았다.
  - **서버 설정 `ENFORCE_READ_ONLY` (기본 꺼짐).** `apps/api`와 `apps/worker`가 같은 이름의 환경변수를 읽는다 — 두 서비스에 같은 값을 넣는다. api는 `server.ts`가 읽어 `buildApp`의 `enforceReadOnly`로 넘기고, 워커는 `main.ts`가 읽어 재노출 잡에 넘긴다(아래 "워커"). **꺼져 있으면 `blockReadOnly`는 아무도 막지 않는다** — 읽기 전용 계정도 예전의 무료 계정처럼 저장하고, 메모를 고치고, 재노출 설정을 바꾸고, 카드에서 무엇이든 하며, `save_blocked`도 남지 않는다. 결제가 운영에서 열릴 때 켠다: 그전에는 체험이 끝난 계정이 결제할 길이 없어, 켜면 그 계정들이 저장하지 못하게 된다([deploy §4](workflow/deploy.md)). **북마크 가져오기만은 이 설정과 무관하게 읽기 전용 계정을 거부한다** — 결제하지 않는 계정의 가져오기는 이 설정이 생기기 전부터 거부했다(`import_blocked`도 남는다). 요금제 이름 `read_only`, 체험의 한도 없음, 체험의 가져오기, `ai.limit: null`은 설정과 무관하다. 아래의 "거부하는 것"은 켜져 있을 때의 동작이다.
  - **거부하는 것:** 새 저장(`POST /contents` — 이미 저장한 URL의 재저장과 공유 텍스트 저장 포함), 북마크 가져오기(`POST /imports`), 메모 수정·삭제(`PUT`·`DELETE /contents/:id/note`), 재노출 설정 변경(`PUT /resurfacing/settings`), 콘텐츠별 재노출 중단·포함(`PUT /contents/:id/resurfacing`), 재노출 카드 액션 가운데 삭제가 아닌 것(`open`·`view`·`snooze`·`stop`).
  - **되는 것:** 로그인·토큰 갱신, 목록·상세·폴더 조회, 키워드 검색(의미 검색은 꺼진다), 삭제·복구·여러 개 삭제·완전 삭제·휴지통 비우기, 카드의 삭제(`trash`), 링크 다시 확인, 내보내기, 계정 삭제, 이름·화면 언어 수정, 문의, 푸시 기기 등록, 재노출 설정·피드 조회, 메일의 수신 거부 링크, 요금제 조회와 결제(`GET /me/plan`, `/billing/*`). 데이터는 지우지 않고 이미 만든 요약은 그대로 보인다.
  - **계측:** 저장 시도는 `save_blocked`, 가져오기 시도는 `import_blocked`로 남는다(둘 다 `plan: read_only`). 저장은 `save_attempted`도 그대로 남는다 — 저장 완료율을 볼 때는 `save_blocked`를 빼고 본다.
  - **워커 (구현됨, Issue #219, billing BILL-3·7).** 두 가지를 따로 집행한다.
    - **재노출 — `ENFORCE_READ_ONLY`가 켜져 있을 때만.** `resurfacing-rounds` 잡이 실행할 때마다 사용자의 요금제를 `planAt`으로 정하고, 읽기 전용이면 회차를 만들지 않고 푸시·이메일도 보내지 않는다(§6 "주기 실행"). 읽기 전용이 되기 전에 만든 회차에 보낼 것이 남아 있으면(발송 실패로 다시 보내려던 것) 보내지 않고 닫는다 — 메일은 `email_status`를 `pending`에서 `none`으로, 푸시는 `resurfacing_round_pushes.status`를 `pending`에서 `skipped`로 바꾼다(알릴 것이 없는 회차를 닫을 때와 같은 값이고 새 값은 없다). 닫은 것은 그날 안에 결제해도 가지 않는다. 유료가 되면 다음 회차부터 다시 만들어진다. 이미 만든 회차와 홈 피드는 건드리지 않는다. **꺼져 있으면 요금제를 보지 않는다** — 읽기 전용 계정도 전처럼 회차·푸시·이메일을 받는다.
    - **AI 처리 — 설정과 무관하게 늘.** 읽기 전용 계정의 콘텐츠는 요약·임베딩을 하지 않는다(`plan_required`·`waiting`) — 직접 저장한 것도 가져온 것도, 재사용도, 배치도 같다. 요금제는 모델을 부르기 직전(가져온 것은 배치 대기열에 넣기 직전)에 본다. **체험 중에 배치 대기열에 넣은 항목은 체험이 끝난 뒤에도 보내고 반영한다** — `ai-batch` 잡은 요금제를 다시 보지 않는다(이미 절반 가격으로 맡긴 것이다). 읽기 전용에서 유료가 되면 `ai-backlog` 잡(1시간마다)이 밀린 것을 다시 연다: 가져온 콘텐츠는 한도와 무관하게, 직접 저장한 콘텐츠는 최근에 저장한 것부터 남은 한도만큼. 큐에도 그 순서로 넣는다.
- **2026-12-10 결정(billing BILL-3·7)의 화면 반영 — 남은 것이 없다.** 웹(#221 — 아래 "웹의 읽기 전용 안내"), 확장(#222 — 그 아래 "확장의 읽기 전용 안내"), 모바일(#223 — 그 아래 "모바일의 읽기 전용 안내")의 문구와 안내를 모두 체험·유료·읽기 전용에 맞췄다. 어느 화면에도 "무료" 요금제나 체험 한도(300개)를 말하는 문구가 없다.
- **웹의 읽기 전용 안내 (구현됨, Issue #221, 디자인 RebomiWeb·RebomiPlan·RebomiAccount·RebomiImport):** 화면은 요금제를 보고 쓰기를 미리 막지 않는다 — 서버의 403 `PAID_PLAN_REQUIRED`를 따른다(`apps/web/src/library/labels.ts`의 `isReadOnlyRefusal`). 저장이 거부되면 `LibraryProvider`가 링크 저장 대화상자를 닫고 이유와 "구독하기"(`/app/plan`)가 달린 알림을 띄운다. 메모 수정·재노출 설정·재노출 카드의 동작이 거부되면 일반 실패 대신 이유를 보인다. 홈은 `LibraryProvider`가 홈에 들어설 때마다 받는 `GET /me`의 요금제가 `read_only`면 "오늘의 재발견" 구역을 그리지 않고 안내 카드를 둔다(요금제를 받기 전에는 뼈대만 — `ResurfacingPending`). 가져오기 화면은 읽기 전용 계정에게만 파일을 받지 않는다. 요금제 화면은 사용량을 유료에만 보이고 비교표는 체험·유료 두 열이다.
- **확장의 읽기 전용 안내 (구현됨, Issue #222, 디자인 RebomiExtension의 "읽기 전용"):** 확장은 요금제를 미리 묻지 않는다(`GET /me`를 부르지 않는다). 팝업이 보낸 저장(`POST /contents`)이 403 `PAID_PLAN_REQUIRED`로 거부됐을 때만 "저장하지 못했어요" 대신 이유와 "구독하기"를 보인다(`apps/extension/src/popup/Popup.tsx`). 버튼은 웹의 요금제 화면(`<VITE_WEB_BASE_URL>/app/plan`, `auth/login-url.ts`의 `planUrl`)을 새 탭으로 연다 — 확장 안에서는 결제하지 않는다. 저장하려던 페이지의 줄과 "다시 시도"는 없다. 다른 코드의 거부와 서버에 닿지 못한 것은 전과 같은 실패 화면이다. 확장에는 단축키·우클릭 저장이 없어(§1) 배지·알림으로 알릴 자리가 없다.
- **모바일의 읽기 전용 안내 (구현됨, Issue #223, 디자인 RebomiMobile·rebomi-kit·RebomiPlan·RebomiAccount의 앱 화면):** 앱도 요금제를 보고 쓰기를 미리 막지 않는다 — 서버의 403 `PAID_PLAN_REQUIRED`를 따른다(`apps/mobile/src/library/labels.ts`의 `isReadOnlyRefusal`). 앱 안의 저장은 Android 공유 메뉴뿐이다(링크를 넣어 저장하는 화면과 메모 수정이 앱에 없다): 거부되면 저장 화면(`share/share-overlay.tsx`)이 "저장하지 못했어요" 대신 이유와 "구독하기"를 보이고(`share-store.ts`의 `readOnly`·`shareFailureView`), 버튼은 앱에 남아 요금제 화면(`/plan`)을 연다 — 다시 보내지 않는다. 재노출 설정·홈의 메일 수신 권유·재노출 카드의 "나중에"·"재노출 중단"이 거부되면 일반 실패 대신 이유를 보인다(`changeFailureText`, 재노출 스토어의 `refused` 알림). 홈은 `billing/known-plan.ts`의 스토어가 홈 탭이 앞에 올 때마다(당겨서 새로 받을 때도) 받는 `GET /me`의 요금제가 `read_only`면 "오늘의 재발견"과 메일 권유를 그리지 않고 안내 카드와 "구독하기"를 두며 최근 저장은 그대로 보인다(`library/home-view.ts`의 `homeViewOf`). 요금제를 받기 전에는 재발견의 뼈대만 두고, 받지 못하면 전처럼 재발견을 보인다. 요금제 화면과 마이페이지의 구독 카드는 §3 "모바일의 요금제와 앱 내 결제"에 있다. **기기·에뮬레이터에서 확인하지 않았다** — 모바일 테스트로만 확인했다.
- **`GET /me/plan` (`planStatusSchema`):** `{ plan, trial, ai, subscription }`. `subscription`은 구독을 결제한 적이 있으면 `{ store, status, expiresAt, willRenew, billingIssue, managementUrl }`이고(끝난 구독도 남는다) 없으면 null이다 — 이 필드가 없는 응답도 클라이언트는 null로 읽는다. `trial`은 체험 중일 때만 `{ endsAt, daysLeft }`(남은 날은 올림, 1~14)이고 아니면 null. `plan`은 `trial`·`paid`·`read_only`다. `ai`는 `{ used, limit, resetsAt }`이고 읽기 전용은 null — 체험은 한도가 없어 `limit`과 `resetsAt`이 null이고(처리 수 `used`는 그대로 센다), 유료는 `limit`이 월 한도, `resetsAt`이 다음 달 1일 0시(UTC)다. 대상은 늘 토큰의 사용자다. 클라이언트는 `getPlanStatus()`.

**가져온 콘텐츠의 배치 처리 (구현됨, Issue #217, billing BILL-6).** 북마크 가져오기로 들어온 콘텐츠의 요약·임베딩은 Gemini Batch API로 묶어 보내고, 유료의 월 AI 처리 수에 세지 않는다. 실제 Batch API로 요청·응답 모양과 비용을 확인했다(2026-12-21) — 아래 "실제 키로 한 확인".

- **가져온 콘텐츠란** `contents.source = 'import'`인 것이다. 판정은 `apps/worker/src/batch/requests.ts`의 `isImported` 한 곳이다.
- **세지 않는다 — 배치든 바로든, 체험이든 유료든.** 가져온 콘텐츠의 요약 잡은 `ai_usage`를 올리지 않고(되돌릴 것도 없다) 유료의 한도를 보지 않는다. 임베딩 잡도 유료의 한도를 보지 않는다. 그래서 위 "AI 처리의 집행"의 `limit_waiting`은 직접 저장한 콘텐츠에만 생긴다. 재사용한 요약도 가져온 것이면 세지 않는다. 비용은 그대로 `llm_calls`에 남는다.
- **읽기 전용은 그대로다.** 대기열에 넣기 전에 요금제를 본다 — 읽기 전용 계정의 가져온 콘텐츠는 `plan_required`·`waiting`이고 대기열에 가지 않는다. **요금제는 넣을 때만 본다:** 넣은 뒤에 체험이 끝나도 그 항목은 마저 처리한다(#219에서 그대로 두기로 했다 — 위 "읽기 전용의 집행"의 "워커").
- **어디로 나가는가.** 요약 잡과 임베딩 잡은 전과 같이 콘텐츠마다 돈다. 걸러 내기(글 없음·링크 소멸·휴지통·요금제)와 재사용 확인을 마친 뒤, 모델을 부를 자리에서 갈린다:
  - **배치 대기열로:** 가져온 콘텐츠이고, 설정이 켜져 있고(`AI_BATCH_IMPORTS`와 Gemini 키), 잡에 `immediate` 표시가 없을 때. `ai_batch_items`에 한 행을 넣고 끝난다 — 상태는 `pending`("생성 중") 그대로다. **새 상태 값은 없다.**
  - **바로:** 직접 저장한 콘텐츠 전부. 가져온 것 가운데서는 YouTube 영상의 요약(영상 주소로 부르는 호출은 배치에 싣지 않는다), 임베딩 제공자가 Gemini가 아닐 때의 임베딩, 설정이 꺼져 있을 때, 배치에서 두 번 실패해 넘어온 것(`immediate`).
- **요청과 결과를 읽는 코드는 하나다.** 요약의 요청 본문은 `geminiSummaryRequestOf`, 답은 `parseGeminiSummary`(`apps/worker/src/summarizer/gemini.ts`), 임베딩의 요청은 `geminiEmbedRequestOf`, 답은 `parseGeminiBatchEmbedding`(`@rebomi/embedding`)이고 바로 부르는 호출과 배치가 함께 쓴다. 콘텐츠에 쓰는 것도 같은 함수다(`applySummaryResult`·`applyEmbeddingResult` — 상태, 요약·청크, 재사용 테이블, `llm_calls`). 배치로 만든 요약·임베딩도 재사용 테이블에 들어가 다른 사용자의 직접 저장이 쓰고, 그 반대도 된다.
- **테이블 (`packages/db`, 마이그레이션 `0032_ai_batches`):**
  - `ai_batch_items` — 배치를 기다리거나 배치에 실린 요청 하나. `kind`(`summary`·`embedding`), `content_id`·`user_id`(cascade), `status`(`queued`·`submitted`·`done`·`failed`·`dropped`), `batch_id`(배치가 지워지면 null), `position`(배치 안의 첫 요청 자리), `request_count`(요약 1, 임베딩은 청크 수), `input_hash`(보낸 입력의 해시 — 결과가 돌아왔을 때 글이 그대로인지 본다), `estimated_tokens`, `attempts`, `language`·`with_points`(요약), `error`. (`content_id`, `kind`)가 유일하다 — 콘텐츠마다 종류별로 한 행이다. **본문은 여기에 두지 않는다.** 보낼 때 콘텐츠에서 다시 읽는다.
  - `ai_batches` — 제공자에 보낸 배치 하나. `kind`, `model`, `state`(`submitting`·`submitted`·`applied`·`failed`), `provider_name`(제공자가 준 이름 `batches/…`), `request_count`, `estimated_tokens`, `submitted_at`·`deadline_at`·`finished_at`, `error`. 행의 ID를 제공자에 표시 이름(`display_name`)으로 보낸다.
  - `llm_calls.batch` — 배치로 부른 호출이면 true. 비용은 배치 가격(표준의 절반)으로 셈해 적는다.
- **`ai-batch` 잡 (pg-boss 큐 `ai-batch`, 5분마다 — 매시 2·7·12…분).** `apps/worker/src/jobs/ai-batch.ts`. Gemini 키가 있으면 설정이 꺼져 있어도 돈다(아래 "꺼져 있을 때"). 한 번에 세 가지를 차례로 한다:
  1. **복구.** `submitting`으로 10분 넘게 남은 배치는 보내다 죽은 것이다. 제공자의 배치 목록에서 표시 이름으로 찾아, 있으면 이름을 적고 `submitted`로 이어 가고(다시 보내지 않는다), 없으면 항목을 대기열로 되돌린다(시도 횟수는 그대로).
  2. **결과 확인.** `submitted`인 배치를 제공자에 묻는다. 끝났으면 항목마다 결과를 반영하고 배치를 `applied`로 닫는다. 통째로 실패·만료·취소됐으면 `failed`로 닫고 모든 항목을 다시 시도한다. 기한(`AI_BATCH_DEADLINE_HOURS`, 기본 30시간 — 제공자의 목표는 24시간, 만료는 48시간)이 지나도 끝나지 않으면 취소를 청하고 같은 방식으로 닫는다.
  3. **제출.** 종류마다 기다리는 항목이 50개 이상이거나 가장 오래된 것이 30분을 넘으면 오래된 것부터 한 배치로 보낸다(실행마다 종류별로 하나). 상한은 요약 300건·임베딩 1,000청크·요청 본문 15MB(제공자의 인라인 상한은 20MB)이고, 끝나지 않은 배치들의 입력 토큰 어림(글자 수 × 0.7)의 합이 `AI_BATCH_SUMMARY_TOKEN_BUDGET`·`AI_BATCH_EMBED_TOKEN_BUDGET`을 넘지 않게 싣는다 — 제공자의 대기 토큰 한도에 걸리지 않게 하는 것이다. 보내기 직전에 콘텐츠를 다시 읽는다: 그사이 지워졌거나 휴지통에 갔거나 링크가 죽었거나 다른 길로 끝났으면 싣지 않고, 재사용할 것이 생겼으면 그것을 쓰고 끝낸다.
- **결과의 반영.** 항목의 결과는 배치 안의 자리로 찾고, 제공자가 열쇠(`metadata.key` — 항목 ID, 임베딩은 `항목 ID:청크 번호`)를 돌려주면 열쇠가 맞는지 확인하며, 맞지 않으면 열쇠로 찾는다(`pickBatchResult`). 반영은 항목마다 따로 트랜잭션이다 — 한 항목의 실패가 다른 항목을 막지 않는다. 쓰기 전에 콘텐츠를 다시 읽는다:
  - 콘텐츠가 지워졌으면 항목도 없다(cascade) — 결과를 버린다.
  - 상태가 더는 `pending`이 아니거나(다른 길로 끝남), 휴지통·링크 소멸로 대상이 아니게 됐으면 쓰지 않고 항목을 `dropped`로 닫는다.
  - 글이 바뀌어 입력 해시가 다르면(링크 확인이 새 본문을 가져옴) 옛 글의 결과를 쓰지 않고 항목을 대기열로 되돌려 지금의 글로 다시 보낸다. 시도 횟수는 올리지 않는다.
  - 버린 결과도 호출은 일어났으므로 `llm_calls`에 남긴다(`batch: true`, 콘텐츠를 가리키지 않음).
  - 임베딩은 청크가 모두 성공해야 쓴다. 하나라도 실패하면 항목 전체를 다시 시도한다 — 청크를 일부만 넣지 않는다. 답에 토큰 수가 없으면 보낼 때의 어림으로 비용을 적는다.
- **실패.**
  - **다시 해도 같은 것** — 항목의 오류가 `INVALID_ARGUMENT`, 프롬프트가 막힘, 안전 정책으로 끊김: 콘텐츠를 `failed`로 적는다(바로 부를 때와 같다).
  - **그 밖의 것** — 항목의 다른 오류, 잘린 답, 깨진 JSON, 빈 요약, 배치가 통째로 실패·만료·취소·기한 초과, 제공자가 배치를 거절(4xx): 시도 횟수를 1 올린다. 2 미만이면 대기열로 되돌려 다음 배치에 싣고, 2가 되면 **바로 처리하는 큐로 넘긴다**(`content-summarize`·`content-embed`에 `{ contentId, immediate: true }`). 거기서는 그 잡의 재시도 규칙을 따른다. 콘텐츠는 그동안 `pending`이다.
  - **제공자가 요청 제한(429)·서버 오류(5xx)로 받지 않음:** 항목을 그대로 두고 만들던 배치 행을 지운다. 다음 실행에서 다시 보낸다. 시도 횟수를 올리지 않는다.
  - **보냈는지 알 수 없음(연결이 끊김·시간 초과):** 배치를 `submitting`으로 둔다. 10분 뒤 복구가 판정한다.
- **`ai-backlog`와의 관계.** 가져온 콘텐츠는 남은 한도와 무관하게 다시 연다: 읽기 전용이 아닌 사용자의 `plan_required`·`limit_waiting`인 가져온 콘텐츠는 한도가 0이어도 `pending`으로 돌려 요약 큐에 넣고(실행마다 사용자당 500개까지), 남은 한도는 직접 저장한 것에만 쓴다. 유료가 한도를 다 썼을 때 `plan_required`를 `limit_waiting`으로 바꾸는 것도 직접 저장한 것만이다. 기다리는 임베딩도 가져온 것은 한도가 찼어도 요약이 기다리지 않으면 보낸다. 다시 열린 잡은 위 규칙대로 배치 대기열로 간다.
- **꺼져 있을 때 (`AI_BATCH_IMPORTS=false`, 기본).** 가져온 콘텐츠도 바로 처리한다(표준 가격). 세지 않는 것은 같다. 켰다가 끄면 `ai-batch`가 기다리던 항목을 바로 처리하는 큐로 넘기고(`dropped`, 실행마다 500개까지), 이미 보낸 배치의 결과는 끝까지 받는다. 임베딩 제공자가 Gemini가 아니면 임베딩만 같은 식으로 바로 간다. Gemini 키가 없으면 `ai-batch`는 돌지 않는다.
- **얼마나 늦는가.** 모이기를 기다리는 시간(최대 30분 + 실행 간격 5분)에 제공자의 처리 시간(목표 24시간, 대개는 더 빠르다고 문서에 있다)이 더해진다. 그동안 콘텐츠는 "생성 중"이고 키워드 검색과 목록에는 바로 나온다. 최악은 배치 두 번의 기한(30시간씩) 뒤에 바로 처리로 넘어가는 경우다.
- **제공자 호출은 인터페이스 뒤에 있다.** `GeminiBatchClient`(`apps/worker/src/batch/types.ts` — 요약 배치 만들기, 임베딩 배치 만들기, 조회, 취소, 표시 이름으로 찾기), REST 구현(`gemini-batch.ts` — `fetch`, SDK 없음, 요청을 본문에 싣는 인라인 방식), 테스트용 가짜(`fake.ts`). 실제 구현은 워커의 `main.ts`만 만든다.
- **계정·콘텐츠를 지우면** `ai_batch_items`가 함께 지워진다(cascade). 이미 제공자에 보낸 배치는 취소하지 않는다 — 결과가 와도 쓸 항목이 없어 버려진다. `ai_batches` 행에는 사용자·콘텐츠·글이 없다. 배치로 보내는 글은 바로 부를 때 보내는 글과 같다.
- **실제 키로 한 확인 (2026-12-21) — 배치가 만들어지고 결과를 그대로 읽는다.** 2026-12-10에는 개발용 Gemini 키로 배치를 만드는 요청이 HTTP 400 `FAILED_PRECONDITION`으로 거절됐다 — 키의 프로젝트가 무료 등급이었다. 프로젝트를 유료 등급으로 올린 뒤 같은 키로 `summary:cost --batch`(요청 15개)와 `embedding:cost --batch`(요청 75개)를 돌렸고, REST 구현은 고치지 않았다. 확인한 것:
  - **만들기:** `POST models/{모델}:batchGenerateContent`·`:asyncBatchEmbedContent`의 답은 `{ name: "batches/…", metadata: { state, displayName, batchStats, … } }`다. 목록(`GET batches`)은 `operations` 아래에 같은 모양으로 오고 표시 이름으로 찾아진다.
  - **상태 이름:** `BATCH_STATE_PENDING` → `BATCH_STATE_RUNNING` → `BATCH_STATE_SUCCEEDED`. `metadata.state`에 있고, 끝나면 맨 위에 `done: true`가 붙는다.
  - **결과의 위치:** `response.inlinedResponses.inlinedResponses[]`이고 같은 목록이 `metadata.output.inlinedResponses.inlinedResponses[]`에도 있다 — 요약도 임베딩도 같은 이름이다(`inlinedEmbedContentResponses`는 오지 않았다). 항목은 `{ response, metadata: { key } }`다.
  - **순서와 열쇠:** 결과는 요청 순서대로 왔고 열쇠를 모두 돌려줬다(15/15, 75/75).
  - **요약:** `responseJsonSchema`가 배치에서도 받아들여져 15건 모두 같은 파서(`parseGeminiSummary`)로 읽혔다. `usageMetadata`에 입력·출력 토큰 수가 온다.
  - **임베딩:** 항목마다 `embedding.values`(1024개)와 `usageMetadata.promptTokenCount`가 온다.
  - **걸린 시간:** 두 배치 모두 약 3분(예시 요청 수십 개일 때다 — 큰 배치의 시간은 재지 않았다).
  - **확인하지 않은 것:** 항목 하나만 실패한 배치의 모양, 통째로 실패·만료·취소된 배치의 모양, 취소 호출, 대기 토큰 한도에 걸렸을 때의 답. 그리고 `ai-batch` 잡을 실제 키와 DB로 처음부터 끝까지 돌려 보지는 않았다 — 실제 답으로 확인한 것은 REST 구현과 두 파서이고, 잡은 가짜 제공자로 한 테스트다. 끝나기 전에 스크립트가 멈추면 출력된 배치 이름으로 `--batch --resume batches/…`를 붙여 이어서 본다.

**구독 상태 (구현됨 — 서버, Issue #99, billing BILL-4).** 웹의 요금제 화면과 결제는 아래 "웹의 요금제 화면"에, 모바일의 요금제 화면과 앱 내 결제는 §3 "모바일의 요금제와 앱 내 결제"에 있다.

- **누가 결제를 하는가:** 서버가 아니다. 웹은 Paddle, 앱은 App Store·Google Play가 결제하고, RevenueCat이 그 구매를 하나의 권한(entitlement, 식별자 `paid`)으로 모은다(2026-12-07 사용자 결정 — §9). **서버는 RevenueCat만 본다.** Paddle·스토어의 웹훅을 직접 받지 않고, 결제 수단·영수증·금액을 저장하지 않는다. RevenueCat의 사용자 ID(app user id)는 우리 계정 ID(`users.id`)다.
- **하는 일은 하나다 — 다시 읽어 맞춘다 (`@rebomi/billing`의 `syncSubscription`).** RevenueCat REST API v1 `GET /v1/subscribers/{계정 ID}`로 그 계정의 지금 권한을 읽어 `subscriptions` 행과 `users.paid_since`를 덮어쓴다. 계기는 셋이고 결과는 같다:
  - **결제 직후 — `POST /billing/sync`(인증).** 클라이언트가 결제를 마치면 부른다. 웹훅을 기다리지 않는다. 본문이 없고 대상은 토큰의 사용자다 — 클라이언트가 "결제했다"고 말해도 믿지 않고, RevenueCat이 그 구매를 알아야 유료가 된다. `GET /me/plan`과 같은 모양으로 답한다. 사용자당 1분에 20번. RevenueCat을 읽지 못하면 502 `BILLING_PROVIDER_FAILED`이고 요금제는 그대로다.
  - **웹훅 — `POST /billing/webhooks/revenuecat`.** 갱신·해지·만료·환불·결제 실패·계정 간 이전을 받는다. RevenueCat 대시보드에 넣은 Authorization 헤더 값(`REVENUECAT_WEBHOOK_AUTH`)과 같아야 한다(아니면 401). 이벤트에서는 **어느 계정인지만** 읽고(`app_user_id`·`original_app_user_id`·`aliases`·`transferred_from`·`transferred_to` 가운데 우리 계정인 것) 상품·만료 시각은 읽지 않는다 — 그 계정을 RevenueCat에서 다시 읽는다. 순서가 뒤바뀐 이벤트, 놓친 이벤트, 위조된 내용에 흔들리지 않는다. 처리를 마친 이벤트의 `id`를 `billing_webhook_events`에 적고 같은 `id`가 다시 오면 건너뛴다(RevenueCat의 재시도는 같은 `id`를 쓴다). 다시 읽지 못하면 500으로 답하고 `id`를 적지 않아 RevenueCat이 다시 보낸다.
  - **주기 확인 — 워커의 `billing-reconcile` 큐(매시 50분).** 끝날 시각(`expires_at`)이 지났는데 아직 유료인 계정을 다시 읽는다. 만료 웹훅을 놓쳐도 구독이 끝난 계정은 읽기 전용이 된다. 끝날 시각이 지났다고 바로 읽기 전용으로 바꾸지 않는다 — 갱신됐을 수 있어 RevenueCat에 묻는다. 읽지 못하면 유료로 둔 채 다음 실행에서 다시 본다. 처리한 웹훅의 기록 가운데 90일이 지난 것도 여기서 지운다.
- **요금제와 구독은 다른 축이다.** 요금제는 전과 같이 `planAt`이 `users.paid_since`로 정한다(유료가 체험보다 앞선다). 동기화는 권한이 유효하면(끝나는 시각이 지금보다 뒤) `paid_since`를 채우고 — 이미 채워져 있으면 그대로 둔다 — 끝났으면 비운다. `subscriptions`(사용자마다 한 행: 결제한 곳 `store`, 상품, 끝나거나 갱신되는 시각 `expires_at`, 자동 갱신 여부 `will_renew`, 결제 실패 시각, 관리 주소, RevenueCat이 답한 시각 `synced_at`)는 화면에 보일 것과 주기 확인이 볼 것만 담는다. 구독이 끝나도 행은 남는다. 늦게 도착한 옛 답(`synced_at`보다 앞선 것)은 버린다.
- **끝나는 시각은 RevenueCat이 준 권한의 `expires_date` 그대로다.** 해지를 예약하면 그때까지 유료다. 환불·결제 실패·유예 기간에 우리가 따로 정한 규칙은 없다 — RevenueCat이 권한을 끝낸 시각에 읽기 전용이 된다(유예 기간의 끝 `grace_period_expires_date`를 따로 더하지 않는다). 이 부분의 제품 정책은 정해지지 않았다.
- **구독이 끝나면** `paid_since`만 비운다. 콘텐츠·요약·임베딩은 건드리지 않는다. 그 뒤의 일은 위 "AI 처리의 집행"이 한다: 새로 저장한 것은 `plan_required`가 되고, 기다리던 것은 `ai-backlog`가 "유료 기능"으로 바꾼다. **유료가 되면** 밀린 콘텐츠를 `ai-backlog`(매시 5분)가 요약·임베딩 큐로 보낸다 — 결제 쪽은 큐를 건드리지 않는다.
- **결제가 넣지 않은 유료는 결제가 거두지 않는다.** RevenueCat이 그 계정의 권한을 전혀 모르고 `subscriptions` 행도 없으면 `paid_since`를 건드리지 않는다(운영자가 DB에서 직접 준 유료).
- **샌드박스 결제**로 얻은 권한은 기본으로 유료로 보지 않는다(`BILLING_ALLOW_SANDBOX`, 개발·스테이징에서만 켠다).
- **계측:** 유료가 아니던 계정이 유료가 되면 `subscription_started` 이벤트를 남긴다 — 직전의 요금제(`from`: `trial`/`read_only` — 2026-12-10 전의 기록에는 `free`), 결제한 곳(`store`), 그 계정의 첫 구독인지(`first`). 같은 구독의 갱신은 `paid_since`가 이미 차 있어 남지 않는다.
- **공개 설정 — `GET /billing/config`(인증 없음, `billingConfigSchema`):** 결제가 열려 있는지(`enabled`), 가격 표시 글자(`monthlyPriceLabel` — 가격은 설정값이다. 월 $5.99로 정했다 — billing §7), 웹 결제에 넣을 Paddle 환경·client-side token·price ID, 앱 내 결제에 넣을 RevenueCat 공개 SDK 키와 권한 식별자. 비밀값은 없다. 웹은 Paddle 결제 화면을 열 때 custom data에 `rebomi_user_id`(`PADDLE_APP_USER_ID_KEY`)로 계정 ID를 넣는다 — RevenueCat이 그것으로 구매를 계정에 잇는다.
- **설정이 없으면 꺼진다.** `REVENUECAT_SECRET_API_KEY`가 없으면 api와 워커는 뜨고, 설정은 `enabled: false`, 동기화와 웹훅은 503 `BILLING_NOT_CONFIGURED`이고 주기 확인은 돌지 않는다. `REVENUECAT_WEBHOOK_AUTH`가 없으면 웹훅만 503이다 — 확인할 수 없는 요청으로 요금제를 바꾸지 않는다.
- **외부 호출은 인터페이스 뒤에 있다.** `BillingProvider`(`getEntitlement(userId)`), RevenueCat 구현(`fetch`, SDK 없음, 10초 제한), 테스트용 가짜. 실제 구현은 `server.ts`와 워커의 `main.ts`만 만든다. **실제 RevenueCat·Paddle·스토어 계정으로는 확인하지 못했다** — 계정이 아직 없다. 계정에서 할 일은 [결제 설정 문서](workflow/billing-setup.md)에 있다.
- **계정을 삭제하면** `subscriptions` 행이 함께 지워진다(cascade). 스토어·Paddle의 구독 자체는 끊기지 않는다 — 사용자가 결제한 곳에서 해지해야 한다. 이 안내는 화면의 몫이고 아직 없다.
- **웹의 요금제 화면 (구현됨, Issue #99 웹, 디자인 RebomiPlan):** `/app/plan`, `apps/web/src/billing/plan-screen.tsx`. 마이페이지의 구독 카드(요금제 이름, 한 줄 설명, 링크)와 읽기 전용 안내의 "구독하기"(홈, 저장이 거부됐을 때의 알림, 가져오기 화면 — #221)에서 들어온다.
  - **보이는 것:** `GET /me/plan`의 요금제(체험·유료·읽기 전용), 체험의 남은 날, 유료면 이번 달 AI 처리 수와 한도, 구독(다음 갱신일이나 끝나는 날, 해지 예약, 결제 문제, 결제한 곳). 체험에는 한도가 없어 사용량을 보이지 않는다(#221). 가격은 `GET /billing/config`의 `monthlyPriceLabel`이고 없으면 가격 줄이 없다. 비교표는 체험·유료 두 열이다. 유료의 월 한도는 유료면 서버가 준 수이고, 아니면 계약에 없어 화면에 적어 둔 수(`PAID_AI_MONTHLY_LIMIT` = 1,000, `@rebomi/core`의 `AI_LIMITS.paid`와 같아야 한다)다.
  - **결제는 Paddle.js의 오버레이 결제 화면이 한다.** 공식 래퍼 `@paddle/paddle-js`(1.6.6, Apache-2.0)가 Paddle의 CDN(`https://cdn.paddle.com/paddle/v2/paddle.js`)에서 스크립트를 받는다 — 결제 버튼을 처음 누를 때다. `GET /billing/config`의 `paddle`로 초기화하고(환경은 sandbox일 때만 정한다) `Paddle.Checkout.open`에 가격 하나와 `customData: { rebomi_user_id: 계정 ID }`를 넘긴다. Paddle.js는 인터페이스(`CheckoutGateway`, `apps/web/src/billing/checkout.ts`) 뒤에 있고 테스트는 가짜로 바꾼다. 저장소에는 CSP 설정이 없다 — 두게 되면 Paddle의 도메인을 허용해야 한다.
  - **결제 뒤:** `checkout.completed` 이벤트를 받으면 `POST /billing/sync`를 부르고, 답이 유료가 아니면 1.5·2.5·4·6초 뒤에 다시 부른다(모두 다섯 번). 그래도 아니면 "결제는 됐고 반영 중"이라고 알리고 "다시 확인"을 둔다 — 그동안 결제 버튼은 없고, 이 상태는 `localStorage`(`rebomi.billing.pending`, 24시간)에 적어 떠났다 돌아와도 이어진다. 결제 화면이 닫히거나(`checkout.closed`) 결제가 실패하면(`checkout.payment.failed`) 서버에 묻지 않고 요금제는 그대로다. 화면은 결제가 됐다고 스스로 유료로 바꾸지 않는다 — 판정은 서버가 한다.
  - **요금제를 화면들이 나눠 쥐지 않는다.** 마이페이지·가져오기 화면은 열 때마다 `GET /me`(마이페이지는 `GET /me/plan`도)를 받으므로, 유료가 된 뒤에 열면 유료로 보인다.
  - **구독 관리:** Paddle 구독은 `subscription.managementUrl`(고객 포털)로 보낸다(`https` 주소만 링크로 만든다). App Store·Google Play 구독은 웹에서 바꿀 수 없다고 알리고, 주소가 있으면 스토어의 구독 화면으로 보낸다.
  - **꺼져 있을 때:** `enabled: false`이거나 `paddle`이 null이면 결제 버튼 대신 준비 중이라고 알린다.
  - **실제 Paddle 결제로는 확인하지 못했다** — 계정이 없다. Paddle.js에 넘기는 모양은 Paddle 문서로 확인했고(2026-12-07), 가짜 결제 화면으로 테스트했다.

목표 단위 경제: 유료 사용자 1인당 월 AI 비용 ≤ 구독료의 15%. 건당 비용은 Phase 2에서 측정해 기록한다.

**임베딩 1건당 비용 (2026-12-04 측정, Issue #75).** `gemini-embedding-2`(입력 100만 토큰당 $0.20, 유료 Standard), 1024차원, 위 청크 규칙으로 예시 글을 실제 호출해 응답의 토큰 수로 쟀다(`pnpm --filter @rebomi/worker embedding:cost` — CI에서 돌지 않는다).

| 예시 | 본문 글자 수 | 청크 | 입력 토큰 | 1건 비용 | 1,000건 |
| --- | --- | --- | --- | --- | --- |
| 본문 없음(제목·설명) | 0 | 1 | 25 | $0.000005 | $0.005 |
| 한국어 짧은 글 | 667 | 1 | 452 | $0.00009 | $0.09 |
| 영어 글 | 5,169 | 7 | 1,275 | $0.00026 | $0.26 |
| 한국어 긴 글 | 8,124 | 10 | 6,262 | $0.00125 | $1.25 |
| 한·영 혼합 긴 글 | 12,018 | 16 | 5,442 | $0.00109 | $1.09 |
| 청크 상한에 닿는 글(20만 자) | 200,068 | 40 | 25,979 | $0.0052 | $5.20 |

- 한국어는 1글자에 약 0.67토큰, 영어는 약 0.21토큰이다. 겹침과 청크마다 붙는 제목 때문에 임베딩하는 글자 수는 본문보다 15~20% 많다.
- 유료 한도(월 1,000건)를 전부 한국어 긴 글로 채우면 월 약 $1.3, 전부 청크 상한에 닿으면 월 약 $5.2다. 청크 상한(40)이 건당 비용의 천장이다 — 한도와 가격을 정할 때 함께 본다.
- bge-m3는 직접 띄우므로 건당 비용이 없고 서버 비용이 든다. 재지 않았다(운영 호스팅 미정).
- 예시 글은 스크립트에 든 글이다. 실제 저장 콘텐츠의 길이 분포로 잰 값이 아니다.

**요약 1건당 비용 (2026-12-07 측정).** `gemini-3.5-flash-lite`(100만 토큰당 입력 $0.30, 출력 $2.50, 유료 Standard). 임베딩과 같은 예시 글을 요약 잡과 같은 규칙(입력 상한 8,000자, 1,500자 미만은 핵심 포인트 없음)으로 실제 호출했다. 예시마다 세 번 부른 평균이다(`pnpm --filter @rebomi/worker summary:cost` — CI에서 돌지 않는다).

| 예시 | 본문 글자 수 | 보낸 글자 수 | 핵심 포인트 | 입력 토큰 | 출력 토큰 | 1건 비용 | 1,000건 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 한국어 짧은 글 | 667 | 667 | 없음 | 455 | 77 | $0.00033 | $0.33 |
| 영어 글 | 5,169 | 5,169 | 있음 | 1,198 | 218 | $0.00090 | $0.90 |
| 한국어 긴 글 | 8,124 | 8,000 | 있음 | 4,289 | 229 | $0.00186 | $1.86 |
| 한·영 혼합 긴 글 | 12,018 | 8,000 | 있음 | 2,608 | 210 | $0.00131 | $1.31 |
| 20만 자 글 | 200,068 | 8,000 | 있음 | 4,289 | 235 | $0.00187 | $1.87 |

- 입력 상한(8,000자) 때문에 글 요약의 건당 비용은 한국어 기준 약 $0.0019가 천장이다. 출력은 건당 200토큰 남짓으로 비용의 30% 안팎이다.
- **요약 + 임베딩, 글 1건:** 짧은 글 약 $0.0004, 영어 글(5천 자) 약 $0.0012, 한국어 긴 글(8천 자) 약 $0.0031, 가장 비싼 글(20만 자 — 요약은 상한에서 잘리고 임베딩은 40청크) 약 $0.0071.
- **한도를 다 썼을 때의 월 비용.** 이 표를 보고 유료 한도를 월 3,000건에서 1,000건으로 줄이고 가격을 월 $5.99로 정했다(2026-12-07, billing §7):

  | | 전부 짧은 글 | 전부 영어 글 | 전부 한국어 긴 글 | 전부 가장 비싼 글 |
  | --- | --- | --- | --- | --- |
  | 유료 월 1,000건 | $0.4 | $1.2 | $3.1 | $7.1 |
  | (잠정이던 월 3,000건) | $1.3 | $3.5 | $9.3 | $21.2 |
  | 체험 300건 | $0.13 | $0.35 | $0.93 | $2.1 |

- **영상은 따로다.** YouTube 영상 요약은 길이에 비례한다 — 초당 약 38토큰(§5, 2026-12-04 측정)이라 10분에 약 $0.007, 1시간에 약 $0.04, 상한인 3시간에 약 $0.12다. 한도는 건수로만 세므로 영상만 저장하면 글보다 한 자릿수 이상 비싸다. 지금은 영상도 1건으로 세고, 출시 뒤 실제 비용 기록을 보고 따로 셀지 다시 정한다(2026-12-07 결정, billing §7).
- **배치 1건당 비용 (2026-12-21 측정, Issue #217).** 같은 예시 글을 Gemini Batch API로 보내 실제 답의 토큰 수로 쟀다(`summary:cost --batch`는 예시마다 세 번의 평균, `embedding:cost --batch`). 가격은 표준의 절반이다(`gemini-3.5-flash-lite` 100만 토큰당 입력 $0.15·출력 $1.25, `gemini-embedding-2` 입력 $0.10). 토큰 수는 바로 부를 때와 같았다(요약의 출력 토큰만 호출마다 조금 다르다).

  | 예시 | 요약 입력 토큰 | 요약 출력 토큰 | 요약 1건 | 임베딩 청크 | 임베딩 입력 토큰 | 임베딩 1건 | 합계 1건 | 1,000건 |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | 본문 없음 (제목·설명) | — | — | — | 1 | 25 | $0.000003 | $0.000003 | $0.003 |
  | 한국어 짧은 글 | 455 | 81 | $0.00017 | 1 | 452 | $0.00005 | $0.00022 | $0.22 |
  | 영어 글 | 1,198 | 222 | $0.00046 | 7 | 1,275 | $0.00013 | $0.00059 | $0.59 |
  | 한국어 긴 글 | 4,289 | 219 | $0.00092 | 10 | 6,262 | $0.00063 | $0.00154 | $1.54 |
  | 한·영 혼합 긴 글 | 2,608 | 258 | $0.00071 | 16 | 5,442 | $0.00054 | $0.00126 | $1.26 |
  | 20만 자 글 | 4,289 | 234 | $0.00094 | 40 | 25,979 | $0.00260 | $0.00353 | $3.53 |

  바로 처리할 때(위 "요약 + 임베딩, 글 1건")의 절반이다. 코드가 `llm_calls`에 적는 배치 비용도 같은 가격으로 셈한다. 청구서의 금액과 대조하지는 않았다.
- 검색어 임베딩은 검색 한 번에 수십 토큰이라 위 수치에 넣지 않았다.
- 예시 글로 잰 값이다. 실제 사용자가 한 달에 몇 건을, 어떤 길이로 저장하는지는 아직 모른다 — 출시 뒤 `ai_usage`와 요약 잡의 비용 기록으로 다시 본다.

## 8. 개인정보

- **대기 명단 설문 응답 — 2026-12-30에 없앴다 ([waitlist](features/waitlist.md) §5).** 랜딩의 설문과 `PUT /waitlist/responses/:id`(API 서버), `/api/waitlist/responses/:id`(웹), 계약·클라이언트의 해당 부분을 지웠다. 웹은 이제 DB에 직접 닿지 않는다(`@rebomi/db` 의존도 뺐다). **`waitlist_responses` 테이블과 받아 둔 행은 남아 있다** — 고지한 대로 받은 날부터 1년 보관하고 운영자가 손으로 지운다. 아래는 2026-12-30까지의 동작이고 이력으로 남긴다. Vercel Firewall의 규칙 `waitlist rate limit`과 Vercel의 `DATABASE_URL`은 이제 쓰이지 않는다(대시보드에 남아 있다 — 지우는 것은 사용자 몫).
  - (이력) `PUT /waitlist/responses/:id`는 로그인 없이 받는다. `:id`는 브라우저가 만든 UUID이고, 요청은 지금까지의 답 전체다 — 없으면 만들고 있으면 덮어쓴다(보내지 않은 답은 비운다). 이메일만 예외로, 이메일 없는 요청은 저장된 이메일을 지우지 않는다. 성공은 본문 없는 204다.
  - 저장된 이메일과 답을 돌려주는 경로는 없다. ID를 아는 쪽은 그 응답을 덮어쓸 수 있을 뿐 읽을 수 없다.
  - `waitlist_responses`는 `users`와 무관하다. 이메일은 앞뒤 공백을 떼고 소문자로 저장하며 유일하지 않다. 답은 화면 문구가 아닌 고정 키이고(`api-contract`의 `WAITLIST_*`), DB의 check 제약이 같은 목록을 강제한다. 질문 넷은 모두 하나만 고르고, 답이 `other`일 때만 방문자가 적은 글(`…_other`, 500자까지)이 함께 남는다. 방문자가 본 언어·헤드라인·히어로 그림도 남는다. 방문자가 타고 온 주소의 유입 파라미터 셋(`utm_source`·`utm_medium`·`utm_campaign` → `utm_source`·`utm_medium`·`utm_campaign` 컬럼, 각 100자까지, 없으면 null)도 응답과 함께 남는다 — 랜딩 페이지가 서버에서 주소를 읽어 모든 저장 요청에 싣는다(WAIT-13). 랜딩의 방문 수는 Vercel Web Analytics(`@vercel/analytics`, 랜딩 레이아웃에만 붙임)로 본다. 쿠키와 개인 식별이 없고, 로그인한 화면(`/app`)에는 붙이지 않는다.
  - 요청 제한: 이 경로에만 IP당 1분 60회(`@fastify/rate-limit`, 메모리 저장 — API 인스턴스가 여럿이면 인스턴스마다 따로 센다). 넘으면 429 `RATE_LIMITED`. 요청 본문은 4KB까지다. 프록시 뒤에 배포할 때는 `TRUST_PROXY=true`로 프록시가 넘긴 주소를 요청자로 본다 — 직접 노출된 서버에서 켜면 주소를 속여 제한을 피할 수 있다.
  - **웹의 `/api` (2026-11-19, waitlist WAIT-11):** 배포된 랜딩은 API 서버 없이 뜬다. 같은 계약의 `PUT /api/waitlist/responses/:id`가 웹(Next.js route handler, `apps/web/src/server/`)에 있고 `@rebomi/db`로 직접 저장한다 — 웹이 DB에 닿는 곳은 이것 하나다. 요청을 저장할 값으로 바꾸는 규칙(`waitlistAnswersOf`)은 `api-contract`에 한 번만 있고 두 서버가 함께 쓴다. 웹은 서버 환경변수 `DATABASE_URL`이 있을 때만 이 경로로 저장하고(없으면 503), 랜딩이 어디로 보낼지는 `NEXT_PUBLIC_API_BASE_URL`이 정한다 — 로컬은 API 서버, 배포는 자기 오리진의 `/api`. 이 경로에는 메모리 요청 제한이 없다(서버리스 인스턴스는 메모리를 나누지 않는다). 제한은 배포 쪽 방화벽에서 건다 — Vercel Firewall의 규칙 `waitlist rate limit`: 경로에 `/api/waitlist/`가 들어 있으면 IP당 60초에 60회, 넘으면 429(2026-11-19 설정. 코드가 아니라 Vercel 대시보드에 있다).
  - **수집 고지와 보관 (2026-11-19, waitlist WAIT-12):** 이메일 단계에 수집 항목·목적·보관 기간(1년)·삭제 요청 주소를 적는다. 1년이 지난 응답은 운영자가 손으로 지운다 — 자동으로 지우는 작업은 두지 않는다(2026-11-30 결정).
  - **웹의 랜딩 (`apps/web/src/landing/`, 2026-11-17):** `/`는 요청마다 서버에서 그린다 — 헤드라인과 히어로 그림을 `?h=`·`?hero=`로 정하기 때문이다. 언어는 지금 영어 고정이다(`LANDING_LOCALE`, 2026-11-20 — 그 전에는 `Accept-Language`로 골랐다). 등록 대화상자만 브라우저에서 돌고, 저장 요청은 브라우저가 `api-client`로 직접 보낸다(로컬은 API 서버, 배포는 웹의 `/api`). 응답 ID는 대화상자가 처음 열릴 때 브라우저가 만들어 페이지가 떠 있는 동안만 쥔다(저장소에 두지 않는다). 저장 요청은 한 번에 하나만 보내고, 보내는 중에 답이 바뀌면 끝난 뒤 최신 상태를 한 번 더 보낸다 — 요청마다 답 전체를 싣기 때문에 순서가 바뀌어 도착하면 옛 답이 새 답을 덮는다.
  - **웹의 최상위 레이아웃은 셋이다.** `(legal)`(`/privacy`, `/terms`)은 세션 제공자 없이 디자인 토큰만 쓴다 — 아래 "개인정보처리방침과 이용약관". `(site)`(랜딩)는 Tailwind와 디자인 토큰(`globals.css`, 톤 "웜 페이퍼", 라이트·다크는 기기 설정)을 쓰고, `(product)`(`/login`, `/app`)는 아직 인라인 스타일이라 Tailwind를 불러오지 않는다. 그쪽에 디자인을 입힐 때 합친다. 두 레이아웃 사이를 오가면 페이지 전체를 새로 불러온다.

- 클라이언트 캡처는 로그인·페이월 뒤 본문까지 서버에 저장한다. 캡처 전 안내는 두지 않고, 저장 결과의 추출 수준 표시와 스토어 등록정보·개인정보처리방침으로 알린다([capture](features/capture.md) §5 "본문 저장 고지", 2026-11-13 결정 — 원문 11.8의 사전 안내를 대체).
- 서버가 가져온 페이지의 원본 HTML은 저장하지 않는다. 추출한 본문 텍스트만 저장하고, 콘텐츠를 지우면 함께 지운다.
- 외부 AI로 본문을 보낼 때의 데이터 정책을 명시한다. `EMBEDDING_PROVIDER=gemini`이면 체험·유료 사용자의 **검색어**도 Gemini API로 나간다(Issue #76 — 검색어 임베딩. 서버에는 검색어를 저장하지도 로그에 남기지도 않는다). 지금 본문이 나가는 곳은 Gemini API다: 요약(본문 앞 8,000자, YouTube는 영상 주소)과, `EMBEDDING_PROVIDER=gemini`일 때의 임베딩(본문 앞 약 3만 4천 자의 청크와 제목). bge-m3는 직접 띄운 서버라 밖으로 나가지 않는다. 개인정보처리방침(`/privacy`)의 "함께 처리하는 곳"에 Gemini로 보내는 것(검색어 포함)을 적었다(아래 "개인정보처리방침과 이용약관").
- **개인정보처리방침과 이용약관 (구현됨 — 2026-12-23 확정, Issue #62, [capture](features/capture.md) §5 "본문 저장 고지"):** 웹의 `/privacy`와 `/terms`. 로그인 없이 열린다 — 최상위 레이아웃 `(legal)`에 세션 제공자가 없고 API에 닿지 않는다. 주소는 로그인 화면과 스토어 등록정보가 가리키므로 바꾸지 않는다.
  - **문구는 초안이고 법률 검토를 받지 않았다.** `apps/web/src/legal/copy.ts`에 한국어·영어가 있고, 문서에 정해진 사실만 적었다: 페이지 본문 수집(capture §5), 본문이 Gemini로 나가는 것과 문의 메일이 Resend를 거치는 것(이 절, §9), 휴지통은 자동으로 비우지 않음(library LIB-9), 계정 삭제는 즉시이고 LLM 비용 기록은 참조만 비운 채 남음(이 절), 행동 기록·문의·대기 명단의 1년 보관(§6, mypage D-21, waitlist WAIT-12), 요금제의 종류와 14일 체험(billing). 이 사실이 바뀌면 `copy.ts`를 함께 고친다.
  - **확정한 것 (2026-12-23 결정):** 시행일은 2026-12-23이고 "초안"·"준비 중" 표시는 없다. 법 조항에 맞춰 썼지만 변호사의 검토를 받은 것은 아니다.
    - **나이:** 만 14세 이상만 가입한다(개인정보 보호법 제22조의2). 나이를 따로 확인하지 않고 약관과 방침에 적는다 — 만 14세 미만의 정보는 알게 되면 지운다. 영어 문서는 사는 나라가 더 높은 나이를 정하면 그 나이라고 적는다(EEA 일부는 16세).
    - **책임의 범위:** 고의·중과실은 제한하지 않는다(약관법 제7조). 그 밖에는 손해가 생기기 전 12개월 동안 결제한 금액까지이고, 법이 제한하지 못하게 한 책임에는 한도를 적용하지 않는다.
    - **준거법과 분쟁:** 대한민국 법, 관할은 민사소송법에 따른다(특정 법원으로 못박지 않는다 — 약관법 제14조). 한국 밖의 소비자는 사는 나라의 강행 규정과 법원을 그대로 쓴다(국제사법 제42조·제47조).
    - **호스팅과 국외 이전:** 서버 Railway, DB Supabase, 웹 Vercel — 모두 미국. 방침의 "한국 밖으로 옮기는 것"에 업체마다 나라, 항목, 목적, 보관 기간, 거부 방법과 효과를 적는다(개인정보 보호법 제28조의8 제1항 제3호 — 계약 이행에 필요한 처리 위탁·보관이라 따로 동의받지 않는다). Google, Apple, Resend, Expo, RevenueCat(미국), Paddle(영국)도 여기에 있다. **밖으로 나가는 곳이 늘거나 바뀌면 이 절을 함께 고친다.**
    - **방침에 더한 것:** 쓰는 목적, 검색어가 Gemini로 나가는 것과 AI 학습에 쓰지 않는다는 것(Gemini는 유료 API), 파기, 권리와 행사 방법(10일 안에 답한다), 쿠키, 안전 조치, 보호책임자(운영자)와 국내 구제 기관, 방침의 변경 고지(7일 전, 중요한 변경은 30일 전). 영어에는 EEA·영국의 법적 근거와 감독 기관에 알릴 권리가 있다.
    - **약관에 더한 것:** AI 요약이 틀릴 수 있다는 것, 청약철회 권리는 그대로라는 것, 어겼을 때의 이용 제한, 서비스 변경·중단(끝낼 때는 30일 전에 알리고 쓰지 못한 기간을 환불한다), 약관 변경 고지(7일 전, 불리하거나 중요한 변경은 30일 전에 메일로도).
    - **사업자 정보 (2026-12-24 결정):** 네 문서와 랜딩의 아래에 상호, 대표자, 사업자등록번호, 통신판매업 신고번호, 주소, 전화번호를 적는다(전자상거래법 제10조. 웹 결제의 판매자가 Paddle이어도 사이트 운영자로서 표시한다). 값은 `apps/web/src/legal/business.ts` 한 곳에 있고 환경변수로 바꾸지 않는다 — 신고 내용이 바뀌면 그 파일과 디자인(RebomiLegal, RebomiLanding)을 함께 고친다. 영어에서도 이름과 주소는 한글 그대로다. 문서의 아래 묶음은 운영 주체·연락처가 없어도 사업자 정보 때문에 늘 보인다.
    - **아직 없는 것:** EU·영국 대리인(GDPR 제27조)을 정하지 않았다. 모바일 앱 안에는 사업자 정보가 없다(약관 링크로 웹 문서를 연다).
  - **그 밖에:** 결제·갱신·해지·환불 조건은 2026-12-23에 정해 약관에 적었다(Issue #256 — 아래 "환불 정책과 요금"). 재노출 이메일은 Issue #104에서 방침에 더했다(켠 사람에게 Resend로 제목과 출처를 보내고 메일에서 끌 수 있다). 재노출 푸시는 Issue #103에서 방침에 더했다(알림을 허용한 기기의 푸시 토큰을 보관하고, 알림은 Expo의 푸시 서비스를 거쳐 Google·Apple을 통해 가며, 로그아웃하거나 권한을 끄면 토큰을 지운다). 랜딩의 방문 집계(Vercel Web Analytics)·유입 파라미터는 구현 전이라 적지 않았다 — 구현할 때 방침에 더한다.
  - **운영 주체와 연락처는 코드에 기본값이 있다 (2026-12-23 결정, Issue #256).** "Project N (프로젝트엔)"과 문의 메일(랜딩이 이미 공개한 주소)이다(`apps/web/src/legal/operator.ts`). 웹의 환경변수 `NEXT_PUBLIC_LEGAL_OPERATOR`·`NEXT_PUBLIC_LEGAL_CONTACT`가 있으면 빌드할 때 그 값으로 바꾼다 — 없거나 비어 있으면 기본값이다. 2026-12-10의 "값이 없으면 줄을 그리지 않는다"는 화면 부품에만 남아 있다.
  - **환불 정책과 요금 (Issue #256, billing BILL-9·BILL-12):** `/refund`와 `/pricing`은 같은 틀의 문서다(같은 레이아웃·같은 부품, `copy.ts`의 `refund`·`pricing`). 네 문서가 칩으로 이어지고, 랜딩의 푸터(`apps/web/src/landing/landing-footer.tsx`)에 네 문서의 링크가 있다. 이 둘에는 시행일 줄이 없다(`DATED_DOCS`). 가격은 `copy.ts`의 `MONTHLY_PRICE`, 환불 기간은 `REFUND_DAYS` 한 곳에서 온다 — 문서는 API를 부르지 않으므로 서버의 `BILLING_MONTHLY_PRICE_LABEL`과 손으로 맞춘다. 개인정보처리방침에는 결제를 맡는 곳(Paddle, 앱 스토어)과 RevenueCat에 계정 ID가 가는 것을 적었다. 연락처가 메일 주소 모양이면 `mailto:` 링크가 된다.
  - **언어:** 주소의 `?lang=ko|en`이 있으면 그것이고, 없으면 `/login`처럼 요청의 `Accept-Language`다(`apps/web/src/legal/locale.ts`). 두 문서를 오가는 칩은 링크이고 `?lang=`을 이어 붙인다. `<html lang>`은 레이아웃이 `Accept-Language`로만 정한다. 테마는 `/app`에서 고른 값이 브라우저에 있으면 그것, 없으면 기기 설정이다.
  - **가리키는 곳:** 웹 로그인 화면의 약관 문구(`apps/web/src/auth/login-screen.tsx`), 모바일 로그인 화면의 약관 문구 — 앱 안에 문서를 따로 두지 않고 `<EXPO_PUBLIC_WEB_BASE_URL>/terms?lang=<앱의 언어>`·`/privacy?lang=…`를 기기의 브라우저로 연다(`apps/mobile/src/legal-links.ts`), 대기 명단 수집 고지 끝의 링크(waitlist WAIT-12 — 고지 문구는 그대로다). 마이페이지 "고객센터" 묶음의 약관·방침 줄과 확장 스토어 등록정보는 아직 없다.
  - 행동 기록을 1년 뒤에 지우는 주기 잡은 아직 걸려 있지 않다(§6 "보관") — 방침에 적은 기간을 지키려면 1년이 지난 기록이 생기기 전에 걸어야 한다.
- 내보내기와 계정·데이터 삭제는 P0다(account ACC-4~5, 2026-11-30 결정).
- **데이터 내보내기 (`GET /me/export`, 구현됨, Issue #65):** 응답 본문이 곧 파일이다(`dataExportSchema`): `{ format: 'rebomi-export', version: 1, exportedAt, contents: [{ url, title, savedAt, note, summary, summaryPoints }] }`. 보관함의 콘텐츠 전부가 저장일이 최근인 것부터 들어 있고 휴지통의 콘텐츠는 없다. `url`은 저장한 그대로이고, 요약이 없으면 `summary`는 null, `summaryPoints`는 빈 배열이다. 본문 텍스트·상태 값·재노출 기록은 넣지 않는다(ACC-4가 정한 다섯 항목만). 요금제를 보지 않는다. `Content-Disposition: attachment; filename="rebomi-export-<날짜>.json"`을 붙인다. 한 응답으로 보낸다 — 나누어 받거나 비동기로 만드는 방식은 없다. `api-client`의 `exportData()`가 부른다.
  - **읽는 방식 (2026-12-04):** DB에서는 500개씩(`EXPORT_BATCH_SIZE`) `(saved_at, id)` 순서의 다음 묶음을 이어 읽는다 — 이어 읽는 자리의 저장일은 목록의 커서처럼 마이크로초까지 쥔다. 응답은 스트림이 아니라 한 문서로 모아 계약의 스키마로 직렬화한다: 항목은 본문 없이 짧은 글뿐이라 메모리에 둘 수 있다고 봤다. `Cache-Control: no-store`.
  - **요청 제한 (2026-12-04):** 이 경로에만 사용자당 10분에 5회(`EXPORT_RATE_LIMIT`, `@fastify/rate-limit`, 메모리 저장 — 문의 경로와 같은 방식이고 인증 뒤에 센다). 넘으면 429 `RATE_LIMITED`.
  - **웹의 진입점 (2026-12-04):** 마이페이지(`/app/account`)의 "내 데이터" 묶음에 "데이터 내보내기" 줄이 있다(고객센터 묶음 앞. 디자인 RebomiAccount의 웹 화면에도 같은 묶음이 있다). 누르면 `exportData()`로 받아 브라우저에서 파일로 만든다(들여 쓴 JSON의 Blob → 객체 URL → `download` 링크). 파일 이름은 서버의 `Content-Disposition`과 같은 `rebomi-export-<exportedAt의 날짜>.json`이다 — 브라우저가 서버 응답을 직접 받는 것이 아니라서 그 헤더가 쓰이지는 않는다. 받는 동안 줄이 눌리지 않고, 실패하면 줄 아래에 알린다(연결 실패, 요청 제한, 그 밖). 모바일에는 진입점이 없다(Issue #65의 범위가 웹이다).
- **계정·데이터 삭제 (`POST /me/delete`, 구현됨, Issue #66):** 요청은 `{ email }` — 확인 절차로 사용자가 입력한 계정 이메일이다(앞뒤 공백·대소문자는 가리지 않는다). 계정의 이메일과 다르면 400 `ACCOUNT_EMAIL_MISMATCH`이고 아무것도 지워지지 않는다. 맞으면 `users` 행을 지우고 204다. 유예 기간이 없고 되돌릴 수 없다.
  - 함께 지워지는 것(모두 `users`를 향한 cascade 참조): 콘텐츠(휴지통 포함)와 그 메모·요약, 본문(`content_bodies`), 임베딩 청크(`content_chunks`), 로그인 신원(`auth_identities`), 갱신 토큰, 행동 기록(`events`), 가져오기 기록, 재노출 폴더 설정·회차, AI 처리 수(`ai_usage`), 문의(`inquiries`), 푸시 기기 등록(`push_devices`)과 회차의 푸시 발송 기록(`resurfacing_round_pushes`). 신원이 지워지므로 같은 제공자 계정으로 다시 로그인하면 새 계정이다(체험은 새로 시작하지 않는다 — 아래 "다시 가입").
  - 남는 것: LLM 비용 기록(`llm_calls`)은 계정·콘텐츠 참조만 비운다 — 본문도 요약도 없는 모델·토큰 수·비용이다. 대기 명단 응답은 계정과 무관한 데이터라 건드리지 않는다. 지운 계정을 알아볼 기록은 남기지 않는다(아래 "다시 가입").
  - **사용자 간 재사용 테이블도 남는다 (Issue #74).** `shared_summaries`·`shared_embeddings`·`shared_embedding_chunks`는 `users`도 `contents`도 가리키지 않는 계정과 무관한 테이블이다(`userOwnedTables()`에 들지 않는다). 담긴 것은 서버가 로그인 없이 가져온 공개 페이지의 요약 글과 벡터, 그리고 주소·입력의 해시뿐이다 — 누가 저장했는지, 주소가 무엇인지, 본문이 무엇인지는 없다. 저장한 쪽이 보낸 본문에서 나온 것은 처음부터 들어가지 않는다. 그래서 처음 만든 사용자가 계정을 지워도 행은 남고, 같은 주소를 저장한 다른 사용자의 콘텐츠는 그대로이며, 그 뒤의 사용자도 재사용한다(워커 테스트 `shared-ai-cache.test.ts`). 계정을 지운 사용자의 콘텐츠에 있던 요약과 같은 글이 이 표에 남는다는 점은 개인정보처리방침(`/privacy`)의 "계정을 삭제하면"에 적었다(초안). 공개 페이지의 요약을 개인정보로 볼지는 정해지지 않았다.
  - **재사용 테이블에 새 컬럼을 더할 때:** 사용자·콘텐츠를 가리키는 값, 주소 원문, 저장한 쪽이 보낸 글에서 나온 값을 넣지 않는다. 워커 테스트가 참조 제약과 컬럼 이름을 본다.
  - **사용자에 딸린 테이블을 새로 만들 때는 `users`를 cascade로 참조해야 한다** — 문의(`inquiries`, #54)가 그렇다. 삭제 경로는 테이블을 하나씩 지우지 않는다: `delete from users` 한 문장이라 딸린 행까지 함께 지워지거나 아무것도 지워지지 않는다.
  - **테이블마다의 확인 (2026-12-04):** `@rebomi/db`의 `userOwnedTables()`가 스키마의 참조 제약에서 계정에 딸린 테이블을 뽑는다 — `users`를 직접 가리키는 것과 그런 테이블을 가리키는 것(`content_bodies`, `resurfacing_round_items`). 지금은 열넷이다: `contents`, `content_bodies`, `content_chunks`, `auth_identities`, `refresh_tokens`, `events`, `imports`, `resurfacing_folders`, `resurfacing_rounds`, `resurfacing_round_items`, `ai_usage`, `inquiries`, `push_devices`(이상 cascade로 지워진다), `llm_calls`(set null — 행이 남고 참조만 빈다). `packages/db`의 테스트는 계정 쪽을 가리키는 참조가 모두 cascade이거나 set null인지와, cascade만 따라가도 계정에 닿지 않는 테이블이 `llm_calls`뿐인지 본다. `apps/api`의 `account-delete.test.ts`는 그 목록의 테이블마다 행을 만들고 지운 뒤 0인지 센다 — 목록이 테스트가 아는 표와 다르면 실패하므로, 테이블을 새로 만들면 그 표와 행 만들기를 함께 고쳐야 한다.
  - **큐에 남은 잡:** 지워진 콘텐츠를 가리키는 처리·요약 잡은 콘텐츠를 찾지 못하고 조용히 끝난다(`worker: … skipped`, 모델을 부르지 않는다 — 두 핸들러에 테스트가 있다). 링크 확인·재노출 회차·밀린 AI 처리는 잡이 콘텐츠 ID를 싣지 않고 그때그때 DB를 읽으므로 걸릴 것이 없다. pg-boss의 잡 행에는 콘텐츠 ID만 있고 보관 기간이 지나면 pg-boss가 지운다.
  - 이미 발급된 액세스 토큰은 그 순간부터 어느 경로에서도 401 `UNAUTHORIZED`다 — `requireAuth`가 계정이 있는지 확인한다(§3, 2026-12-04. 그 전에는 만료까지 계정 경로만 401이고 콘텐츠 조회는 빈 결과였다). 갱신 토큰은 행이 지워져 쓸 수 없다. `api-client`의 `deleteAccount(email)`은 성공하면 그 기기의 토큰을 지운다 — 로그아웃한 것과 같은 상태다. 응답은 웹의 갱신 토큰 쿠키를 지우라는 `Set-Cookie`를 싣고(`auth/refresh-cookie.ts`), 웹의 `deleteAccount`는 브라우저가 그것을 따르도록 쿠키를 싣는 요청(`credentials: 'include'`)으로 보낸다. 같은 계정으로 로그인해 있던 다른 기기는 다음 요청에서 401을 받고, 액세스 토큰이 만료돼 갱신이 거부되면 로그인 화면으로 간다.
  - **다시 가입 (billing BILL-8, 2026-12-21 결정, Issue #228):** 신원과 계정이 모두 지워졌으므로 같은 제공자 계정으로 로그인하면 ID가 다른 새 계정이고 보관함이 비어 있다. 체험도 처음 가입한 계정과 같이 지금부터 14일이다 — 지운 계정을 알아볼 기록을 남기지 않는다. 2026-12-10부터(Issue #220) 지운 계정의 로그인 신원 해시와 체험 시작 시각을 `deleted_identities`에 남겨 같은 제공자 계정의 재가입에 체험을 주지 않았으나, 같은 이메일의 다른 제공자로 가입하면 막지 못하는 반쪽 차단이었고 탈퇴한 사람의 식별 기록을 기한 없이 보관해야 했다. 그래서 테이블(마이그레이션 `0036_drop_deleted_identities` — 그때까지 쌓인 행도 함께 지운다)과 코드(`apps/api/src/auth/deleted-identities.ts`)를 걷어냈다. `POST /me/delete`는 `delete from users` 한 문장이고, `findOrCreateUser`는 새 계정의 체험 시작 시각을 컬럼의 기본값(지금)에 맡긴다.
  - **웹의 진입점 (2026-12-04):** 마이페이지의 로그아웃 옆에 붉은 글자 버튼 "계정 삭제"가 있다(디자인 RebomiAccount. 계정 정보를 받은 뒤에만 있다). 확인 대화상자(`ui/confirm-dialog.tsx` — 입력을 담을 `children`, `confirmDisabled`, `confirmVariant`, `busy`가 생겼다)는 디자인의 제목·설명에 계정 이메일 입력을 더했다. 입력이 계정의 이메일과 같아야 붉은 "삭제하기"가 켜지고, 입력에서 Enter를 눌러도 그때만 지운다. 지우는 동안에는 닫히지 않는다. 성공하면 토큰이 지워진 것을 세션이 보고 `signed-out`이 되어 `/login`으로 간다. 실패하면 대화상자와 입력을 그대로 두고 이유를 알린다. 모바일은 §3 "모바일의 마이페이지"에 있다.
  - 유료 구독이 있을 때의 안내는 결제(#99) 뒤에 한다.
- **문의 접수 (`POST /inquiries`, 구현됨 — API와 웹 화면, Issue #54·#57, [mypage](features/mypage.md) MY-6):** 로그인해야 한다. 요청은 `{ message, client, appVersion? }`(`createInquiryRequestSchema`) — `message`는 앞뒤 공백을 떼고 1~2000자, `client`는 `web`/`ios`/`android`, `appVersion`은 1~50자이고 모르면 보내지 않는다. 어긋나면 400 `VALIDATION_FAILED`이고 `details[0].code`가 빈 문의는 `too_small`, 긴 문의는 `too_big`이다. 성공은 201 `{ id }`. 요청 본문은 16KB까지다. `api-client`의 `sendInquiry({ message, client, appVersion })`가 부른다. 웹의 문의 폼(`/app/contact`, Issue #57)이 `client: 'web'`과 웹의 버전을 보낸다 — 버전은 `apps/web/package.json`의 `version`이고 `next.config.ts`가 빌드할 때 `NEXT_PUBLIC_APP_VERSION`으로 넣는다(`apps/web/src/lib/version.ts`). 루트 `.env`에 두는 값이 아니다.
  - **저장이 먼저, 메일은 그다음이다.** `inquiries`(계정, 내용, 클라이언트, 앱 버전, 받은 시각)에 한 행을 넣은 뒤 운영자에게 메일을 보낸다. 메일이 실패해도 문의는 남고 응답은 201이다 — 다시 보내지 않는다(재시도 큐 없음). 운영자는 DB에서 볼 수 있다. 보낸 문의를 읽는 경로는 없다.
  - **메일:** 제목 `[Rebomi 문의] <client>`, 본문은 문의 내용 + 계정 이메일·클라이언트·앱 버전·문의 ID, `reply_to`는 사용자의 계정 이메일이다 — 운영자가 답장하면 사용자에게 간다. 발송은 `packages/mail`의 `MailSender` 인터페이스 뒤에 있고(Issue #104에서 `apps/api/src/mail/`에서 옮겼다), 실제 발송기는 Resend의 REST API(`POST https://api.resend.com/emails`)를 `fetch`로 부른다(SDK 없음, 10초 제한). 요청 안에서 보내고 기다린다.
  - **환경 변수:** `RESEND_API_KEY`, `MAIL_FROM`(보내는 주소 — Resend에서 인증한 도메인), `INQUIRY_MAIL_TO`(운영자 주소). 셋 중 하나라도 비어 있으면 API는 뜨지만 문의를 저장만 하고 메일은 건너뛴다(기동할 때와 문의마다 경고 로그).
  - **요청 제한:** 이 경로에만 사용자당 10분에 5회(`@fastify/rate-limit`, 메모리 저장 — 인스턴스마다 따로 센다). 인증 뒤에 세므로 로그인하지 않은 요청은 세지 않고 401이다. 검증에 실패한 요청도 센다. 넘으면 429 `RATE_LIMITED`.
  - **로그:** 문의 내용과 이메일(사용자·운영자)은 로그에 남기지 않는다. 메일 실패는 `api: inquiry mail failed`, 설정이 없어 건너뛴 것은 `api: inquiry mail skipped (not configured)`로 남고 둘 다 문의 ID만 싣는다 — 실패의 원인(오류 객체)도 싣지 않는다.
  - **보관 (구현됨, Issue #151, mypage §5 D-21):** 계정을 삭제하면 cascade로 함께 지워진다. 받은 지 1년이 지난 문의는 워커의 `inquiry-retention` 잡이 지운다 — 매일 03:20(UTC)에 한 번 돌고(`INQUIRY_RETENTION_CRON`), `created_at`이 `core.inquiryRetentionCutoff(지금)`보다 이른 행을 한 문장으로 지운다. `created_at` 인덱스가 이 작업을 위한 것이다. 기간은 `core`의 `INQUIRY_RETENTION_YEARS`(1) 한 곳에 있고 365일이 아니라 달력의 1년이다(UTC, 2월 29일에는 1년 전 3월 1일). 꼭 1년째인 문의는 남는다. 하루에 한 번이라 길게는 하루 더 남는다. 로그는 `worker: inquiry-retention done`과 지운 수뿐이다. 운영자에게 간 메일은 지우지 않는다.

## 9. 확정 기술과 검증할 후보

원문 PRD에 기술명이 있다는 이유만으로 도입을 확정하지 않는다. "확정"은 저장소에 실제로 들어와 있는 것이다.

| 영역 | 확정 (저장소에 있음) | 후보·미정 (원문 언급) | 결정 시점 |
| --- | --- | --- | --- |
| 워크스페이스·언어 | pnpm 11, Turborepo, TypeScript strict ESM | — | — |
| API | Fastify 5 + Zod 4 | — | — |
| DB·ORM | PostgreSQL, Drizzle | — | — |
| 잡 큐 | pg-boss | — | 교체 지점은 `apps/worker` 내부 |
| 서버 본문 추출 | `@mozilla/readability` + `linkedom` (규칙 기반) | AI 추출 보완 | H4(서버 추출 성공률) 측정 뒤 |
| 키워드 검색 | PGroonga로 구현됨(인덱스·쿼리, §5). **평가 결과에 따라 확정: PGroonga 유지** (2026-12-05 사용자 확인. 평가 2026-12-04, #77, [평가 결과](../eval/search/results/2026-12-04.md)). 근거: 쿼리 100개 모두에서 PGroonga와 부분 문자열 일치(pg_bigm·pg_trgm이 빠르게 해 주는 질의)가 찾은 글과 순위가 같았다(nDCG@10 둘 다 0.227) — 엔진을 바꿔 얻을 품질이 보이지 않는다. 키워드 검색의 한계는 엔진이 아니라 "모든 단어가 들어 있어야 한다"는 규칙에서 왔다(정확한 키워드 쿼리 18개는 다 찾고 나머지 76개 중 4개를 찾음) | pg_bigm은 **평가하지 못했다: 로컬 Postgres 이미지에 없다**(이미지를 바꾸지 않았다). 인덱스 크기·속도와 큰 묶음에서의 차이는 재지 않았다 | 사용자 확인 |
| 의미 검색 | pgvector로 청크 임베딩을 저장한다(`content_chunks`, 1024차원, HNSW 코사인 인덱스 — §5 "임베딩", #75). 임베딩 호출은 `packages/embedding` 뒤에 있고 Gemini(`gemini-embedding-2`)와 bge-m3(OpenAI 호환 서버 — 로컬은 text-embeddings-inference) 구현이 둘 다 있다. 쿼리는 `apps/api/src/search/semantic.ts`에 있다(#76 — 사용자의 청크를 전부 비교하고 HNSW 인덱스는 쓰지 않는다, §5). **임베딩 모델 — 평가 결과에 따라 확정: Gemini `gemini-embedding-2`** (2026-12-05 사용자 확인. 운영은 `EMBEDDING_PROVIDER=gemini`다. 평가 2026-12-04, #77, [평가 결과](../eval/search/results/2026-12-04.md)). 근거: ① 순위 품질은 두 모델이 사실상 같다(결합 검색의 nDCG@10이 기준을 풀면 Gemini 0.995, bge-m3 0.980 — 평가 세트가 너무 쉬워 가르지 못한다). ② 관련 글이 없는 쿼리에 아무것도 내지 않는 기준에서는 Gemini 0.991(정답 글 100%), bge-m3 0.918(95%, 영어로 묻고 한국어 글을 찾는 쿼리 11개 중 3개를 놓침). ③ Gemini는 새 인프라가 없다(요약이 이미 쓴다). 비용은 문서 218개에 0.8센트, 검색 1,000번에 0.35센트. bge-m3는 로컬에서 메모리 12GiB 남짓을 썼고 Railway 가격(메모리 1GB 월 $10)으로 늘 띄우면 월 $40~120이다. ④ Gemini의 약점: 검색어 임베딩 0.4~1.3초(bge-m3 0.04초), 연달아 부르면 요청 제한(429) | bge-m3 구현은 남겨 둔다(설정으로 바꾼다). 평가 세트는 **지어낸 글 218개**로 만들었고(공개 글을 저장소에 옮기지 않으려는 것 — 2026-12-04 결정의 "공개 글로 만든다"와 다르다) 사용자의 검토 전이다. 세트가 쉬워 순위 품질의 차이는 확인하지 못했다 | 사용자 확인. 평가 세트를 검토하거나 실제 글로 다시 만들면 재평가 |
| 결과 결합 | RRF로 구현됨(`core`의 `rrfFuse`, k=60, 키워드 위 100개 + 의미 50개 — §5 "의미 검색과 결합", #76). 유사도 기준은 평가(#77)로 모델마다 맞췄다: `gemini-embedding-2` 0.625, `BAAI/bge-m3` 0.525(`core`의 `SEMANTIC_MIN_SIMILARITY_BY_MODEL` — §5) | RRF 상수와 키워드 창은 시작 값 그대로다 — 평가에서 k를 1~100, 창을 5~100으로 바꿔도 모든 지표가 같았다(키워드가 찾은 것은 의미 검색이 이미 1위로 찾은 것이었다). 이 세트로는 맞출 수 없다. 유사도 기준은 작은 묶음에서 잰 값이다 | 실제 사용 기록이 쌓인 뒤(검색 품질 개선은 P1) |
| 요약 LLM | Gemini `gemini-3.5-flash-lite` (2026-12-03 결정). `apps/worker/src/summarizer` 뒤에 있어 바꿀 수 있다. SDK 없이 REST로 부른다 | — | YouTube 영상 입력은 프리뷰 기능이고 공개 영상만 된다 — 쓰고 있다(#70). 영상 요약의 건당 비용은 쟀다(§5 "요약", 15분 분량에 약 1센트, 3시간 안전선에서 약 12센트). 글 요약의 건당 비용은 아직 재지 못했다. 응답의 토큰 내역은 전부 영상(`VIDEO`)으로 나온다 — 말소리가 따로 더 비싸게 청구되는지는 청구서로 확인해야 한다 |
| 웹 | Next.js 16, Tailwind CSS 4, Pretendard 가변 글꼴(로컬 파일) | — | — |
| 확장 | Vite + @crxjs, MV3. 본문 추출 `@mozilla/readability`(워커와 같은 라이브러리) | — | — |
| 모바일 | Expo SDK 58. Android Share Intent는 설정 플러그인 + 로컬 Expo 모듈(§3 "모바일의 공유 저장"). iOS Share Extension은 Swift 타깃이고 `@bacons/apple-targets`(설정 플러그인)가 `expo prebuild` 때 만든다. 세션은 App Group의 키체인 접근 그룹으로 나눈다(#69, §3 "모바일의 공유 저장 — iOS") | iOS 쪽은 빌드해 보지 않았다 — `@bacons/apple-targets`가 SDK 58에서 도는지 포함 | 첫 iOS 빌드 때 |
| 인증 | 직접 구현, Google·Apple 소셜 로그인, 액세스(JWT HS256)+갱신 토큰, `jose`, `@fastify/cookie` (§3) | — | — |
| 푸시 | **확정: Expo 푸시 서비스** (2026-12-04 결정). 앱은 `expo-notifications`로 Expo 푸시 토큰을 받아 서버에 등록한다(구현됨, #102 — §6 "푸시 기기 등록"). 워커가 Expo의 HTTP API(`POST https://exp.host/--/api/v2/push/send`)를 `fetch`로 불러 보낸다(구현됨, #103 — §6 "재노출 푸시"). 환경 변수 `EXPO_ACCESS_TOKEN`(선택) | — | Expo 푸시 토큰을 받으려면 EAS 프로젝트 ID가 있어야 한다 — 저장소에는 없고 `EXPO_PUBLIC_EAS_PROJECT_ID`(또는 앱 설정의 `extra.eas.projectId`)로 넣는다. Android는 Firebase 설정 파일(`google-services.json`)과 Expo에 올린 FCM 자격 증명이, iOS는 APNs 키가 필요하다. 셋 다 아직 없어 실제 토큰 발급과 수신은 확인하지 못했다. 발송도 실제 Expo로는 보내 보지 않았다 |
| 이메일 발송 | Resend (2026-12-04 결정). 문의 접수에 구현됨(#54, §8 — REST API를 `fetch`로, `packages/mail`). 재노출 이메일도 같은 서비스로 보낸다(#104, §6 "재노출 이메일" — 워커). 발송기는 `packages/mail`에 있다. 환경 변수 `RESEND_API_KEY`·`MAIL_FROM`·`INQUIRY_MAIL_TO`(문의), `MAIL_UNSUBSCRIBE_SECRET`·`WEB_BASE_URL`·`API_BASE_URL`(재노출 메일) | — | 도메인 인증과 키가 필요하다. 실제 키로 보내는 것은 아직 확인하지 않았다 |
| 결제 | 웹은 Paddle, 앱은 App Store·Google Play 결제, 권한은 RevenueCat 한곳에 모은다(2026-12-07 사용자 결정 — Issue #99의 업체 비교). **서버·웹·모바일이 구현됨**(#99, §7 "구독 상태"): 서버는 RevenueCat만 본다 — REST API v1을 `fetch`로 읽고(`packages/billing`) 웹훅을 받는다. 웹은 Paddle.js의 오버레이 결제 화면을 공식 래퍼 `@paddle/paddle-js`(1.6.6)로 연다(`apps/web/src/billing`). 환경 변수 `REVENUECAT_SECRET_API_KEY`·`REVENUECAT_WEBHOOK_AUTH`·`REVENUECAT_ENTITLEMENT_ID`·`BILLING_ALLOW_SANDBOX`, 공개 설정 `BILLING_MONTHLY_PRICE_LABEL`·`PADDLE_ENVIRONMENT`·`PADDLE_CLIENT_TOKEN`·`PADDLE_PRICE_ID`·`REVENUECAT_IOS_SDK_KEY`·`REVENUECAT_ANDROID_SDK_KEY` | 모바일의 앱 내 결제는 RevenueCat SDK `react-native-purchases` 11로 구현됐다(§3 "모바일의 요금제와 앱 내 결제"). 12가 아니라 11이다 — 12는 iOS 의존성을 Swift Package Manager로만 넣는데 `expo-router`가 아직 SPM을 지원하지 않는다(RevenueCat 문서: iOS 빌드가 CocoaPods면 SDK 11). 가격은 월 $5.99다(2026-12-07 결정, billing §7) | Paddle·RevenueCat·스토어 계정이 없어 실제 결제로는 확인하지 못했다. 계정에서 할 일은 [결제 설정 문서](workflow/billing-setup.md) |
| API·워커 배포 | — | Railway로 시작한다(2026-12-04 결정). 비용을 보고 AWS로 옮길 수 있다 | #61 |
| 테스트 | Vitest (실제 Postgres) | E2E 도구 미정 | 첫 사용자 흐름 연결 검증 시 |

**PRD와 저장소의 차이 (어느 쪽이 맞는지 단정하지 않는다)**

- PRD 8장은 서버를 "공통 API 서버"로만 적는다. 저장소는 `api`와 `worker`를 별도 앱으로 나눴다(스캐폴드 스펙 3장의 결정).
- PRD는 Chrome 확장을 "React + TypeScript + Readability"로 적는다. 저장소도 그렇다 — Readability는 확장의 본문 추출에 쓴다(§5).
- PRD 4.1은 중복 URL 감지를 "정규화된 URL 기준, 트래킹 파라미터 제거"로 적는다. `core.normalizeUrl`은 `utm_*`, `fbclid`, `gclid`, `igshid`, `ref`만 제거한다. 이 목록이 충분한지는 capture 구현 시 확인한다.

대규모 검색 전용 인프라나 복잡한 RAG 아키텍처는 처음부터 도입하지 않는다. **[원문 8장]**
