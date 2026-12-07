# 결제 설정 (Issue #99)

**아직 아무 계정도 만들지 않았다.** 이 문서는 유료 구독을 열기 위해 계정에서 사용자가 직접 해야 하는 순서다. 에이전트는 Paddle·RevenueCat·App Store Connect·Google Play Console 계정에 들어가지 않고 비밀값을 다루지 않는다 — 아래의 계정 작업은 전부 **사용자**가 한다.

결정(2026-12-07): 웹은 Paddle, 앱은 App Store·Google Play 결제, 권한은 RevenueCat 한곳에 모은다. 서버는 RevenueCat만 본다. 구조는 [architecture §7 "구독 상태"](../architecture.md#7-비용-통제와-사용량-집행)에 있다.

외부 서비스의 화면 이름과 동작은 **2026-12-07에 각 공식 문서에서 확인한 것**이다. 문서에서 확인하지 못한 것과 실제 계정에서 해 보지 못한 것은 [§8](#8-확인하지-못한-것)에 모았다. 대시보드의 메뉴 이름은 문서가 부르는 그대로 적었다 — 실제 화면과 다르면 화면을 따른다.

## 0. 먼저 정할 것

| 정할 것 | 왜 먼저인가 |
| --- | --- |
| 가격 (`docs/product.md` D-25) | Paddle·App Store·Google Play에 같은 상품을 각각 가격과 함께 등록한다 |
| 환불·결제 실패·계정 삭제 때의 정책 | 지금 서버는 RevenueCat이 권한을 끝낸 시각을 그대로 따른다([billing §8](../features/billing.md)) |
| 약관·개인정보처리방침의 결제·환불 조건 | Paddle의 운영 계정 심사가 공개된 약관·개인정보처리방침·환불 정책 페이지를 요구한다(§1) |

이 문서에서 쓰는 이름 — 바꾸면 코드·환경변수와 함께 바꾼다.

| 이름 | 값 | 어디에 넣는가 |
| --- | --- | --- |
| RevenueCat 권한(entitlement)의 식별자 | `paid` | RevenueCat(§2.3). 다르게 만들면 `REVENUECAT_ENTITLEMENT_ID` |
| Paddle custom data의 키 | `rebomi_user_id` | RevenueCat의 Paddle 설정 "Metadata field key"(§2.2). 코드의 `PADDLE_APP_USER_ID_KEY` |
| RevenueCat의 사용자 ID(app user id) | 우리 계정 ID(`users.id`, UUID) | 웹·모바일 코드가 넣는다 |
| 웹훅 주소 | `https://api.rebomi.app/billing/webhooks/revenuecat` | RevenueCat(§2.4). API 도메인은 [배포 문서](deploy.md) |

## 1. Paddle — 사용자

Paddle은 **sandbox와 live가 서로 다른 계정**이다. 데이터·키·대시보드가 따로이고, live 계정이 있어도 sandbox 계정을 따로 만든다. 아래를 sandbox에서 먼저 하고 live에서 다시 한다 — 상품과 가격의 ID도 서로 다르다.

1. **가입.** sandbox는 `https://sandbox-vendors.paddle.com/signup`, live는 `https://vendors.paddle.com/signup`.
2. **(live만) 계정 확인.** **Paddle > Get started**에서 **Verify your account**. 개인 정보(생년월일, 주소), 사업의 법적 이름과 주소, 웹사이트 주소, 무엇을 파는지를 묻는다. 웹사이트에는 공개된 약관·개인정보처리방침·환불 정책 페이지, 카탈로그와 같은 가격, 연락할 방법이 있어야 한다. 확인이 끝나야 live 결제 화면이 열린다.
3. **(live만) 도메인 승인.** **Paddle > My account > Settings > Website approval**에 결제 화면을 띄울 도메인을 낸다. live에서는 승인된 도메인에서만 결제 화면이 열린다. 하위 도메인(`app.example.com`)은 따로 승인받는다. sandbox는 승인이 필요 없다.
4. **기본 결제 링크.** **Paddle > Checkout > Checkout configuration**의 **Default payment link**에 우리 웹의 주소를 넣는다(`localhost`는 안 된다). 이것이 없으면 거래를 만들 수 없다. live에서는 승인된 도메인과 호스트가 같아야 한다.
5. **(live만) 정산 계좌.** **Paddle > Business account > Payouts > Payout settings**.
6. **상품과 가격.** **Paddle > Catalog > Products**에서 **New product**(이름, 세금 분류, 설명) → 저장. 상품을 열어 Prices에서 **New price** — 종류는 반복 결제(recurring), 주기는 한 달. 만들어진 price ID(`pri_…`)를 적어 둔다 → `PADDLE_PRICE_ID`.
   - RevenueCat은 **상품 하나만 든 구매**만 지원한다. 한 구독에 반복 가격을 둘 이상 넣지 않는다(설치비 같은 일회성 항목도 안 된다).
7. **client-side token.** **Paddle > My account > Settings > Authentication**의 **Client-side tokens** 탭에서 **New client-side token**. 공개해도 되는 값이다(sandbox는 `test_`, live는 `live_`로 시작). → `PADDLE_CLIENT_TOKEN`
8. **RevenueCat에 줄 API 키.** 같은 화면의 **API keys** 탭에서 **New API key**. 한 번만 보이므로 RevenueCat에 넣을 때까지(§2.2) 창을 닫지 않는다. **이 키는 우리 서버에 넣지 않는다** — RevenueCat만 쓴다.
   - 권한(RevenueCat 문서의 최소 목록): 읽기 — Addresses, Adjustments, Businesses, Customers, Discounts, Notifications, Payment methods, Prices, Products, Subscriptions. 읽기·쓰기 — Client-side tokens, Notification settings, Transactions. 쓰기 — Customer portal sessions(없으면 RevenueCat이 구독 관리 주소를 만들지 못한다).
   - 만료: RevenueCat 문서는 **만료되지 않게** 하라고 한다. Paddle 문서는 기본이 90일이고 최대 1년이라고 한다 — 두 문서가 어긋난다(§8). 만료를 정했으면 그 날짜 전에 새 키로 바꿔야 한다. 키가 죽으면 RevenueCat이 Paddle 구매를 받지 못한다.

고객 포털(구독 확인·결제 수단 변경·해지)은 Paddle에 기본으로 켜져 있다 — 따로 켤 것이 없다. 우리 화면은 RevenueCat이 주는 관리 주소(`GET /me/plan`의 `subscription.managementUrl`)로 보낸다.

**웹이 Paddle을 쓰는 자리 (Issue #99 웹).** 결제 화면은 요금제 화면(`https://rebomi.app/app/plan`)에서 Paddle.js의 오버레이로 뜬다. 그래서:

- 3번에서 승인받을 도메인은 웹이 올라간 도메인(`rebomi.app`)이다. 미리보기 배포처럼 다른 호스트에서는 live 결제 화면이 열리지 않는다 — 하위 도메인은 따로 승인받는다.
- sandbox의 결제 화면은 `localhost`를 포함해 어느 도메인에서나 열린다. 로컬에서 시험할 때는 api에 sandbox의 `PADDLE_*` 셋을 넣는다(4번의 기본 결제 링크에는 `localhost`를 넣을 수 없다 — 다른 것이다).
- 4번의 기본 결제 링크는 Paddle이 거래마다 만드는 결제 링크와 결제 수단을 바꾸는 링크가 여는 주소다. Paddle 문서는 그 페이지에 Paddle.js가 올라가 있으면 주소의 `_ptxn` 값을 보고 결제 화면을 저절로 연다고 한다. **지금 요금제 화면은 그렇게 열리지 않는다** — 로그인해야 보이고, 결제 버튼을 누를 때에야 Paddle.js를 받는다. 우리는 그런 링크를 보내지 않지만 Paddle이 보내는 메일의 링크가 이 주소를 쓰는지는 확인하지 못했다(§8).
- Paddle.js는 Paddle의 CDN(`https://cdn.paddle.com/paddle/v2/paddle.js`)에서만 받는다(Paddle 문서의 요구다). 웹에 CSP를 두게 되면 Paddle의 도메인을 허용한다 — 지금은 CSP가 없다.
- 웹에 따로 넣을 환경변수는 없다. 웹은 `GET /billing/config`에서 Paddle의 환경·client-side token·price ID를 받는다(§5).

출처: [Sandbox](https://developer.paddle.com/build/tools/sandbox), [Go-live checklist](https://developer.paddle.com/build/go-live-checklist), [Create products and prices](https://developer.paddle.com/build/products/create-products-prices), [Client-side tokens](https://developer.paddle.com/paddlejs/client-side-tokens), [Authentication](https://developer.paddle.com/api-reference/about/authentication), [Default payment link](https://developer.paddle.com/build/transactions/default-payment-link), [Customer portal](https://developer.paddle.com/concepts/sell/customer-portal), [RevenueCat — Paddle](https://www.revenuecat.com/docs/web/integrations/paddle), [Include and initialize Paddle.js](https://developer.paddle.com/paddlejs/include-paddlejs), [Build an overlay checkout](https://developer.paddle.com/build/checkout/build-overlay-checkout)

## 2. RevenueCat — 사용자

### 2.1 프로젝트와 키

1. 대시보드 위쪽의 Projects 메뉴에서 **+ Create new project**.
2. **API keys**에서 **+ New secret API key**로 비밀 키(`sk_…`)를 만든다. 서버는 REST API **v1**(`GET /v1/subscribers/{app_user_id}`)을 쓴다 — 키를 만들 때 버전을 고르게 돼 있으면 v1을 고른다(v1 키는 v2 API에서 쓸 수 없다고 문서에 있다). → `REVENUECAT_SECRET_API_KEY` (api와 워커 둘 다)
3. 앱마다 공개 SDK 키가 자동으로 생긴다(§3, §4에서 앱을 더한 뒤 **API keys**나 **Apps**의 앱 설정에서 본다). → `REVENUECAT_IOS_SDK_KEY`, `REVENUECAT_ANDROID_SDK_KEY`

### 2.2 Paddle 연결

sandbox와 live를 각각 한다(Paddle 계정이 둘이다).

1. 프로젝트의 **Web**에서 **Paddle** 설정을 만든다. **Set secret**에 §1-8의 Paddle API 키를 붙여 넣고 **Set**.
2. 구매 추적 방식에서 **Automatic purchase tracking**을 고르고 **Connect to Paddle**.
3. 같은 설정의 **Webhook Configuration**을 펼쳐 **Apply in Paddle** — RevenueCat이 Paddle에 알림 설정을 만든다.
4. **"Track new purchases from server-to-server notifications"** 를 켜고, 사용자 ID를 찾는 방법으로 **Read App User ID from a Paddle metadata field**를 골라 **Metadata field key**에 `rebomi_user_id`를 넣는다.
   - 웹은 Paddle 결제 화면을 열 때 custom data에 이 키로 계정 ID를 넣는다. 값이 RevenueCat의 app user id와 **정확히 같아야** 한다. 이 값이 없는 구매는 익명 ID에 붙어 **우리 계정이 유료가 되지 않는다.**
5. **Project settings > General**의 "Transferring purchases seen on multiple App User IDs"는 기본값 **Transfer to new App User ID**로 둔다. RevenueCat 문서: 4번을 켠 프로젝트에서 "Keep with original App User ID"나 "Transfer if there are no active subscriptions"를 쓰면 구매가 다른 ID로 옮겨지지 않는다.
6. **Product catalog > Products**에서 Paddle을 찾아 **Import** — Paddle의 price 하나가 RevenueCat의 상품 하나가 된다.

RevenueCat은 Paddle의 웹훅 시뮬레이터가 보낸 이벤트를 무시한다 — sandbox에서 실제로 결제해 확인한다. 결제에 쓰는 이메일이 `.test`·`.invalid`·`.localhost` 도메인이면 기록되지 않는다. Paddle sandbox의 구독 주기는 줄어들지 않는다(한 달은 한 달이다).

### 2.3 권한과 상품

1. **Product catalog > Entitlements**에서 **+ New entitlement**, 식별자 `paid`.
2. 그 권한을 열어 **Attach**로 상품을 붙인다: Paddle 상품, App Store 상품(§3), Google Play 상품(§4). **세 상품을 같은 권한에 붙인다** — 어디서 결제해도 같은 계정이 유료가 되는 것이 이것이다.
3. **Product catalog > Offerings**에서 **New offering**을 만들고 **+ New Package**로 상품을 넣는다(앱의 SDK가 이것으로 상품을 받는다).

### 2.4 웹훅

1. 프로젝트 왼쪽 메뉴의 **Integrations**에서 **Webhooks** → **Add new configuration**.
2. 주소: `https://api.rebomi.app/billing/webhooks/revenuecat` (HTTPS).
3. Authorization 헤더 값: 32자 이상의 난수(예: `openssl rand -base64 48`)를 만들어 넣고, 같은 값을 api의 `REVENUECAT_WEBHOOK_AUTH`에 넣는다. RevenueCat은 이 값을 요청마다 Authorization 헤더로 보낸다. 서버는 값이 그대로 와도, 앞에 `Bearer `가 붙어 와도 받는다.
4. 환경: 운영 서버에는 **production 구매만** 보낸다. 앱: 프로젝트의 모든 앱. 이벤트 종류는 거르지 않는다 — 서버는 종류를 가리지 않고 그 계정을 다시 읽는다.
5. 대시보드에서 테스트 이벤트를 보내 200이 오는지 본다(테스트 이벤트의 사용자는 우리 계정이 아니라 서버가 건너뛰고 200으로 답한다).

RevenueCat은 200이 아니면 실패로 보고 5번까지 다시 보낸다(약 2.5·5·10·20·40분 뒤). 60초 안에 답하지 않아도 실패다. 실패한 이벤트는 대시보드에서 손으로 다시 보낼 수 있다. 웹훅을 꺼 둔 동안의 이벤트는 오지 않는다 — 그 사이에 끝난 구독은 워커가 1시간마다 확인해 맞춘다.

**문서에 "Webhooks are available on our Pro plan"이라고 적혀 있다.** 쓰는 요금제에서 웹훅이 되는지 대시보드에서 확인한다(§8). 웹훅 없이도 결제 직후의 반영(`POST /billing/sync`)과 만료의 반영(워커)은 동작하지만, 해지 예약·결제 실패 같은 변화가 화면에 늦게 보인다.

출처: [Projects](https://www.revenuecat.com/docs/projects/overview), [API keys](https://www.revenuecat.com/docs/projects/authentication), [Paddle](https://www.revenuecat.com/docs/web/integrations/paddle), [Paddle server notifications](https://www.revenuecat.com/docs/platform-resources/server-notifications/paddle-server-notifications), [Restore behavior](https://www.revenuecat.com/docs/projects/restore-behavior), [Entitlements](https://www.revenuecat.com/docs/getting-started/entitlements), [Webhooks](https://www.revenuecat.com/docs/integrations/webhooks), [REST API v1](https://www.revenuecat.com/docs/api-v1), [REST API v2](https://www.revenuecat.com/docs/api-v2)

## 3. App Store Connect — 사용자

1. **유료 앱 계약.** "Business"에서 Paid Applications Agreement에 서명하고 "Tax"와 "Banking"을 채운다. 최신 계약에 서명하기 전에는 앱 내 결제를 테스트할 수 없다.
2. **구독 그룹과 구독.** 앱의 Features 아래 "Subscriptions"에서 "+"로 Subscription Group을 만들고, 그 안에서 "+"로 구독을 만든다: Reference Name, **Product ID**(지워도 다시 쓸 수 없다), 기간(한 달), 가격("Subscription Prices"), 현지화(Subscription Display Name, Description), 심사용 스크린샷, 구독 그룹의 현지화.
3. **RevenueCat에 앱 더하기.** RevenueCat의 **Apps**에서 App Store 앱을 더한다 — App name, Bundle ID(`app.rebomi`), Shared Secret, In-App Purchase Key가 필요하다.
4. **In-App Purchase Key.** App Store Connect의 Users and Access → Integrations → In-App Purchase에서 **Generate In-App Purchase Key** → **Download API Key**(`.p8`, 한 번만 받을 수 있다). RevenueCat의 **Apps** > 그 앱 > **In-app purchase key configuration**에 `.p8`을 올리고 **Issuer ID**를 넣은 뒤 **Save changes** — "Valid credentials"가 보여야 한다.
5. **서버 알림.** RevenueCat의 **Apps** > 그 앱 > **Apple Server to Server notification settings** > **Apply in App Store Connect**(Production과 Sandbox 둘 다 잡힌다). 손으로 할 때는 **Apple Server Notification URL**을 복사해 App Store Connect의 **App Information > App Store Server Notifications**의 Production·Sandbox Server URL에 넣고 **Version 2**를 고른다.
6. §2.3으로 돌아가 이 상품을 `paid` 권한에 붙인다.
7. (선택) [Small Business Program](https://developer.apple.com/app-store/small-business-program/) 등록 — 수수료 15%.

출처: [iOS 상품 설정](https://www.revenuecat.com/docs/getting-started/entitlements/ios-products), [In-App Purchase Key](https://www.revenuecat.com/docs/service-credentials/itunesconnect-app-specific-shared-secret/in-app-purchase-key-configuration), [Apple 서버 알림](https://www.revenuecat.com/docs/platform-resources/server-notifications/apple-server-notifications), [스토어 연결](https://www.revenuecat.com/docs/projects/connect-a-store)

## 4. Google Play Console — 사용자

1. **서명한 빌드를 먼저 올린다.** 앱 내 상품을 만들기 전에 빌드가 올라가 있어야 한다. 비공개 테스트(closed testing) 트랙에 서명한 빌드를 올리고, 테스터를 더하고, 테스터가 Opt-in 주소를 연다 — 이것을 하지 않으면 상품이 불러와지지 않는다. 패키지 이름(`app.rebomi`)이 같아야 한다.
2. **구독과 기본 요금제.** **Monetize with Play > Products > Subscriptions > Create** — Product ID(다시 쓸 수 없다), Name. **Add base plan**으로 기간(한 달)·가격·갱신 방식을 정하고 **Activate**. RevenueCat에서의 상품 식별자는 `<구독 ID>:<base plan ID>`다.
3. **서비스 계정.** Google Cloud Console에서 Google Play Android Developer API, Google Play Developer Reporting API, Pub/Sub를 켠다. 서비스 계정을 만들고(역할: Pub/Sub Editor, Monitoring Viewer) JSON 키를 받는다. Play Console의 Users and permissions에서 그 계정을 초대하고 권한을 준다: 앱 정보 보기, 재무 데이터 보기, 주문과 구독 관리, 스토어 등록 정보 관리.
4. **RevenueCat에 앱 더하기.** **Apps**에서 Play Store 앱(App name, Package Name)을 더하고 **Service Account Credentials JSON**에 그 JSON을 올린다. 확인까지 **최대 36시간** 걸릴 수 있다.
5. **실시간 알림.** RevenueCat의 그 앱 설정에서 **Connect to Google**로 Pub/Sub 토픽을 만들고 Topic ID를 복사한다. Play Console의 "Monetize with Play" > "Monetization Setup" > Real-time developer notifications의 **Topic name**에 넣고 저장, **Send test notification**.
6. §2.3으로 돌아가 이 상품을 `paid` 권한에 붙인다.

출처: [Android 상품 설정](https://www.revenuecat.com/docs/getting-started/entitlements/android-products), [Play 서비스 계정](https://www.revenuecat.com/docs/service-credentials/creating-play-service-credentials), [Google 서버 알림](https://www.revenuecat.com/docs/platform-resources/server-notifications/google-server-notifications), [Google Play 샌드박스](https://www.revenuecat.com/docs/test-and-launch/sandbox/google-play-store)

## 5. 환경변수

Railway의 api·워커 서비스에 넣는다. 전체 표와 "없으면" 동작은 [배포 문서 §4](deploy.md#4-환경변수)에 있다. 비밀값은 저장소·로그·PR·Issue에 쓰지 않는다.

| 변수 | 어디서 온 값 | api | worker | 비밀 |
| --- | --- | --- | --- | --- |
| `REVENUECAT_SECRET_API_KEY` | §2.1 | 넣는다 | 넣는다(같은 값) | 예 |
| `REVENUECAT_WEBHOOK_AUTH` | §2.4에서 만든 난수 | 넣는다 | — | 예 |
| `REVENUECAT_ENTITLEMENT_ID` | §2.3. `paid`면 비워 둔다 | 선택 | 선택(같은 값) | 아니오 |
| `BILLING_ALLOW_SANDBOX` | 운영은 `false` | `false` | `false` | 아니오 |
| `BILLING_MONTHLY_PRICE_LABEL` | 정한 가격의 글자 | 넣는다 | — | 아니오 |
| `PADDLE_ENVIRONMENT` | `production`(테스트 환경은 `sandbox`) | 넣는다 | — | 아니오 |
| `PADDLE_CLIENT_TOKEN` | §1-7 | 넣는다 | — | 아니오(공개 값) |
| `PADDLE_PRICE_ID` | §1-6 | 넣는다 | — | 아니오 |
| `REVENUECAT_IOS_SDK_KEY`, `REVENUECAT_ANDROID_SDK_KEY` | §2.1 | 넣는다 | — | 아니오(공개 값) |

- Paddle의 **API 키**(§1-8)와 스토어의 키는 우리 환경변수가 아니다 — RevenueCat에만 넣는다.
- `PADDLE_*` 셋은 같은 Paddle 계정의 값이어야 한다. sandbox의 token과 live의 price ID를 섞으면 결제 화면이 열리지 않는다.
- 마이그레이션 `0030_subscriptions`가 운영 DB에 적용돼 있어야 한다(`pnpm db:migrate:deploy` — 배포 문서 §2).

## 6. 확인

1. `GET https://api.rebomi.app/billing/config` — `enabled: true`이고 넣은 공개 값이 보인다. 비밀값은 보이지 않는다.
2. RevenueCat 대시보드에서 웹훅 테스트 이벤트 → 200.
3. (테스트 환경, `BILLING_ALLOW_SANDBOX=true`) sandbox로 결제 → 화면이 `POST /billing/sync`를 부른 뒤 `GET /me/plan`이 `plan: "paid"`와 `subscription`을 보인다. `events`에 `subscription_started`가 한 행 생긴다.
   - 웹: `/app/plan`에서 "구독하기" → Paddle의 결제 화면이 뜬다 → sandbox의 테스트 카드로 결제 → 요금제가 "유료"로 바뀌고 갱신일과 "구독 관리"가 보인다. "결제는 됐어요. 요금제에 반영하는 중이에요"가 보이면 RevenueCat이 구매를 아직 받지 못한 것이다 — 얼마나 걸리는지 여기에 적는다(화면은 14초쯤 기다린다. 늘 모자라면 `SYNC_RETRY_DELAYS_MS`를 늘린다).
   - Paddle 대시보드의 그 거래에 custom data `rebomi_user_id`가 계정 ID로 들어 있는지, RevenueCat의 그 고객 ID가 같은 값인지 본다.
4. 해지 → 웹훅 뒤에 `subscription.willRenew`가 false가 되고 `plan`은 그대로 `paid`다. 기간이 끝나면 `free`가 된다.
5. 유료가 된 뒤 한 시간 안에(매시 5분) 밀린 콘텐츠의 요약이 시작된다.

**운영에서 `BILLING_ALLOW_SANDBOX=false`면 테스트 결제로는 유료가 되지 않는다.** TestFlight와 스토어 심사의 결제는 샌드박스 결제일 수 있다 — 심사 담당자가 결제해도 유료 기능이 열리지 않으면 심사에 걸릴 수 있다. 이것은 문서에서 확인하지 못했다(§8). 심사 전에 정한다.

## 7. 되돌리기

- `REVENUECAT_SECRET_API_KEY`를 비우고 다시 배포하면 결제가 꺼진다: 설정이 `enabled: false`가 되고 화면은 결제를 열지 않는다. 이미 유료인 계정은 유료로 남는다 — 끝난 구독을 거두는 주기 확인도 멈춘다.
- 스토어·Paddle의 구독은 우리 서버를 꺼도 계속 결제된다. 결제를 닫으려면 상품을 판매 중지하고 구독자에게 알린다.

## 8. 확인하지 못한 것

계정이 없어 실제로 해 보지 못했다. 설정하면서 확인하고 이 문서를 고친다.

**실제로 해 보지 못한 것**

- 이 문서의 계정 작업 전부. 서버 코드는 가짜 결제 서비스로만 테스트했다 — RevenueCat의 실제 응답과 웹훅, Paddle sandbox 결제, 스토어의 샌드박스 결제를 받아 보지 않았다.
- 대시보드의 실제 메뉴 이름. RevenueCat 문서와 Paddle 문서가 같은 화면을 다르게 부르는 곳이 있다(예: Paddle의 "Checkout configuration"과 RevenueCat 문서의 "Checkout settings").

**공식 문서에서 확인하지 못한 것**

- RevenueCat 웹훅의 Authorization 값이 넣은 그대로 오는지, 앞에 `Bearer `가 붙는지. 서버는 둘 다 받는다.
- 웹훅이 무료 요금제에서 되는지("Pro plan"이라는 문장만 있다).
- Paddle 구독에 어떤 웹훅 이벤트가 오는지(문서의 스토어별 표에 Paddle 열이 없다), Paddle 구독을 환불·해지했을 때 권한이 언제 끝나는지. 서버는 이벤트 종류를 가리지 않고 다시 읽으므로 종류에 기대지 않는다.
- 환불한 뒤와 유예 기간 동안 REST API v1의 권한 `expires_date`가 어떻게 보이는지. 문서는 유예 기간의 구독이 "active"로 본다고만 하고, Paddle의 유예 기간 끝은 현재 결제 주기의 끝으로 보고한다고 한다. 서버는 `expires_date`만 따른다 — 스토어의 유예 기간 동안 무료로 바뀌었다가 결제가 되면 다시 유료가 될 수 있다.
- REST API v1의 요청 제한과 지원 종료 계획. v2(`/v2/projects/{project_id}/customers/{customer_id}/subscriptions`)에는 `gives_access`·`status`가 있어 유예 기간이 분명하다 — 유예 기간을 유료로 치기로 하면 v2로 옮기는 것을 본다.
- (확인함, 2026-12-07 — 웹 PR) Paddle.js에서 custom data를 넘기는 문법: `Paddle.Checkout.open({ items, customData: { rebomi_user_id: "…" } })`. Paddle 문서는 `customData`가 키를 하나 이상 가진 JSON 객체여야 하고, 거래에 붙으며 반복 결제면 구독에도 복사된다고 한다. **RevenueCat이 이 값을 실제로 읽어 계정에 잇는지는 결제해 보지 못했다.**
- 결제가 끝난 뒤 RevenueCat이 Paddle의 구매를 알기까지 걸리는 시간. 웹은 14초쯤 다시 묻고 그 뒤에는 "반영 중"으로 둔다(§6-3).
- `checkout.completed` 뒤에 Paddle의 결제 화면이 스스로 닫히는지. 문서는 마지막에 성공 화면이 있다고만 한다 — 웹은 닫지 않고 둔다. 사용자가 닫을 때 오는 `checkout.closed`는 결제를 마친 뒤면 무시한다.
- 결제에 실패했을 때 오는 이벤트의 순서(`checkout.payment.failed`, `checkout.error`, `checkout.payment.error`). 웹은 `checkout.payment.failed`만 "결제하지 못했다"로 본다.
- Paddle이 고객에게 보내는 메일의 링크가 기본 결제 링크(`_ptxn`)를 쓰는지, 고객 포털만 쓰는지(§1 "웹이 Paddle을 쓰는 자리").
- 결제 화면의 한국어(`locale: "ko"`)와 다크 테마가 실제로 어떻게 보이는지. 문서에는 둘 다 지원한다고 있다.
- Paddle API 키를 만료 없이 만들 수 있는지(§1-8).
- 한국의 개인 판매자가 Paddle 계정 확인에서 추가로 내야 하는 것, Paddle의 원화 정산.
- RevenueCat 공개 SDK 키의 모양, 비밀 키를 만들 때의 정확한 선택지.
- App Store Connect에서 In-App Purchase Key를 만드는 데 필요한 역할, Google Play에서 내부 테스트 트랙으로도 되는지(문서는 비공개 테스트만 말한다), Play의 결제 프로필 설정.
- 스토어 심사의 결제가 샌드박스로 잡히는지와 그때 `BILLING_ALLOW_SANDBOX`를 어떻게 둘지(§6).

## 참고한 문서 (2026-12-07)

- RevenueCat: [Webhooks](https://www.revenuecat.com/docs/integrations/webhooks), [이벤트 종류와 필드](https://www.revenuecat.com/docs/integrations/webhooks/event-types-and-fields), [이벤트 흐름](https://www.revenuecat.com/docs/integrations/webhooks/event-flows), [예시 이벤트](https://www.revenuecat.com/docs/integrations/webhooks/sample-events), [REST API v1](https://www.revenuecat.com/docs/api-v1), [REST API v2](https://www.revenuecat.com/docs/api-v2), [Paddle](https://www.revenuecat.com/docs/web/integrations/paddle), [Paddle 서버 알림](https://www.revenuecat.com/docs/platform-resources/server-notifications/paddle-server-notifications), [환불](https://www.revenuecat.com/docs/subscription-guidance/refunds), [유예 기간](https://www.revenuecat.com/docs/subscription-guidance/how-grace-periods-work), [사용자 식별](https://www.revenuecat.com/docs/customers/identifying-customers), [구매 이전](https://www.revenuecat.com/docs/projects/restore-behavior), [API 키](https://www.revenuecat.com/docs/projects/authentication), [Expo 설치](https://www.revenuecat.com/docs/getting-started/installation/expo)
- Paddle: [Sandbox](https://developer.paddle.com/build/tools/sandbox), [Go-live checklist](https://developer.paddle.com/build/go-live-checklist), [상품과 가격](https://developer.paddle.com/build/products/create-products-prices), [Client-side tokens](https://developer.paddle.com/paddlejs/client-side-tokens), [Authentication](https://developer.paddle.com/api-reference/about/authentication), [Default payment link](https://developer.paddle.com/build/transactions/default-payment-link), [Customer portal](https://developer.paddle.com/concepts/sell/customer-portal), [Include and initialize Paddle.js](https://developer.paddle.com/paddlejs/include-paddlejs), [Paddle.Initialize()](https://developer.paddle.com/paddlejs/methods/paddle-initialize), [Paddle.Environment.set()](https://developer.paddle.com/paddlejs/methods/paddle-environment-set), [Paddle.Checkout.open()](https://developer.paddle.com/paddlejs/methods/paddle-checkout-open), [Paddle.js events](https://developer.paddle.com/paddlejs/events/overview), [checkout.completed](https://developer.paddle.com/paddlejs/general/checkout-completed), [Build an overlay checkout](https://developer.paddle.com/build/checkout/build-overlay-checkout)
- Apple: [Small Business Program](https://developer.apple.com/app-store/small-business-program/)
