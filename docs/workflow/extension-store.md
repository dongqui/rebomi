# Chrome 웹 스토어 등록 (Issue #63)

확장의 운영 빌드를 만들고 스토어에 올리는 절차와, 등록 화면에 넣을 문구다. **개발자 계정 가입과 제출은 사용자가 한다.** 저장소에 준비된 것은 운영 빌드 명령, 아이콘(임시), 아래 문구다.

스토어의 양식과 심사 기준은 이 문서를 쓸 때(2026-12-10) 실제 대시보드에서 확인하지 못했다. 항목 이름이 다르면 뜻이 같은 칸에 넣는다. 확인하지 못한 것은 [§7](#7-확인하지-못한-것)에 모았다.

## 1. 준비된 것

| 무엇 | 어디 | 확인한 것 |
| --- | --- | --- |
| 운영 빌드 명령 | `pnpm --filter @rebomi/extension build:store` (`apps/extension/scripts/build-store.mjs`) | 운영 주소(`https://api.rebomi.app`, `https://rebomi.app`)로 빌드한다. 매니페스트의 `host_permissions` 가 운영 API 오리진 하나인지, 결과물에 `localhost` 가 없는지 확인하고 어긋나면 실패한다. zip 을 풀어 빌드 결과와 같은지 확인했다 |
| 결과물 | `apps/extension/dist-store/`(압축 풀린 확장), `apps/extension/rebomi-extension-<버전>.zip`(올릴 파일) | 둘 다 git 에 넣지 않는다 |
| 아이콘 | `apps/extension/public/icons/icon-{16,32,48,128}.png` | **임시다** — 먹색 바탕에 R. 브랜드 아이콘이 정해지면 같은 이름으로 바꾼다 |
| 버전 | `apps/extension/package.json` 의 `version` | 매니페스트가 이 값을 쓴다. 스토어는 올릴 때마다 더 큰 버전을 요구한다 |
| 개인정보처리방침 | `https://rebomi.app/privacy` | 확장으로 저장하면 페이지 본문을 함께 보낸다는 것이 적혀 있다(capture §5). 문구는 초안이고 법률 검토를 받지 않았다 |

| 스크린샷 | `apps/extension/store/screenshots/*.png` (1280×800, 5장) | `pnpm --filter @rebomi/extension store:shots` 로 다시 찍는다(Chrome 필요). 실제 팝업 컴포넌트를 가짜 응답으로 그린 것이고, 바탕의 글은 지어낸 예시다. 실제 Chrome 창을 찍은 것이 아니다 |

**준비되지 않은 것**

- **브랜드 아이콘.** 위의 임시 아이콘으로도 올릴 수는 있다. 스크린샷의 도구 모음 아이콘도 같은 임시 모양이다.

## 2. 순서 요약 — 사용자

1. [Chrome 웹 스토어 개발자 대시보드](https://chrome.google.com/webstore/devconsole)에 가입한다(등록비가 한 번 든다).
2. `pnpm --filter @rebomi/extension build:store` 로 zip 을 만든다.
3. 대시보드에서 새 항목을 만들고 zip 을 올린다. **아직 제출하지 않는다.** 올리면 확장 ID(32글자)가 정해진다.
4. Railway 의 `api` 서비스 변수 `CORS_ORIGINS` 에 `chrome-extension://<확장 ID>` 를 쉼표로 덧붙이고 배포한다([deploy.md](deploy.md) §4). 이것이 없으면 웹에 로그인돼 있어도 확장의 요청이 거부된다.
5. [§3](#3-운영-빌드-확인)대로 확인한다.
6. [§4](#4-등록-문구)와 [§5](#5-개인정보-관련-답)를 넣고 스크린샷을 올린 뒤 제출한다.

## 3. 운영 빌드 확인

스토어에 올린 항목의 ID 와 내 컴퓨터에서 불러온 확장의 ID 는 다르다. 둘 중 하나로 확인한다.

- **심사 전에 직접 불러와 확인:** `chrome://extensions` → 개발자 모드 → "압축해제된 확장 프로그램을 로드합니다" → `apps/extension/dist-store`. 거기 보이는 ID 를 `CORS_ORIGINS` 에 잠깐 덧붙인다. 확인이 끝나면 뺀다.
- **심사가 끝난 뒤 스토어에서 설치해 확인:** 4번에서 넣은 ID 그대로다.

확인할 것:

1. `https://rebomi.app` 에 로그인한 브라우저에서 아무 글이나 열고 확장 아이콘을 누른다 → "저장했어요"와 제목, 사이트 옆에 "본문까지 저장"이 보인다.
2. 웹의 홈 "최근 저장"에 그 글이 있고, 잠시 뒤 요약이 붙는다.
3. 웹에서 로그아웃하고 다시 누른다 → "로그인하면 저장할 수 있어요"와 "로그인"이 보이고, 누르면 `https://rebomi.app/login` 이 새 탭으로 열린다.
4. `chrome://extensions` 같은 페이지에서 누른다 → 저장할 수 없다고 알린다.
5. 저장한 뒤 "실행 취소"를 누른다 → "삭제했어요"가 보이고 웹의 휴지통에 그 글이 있다. "다시 저장"을 누르면 돌아온다.

## 4. 등록 문구

스토어의 기본 언어는 한국어로 두고 영어를 추가한다.

### 이름

`Rebomi`

### 짧은 설명 (132자 이내, 매니페스트의 `description` 과 같다)

- 한국어: `보던 페이지를 한 번에 저장합니다. Rebomi가 요약하고, 잊기 전에 다시 보여 줍니다.`
- English: `Save the page you're reading in one click. Rebomi summarizes it and brings it back before you forget.`

### 자세한 설명 — 한국어

```
Rebomi는 저장해 두고 잊어버린 글을 다시 보여 주는 서비스입니다. 이 확장은 지금 보고 있는 페이지를 한 번의 클릭으로 Rebomi에 저장합니다.

■ 이렇게 씁니다
1. rebomi.app 에 로그인합니다. 확장에는 따로 로그인하지 않습니다.
2. 저장하고 싶은 페이지에서 Rebomi 아이콘을 누릅니다.
3. 저장 결과가 바로 보입니다. 저장한 글은 rebomi.app 에서 요약과 함께 볼 수 있고, 정해 둔 주기에 맞춰 다시 보여 드립니다.

■ 저장되는 것
아이콘을 누르면 그 페이지의 주소, 제목, 설명, 대표 이미지 주소와 함께 페이지 본문(지금 화면에 보이는 글)을 Rebomi 서버로 보내 저장합니다. 로그인해야 보이는 페이지나 유료 구독 페이지의 본문도 보던 그대로 저장됩니다. 본문은 요약과 검색에 쓰이고 본인만 볼 수 있습니다.

■ 저장되지 않는 것
아이콘을 누르지 않은 페이지는 읽지 않습니다. 방문 기록을 모으지 않고, 백그라운드에서 동작하지 않습니다.

■ 권한
· activeTab, scripting — 아이콘을 누른 그 탭에서, 그때만 페이지 내용을 읽습니다.
· api.rebomi.app — 저장 요청을 보내고 웹 로그인을 재사용합니다.

개인정보처리방침: https://rebomi.app/privacy
문의: rebomi.app 의 마이페이지 → 문의하기
```

### 자세한 설명 — English

```
Rebomi brings back the things you saved and forgot. This extension saves the page you're reading to Rebomi in one click.

■ How it works
1. Sign in at rebomi.app. The extension has no sign-in of its own.
2. Click the Rebomi icon on a page you want to keep.
3. You see the result right away. Saved pages appear at rebomi.app with a summary, and come back to you on the schedule you choose.

■ What is saved
When you click the icon, the extension sends the page's address, title, description, lead image address and the page text (what is on your screen) to Rebomi's servers. Text from pages behind a login or a paywall is saved as you saw it. The text is used for your summaries and search, and only you can see it.

■ What is not saved
Pages where you don't click the icon are never read. The extension does not collect browsing history and does not run in the background.

■ Permissions
· activeTab, scripting — read the page only in the tab where you clicked, only at that moment.
· api.rebomi.app — send the save request and reuse your web sign-in.

Privacy policy: https://rebomi.app/privacy
Contact: My page → Contact at rebomi.app
```

### 분류와 언어

- 카테고리: 생산성(Productivity) 계열에서 고른다
- 언어: 한국어, 영어. 팝업은 브라우저 언어가 한국어면 한국어, 아니면 영어로 보인다

## 5. 개인정보 관련 답

대시보드의 "개인정보 보호 관행" 탭에 넣는다.

### 단일 목적

```
사용자가 보고 있는 웹 페이지를 한 번의 클릭으로 자신의 Rebomi 계정에 저장한다.
```

English: `Save the web page the user is viewing to their own Rebomi account in one click.`

### 권한 사유

| 권한 | 사유 (한국어) | English |
| --- | --- | --- |
| `activeTab` | 사용자가 확장 아이콘을 누른 탭의 주소와 제목을 읽어 그 페이지를 저장한다. 누르지 않은 탭에는 접근하지 않는다. | Reads the address and title of the tab where the user clicked the icon, to save that page. No access to other tabs. |
| `scripting` | 아이콘을 누른 탭에 추출 스크립트를 한 번 넣어 제목·설명·대표 이미지·본문을 읽는다. 상시 content script 는 없다. | Injects an extraction script once into the clicked tab to read its title, description, lead image and text. There is no always-on content script. |
| 호스트 권한 `https://api.rebomi.app/*` | Rebomi API 에 저장 요청을 보낸다. 사용자가 rebomi.app 에 로그인해 받은 세션 쿠키가 이 요청에 실려 확장에서 따로 로그인하지 않는다. | Sends save requests to the Rebomi API. The session cookie from the user's sign-in at rebomi.app rides on these requests, so the extension needs no separate sign-in. |
| 원격 코드 | 쓰지 않는다. 모든 스크립트가 패키지 안에 있다. | None. All scripts ship in the package. |

### 수집하는 데이터 (체크 항목)

아래는 내 판단이다. 양식의 실제 항목 설명을 보고 정한다.

| 항목 | 체크 | 이유 |
| --- | --- | --- |
| 웹사이트 콘텐츠 | 예 | 저장하는 페이지의 본문·제목·이미지 주소를 서버로 보낸다 |
| 웹 기록 | 예 (보수적으로) | 사용자가 저장을 누른 페이지의 주소를 보낸다. 방문 기록 전체는 아니지만 주소가 서버에 남는다 |
| 인증 정보 | 예 (보수적으로) | 웹 로그인의 세션 쿠키로 인증한다. 확장이 저장하지는 않고 메모리의 액세스 토큰만 쓴다 |
| 개인 식별 정보, 건강, 금융, 개인 통신, 위치, 사용자 활동 | 아니오 | 확장이 수집하지 않는다(이메일·이름은 웹 로그인이 받는다) |

세 가지 확인 문구(제3자에게 판매하지 않음, 단일 목적과 무관하게 쓰지 않음, 신용 평가에 쓰지 않음)는 모두 해당한다고 체크한다 — 저장한 본문은 요약을 만들 때 AI 제공자(Google Gemini)에 보내지만, 이것은 사용자가 요청한 기능을 위한 처리이고 개인정보처리방침에 적혀 있다.

개인정보처리방침 URL: `https://rebomi.app/privacy`

## 6. 새 버전을 올릴 때

1. `apps/extension/package.json` 의 `version` 을 올린다.
2. `pnpm --filter @rebomi/extension build:store` → 대시보드에서 새 zip 을 올리고 제출한다.
3. 권한이 늘면 사유를 다시 적어야 하고 심사가 길어진다. ID 는 바뀌지 않으므로 `CORS_ORIGINS` 는 그대로다.

## 7. 확인하지 못한 것

- 대시보드의 실제 양식과 항목 이름, 등록비, 심사에 걸리는 시간.
- **운영 빌드로 운영 서버에 저장되는지.** 내가 운영에 로그인할 수 없어 [§3](#3-운영-빌드-확인)은 사용자가 한다. 개발 빌드가 로컬에서 웹 로그인을 재사용해 저장하는 것은 확인돼 있다(architecture §3 "확장의 로그인").
- 운영 API 의 갱신 쿠키가 확장의 요청에 실리는지. 쿠키는 `SameSite=Lax` 이고 `host_permissions` 가 있으면 Chrome 이 확장 페이지의 요청에 붙여 준다는 전제다 — 로컬에서는 그랬다.
