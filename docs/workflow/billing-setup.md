# 결제 설정 (Issue #99)

**Paddle sandbox와 RevenueCat은 설정했고 웹 결제·해지를 확인했다(2026-12-23, [§6.1](#61-실제로-확인한-것-2026-12-23-paddle-sandbox--운영-서버)). 스토어와 Paddle live는 아직이다.** 이 문서는 유료 구독을 열기 위해 계정에서 사용자가 직접 해야 하는 순서다. 에이전트는 Paddle·RevenueCat·App Store Connect·Google Play Console 계정에 들어가지 않고 비밀값을 다루지 않는다 — 아래의 계정 작업은 전부 **사용자**가 한다.

결정(2026-12-07): 웹은 Paddle, 앱은 App Store·Google Play 결제, 권한은 RevenueCat 한곳에 모은다. 서버는 RevenueCat만 본다. 구조는 [architecture §7 "구독 상태"](../architecture.md#7-비용-통제와-사용량-집행)에 있다.

모바일 앱의 빌드와 샌드박스 확인은 [§9](#9-모바일-앱--개발-빌드와-샌드박스-확인)에 있다.

외부 서비스의 화면 이름과 동작은 **2026-12-07에 각 공식 문서에서 확인한 것**이다. 문서에서 확인하지 못한 것과 실제 계정에서 해 보지 못한 것은 [§8](#8-확인하지-못한-것)에 모았다. 대시보드의 메뉴 이름은 문서가 부르는 그대로 적었다 — 실제 화면과 다르면 화면을 따른다.

## 0. 먼저 정할 것

| 정할 것 | 왜 먼저인가 |
| --- | --- |
| 가격 — 월 $5.99로 정했다 (2026-12-07, [billing §7](../features/billing.md)) | Paddle·App Store·Google Play에 같은 상품을 각각 이 가격으로 등록한다. 달러가 아닌 통화의 가격은 등록할 때 정한다 |
| 환불·결제 실패·계정 삭제 때의 정책 — 정했다 (2026-12-23, [billing BILL-9~11](../features/billing.md)): 웹 결제는 14일 안에 전액 환불, 환불되면 바로 읽기 전용, 결제 실패는 RevenueCat이 권한을 끝낸 시각을 따른다, 계정 삭제는 막지 않고 안내한다 | Paddle의 환불 정책 페이지와 약관에 같은 내용을 적는다 |
| 약관·개인정보처리방침의 결제·환불 조건, 공개된 가격·환불 정책 페이지 ([billing BILL-12](../features/billing.md) — 아직 만들지 않았다) | Paddle의 운영 계정 심사가 공개된 약관·개인정보처리방침·환불 정책 페이지를 요구한다(§1) |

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
4. **기본 결제 링크.** **Paddle > Checkout > Checkout settings**의 **Default payment link**에 우리 웹의 주소를 넣는다(`localhost`는 안 된다). 이것이 없으면 거래를 만들 수 없다. live에서는 승인된 도메인과 호스트가 같아야 한다.
5. **(live만) 정산 계좌.** **Paddle > Business account > Payouts > Payout settings**.
6. **상품과 가격.** **Paddle > Catalog > Products**에서 **New product**(이름, 세금 분류, 설명) → 저장. 상품을 열어 Prices에서 **New price** — 종류는 반복 결제(recurring), 주기는 한 달. 만들어진 price ID(`pri_…`)를 적어 둔다 → `PADDLE_PRICE_ID`.
   - RevenueCat은 **상품 하나만 든 구매**만 지원한다. 한 구독에 반복 가격을 둘 이상 넣지 않는다(설치비 같은 일회성 항목도 안 된다).
7. **client-side token.** **Paddle > My account > Settings > Authentication**의 **Client-side tokens** 탭에서 **New client-side token**. 공개해도 되는 값이다(sandbox는 `test_`, live는 `live_`로 시작). → `PADDLE_CLIENT_TOKEN`
8. **RevenueCat에 줄 API 키.** 같은 화면의 **API keys** 탭에서 **New API key**. 한 번만 보이므로 RevenueCat에 넣을 때까지(§2.2) 창을 닫지 않는다. **이 키는 우리 서버에 넣지 않는다** — RevenueCat만 쓴다.
   - 권한(RevenueCat 문서의 최소 목록): 읽기 — Addresses, Adjustments, Businesses, Customers, Discounts, Notifications, Payment methods, Prices, Products, Subscriptions. 읽기·쓰기 — Client-side tokens, Notification settings, Transactions. 쓰기 — Customer portal sessions(없으면 RevenueCat이 구독 관리 주소를 만들지 못한다).
   - 만료: RevenueCat 문서는 **만료되지 않게** 하라고 한다. sandbox의 키 만들기 화면에는 **Never expires**가 있다(2026-12-23 확인) — 그것을 고른다. **Rotatable**은 켜지 않는다(키가 바뀔 때마다 RevenueCat에 다시 넣어야 한다). 만료를 정했으면 그 날짜 전에 새 키로 바꿔야 한다. 키가 죽으면 RevenueCat이 Paddle 구매를 받지 못한다.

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

아래 1~4의 화면 이름은 2026-12-23에 sandbox로 설정하며 본 것이다(RevenueCat 문서의 이름과 다르다).

1. 프로젝트 왼쪽 메뉴의 **Web**(모바일 스토어용인 **Apps**가 아니다)에서 **Paddle**을 골라 **New Paddle configuration**을 연다. **Customer-facing name**(결제 흐름과 메일에 보이는 이름)은 필수다 — 비어 있으면 연결 버튼이 눌리지 않는다. **Paddle API Key**에 §1-8의 키를 붙여 넣는다. sandbox 키면 "Sandbox key in use"가 보이고 설정에 Sandbox 표시가 붙는다 — 환경을 따로 고르지 않는다.
2. **Purchase tracking method**는 **Automatic**.
3. **App user ID matching**은 **Use a custom field**를 고르고 **Metadata field key**에 `rebomi_user_id`를 넣는다. **기본값은 "Use autogenerated user IDs"이고 "RECOMMENDED"가 붙어 있다 — 그대로 두면 구매가 익명 ID에 붙어 우리 계정이 유료가 되지 않는다.**
4. **Connect to Paddle**. "Connected"가 보이면 된 것이다. 알림 설정은 RevenueCat이 Paddle에 스스로 만든다 — 같은 화면의 **Webhooks**는 첫 알림을 받기 전까지 "Pending"이다.
   - 웹은 Paddle 결제 화면을 열 때 custom data에 이 키로 계정 ID를 넣는다. 값이 RevenueCat의 app user id와 **정확히 같아야** 한다. 이 값이 없는 구매는 익명 ID에 붙어 **우리 계정이 유료가 되지 않는다.**
5. **Project settings > General**의 "Transferring purchases seen on multiple App User IDs"는 기본값 **Transfer to new App User ID**로 둔다. RevenueCat 문서: 4번을 켠 프로젝트에서 "Keep with original App User ID"나 "Transfer if there are no active subscriptions"를 쓰면 구매가 다른 ID로 옮겨지지 않는다.
6. **Product catalog > Products**에서 Paddle을 찾아 **Import** — Paddle의 price 하나가 RevenueCat의 상품 하나가 된다.

RevenueCat은 Paddle의 웹훅 시뮬레이터가 보낸 이벤트를 무시한다 — sandbox에서 실제로 결제해 확인한다. 결제에 쓰는 이메일이 `.test`·`.invalid`·`.localhost` 도메인이면 기록되지 않는다. Paddle sandbox의 구독 주기는 줄어들지 않는다(한 달은 한 달이다).

### 2.3 권한과 상품

1. **Product catalog > Entitlements**에서 **New entitlement > Create from scratch**, 식별자 `paid`. 새 프로젝트에는 RevenueCat이 만들어 둔 예시 권한(프로젝트 이름 + `_pro`)과 Test Store 상품이 있다 — 쓰지 않는다. 서버는 `paid`만 본다.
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
3. **RevenueCat에 앱 더하기.** RevenueCat의 **Apps**에서 App Store 앱을 더한다 — App name, Bundle ID(`com.projectn.rebomi` — iOS만 이 이름이다. Android 패키지는 `app.rebomi`), Shared Secret, In-App Purchase Key가 필요하다.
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

### 6.1 실제로 확인한 것 (2026-12-23, Paddle sandbox · 운영 서버)

운영 서버에 sandbox의 `PADDLE_*` 셋과 `BILLING_ALLOW_SANDBOX=true`를 넣고 했다(스테이징 서버가 없다). live로 바꿀 때 되돌린다.

| 확인 | 결과 |
| --- | --- |
| `GET /billing/config` | `enabled: true`, 넣은 공개 값, 권한 `paid`. 인증 없는 웹훅 요청은 401 |
| 웹에서 결제 | Paddle의 테스트 카드로 결제 → `subscriptions`에 `store: paddle`, 만든 price ID, 한 달 뒤의 `expires_at`, `will_renew: true`, 관리 주소. `events`에 `subscription_started` 한 행 |
| 반영까지 걸린 시간 | 결제 시각에서 **3초** 뒤에 구독 행이 생겼다 — 화면이 기다리는 14초 안이다 |
| custom data | RevenueCat이 `rebomi_user_id`를 읽어 우리 계정 ID의 고객에게 구매를 붙였다 |
| 해지 | 고객 포털에서 해지 → 웹훅으로 `will_renew: false`, `expires_at`은 그대로 |
| 웹훅 | 위의 해지가 웹훅으로 들어왔다(화면은 결제 직후에만 동기화를 부르고, 워커의 주기 확인 시각도 아니었다). 넣은 Authorization 값으로 인증됐다 |
| 결제 화면 | `locale: "ko"`로 한국어가 보인다. 결제가 끝나도 **스스로 닫히지 않는다** — 사용자가 닫는다 |
| Paddle의 메일 | 결제 화면에 넣은 이메일로 간다. 웹은 계정의 이메일을 Paddle에 넘기지 않는다(2026-12-23 결정: 그대로 둔다) |

확인하지 않은 것: 기간이 끝난 뒤 읽기 전용으로 바뀌는 것(sandbox의 한 달은 한 달이다), 결제 실패, 환불, 다크 테마, 해지 뒤 화면의 안내 문구(DB로만 봤다), 앱 스토어 결제 전부, live 계정.

## 7. 되돌리기

- `REVENUECAT_SECRET_API_KEY`를 비우고 다시 배포하면 결제가 꺼진다: 설정이 `enabled: false`가 되고 화면은 결제를 열지 않는다. 이미 유료인 계정은 유료로 남는다 — 끝난 구독을 거두는 주기 확인도 멈춘다.
- 스토어·Paddle의 구독은 우리 서버를 꺼도 계속 결제된다. 결제를 닫으려면 상품을 판매 중지하고 구독자에게 알린다.

## 8. 확인하지 못한 것

계정이 없어 실제로 해 보지 못했다. 설정하면서 확인하고 이 문서를 고친다.

**실제로 해 보지 못한 것**

- 스토어(§3, §4)와 Paddle live의 계정 작업, 스토어의 샌드박스 결제. Paddle sandbox와 RevenueCat의 설정, 웹 결제와 해지는 2026-12-23에 했다(§6.1).
- 대시보드의 실제 메뉴 이름. RevenueCat 문서와 Paddle 문서가 같은 화면을 다르게 부르는 곳이 있다(예: Paddle의 "Checkout configuration"과 RevenueCat 문서의 "Checkout settings").

**공식 문서에서 확인하지 못한 것**

- RevenueCat 웹훅의 Authorization 값이 넣은 그대로 오는지, 앞에 `Bearer `가 붙는지. 서버는 둘 다 받는다 — 실제 웹훅이 인증을 통과했지만(2026-12-23) 어느 모양이었는지는 보지 않았다.
- 웹훅이 어느 요금제부터 되는지("Pro plan"이라는 문장만 있다). 새로 만든 프로젝트에서 요금제를 바꾸지 않고 웹훅이 왔다(2026-12-23) — 그 프로젝트의 요금제가 무엇인지는 확인하지 않았다.
- Paddle 구독에 어떤 웹훅 이벤트가 오는지(문서의 스토어별 표에 Paddle 열이 없다), Paddle 구독을 환불·해지했을 때 권한이 언제 끝나는지. 서버는 이벤트 종류를 가리지 않고 다시 읽으므로 종류에 기대지 않는다.
- 환불한 뒤와 유예 기간 동안 REST API v1의 권한 `expires_date`가 어떻게 보이는지. 문서는 유예 기간의 구독이 "active"로 본다고만 하고, Paddle의 유예 기간 끝은 현재 결제 주기의 끝으로 보고한다고 한다. 서버는 `expires_date`만 따른다 — 스토어의 유예 기간 동안 무료로 바뀌었다가 결제가 되면 다시 유료가 될 수 있다.
- REST API v1의 요청 제한과 지원 종료 계획. v2(`/v2/projects/{project_id}/customers/{customer_id}/subscriptions`)에는 `gives_access`·`status`가 있어 유예 기간이 분명하다 — 유예 기간을 유료로 치기로 하면 v2로 옮기는 것을 본다.
- (확인함, 2026-12-07 — 웹 PR) Paddle.js에서 custom data를 넘기는 문법: `Paddle.Checkout.open({ items, customData: { rebomi_user_id: "…" } })`. Paddle 문서는 `customData`가 키를 하나 이상 가진 JSON 객체여야 하고, 거래에 붙으며 반복 결제면 구독에도 복사된다고 한다. RevenueCat이 이 값을 읽어 계정에 잇는 것은 sandbox 결제로 확인했다(2026-12-23, §6.1).
- (확인함, 2026-12-23) 결제가 끝난 뒤 RevenueCat이 Paddle의 구매를 알기까지 걸리는 시간: sandbox에서 한 번, 3초(§6.1). 웹은 14초쯤 다시 묻고 그 뒤에는 "반영 중"으로 둔다(§6-3).
- (확인함, 2026-12-23) `checkout.completed` 뒤에 Paddle의 결제 화면은 스스로 닫히지 않는다 — 웹도 닫지 않고 둔다. 사용자가 닫을 때 오는 `checkout.closed`는 결제를 마친 뒤면 무시한다.
- 결제에 실패했을 때 오는 이벤트의 순서(`checkout.payment.failed`, `checkout.error`, `checkout.payment.error`). 웹은 `checkout.payment.failed`만 "결제하지 못했다"로 본다.
- Paddle이 고객에게 보내는 메일의 링크가 기본 결제 링크(`_ptxn`)를 쓰는지, 고객 포털만 쓰는지(§1 "웹이 Paddle을 쓰는 자리").
- 결제 화면의 다크 테마가 실제로 어떻게 보이는지. 한국어(`locale: "ko"`)는 보이는 것을 확인했다(2026-12-23).
- (확인함, 2026-12-23) Paddle API 키는 만료 없이 만들 수 있다 — sandbox에서 본 것이다(§1-8). live는 보지 않았다.
- 한국의 개인 판매자가 Paddle 계정 확인에서 추가로 내야 하는 것, Paddle의 원화 정산.
- RevenueCat 공개 SDK 키의 모양, 비밀 키를 만들 때의 정확한 선택지.
- App Store Connect에서 In-App Purchase Key를 만드는 데 필요한 역할, Google Play에서 내부 테스트 트랙으로도 되는지(문서는 비공개 테스트만 말한다), Play의 결제 프로필 설정.
- 스토어 심사의 결제가 샌드박스로 잡히는지와 그때 `BILLING_ALLOW_SANDBOX`를 어떻게 둘지(§6).

**모바일 앱 (§9) — 실제로 해 보지 못한 것**

- 네이티브 빌드. `react-native-purchases`를 넣은 뒤 `expo prebuild`와 Android·iOS 빌드를 돌려 보지 않았다(자바스크립트 번들만 만들어 봤다). iOS는 빌드해 본 적이 없다.
- 기기에서의 구매·복원·구독 관리 화면 열기, SDK가 실제로 돌려주는 값(가격 문자열의 모양, 오류 코드, 취소 표시).
- **Android 메인 액티비티의 `launchMode`.** RevenueCat의 React Native 문서: 새 프로젝트의 `singleTask`는 "구매를 취소시킬 수 있다" — 결제 수단에 따라 Google Play가 다른 앱에서 확인을 요구하고, 그동안 앱이 뒤로 가면 `launchMode`가 `standard`나 `singleTop`이 아닐 때 구매가 취소된다. 이 앱은 Expo 기본값 `singleTask`다. Expo의 딥링크 scheme 설정이 `singleTask` 액티비티에 붙고, 로그인 딥링크(`rebomi://login`)와 공유 수신이 같은 액티비티로 들어와 **바꾸지 않았다.** RevenueCat의 Expo 문서에는 이 내용이 없다. 은행 앱 확인이 필요한 결제 수단으로 기기에서 해 보고 정한다.

**모바일 앱 (§9) — 공식 문서에서 확인하지 못한 것**

- Apple Developer Program License Agreement Schedule 2의 구독 표시 조항 원문(문서가 길어 그 절까지 읽지 못했다). Apple의 "Auto-renewable subscriptions" 페이지와 심사 지침 3.1.2(c)로 대신 확인했다.
- 익명이 아닌 사용자에서 `logOut`을 부른 뒤의 SDK 동작의 세부, 이미 익명일 때 `logOut`이 던지는지(SDK에 `LOG_OUT_ANONYMOUS_USER_ERROR` 코드가 있어 던지는 것으로 보고 무시하게 했다).
- **로그아웃할 때 SDK의 `logOut`을 부르는 것이 맞는지.** RevenueCat의 사용자 식별 문서는 자체 ID만 쓰는 앱이면 `logOut`을 부르지 말고 다음 사용자가 로그인할 때 `logIn`만 부르라고 권한다. 앱은 Issue의 결정대로 로그아웃·계정 삭제 때 `logOut`한다 — 그 뒤 기기의 SDK는 이름 없는 사용자(`$RCAnonymousID:…`)가 되고, 문서에 따르면 그 상태에서 다음 계정이 `logIn`하면 두 사용자의 정보가 합쳐질 수 있다. 같은 기기·같은 스토어 계정에서 Rebomi 계정을 바꿔 가며 쓸 때 앞 계정의 구독이 뒤 계정으로 옮겨 가는지는 §2.2-5의 설정과 함께 샌드박스에서 확인한다(§9.4-7).
- 구매 취소를 알리는 방식. 문서의 예시는 `e.userCancelled`이고 SDK의 타입은 그것을 쓰지 말고 오류 코드 `PURCHASE_CANCELLED_ERROR`를 보라고 한다 — 앱은 둘 다 본다.
- RevenueCat이 주는 `managementURL`의 스토어별 값(문서는 "기기와 결제한 스토어에 맞는 주소"라고만 한다). 앱은 https 주소일 때만 열고, 없으면 Apple·Google 문서의 구독 관리 주소를 연다.
- Paddle의 고객 포털 주소를 iOS 앱 안에서 여는 것이 심사 지침에 맞는지. 앱은 열지 않고 글로만 안내한다.
- 스토어 상품을 읽지 못할 때 SDK가 던지는지 빈 offering을 주는지(앱은 둘 다 "가격을 불러오지 못했어요"로 다룬다).
- Expo SDK 58의 iOS 빌드에서 SDK 11이 문제없이 설치되는지 — 문서는 SDK 11이 CocoaPods를 지원한다고만 한다. CocoaPods trunk는 2026-12-02부터 읽기 전용이고 이미 올라간 버전은 그대로 받을 수 있다고 한다(SDK 11의 새 버전이 CocoaPods로 계속 나오는지는 확인하지 못했다).
- RevenueCat 문서가 Expo 설치의 조건으로 적은 "Expo SDK 58 이상"이 SDK 11에도 해당하는지(문서는 버전을 가르지 않는다. 이 저장소는 58이라 어느 쪽이든 맞는다).

## 9. 모바일 앱 — 개발 빌드와 샌드박스 확인

**이 절의 어느 것도 실제로 해 보지 못했다.** 앱의 코드는 가짜 SDK로만 테스트했다(§8). 아래는 2026-12-07에 RevenueCat·Apple·Google의 공식 문서에서 확인한 순서이고, 기기에서 하는 일은 전부 **사용자**가 한다.

### 9.1 앱이 쓰는 것

- SDK는 `react-native-purchases` **11.x**다(최신은 12). RevenueCat의 Expo 문서: 최신 SDK는 iOS 의존성을 Swift Package Manager(SPM)로 넣고 Expo의 SPM 지원은 실험적이며, "iOS 빌드가 아직 CocoaPods로 RevenueCat을 설치하면 SDK 11을 쓴다". 같은 문서의 SPM 이전 안내는 `expo-router` 같은 흔한 Expo 라이브러리가 아직 SPM을 지원하지 않고, 올리기 전에 프로젝트의 모든 네이티브 의존성이 SPM을 지원해야 한다고 한다 — 이 앱은 `expo-router`를 쓴다. SDK 11은 CocoaPods를 지원하고 React Native 0.80 이상을 요구한다(이 저장소는 Expo SDK 58·React Native 0.88). `expo-router`가 SPM을 지원하면 12로 올린다. 화면은 직접 그리므로 `react-native-purchases-ui`(Paywall)는 넣지 않았다.
- **앱에 넣을 키가 없다.** 공개 SDK 키와 권한 식별자는 앱이 `GET /billing/config`에서 받는다 — api의 `REVENUECAT_IOS_SDK_KEY`·`REVENUECAT_ANDROID_SDK_KEY`(§5)만 채우면 된다. `EXPO_PUBLIC_*` 환경변수를 더하지 않았다.
- 플랫폼의 키가 비어 있으면 그 플랫폼의 앱은 구독 버튼 대신 "앱 내 결제를 준비하고 있어요"를 보인다. Android만 먼저 열려면 `REVENUECAT_ANDROID_SDK_KEY`만 넣는다.
- 설정 플러그인(`app.json`의 `plugins`)은 더할 것이 없다. RevenueCat의 Expo 문서가 말하는 플러그인은 Expo SDK 56 이하에서 Xcode 27로 iOS를 빌드할 때의 것 하나뿐이다.

### 9.2 개발 빌드를 다시 만든다

`react-native-purchases`는 네이티브 코드가 있다. **이 패키지를 넣기 전에 만든 개발 빌드에는 결제 모듈이 없다** — 그 빌드에서는 앱이 죽지 않고 "준비 중"을 보인다. Expo Go에서도 같다(RevenueCat 문서: Expo Go에서는 SDK가 흉내 모드로 돌고 실제 구매는 되지 않는다. 앱은 그 흉내 모드를 쓰지 않는다).

1. `pnpm install` 뒤에 네이티브 프로젝트를 다시 만들고 빌드한다: `apps/mobile`에서 `pnpm prebuild` → `pnpm android`(또는 `pnpm ios` — macOS). RevenueCat 문서는 EAS 빌드(`eas build --platform android --profile development`)를 예로 든다 — 이 저장소에는 EAS 설정(`eas.json`)이 아직 없다.
2. 문서: "SDK를 설치한 뒤에는 전체 빌드를 해야 한다. 빌드 없이 다시 불러오기만 하면 오류가 난다."

### 9.3 RevenueCat의 offering

앱은 **지금 내놓은 offering(`current`)의 월 구독 패키지 하나**만 읽는다.

1. §2.3-3에서 만든 offering에 패키지를 더할 때 Identifier를 기간에 맞는 것(Monthly)으로 고른다 — 앱은 SDK의 `offerings.current.monthly`를 읽는다. 다른 Identifier로 만들면 앱이 상품을 찾지 못해 "스토어에서 가격을 불러오지 못했어요"가 뜬다.
2. 그 패키지에 App Store 상품(§3)과 Google Play 상품(§4)을 붙인다.
3. 그 offering을 프로젝트의 **Default Offering**으로 둔다 — SDK의 `current`는 Default Offering이다(Targeting·Experiments를 쓰지 않을 때).
4. 스토어 상품의 기간은 **한 달**이어야 한다. 앱은 기간이 한 달(`P1M`)이 아닌 상품을 팔지 않는다(화면이 "월"이라고 적는다).
5. 스토어 상품에 첫 구매 할인이나 무료 체험(introductory offer)을 걸지 않는다 — 화면이 그것을 알리지 않는다. Apple과 Google 모두 그런 혜택의 기간과 그 뒤의 가격을 결제 전에 밝히라고 한다.
6. "Transferring purchases seen on multiple App User IDs"(§2.2-5)가 구매 복원의 동작을 정한다: 기본값 **Transfer to new App User ID**면, 다른 Rebomi 계정으로 결제한 스토어 계정에서 "구매 복원"을 누를 때 구독이 지금 계정으로 옮겨 온다.

### 9.4 샌드박스로 확인하는 순서

서버는 `BILLING_ALLOW_SANDBOX=true`여야 샌드박스 결제를 유료로 본다(§6). 운영 서버가 아니라 개발·스테이징 서버를 가리키는 빌드로 한다.

**Android (Google Play)**

1. Play Console의 **Monetization settings → License testing**에 테스트 기기의 Google 계정을 넣는다. 기기에는 그 계정 하나만 로그인해 둔다.
2. 비공개 테스트(closed testing) 트랙에 **서명한 빌드**를 올리고, 테스터 목록에 그 계정을 넣고, 기기에서 Opt-in 주소를 열어 테스터가 된다(§4-1). 하지 않으면 상품이 불러와지지 않는다.
3. 패키지 이름이 `app.rebomi`인 빌드로 확인한다. Google은 실제 기기를 권하고, 에뮬레이터를 쓰려면 Google Play 서비스가 있어야 한다. 기기에 화면 잠금(PIN)이 없으면 구독 결제가 "Something went wrong"으로 실패할 수 있다.
4. 테스트 구독은 빨리 갱신된다: 한 달짜리는 5분마다, 최대 6번.

**iOS (App Store)** — macOS가 있어야 빌드할 수 있다.

1. App Store Connect의 **Users and Access > Sandbox Testers**에서 샌드박스 계정을 만든다.
2. 기기의 설정에서 그 계정으로 로그인한다: iOS 18 이상은 **Settings > Developer > Sandbox Apple Account**, 그 전은 **Settings > App Store > Sandbox Account**.
3. 샌드박스의 한 달 구독은 5분마다 갱신된다(하루 최대 12번). TestFlight 빌드의 구매도 샌드박스이고 RevenueCat은 TestFlight 설치를 샌드박스로 본다.
4. 다시 처음부터 해 보려면 App Store Connect에서 그 테스터의 구매 기록을 지운다.

**앱에서 볼 것** (두 플랫폼 공통)

1. 마이페이지 → "플랜 보기": 지금 요금제와 한도, 그리고 구독 카드에 **스토어의 현지 가격**이 "월 ₩…"로 보인다. 가격 대신 "준비 중"이면 서버의 설정(`GET /billing/config`의 `enabled`, 그 플랫폼의 키)이나 빌드(§9.2)를, "가격을 불러오지 못했어요"면 offering(§9.3)과 스토어의 테스터 설정을 본다.
2. "구독하기" → 스토어의 결제 창 → 결제. 화면이 "결제를 확인하고 있어요"를 거쳐 요금제 "유료"와 다음 갱신일, 결제한 곳을 보인다. 마이페이지로 돌아가면 구독 카드도 유료다. RevenueCat 대시보드에서 **View Sandbox Data**를 켜고 그 구매가 우리 계정 ID(UUID)의 고객에게 붙었는지 본다 — `$RCAnonymousID:`로 시작하는 고객에게 붙었으면 로그인 연결이 잘못된 것이다.
3. 결제 창을 닫는다 → 화면이 그대로이고 알림이 없다.
4. 서버를 끄거나 `BILLING_ALLOW_SANDBOX=false`인 서버로 결제한다 → "결제는 됐어요. 요금제에 반영하는 중이에요"와 "다시 확인"이 보이고, 서버를 고친 뒤 "다시 확인"을 누르면 유료가 된다.
5. 앱을 지웠다 다시 깔고 같은 계정으로 로그인한다 → 서버가 유료를 기억하므로 복원 없이 유료다. 다른 Rebomi 계정으로 로그인해 "구매 복원"을 누른다 → §9.3-6의 설정대로 구독이 옮겨 오는지 본다.
6. 유료 화면의 "구독 관리" → 스토어의 구독 관리 화면이 열린다. 거기서 해지하면 웹훅 뒤에(§2.4) 화면이 "…에 끝남"과 해지 안내를 보인다.
7. 로그아웃하고 다른 계정으로 로그인한 뒤 요금제 화면을 연다 → 앞 계정의 구독이 보이지 않는다(RevenueCat 대시보드에서 두 계정이 따로다).
8. Paddle sandbox로 웹에서 결제한 계정으로 앱에 로그인한다 → 요금제가 유료이고, "구독 관리" 버튼 대신 웹에서 관리한다는 안내가 보인다.

### 9.5 스토어 심사 전에 볼 것

앱의 구독 화면은 아래를 넣어 두었다. 심사 전에 화면에서 다시 확인한다.

| 요구 | 출처 | 앱에서 |
| --- | --- | --- |
| 구독의 이름과 기간, 기간 동안 받는 것 | Apple "Auto-renewable subscriptions"의 "Clearly describing subscriptions", 심사 지침 3.1.2(c) | 요금제 화면의 설명과 비교표, "월 ₩…" |
| 갱신 가격을 또렷하게, 현지 통화로 | 같은 문서 | 스토어가 준 현지 가격 문자열이 카드에서 가장 큰 글자다 |
| 구매 복원 | 같은 문서, 심사 지침 3.1.1 | "구매 복원" |
| 이용약관·개인정보 처리방침 링크(앱과 스토어 등록 정보 모두) | 같은 문서 | 구독 카드의 두 링크. **스토어 등록 정보에도 따로 넣는다** |
| 구독 비용, 결제 주기, 자동 갱신을 추가 동작 없이 보이게 | Google Play "Subscriptions" 정책 | "월 ₩…", "매달 자동으로 결제돼요" |
| 구독을 관리·해지하는 방법을 앱에서 알리고 해지할 온라인 수단에 닿게 | Google Play "Subscriptions" 정책, Android "Use deep links to allow users to manage a subscription" | 결제 전의 "해지는 …의 구독 관리에서", 유료일 때의 "구독 관리" 버튼 |
| 앱 안에서 스토어 밖의 결제로 보내지 않는다 | 심사 지침 3.1.1(a)·3.1.3, Google Play "Payments" 정책 4항 | 웹 결제로 가는 문구·링크가 없다. 웹에서 결제한 구독은 "웹에서 관리"라고 글로만 알린다 |

- **App Store 심사 지침 3.1.3(b)**: 웹에서 산 구독을 앱에서 쓰게 하려면 같은 것을 앱 내 결제로도 살 수 있어야 한다 — 그래서 iOS 앱을 내려면 App Store 상품과 iOS SDK 키가 있어야 한다("준비 중"인 채로 내면 걸릴 수 있다).
- 약관·개인정보처리방침에 결제·자동 갱신·해지 조건이 있어야 한다(§0). 지금 문서는 초안이다([architecture §8](../architecture.md#8-개인정보)).

출처: [RevenueCat — Expo 설치](https://www.revenuecat.com/docs/getting-started/installation/expo), [CocoaPods에서 SPM으로](https://www.revenuecat.com/docs/sdk-guides/react-native-cocoapods-to-spm-migration), [React Native 설치](https://www.revenuecat.com/docs/getting-started/installation/reactnative), [사용자 식별](https://www.revenuecat.com/docs/customers/identifying-customers), [상품 보이기](https://www.revenuecat.com/docs/getting-started/displaying-products), [구매](https://www.revenuecat.com/docs/getting-started/making-purchases), [구매 복원](https://www.revenuecat.com/docs/getting-started/restoring-purchases), [오류](https://www.revenuecat.com/docs/test-and-launch/errors), [Offerings](https://www.revenuecat.com/docs/offerings/overview), [구독 관리](https://www.revenuecat.com/docs/subscription-guidance/managing-subscriptions), [샌드박스](https://www.revenuecat.com/docs/test-and-launch/sandbox), [Apple 샌드박스](https://www.revenuecat.com/docs/test-and-launch/sandbox/apple-app-store), [Google Play 샌드박스](https://www.revenuecat.com/docs/test-and-launch/sandbox/google-play-store) · [App Store 심사 지침](https://developer.apple.com/app-store/review/guidelines/), [Apple — Auto-renewable subscriptions](https://developer.apple.com/app-store/subscriptions/), [Apple — Handling Subscriptions Billing](https://developer.apple.com/documentation/storekit/handling-subscriptions-billing) · [Google Play — Subscriptions 정책](https://support.google.com/googleplay/android-developer/answer/9900533), [Google Play — Payments 정책](https://support.google.com/googleplay/android-developer/answer/9858738), [Android — Subscriptions](https://developer.android.com/google/play/billing/subscriptions)

## 참고한 문서 (2026-12-07)

- RevenueCat: [Webhooks](https://www.revenuecat.com/docs/integrations/webhooks), [이벤트 종류와 필드](https://www.revenuecat.com/docs/integrations/webhooks/event-types-and-fields), [이벤트 흐름](https://www.revenuecat.com/docs/integrations/webhooks/event-flows), [예시 이벤트](https://www.revenuecat.com/docs/integrations/webhooks/sample-events), [REST API v1](https://www.revenuecat.com/docs/api-v1), [REST API v2](https://www.revenuecat.com/docs/api-v2), [Paddle](https://www.revenuecat.com/docs/web/integrations/paddle), [Paddle 서버 알림](https://www.revenuecat.com/docs/platform-resources/server-notifications/paddle-server-notifications), [환불](https://www.revenuecat.com/docs/subscription-guidance/refunds), [유예 기간](https://www.revenuecat.com/docs/subscription-guidance/how-grace-periods-work), [사용자 식별](https://www.revenuecat.com/docs/customers/identifying-customers), [구매 이전](https://www.revenuecat.com/docs/projects/restore-behavior), [API 키](https://www.revenuecat.com/docs/projects/authentication), [Expo 설치](https://www.revenuecat.com/docs/getting-started/installation/expo)
- Paddle: [Sandbox](https://developer.paddle.com/build/tools/sandbox), [Go-live checklist](https://developer.paddle.com/build/go-live-checklist), [상품과 가격](https://developer.paddle.com/build/products/create-products-prices), [Client-side tokens](https://developer.paddle.com/paddlejs/client-side-tokens), [Authentication](https://developer.paddle.com/api-reference/about/authentication), [Default payment link](https://developer.paddle.com/build/transactions/default-payment-link), [Customer portal](https://developer.paddle.com/concepts/sell/customer-portal), [Include and initialize Paddle.js](https://developer.paddle.com/paddlejs/include-paddlejs), [Paddle.Initialize()](https://developer.paddle.com/paddlejs/methods/paddle-initialize), [Paddle.Environment.set()](https://developer.paddle.com/paddlejs/methods/paddle-environment-set), [Paddle.Checkout.open()](https://developer.paddle.com/paddlejs/methods/paddle-checkout-open), [Paddle.js events](https://developer.paddle.com/paddlejs/events/overview), [checkout.completed](https://developer.paddle.com/paddlejs/general/checkout-completed), [Build an overlay checkout](https://developer.paddle.com/build/checkout/build-overlay-checkout)
- Apple: [Small Business Program](https://developer.apple.com/app-store/small-business-program/)
