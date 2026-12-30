# API·워커 운영 배포 (Issue #61)

**API와 워커는 배포했고(2026-12-07), 웹도 `https://api.rebomi.app` 으로 전환했다(2026-12-09).** [§5](#5-순서-요약--전부-사용자)에서 남은 것은 9(`waitlist_responses_handmade` 지우기)와 설문 저장 확인이다. 실제로 겪은 것은 [§10](#10-첫-배포-기록-2026-12-07)에 적었다. 비밀값은 사용자만 넣는다. Railway의 비밀이 아닌 설정은 사용자가 맡긴 범위에서 에이전트가 넣었다.

> **2026-12-30:** 랜딩의 대기 명단(설문)을 없앴다([waitlist](../features/waitlist.md) §5). 아래에서 설문 저장을 확인하는 항목은 더 이상 해당하지 않는다. `waitlist_responses` 테이블과 받아 둔 응답은 남아 있다.

결정(2026-12-04): API와 워커는 Railway에 올린다(나중에 AWS로 옮길 수 있다). 운영 DB는 지금의 Supabase Postgres를 그대로 쓴다.

외부 서비스의 동작과 가격은 2026-12-04에 각 문서에서 확인한 것이다. 실제 계정에서 확인하지 못한 것은 [§9](#9-확인하지-못한-것)에 모았다.

## 1. 준비된 것 (저장소)

| 무엇 | 어디 | 확인한 것 |
| --- | --- | --- |
| API 이미지 | `apps/api/Dockerfile` (빌드 컨텍스트는 저장소 루트) | 로컬에서 빌드하고 로컬 Postgres에 붙여 `GET /health` 200 |
| 워커 이미지 | `apps/worker/Dockerfile` | 로컬에서 빌드하고 띄워 큐 소비 시작과 `noop` 잡 처리 |
| 운영 마이그레이션 | `packages/db/src/deploy-migrate.ts`, 입구 `node packages/db/dist/migrate-cli.js` (API 이미지에 들어 있다) | `packages/db/src/deploy-migrate.test.ts` — 손으로 만든 설문 테이블만 있는 DB에서 시작하는 경우 포함 |
| CI | `.github/workflows/ci.yml` 의 `images` — 두 이미지를 빌드만 한다(올리지 않는다) | — |

두 이미지 모두: Node 22, 운영 의존성만, 루트가 아닌 사용자(`node`), `NODE_ENV=production`. `node` 가 PID 1이라 `SIGTERM` 을 직접 받아 정리하고 끝난다(로컬에서 1초 안에 종료 코드 0). API는 `0.0.0.0` 의 `$PORT` 에서 듣는다 — Railway가 `PORT` 를 넣는다. 워커는 포트가 없다.

로컬에서 다시 확인하려면:

```sh
docker build -f apps/api/Dockerfile -t rebomi-api .
docker build -f apps/worker/Dockerfile -t rebomi-worker .
```

**Railway 설정 파일은 저장소에 두지 않았다.** `railway.json`·`railway.toml`(Config as Code)은 폐기 예정이고 새 서비스는 쓸 수 없다(기존 파일도 2027-01-01부터 읽지 않는다). 그 뒤를 잇는 Infrastructure as Code(`.railway/railway.ts`)는 Dockerfile 경로·감시 경로·재시작 정책을 적는 법이 문서에 없고 계정 없이는 검증할 수 없었다. 그래서 서비스 설정은 [§3](#3-railway-사용자)의 표를 기준으로 대시보드에서 넣는다. 배포가 자리 잡은 뒤 `railway config pull` 로 실제 설정을 `.railway/railway.ts` 로 받아 저장소에 넣는 것은 후속 작업이다.

## 2. 운영 DB (Supabase) — 사용자

### 2.1 연결 문자열의 종류

Supabase의 연결 방식은 셋이고, **API·워커·마이그레이션은 트랜잭션 풀러(포트 6543)를 쓰지 않는다.** 트랜잭션 풀러는 세션 수준 기능과 prepared statement를 지원하지 않는다. 오래 떠 있는 서버에는 직접 연결이나 세션 풀러를 쓰라는 것이 Supabase의 안내다.

| 방식 | 주소 | 쓰는 곳 |
| --- | --- | --- |
| 직접 연결 | `db.<project-ref>.supabase.co:5432`, 사용자 `postgres` | **1순위.** IPv6로만 열려 있다 — Railway 서비스에서 Outbound IPv6를 켜야 닿는다(서비스 Settings → Networking, 기본은 꺼짐) |
| 세션 풀러 | `aws-…pooler.supabase.com:5432`, 사용자 `postgres.<project-ref>` | **2순위.** IPv4. 직접 연결이 닿지 않을 때. 풀 크기를 넘으면 새 연결이 기다리다 실패하므로 Supabase의 Database 설정에서 풀 크기를 40 이상으로 올린다(아래 연결 수) |
| 트랜잭션 풀러 | 같은 호스트의 `:6543` | 웹(Vercel)의 `/api` 만. API·워커에는 쓰지 않는다 |

- 주소는 Supabase 대시보드의 **Connect** 대화상자에서 복사한다. 풀러 호스트는 지역으로 추측해 만들 수 없다.
- 끝에 `?sslmode=require&uselibpqcompat=true` 를 붙인다. `sslmode` 가 없으면 `pg` 는 암호화 없이 연결하고, `sslmode=require` 만 붙이면 `pg` 8은 인증서까지 검증하다 Supabase의 자체 CA에서 실패한다. 이 조합은 암호화하되 인증서는 검증하지 않는다 — CA 인증서를 이미지에 넣어 `verify-full` 로 올리는 것은 후속 작업이다.
- 비밀번호에 특수문자가 있으면 URL 인코딩한다.
- **연결 수:** API와 워커는 각각 연결 풀 둘(`pg` 최대 10 + pg-boss 최대 10)을 가진다. 인스턴스 하나씩이면 최대 40이다. Supabase의 Nano·Micro는 직접 연결 60, 풀러 클라이언트 200이 상한이다. 인스턴스를 늘리기 전에 이 숫자를 다시 센다.

### 2.2 마이그레이션

- 운영에서는 `drizzle-kit` 이 아니라 `node packages/db/dist/migrate-cli.js` 를 돌린다. 같은 마이그레이션 폴더, 같은 기록(`drizzle.__drizzle_migrations`)을 쓴다. `DATABASE_URL` 은 환경변수로만 받는다(루트 `.env` 를 읽지 않는다).
- **다시 돌려도 안전하다.** 적용할 것이 없으면 아무것도 바꾸지 않는다. 적용할 것 전체가 한 트랜잭션이라 중간에 실패하면 전부 되돌려진다.
- **확장:** 마이그레이션 0번이 `pgroonga` 와 `vector` 를 켠다(`create extension if not exists`). 따로 켤 필요는 없다. 대시보드에서 먼저 켜면 `extensions` 스키마에 들어가는데, 그때는 `show search_path` 에 `extensions` 가 있는지 확인한다. 적용 뒤 확인: `select extname, extnamespace::regnamespace from pg_extension where extname in ('pgroonga', 'vector');`
- **RLS:** 끝날 때마다 `public` 의 모든 테이블에 RLS를 켠다(정책 없음). Supabase는 `public` 의 테이블을 Data API로 내보내고 RLS가 꺼진 테이블은 공개 키로 읽힌다 — `users`·`refresh_tokens` 가 그렇게 열리면 안 된다. 우리 서버는 테이블의 소유자로 직접 연결하므로 영향이 없다. 이와 별개로 Data API를 쓰지 않으니 대시보드에서 **Data API를 끄는 것**을 권한다(아래 절차 3).

### 2.3 손으로 만든 `waitlist_responses`

운영 DB에는 기록 없이 손으로 만든 `waitlist_responses` 하나가 있다. 여기에 전체를 처음부터 적용하면 `0005_waitlist_responses` 의 `CREATE TABLE "waitlist_responses"` 가 "이미 있다"로 실패한다(트랜잭션이라 아무것도 남지 않지만 끝나지도 않는다). 0005만 건너뛸 수도 없다 — Drizzle은 마지막으로 적용한 시각만 보고, 뒤따르는 0008·0009가 0005가 만든 옛 컬럼과 제약을 지우고 바꾼다. 생성된 마이그레이션에 `IF NOT EXISTS` 를 써넣는 것도 답이 아니다: 손으로 만든 테이블이 0005의 모양이 아니라 지금의 모양이면 0008이 없는 제약을 지우다 실패하고, 생성 파일과 스냅샷이 어긋난다.

그래서 `migrate-cli` 는 이렇게 한다.

- 기록이 없는데 `public` 에 테이블이 있으면 **아무것도 바꾸지 않고 멈춘다.**
- `--adopt-handmade-waitlist` 를 붙이고, 있는 테이블이 `waitlist_responses` 하나뿐일 때만 진행한다:
  1. 그 테이블을 `waitlist_responses_handmade` 로 옮긴다(인덱스 이름도 함께).
  2. 전체를 적용한다 — `waitlist_responses` 가 지금 스키마 그대로 새로 생긴다. 실패하면 1을 되돌린다.
  3. 옮겨 둔 행을 새 테이블로 복사한다(두 테이블에 함께 있는 컬럼, 이미 있는 ID는 건너뜀). 새 제약에 맞지 않는 행이 하나라도 있으면 복사 전체를 되돌리고 실패한다 — 그 행을 고친 뒤 같은 명령을 다시 돌리면 이어서 한다.
  4. `waitlist_responses_handmade` 는 지우지 않는다. 건수를 확인한 뒤 사용자가 지운다.
- 1과 2 사이(몇 초)에는 설문 저장이 실패한다. 2와 3 사이에 들어온 응답은 새 테이블에 남는다. 방문이 적은 시간에 한다.

### 2.4 절차

1. **(사용자)** 설문 응답을 내려받아 둔다 — Supabase Table Editor에서 `waitlist_responses` 를 CSV로 내보낸다. Free 플랜에는 백업이 없다.
2. **(사용자)** 지금 건수를 적어 둔다: `select count(*) from waitlist_responses;`
3. **(사용자)** Data API를 끈다(Integrations → Data API → "Enable Data API" 끔). 끄지 않을 거라면 적어도 "Automatically expose new tables"를 끈다.
4. 첫 마이그레이션은 Railway의 API 서비스가 첫 배포 때 한다([§3](#3-railway-사용자)의 Pre-deploy Command). 손으로 돌리려면 저장소에서:
   ```sh
   pnpm --filter @rebomi/db build
   DATABASE_URL='<운영 연결 문자열>' node packages/db/dist/migrate-cli.js --adopt-handmade-waitlist
   ```
   연결 문자열은 셸 기록에 남지 않게 다룬다.
5. **(사용자)** 적용 뒤 확인:
   ```sql
   select count(*) from drizzle.__drizzle_migrations;          -- 마이그레이션 파일 수와 같다
   select count(*) from waitlist_responses;                     -- 2에서 적은 수 이상
   select count(*) from waitlist_responses_handmade;            -- 2에서 적은 수
   select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;  -- 0행
   ```
6. **(사용자)** 며칠 뒤 문제가 없으면 `drop table waitlist_responses_handmade;`

## 3. Railway — 사용자

1. Railway에 **빈 프로젝트**를 만들고 **빈 서비스(Empty Service)** 둘(`api`, `worker`)을 만든다. 변수 `RAILWAY_DOCKERFILE_PATH` 를 넣은 뒤에 Settings → Source에서 저장소와 브랜치 `main` 을 연결하고, Build의 Builder를 Dockerfile로 바꾼다. 저장소부터 가져오면 Railway가 워크스페이스 패키지마다 서비스를 만들고(`web`·`mobile`·`extension`·`e2e` 까지) 자체 빌더로 빌드해 전부 실패한다.
2. 서비스마다 아래를 넣는다. Root Directory는 비워 둔다(저장소 루트 — 워크스페이스 패키지를 함께 빌드한다).

   | 설정 | `api` | `worker` |
   | --- | --- | --- |
   | 변수 `RAILWAY_DOCKERFILE_PATH` | `apps/api/Dockerfile` | `apps/worker/Dockerfile` |
   | Watch Paths | `/apps/api/**`, `/packages/**`, `/package.json`, `/pnpm-lock.yaml`, `/pnpm-workspace.yaml`, `/.dockerignore` | `/apps/worker/**` 와 나머지는 같다 |
   | Start Command | 비움(이미지의 `CMD`) | 비움 |
   | Pre-deploy Command | 첫 배포: `node packages/db/dist/migrate-cli.js --adopt-handmade-waitlist` → 성공한 뒤 `--adopt-handmade-waitlist` 를 뗀다 | 없음 |
   | Healthcheck Path | `/health` (DB까지 확인한다. DB에 닿지 못하면 503이라 배포가 실패한다) | 없음 |
   | Restart Policy | On Failure, 최대 10회 | On Failure, 최대 10회 |
   | Replicas | 1 | 1 |
   | Serverless(잠자기) | 끔 | 끔 |
   | Outbound IPv6 | 켬(직접 연결을 쓸 때) | 켬 |
   | 공개 도메인 | `api.rebomi.app` | 없음 |

   - `PORT` 는 넣지 않는다. Railway가 넣는 값을 쓴다. 도메인을 붙일 때 묻는 대상 포트는 Railway가 감지한 그 포트다.
   - 헬스체크는 배포할 때만 불린다. 떠 있는 동안의 감시는 아니다(모니터링은 이 Issue의 범위 밖이다).
3. 환경변수를 넣는다 — [§4](#4-환경변수). 비밀값은 Railway의 변수 화면에만 넣는다.
4. `api` 를 먼저 배포한다. Pre-deploy가 마이그레이션을 적용하고, 실패하면 배포가 멈춘다. 배포 로그에서 `migrate:` 로 시작하는 줄을 확인한다.
5. `worker` 를 배포한다. 로그에 `worker: started` 가 보여야 한다.
6. `api` 에 사용자 도메인 `api.rebomi.app` 을 붙인다. Railway가 주는 `CNAME` 과 `TXT` 두 레코드를 `rebomi.app` 의 DNS에 넣는다(둘 다 필요하다). 인증서는 Railway가 발급한다.
7. `https://api.rebomi.app/health` 가 `{"status":"ok","db":"ok",…}` 를 주는지 본다.

이후에는 `main` 에 병합하면 감시 경로에 걸린 서비스가 다시 배포된다. 마이그레이션은 `api` 의 Pre-deploy에서 돌고, `worker` 는 그와 무관하게 뜬다 — 워커가 새 스키마보다 먼저 뜰 수 있으므로 마이그레이션은 직전 코드와도 맞게 쓴다.

## 4. 환경변수

비밀 여부가 "예"인 값은 저장소·로그·PR·Issue에 쓰지 않는다. "같아야 함"은 서비스 사이에 값이 같아야 하는 것이다.

### API·워커 (Railway)

| 변수 | api | worker | 비밀 | 없으면 | 같아야 함 |
| --- | --- | --- | --- | --- | --- |
| `DATABASE_URL` | 필수 | 필수 | 예 | 기동하지 않는다 | api = worker (같은 DB. 웹은 트랜잭션 풀러 주소) |
| `AUTH_JWT_SECRET` | 필수(32자 이상) | — | 예 | 기동하지 않는다 | 바꾸면 발급된 액세스 토큰이 모두 무효 |
| `CORS_ORIGINS` | 필수: `https://rebomi.app` | — | 아니오 | 웹의 모든 요청이 CORS로 막히고 쿠키 갱신이 403 | 웹이 열리는 오리진 전부(쉼표). `www` 를 따로 서비스하면 그것도. 확장을 배포하면 `chrome-extension://<id>` 를 덧붙인다 |
| `TRUST_PROXY` | `true` | — | 아니오 | 요청 제한이 Railway 프록시의 주소로 모두를 한 사람으로 센다 | — |
| `GOOGLE_CLIENT_IDS` | 필수(로그인) | — | 아니오 | 뜨지만 Google 로그인이 503 | 웹의 `NEXT_PUBLIC_GOOGLE_CLIENT_ID` 가 이 안에 있어야 한다 |
| `APPLE_CLIENT_IDS` | 선택 | — | 아니오 | Apple 로그인이 503 | 웹의 `NEXT_PUBLIC_APPLE_CLIENT_ID` 가 이 안에 있어야 한다 |
| `GEMINI_API_KEY` | 선택(임베딩이 gemini일 때) | 선택 | 예 | 워커: 요약을 만들지 않고 잡이 쌓인다. api: 의미 검색 없이 키워드만 | 임베딩이 gemini면 api = worker |
| `SUMMARY_MODEL` | — | 선택 | 아니오 | 기본 `gemini-3.5-flash-lite` | — |
| `AI_BATCH_IMPORTS` | — | 선택: `false`(기본) | 아니오 | 기본 `false` — 가져온 콘텐츠도 요약·임베딩을 바로 처리한다(표준 가격). 유료 한도에는 어느 쪽이든 세지 않는다 | `true`면 Gemini Batch API로 묶어 보낸다([architecture §7](../architecture.md#7-비용-통제와-사용량-집행)). `GEMINI_API_KEY`가 있어야 하고, 임베딩은 `EMBEDDING_PROVIDER`가 `gemini`일 때만 배치로 간다. 키의 Google 프로젝트가 **유료 등급**이어야 한다 — 무료 등급이면 배치를 만드는 요청이 `FAILED_PRECONDITION`으로 거절된다(거절되면 두 번 시도한 뒤 바로 처리로 넘어간다). 유료 등급 키로는 2026-12-21에 확인했다 |
| `AI_BATCH_SUMMARY_TOKEN_BUDGET` | — | 선택 | 아니오 | 기본 `8000000` | 끝나지 않은 요약 배치들의 입력 토큰(어림) 합의 상한. 제공자의 대기 토큰 한도 아래로 둔다 |
| `AI_BATCH_EMBED_TOKEN_BUDGET` | — | 선택 | 아니오 | 기본 `400000` | 임베딩 배치의 같은 상한 |
| `AI_BATCH_DEADLINE_HOURS` | — | 선택 | 아니오 | 기본 `30` | 보낸 배치가 이 시간 안에 끝나지 않으면 취소하고 다시 시도한다. 제공자는 48시간에 만료시킨다 |
| `EMBEDDING_PROVIDER` | 선택 | 선택 | 아니오 | 워커: 임베딩을 만들지 않고 잡이 쌓인다. api: 키워드 검색만 | **api = worker** (모델이 다른 벡터는 비교하지 않는다) |
| `EMBEDDING_MODEL` | 선택 | 선택 | 아니오 | 제공자의 기본 모델 | **api = worker** |
| `BGE_M3_URL` | 선택 | 선택 | 아니오 | bge-m3를 고르지 않으면 필요 없다 | api = worker |
| `SEARCH_SEMANTIC_MIN_SIMILARITY` | 선택 | — | 아니오 | 기본 0.65 | — |
| `RESEND_API_KEY` | 선택 | 선택 | 예 | api: 문의를 저장만 한다. 워커: 재노출 메일을 보내지 않는다 | — |
| `MAIL_FROM` | 선택 | 선택 | 아니오 | 위와 같다 | Resend에서 인증한 도메인의 주소 |
| `INQUIRY_MAIL_TO` | 선택 | — | 아니오(개인 주소면 다루기 주의) | 문의를 저장만 한다 | — |
| `MAIL_UNSUBSCRIBE_SECRET` | 선택(32자 이상) | 선택 | 예 | api: 수신 거부 링크가 400. 워커: 재노출 메일을 보내지 않는다 | **api = worker** (워커가 서명하고 api가 확인한다. 바꾸면 보낸 메일의 링크가 죽는다) |
| `WEB_BASE_URL` | 선택: `https://rebomi.app` | 선택 | 아니오 | 워커: 재노출 메일을 보내지 않는다 | api = worker |
| `API_BASE_URL` | — | 선택: `https://api.rebomi.app` | 아니오 | 워커: 재노출 메일을 보내지 않는다 | 실제 API 도메인 |
| `EXPO_ACCESS_TOKEN` | — | 선택 | 예 | 없어도 푸시는 간다(Expo에서 enhanced push security를 켰을 때만 필요) | — |
| `REVENUECAT_SECRET_API_KEY` | 선택 | 선택 | 예 | api: 결제가 꺼진다(`GET /billing/config`가 `enabled: false`, 동기화·웹훅 503). 워커: 끝난 구독을 다시 확인하지 않는다 | **api = worker**. RevenueCat의 비밀 키(`sk_…`). [결제 설정](billing-setup.md) |
| `REVENUECAT_ENTITLEMENT_ID` | 선택 | 선택 | 아니오 | 기본 `paid` | **api = worker**. RevenueCat에 만든 권한의 식별자와 같아야 한다 |
| `REVENUECAT_WEBHOOK_AUTH` | 선택(32자 이상) | — | 예 | 웹훅이 503 — 갱신·해지·만료가 워커의 1시간 주기 확인으로만 반영된다 | RevenueCat 웹훅 설정의 Authorization 헤더 값과 같아야 한다 |
| `BILLING_ALLOW_SANDBOX` | `false` | `false` | 아니오 | 기본 `false` — 테스트 결제로는 유료가 되지 않는다 | **api = worker**. 운영에서 `true`면 테스트 결제로 유료가 된다 |
| `ENFORCE_READ_ONLY` | 선택: `false`(기본) → 결제가 열리면 `true` | 선택: api와 같은 값 | 아니오 | 기본 `false` — api는 읽기 전용 계정(체험이나 구독이 끝나고 결제하지 않음)의 저장·메모 수정·재노출 설정 변경을 거부하지 않고, 워커는 그 계정에도 재노출 회차·푸시·이메일을 보낸다. 가져오기의 거부와 AI 처리를 하지 않는 것은 이 값과 무관하다 | **api = worker — 두 서비스에서 함께 바꾼다.** 한쪽만 켜면 저장은 막히는데 재노출은 가거나, 그 반대가 된다. **결제가 운영에서 열릴 때 켠다 — 그전에는 체험이 끝난 계정이 결제할 길이 없다.** 켜면 그 계정들의 저장이 403 `PAID_PLAN_REQUIRED`가 되고 재노출이 멈춘다(billing BILL-7, architecture §7) |
| `BILLING_MONTHLY_PRICE_LABEL` | 선택 | — | 아니오 | 가격 표시가 비어 간다 | 가격은 월 $5.99다(billing §7). Paddle·스토어에 등록한 가격과 같은 글자여야 한다 |
| `PADDLE_ENVIRONMENT`, `PADDLE_CLIENT_TOKEN`, `PADDLE_PRICE_ID` | 선택 | — | 아니오(공개 값) | 셋 중 하나라도 없으면 웹 결제를 열지 않는다 | 셋이 같은 Paddle 계정(sandbox 또는 production)의 값이어야 한다 |
| `REVENUECAT_IOS_SDK_KEY`, `REVENUECAT_ANDROID_SDK_KEY` | 선택 | — | 아니오(공개 값) | 그 플랫폼의 앱 내 결제를 열지 않는다 | RevenueCat의 앱별 공개 SDK 키 |
| `RAILWAY_DOCKERFILE_PATH` | 필수 | 필수 | 아니오 | Railway가 Dockerfile을 찾지 못한다 | [§3](#3-railway-사용자) |
| `PORT`, `NODE_ENV` | 넣지 않는다 | 넣지 않는다 | — | `PORT` 는 Railway가, `NODE_ENV=production` 은 이미지가 넣는다 | `NODE_ENV=production` 이어야 갱신 쿠키에 `Secure` 가 붙는다 |

처음 띄우는 데 필요한 최소는 api의 `DATABASE_URL`·`AUTH_JWT_SECRET`·`CORS_ORIGINS`·`TRUST_PROXY`·`GOOGLE_CLIENT_IDS` 와 워커의 `DATABASE_URL` 이다. 완료 조건의 "처리 완료"(제목·본문 추출)는 이것으로 된다. 요약·임베딩·메일은 값이 들어온 뒤부터 쌓인 잡을 처리한다. 두 비밀 키는 `openssl rand -base64 48` 로 만든다.

### 웹 (Vercel)

| 변수 | 값 | 비밀 | 비고 |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | `https://rebomi.app/api` → **`https://api.rebomi.app`** | 아니오 | 빌드할 때 박힌다 — 바꾼 뒤 다시 배포해야 한다. 이 전환부터 랜딩의 설문도 API 서버로 간다 |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | 자리 채움 값 → 실제 웹 클라이언트 ID | 아니오 | `GOOGLE_CLIENT_IDS` 에 같은 값 |
| `NEXT_PUBLIC_APPLE_CLIENT_ID` | 자리 채움 값 그대로 둘 수 있다 | 아니오 | Apple 로그인은 Service ID와 Return URL이 준비된 뒤 |
| `DATABASE_URL` | 그대로 둔다 | 예 | 전환 뒤에는 쓰이지 않지만, 되돌릴 때 웹의 `/api` 가 다시 쓴다([§7](#7-되돌리기)) |
| `NEXT_PUBLIC_LEGAL_OPERATOR`, `NEXT_PUBLIC_LEGAL_CONTACT` | 선택 | 아니오 | 없으면 코드의 기본값(Project N (프로젝트엔), 문의 메일)을 쓴다 |
| `ENABLE_EXPERIMENTAL_COREPACK` | `1` 그대로 | 아니오 | — |

### 도메인·쿠키·CORS (architecture.md §3)

- 웹 `https://rebomi.app`, API `https://api.rebomi.app`. 둘이 같은 등록 도메인(`rebomi.app`)이어야 한다 — 갱신 쿠키 `rebomi_refresh` 가 `SameSite=Lax` 라서, 다른 사이트에서 온 요청에는 실리지 않는다. API를 Railway의 기본 주소(`*.up.railway.app`)로 두면 웹 로그인이 유지되지 않는다.
- 쿠키는 `HttpOnly`, `Path=/auth`, 운영에서 `Secure` 이고 `Domain` 이 없어 `api.rebomi.app` 에만 붙는다. 따로 넣을 설정은 없다.
- Vercel의 미리보기 주소(`*.vercel.app`)는 다른 사이트라 거기서는 로그인이 되지 않는다.

### Google Cloud 콘솔 — 사용자

OAuth 클라이언트(웹 애플리케이션)에 넣는다.

- 승인된 JavaScript 원본: `https://rebomi.app`
- 승인된 리디렉션 URI: `https://rebomi.app/login/app/return` (모바일 앱의 로그인이 웹을 거쳐 돌아오는 주소)
- OAuth 동의 화면이 "테스트" 상태면 등록한 테스트 사용자만 로그인된다. 공개하려면 게시 상태를 바꾼다.

## 5. 순서 요약 — 전부 사용자

1. Supabase: 설문 내려받기, 건수 기록, Data API 끄기, 연결 문자열 복사 ([§2.4](#24-절차) 1~3)
2. Railway: 프로젝트·서비스 둘 만들기, 설정과 환경변수 넣기 ([§3](#3-railway-사용자) 1~3)
3. Railway: `api` 배포(첫 마이그레이션) → 로그 확인 → `worker` 배포 ([§3](#3-railway-사용자) 4~5)
4. Supabase: 마이그레이션 결과 확인 ([§2.4](#24-절차) 5), Railway의 Pre-deploy에서 `--adopt-handmade-waitlist` 떼기
5. DNS: `api.rebomi.app` 의 `CNAME`·`TXT` 넣기 → `/health` 확인 ([§3](#3-railway-사용자) 6~7)
6. Google Cloud: 원본과 리디렉션 URI 넣기
7. Vercel: `NEXT_PUBLIC_API_BASE_URL`·`NEXT_PUBLIC_GOOGLE_CLIENT_ID` 바꾸고 다시 배포
8. 확인 ([§6](#6-확인)) → PR에 기록
9. 며칠 뒤 `waitlist_responses_handmade` 지우기

5까지는 지금의 랜딩과 설문에 영향이 없다(설문 저장이 몇 초 실패하는 3의 순간을 빼고). 사용자에게 보이는 전환은 7이다.

## 6. 확인

Issue #61의 완료 조건과 맞춘다. 결과는 PR에 적는다(비밀값·개인정보 없이).

- [ ] `https://api.rebomi.app/health` 가 200, `db: "ok"`
- [ ] `https://rebomi.app/login` 에서 Google로 로그인된다. 새로고침해도 로그인이 유지된다(갱신 쿠키)
- [ ] `/app` 에서 링크를 저장하면 "처리 중"이 잠시 뒤 완료로 바뀌고 제목이 보인다(워커)
- [ ] 로그아웃되고, 다시 로그인된다
- [ ] 랜딩(`https://rebomi.app`)에서 설문을 끝까지 내면 `waitlist_responses` 에 행이 생긴다 — 전환 **전**에 한 번, **후**에 한 번
- [ ] `select count(*) from drizzle.__drizzle_migrations` 가 마이그레이션 파일 수와 같다
- [ ] Railway에서 `api` 를 다시 배포해도 Pre-deploy가 성공하고 스키마가 그대로다(다시 돌려도 안전)
- [ ] Railway·Vercel의 로그와 PR·Issue에 연결 문자열·키가 없다

## 7. 되돌리기

| 무엇이 잘못됐나 | 어떻게 |
| --- | --- |
| 전환 뒤 웹이 로그인·설문에 실패 | Vercel에서 직전 배포로 되돌린다(Instant Rollback). 또는 `NEXT_PUBLIC_API_BASE_URL` 을 `https://rebomi.app/api` 로 돌리고 다시 배포한다. 랜딩과 설문은 웹의 `/api` 와 Vercel의 `DATABASE_URL` 로 전처럼 돈다 — `waitlist_responses` 는 같은 이름, 같은 컬럼이다 |
| 새 배포의 API·워커가 깨짐 | Railway에서 직전 배포로 되돌린다. 헬스체크가 실패한 배포는 애초에 교체되지 않는다 |
| 마이그레이션 실패 | 한 트랜잭션이라 남는 것이 없다. 로그의 `migrate:` 줄을 보고 고친 뒤 다시 배포한다. 처음 적용에서 실패하면 설문 테이블은 제자리로 돌아와 있다 |
| 행 복사만 실패 | 새 테이블은 비어 있고 옛 행은 `waitlist_responses_handmade` 에 그대로다. 맞지 않는 행을 고치고 같은 명령을 다시 돌린다 |
| 적용된 마이그레이션을 물리고 싶다 | 내리는 마이그레이션은 없다. 새 마이그레이션으로 고친다. Supabase Pro면 일일 백업에서 복원할 수 있다(Free에는 없다) |

### DB를 Supabase 밖으로 옮길 때

Supabase에서 쓰는 것은 Postgres뿐이다(Auth·Storage·Realtime·Edge Functions·Data API를 쓰지 않는다). 그래서 옮기는 일은 일반적인 Postgres 이전이다. 아직 해 본 적은 없다.

1. 옮길 곳에 PGroonga와 pgvector가 있는 Postgres를 띄운다. 두 확장을 함께 주는 다른 관리형 서비스가 있는지는 조사하지 않았다. `docker/postgres` 의 이미지(개발·CI에서 쓰는 것)를 볼륨과 함께 올리는 것이 확실한 길이고, 이때 백업은 우리 일이 된다.
2. API와 워커를 멈추고 `pg_dump --format=custom` 으로 내려받아 `pg_restore` 로 넣는다. `public`·`drizzle`·`pgboss` 스키마를 옮긴다. 임베딩은 데이터라 그대로 따라오고, PGroonga 인덱스는 복원하면서 다시 만들어진다. 17에서 18로 올리는 복원은 된다(반대는 안 된다).
3. API와 워커의 `DATABASE_URL` 을 바꿔 다시 띄운다. 코드 변경은 없다.

멈추는 시간은 덤프·복원 시간이고 DB 크기에 비례한다.

## 8. 월 비용 추정 (2026-12-04 조회)

**Railway** — 쓴 만큼 낸다. 요금: 메모리 $10/GB·월, CPU $20/vCPU·월, 나가는 트래픽 $0.05/GB, 빌드 무료. Hobby 플랜 $5/월(사용량 $5 포함), Pro $20/월(사용량 $20 포함).

가정: api 1개 + worker 1개, 늘 떠 있음, 복제 없음, 볼륨 없음. 로컬에서 띄운 직후 메모리는 api 58MB, worker 52MB였다(부하 없음). 부하가 있을 때의 값은 재지 않았다.

| | 메모리(둘 합) | CPU 평균(둘 합) | 트래픽 | 사용량 | Hobby로 내는 돈 |
| --- | --- | --- | --- | --- | --- |
| 낮게 | 0.25GB → $2.5 | 0.02 vCPU → $0.4 | 1GB → $0.05 | 약 $3 | **$5** (포함분 안) |
| 예상 | 0.5GB → $5 | 0.1 vCPU → $2 | 5GB → $0.25 | 약 $7 | **약 $7~8** |
| 높게 | 1GB → $10 | 0.25 vCPU → $5 | 20GB → $1 | 약 $16 | **약 $16** (Pro면 $20) |

**Supabase**

- Free($0): DB 500MB, 트래픽 5GB, 백업 없음, 1주일 쓰지 않으면 멈춘다(워커가 계속 질의하므로 멈출 일은 없다). 연결은 직접 60, 풀러 200.
- Pro($25/월부터): Micro 컴퓨트 포함, 디스크 8GB(넘으면 $0.125/GB), 일일 백업 7일, 멈추지 않는다. 직접 연결에 IPv4가 필요하면 추가 $4/월 — Railway에서 IPv6를 켜거나 세션 풀러를 쓰면 필요 없다.
- 용량: 임베딩은 청크 하나가 1024차원 × 4바이트 ≈ 4KB이고 HNSW 인덱스가 그만큼 더 든다. 본문과 PGroonga 인덱스도 쌓인다. 500MB가 콘텐츠 몇 개까지인지는 재지 않았다 — 저장이 늘면 `select pg_size_pretty(pg_database_size(current_database()))` 로 본다.

**합계**

| | Railway | Supabase | 합 |
| --- | --- | --- | --- |
| 낮게 | $5 | Free $0 | **약 $5/월** |
| 예상(Free DB) | $7~8 | $0 | **약 $8/월** |
| 예상(백업 있는 DB) | $7~8 | Pro $25 | **약 $33/월** |
| 높게 | $16~20 | Pro $25 + 디스크 초과 | **$45/월 이상** |

실제 사용자의 데이터를 받기 시작하면 백업이 없는 Free DB는 권하지 않는다 — Pro로 올릴지는 사용자가 정한다. 여기에 들어 있지 않은 것: Gemini 사용료(요약·임베딩 — architecture.md §7), Resend, Vercel, 도메인.

출처: [Railway 요금](https://docs.railway.com/reference/pricing/plans), [Supabase 요금](https://supabase.com/pricing), [Supabase 컴퓨트와 디스크](https://supabase.com/docs/guides/platform/compute-and-disk), [Supabase IPv4](https://supabase.com/docs/guides/platform/manage-your-usage/ipv4).

## 9. 확인하지 못한 것

계정이 없어 실제로 해 보지 못했다. 배포하면서 확인하고 이 문서와 `architecture.md` §1을 고친다.

- 세션 풀러를 거친 연결. 직접 연결(IPv6)만 확인했다. `pg` 가 `statement_timeout` 을 연결을 열 때 보내는데, 풀러가 이를 받는지는 모른다.
- 빈 DB가 아닌 운영 프로젝트에서 뒤따르는 마이그레이션. 첫 적용은 확인했다([§10](#10-첫-배포-기록-2026-12-07)). 같은 버전의 공개 이미지에서도 확인했다(2026-12-06): `supabase/postgres:17.12.0.006`(Postgres 17.12, PGroonga 3.2.5, pgvector 0.8.2 — 운영 프로젝트가 내놓는 버전과 같다)에 `postgres` 역할(슈퍼유저 아님)로 `pnpm db:migrate:deploy` 를 돌려 마이그레이션 전체와 RLS 켜기가 통과했고, 그 DB에 대고 API 테스트 605개와 워커 테스트 334개가 통과했다. `packages/db` 는 67개 중 하나가 실패했다 — `deploy-migrate.test.ts` 의 "소유자는 읽고 쓴다"가 새 역할로 `SET ROLE` 하는데 슈퍼유저가 아닌 `postgres` 는 그 권한이 없다. 테스트의 준비 단계 문제이고 운영 경로가 아니다. 로컬·CI는 여전히 Postgres 18 + 자체 이미지다.
- 세션 풀러의 기본 풀 크기, Railway 플랜별 사용자 도메인 수 제한.
- 실제 Google 클라이언트 ID로의 로그인, 실제 키로의 요약·임베딩·메일·푸시.
- Railway 리전. 두 서비스가 기본값(US East)에 있다. Supabase 프로젝트의 리전과 맞는지 보지 않았다.

## 10. 첫 배포 기록 (2026-12-07)

- `api`: 이미지 빌드 약 30초 → Pre-deploy 마이그레이션 → 헬스체크 `/health` 200. Railway가 감지한 포트는 8080이고 도메인의 대상 포트도 그것이다.
- 마이그레이션 로그: 손으로 만든 설문 테이블을 `waitlist_responses_handmade` 로 옮김, 설문 2건 중 2건 이관, 테이블 22개에 RLS 켬. 운영 DB의 `drizzle.__drizzle_migrations` 는 32행으로 마이그레이션 파일 수와 같다(2026-12-09 확인).
- `worker`: `worker: started` 와 첫 잡 처리 확인.
- **Outbound IPv6를 켜야 했다.** 꺼진 채로는 Pre-deploy가 DB 호스트를 찾지 못해 실패한다(직접 연결 주소가 IPv6 전용). 켜는 데 추가 요금은 없었다.
- `DATABASE_URL` 이 없으면 `api` 는 Pre-deploy에서 멈춰 배포되지 않는다. `worker` 는 기동 오류를 반복하면서도 화면에는 Online으로 보인다 — 로그를 봐야 안다.
- Pre-deploy에서 `--adopt-handmade-waitlist` 를 뗐다. 대기 중인 변경이라 다음 배포부터 적용된다.
- `https://api.rebomi.app/health` 가 `{"status":"ok","db":"ok"}` 를 준다. `Origin: https://rebomi.app` 에는 CORS 허용 헤더가 붙고 다른 오리진에는 붙지 않는다(2026-12-09 확인).
- 넣지 않은 선택 변수: 결제. 그 기능은 꺼져 있다([§4](#4-환경변수)). Apple 로그인·임베딩·메일은 2026-12-09에 넣었다.
- **임베딩 (2026-12-09):** `EMBEDDING_PROVIDER=gemini` 를 두 서비스에 넣자 `pending` 이던 콘텐츠가 `done` 이 됐다(청크 5개). `GEMINI_API_KEY` 는 `worker` 뿐 아니라 `api` 에도 있어야 한다 — 처음에는 `api` 에 빠져 있었다. 의미 검색 결과 자체는 아직 보지 못했다.
- **메일 (2026-12-09):** Resend에 `rebomi.app` 을 인증하고 메일 변수를 넣었다. 웹에서 보낸 문의 1건이 `inquiries` 에 저장됐고 알림 메일이 도착했다(사용자 확인). 재노출 메일은 회차가 생겨야 나가므로 아직 보지 못했다.
- **Railway의 staged change:** 변수를 넣어도 "Deploy" 를 누르기 전에는 반영되지 않는다. 배포 확인 창은 새 변수의 값을 그대로 보여 준다 — 화면을 공유하거나 에이전트에게 맡길 때 주의한다.
- **Pre-deploy (2026-12-09):** `--adopt-handmade-waitlist` 를 뗀 명령으로 여러 번 배포했고 마이그레이션 기록은 32건 그대로다.
- **웹 전환 (2026-12-09):** Vercel의 `NEXT_PUBLIC_API_BASE_URL` 을 바꾸고 다시 배포했다. 배포된 번들의 API 주소가 `https://api.rebomi.app` 하나다. 값만 바꾸고 다시 배포하지 않으면 옛 값이 남는다 — API 주소와 Apple 클라이언트 ID에서 각각 한 번씩 겪었다. 번들에 박힌 값으로 확인한다.
- **로그인 → 저장 → 처리 완료 (2026-12-09):** 사용자가 배포된 웹에서 Google로 로그인해 링크 하나를 저장했다. 운영 DB에 사용자 1명, 콘텐츠 1건이 생겼고 그 콘텐츠는 추출 `full`, 메타데이터 `done`, 요약 `done` 이다. 임베딩은 `pending` 이다(제공자를 넣지 않았다). Apple 로그인도 사용자가 확인했다.
- **설문:** `PUT /waitlist/responses/:id` 가 `https://rebomi.app` 에서 닿고 빈 요청을 400으로 거절한다. 전환 뒤 실제 응답이 저장되는지는 아직 보지 못했다(`waitlist_responses` 2건 그대로).

## 참고한 문서 (2026-12-04)

- Railway: [Config as Code(폐기 예정)](https://docs.railway.com/reference/config-as-code), [Infrastructure as Code](https://docs.railway.com/infrastructure-as-code), [모노레포](https://docs.railway.com/guides/monorepo), [Dockerfile](https://docs.railway.com/builds/dockerfiles), [헬스체크](https://docs.railway.com/deployments/healthchecks), [나가는 네트워크](https://docs.railway.com/reference/outbound-networking), [공개 네트워크](https://docs.railway.com/reference/public-networking)
- Supabase: [Postgres 연결](https://supabase.com/docs/guides/database/connecting-to-postgres), [Supavisor FAQ](https://supabase.com/kb/troubleshooting/supavisor-faq-YyP5tI), [API 보호](https://supabase.com/docs/guides/api/securing-your-api), [PGroonga](https://supabase.com/docs/guides/database/extensions/pgroonga)
