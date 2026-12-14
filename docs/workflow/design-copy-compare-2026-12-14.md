# 문구 대조 — 코드에 있고 디자인 파일에 없는 문구 (#212)

`edit4-scripts/compare-copy.cjs`가 만든다. 대상: `apps/web/src/shell/copy.ts`, `apps/web/src/auth/copy.ts`, `apps/web/src/legal/copy.ts`, `apps/web/src/landing/copy.ts`, `apps/mobile/src/strings.ts`.

대조한 문구(키) 933개 가운데 디자인 파일에 없는 것 **59개**. 한쪽 언어만 없어도 센다. 보간이 있는 문구는 고정된 조각이 모두 있어야 "있음"이다.

| 분류 | 수 | 디자인에 넣지 않는 이유 |
| --- | --- | --- |
| 수에 따른 다른 꼴 | 15 | 같은 문구가 수에 따라 달라지는 꼴이다(영어의 단수형 "1 item", 수를 모를 때의 휴지통 비우기 설명). 디자인은 예시 수 하나로 한 꼴만 보인다. 예시 수에 맞는 꼴(한국어, 영어 복수)은 디자인에 있다. |
| 접근성 이름 | 13 | 화면에 글로 보이지 않고 보조 기술에만 읽히는 이름이다. 대부분 콘텐츠 제목을 붙여 만든다("원문 보기: 제목"). 디자인은 보이는 화면을 그리므로 넣지 않는다 — 디자인에는 같은 버튼의 보이는 이름("원문 보기", "삭제")이 있다. |
| 법률 문서 본문 | 26 | RebomiLegal은 스스로 "문단은 구성과 어조를 보이는 자리 표시"라고 적어 둔 시안이다. 실제 문구는 법률 검토 전 초안으로 코드(apps/web/src/legal/copy.ts)에서 관리하고 사실이 바뀌면 문서와 함께 고친다. 디자인에는 문서의 구성(제목 · 절)만 둔다. 절의 제목과 요금제 문단은 디자인과 같다. |
| 화면 밖의 이름 | 2 | 앱 화면이 아닌 곳에 쓰이는 이름이다 — 브라우저 탭 제목(meta.title), Android 알림 채널 이름(push.channel). 디자인 화면에 자리가 없다. |
| 스토어 구독 고지 | 3 | 앱 스토어 심사가 요구하는 자동 갱신 구독 고지다(billing.md #223). 스토어 규칙에 맞춰 코드에서 정하고, 디자인의 구독 카드는 웹과 같은 짧은 문구("매달 결제돼요", "스토어 계정으로 결제해요.")로 자리만 보인다. |

## 수에 따른 다른 꼴 (15)

| 앱 | 키 | 한국어 | 영어 | 없는 쪽 |
| --- | --- | --- | --- | --- |
| web | `account.planLines.trial` | 체험이  … 일 남았어요. | 1 day left in your trial. …  days left in your trial. | en |
| web | `imports.imported` | 북마크  … 개를 가져왔어요 | 1 bookmark imported …  bookmarks imported | en |
| web | `imports.duplicates` | 이미 저장한  … 개는 건너뛰었어요. | 1 you had already saved was skipped. …  you had already saved were skipped. | en |
| web | `imports.skipped` | 웹 주소가 아닌  … 개는 가져오지 않았어요. | 1 that isn’t a web address was left out. …  that aren’t web addresses were left out. | en |
| web | `imports.doneTitle` | 개를 모두 읽었어요 | Your bookmark is ready … All  …  are ready | en |
| web | `plan.trialSide` | 일 남음 | 1 day left …  days left | en |
| web | `library.count` | 개 | 1 item …  items | en |
| web | `library.emptyDesc` | 휴지통의 콘텐츠와 요약, 메모가 모두 영구히 삭제돼요. 되돌릴 수 없어요. … 개의 콘텐츠와 요약, 메모가 모두 영구히 삭제돼요. 되돌릴 수 없어요. | Everything in the trash, with summaries and notes, will be deleted for good. This can’t be undone. … The 1 ite… | ko·en |
| web | `library.bulkTitle` | 개를 삭제할까요? | Delete 1 item? … Delete  …  items? | en |
| web | `library.bulkTrashed` | 개를 휴지통으로 옮겼어요 | Moved 1 item to trash … Moved  …  items to trash | en |
| web | `library.tidyTitle` | 열리지 않는 링크가  … 개 있어요 | 1 link no longer opens …  links no longer open | en |
| mobile | `account.planLines.trial` | 체험이  … 일 남았어요. | 1 day left in your trial. …  days left in your trial. | en |
| mobile | `plan.daysLeft` | 일 남음 | 1 day left …  days left | en |
| mobile | `settings.folderCountOne` | 1개 | 1 item | en |
| mobile | `library.emptyDesc` | 휴지통의 콘텐츠와 요약, 메모가 모두 영구히 삭제돼요. 되돌릴 수 없어요. … 개의 콘텐츠와 요약, 메모가 모두 영구히 삭제돼요. 되돌릴 수 없어요. | Everything in the trash, with summaries and notes, will be deleted for good. This can’t be undone. … The 1 ite… | ko·en |

## 접근성 이름 (13)

| 앱 | 키 | 한국어 | 영어 | 없는 쪽 |
| --- | --- | --- | --- | --- |
| web | `home.openLabel` | 원문 보기:  | Open original:  | ko·en |
| web | `library.openLabel` | 원문 열기:  | Open original:  | ko·en |
| web | `library.delLabel` | 삭제:  | Delete:  | ko |
| web | `library.restoreLabel` | 복구:  | Restore:  | ko |
| web | `library.foreverLabel` | 완전히 지우기:  | Delete forever:  | ko·en |
| web | `library.memoAddLabel` | 메모 쓰기:  | Add note:  | ko·en |
| web | `library.memoEditLabel` | 메모 고치기:  | Edit note:  | ko·en |
| web | `search.clear` | 검색어 지우기 | Clear search | ko·en |
| web-legal | `LEGAL_COPY.nav` | 문서 | Documents | en |
| web-landing | `phone.label` | 저장한 글 하나와 요약을 보여 주는 Rebomi 앱 미리보기 | A preview of the Rebomi app showing one saved article with its summary | ko·en |
| mobile | `home.openLabel` | 원문 보기:  | Open original:  | ko·en |
| mobile | `search.clear` | 검색어 지우기 | Clear search | ko·en |
| mobile | `search.deleteLabel` | 삭제하기:  | Delete:  | ko |

## 법률 문서 본문 (26)

| 앱 | 키 | 한국어 | 영어 | 없는 쪽 |
| --- | --- | --- | --- | --- |
| web-legal | `LEGAL_COPY.sections.privacy[0].paragraphs[0]` | Google 또는 Apple 계정으로 로그인하면 그 계정의 이메일과 이름을 받아요. 비밀번호는 받지 않아요. | When you sign in with a Google or Apple account, we receive that account’s email and name. We never receive yo… | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[0].paragraphs[1]` | 콘텐츠를 저장하면 그 페이지의 주소, 제목, 설명, 대표 이미지 주소와 함께 페이지 본문을 저장해요. 브라우저 확장이나 앱으로 저장하면, 보고 있던 페이지의 본문을 저장하는 순간에 브라우저나 앱이 … | For each thing you save, we store its address, title, description, the address of its preview image, and the t… | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[0].paragraphs[2]` | 다른 앱에서 공유한 글, 직접 쓴 메모, 가져온 북마크와 그 폴더 이름, 문의하기로 보낸 내용(쓴 앱의 종류와 버전 포함)도 보관해요. | We also keep text you share from other apps, notes you write, bookmarks you import along with their folder nam… | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[0].paragraphs[3]` | 화면 언어와 기기의 시간대를 받고, 저장·검색·재노출에서 한 행동의 기록을 남겨요. 이 기록은 외부 분석 도구로 보내지 않아요. | We receive your display language and your device’s time zone, and we record what you do when saving, searching… | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[0].paragraphs[4]` | 웹에서는 로그인 상태를 유지하려고 쿠키를 하나 써요. | On the web, we use one cookie to keep you signed in. | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[0].paragraphs[5]` | 출시 전 대기 명단에 등록하면 이메일과 설문 답을 받아요. | If you join the pre-launch waitlist, we receive your email and survey answers. | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[2].paragraphs[0]` | 요약과 검색용 벡터를 만들 때 본문의 앞부분과 제목을 Google Gemini API로 보내요. YouTube 영상은 영상 주소를 보내요. 요약과 의미 검색을 쓰지 않는 요금제에서는 보내지 않아요. | To write summaries and build search vectors, we send the first part of the page text and the title to the Goog… | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[2].paragraphs[1]` | 문의하기로 보낸 내용은 메일 발송 서비스 Resend를 거쳐 운영자에게 메일로 전달돼요. 이 메일에는 문의 내용과 계정 이메일이 들어 있어요. | Messages from the contact form are forwarded to the operator by email through Resend, a mail delivery service.… | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[2].paragraphs[2]` | 재노출 설정에서 “메일로도 받기”를 켠 분께는 재노출 콘텐츠의 제목과 출처를 Resend를 거쳐 계정 이메일로 보내요. 메일 아래의 수신 거부 링크나 재노출 설정에서 끌 수 있어요. | If you turn on email in your resurfacing settings, we send the titles and sources of your resurfaced items to … | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[2].paragraphs[3]` | 앱에서 알림을 허용한 기기는 그 기기의 푸시 토큰을 보관해요. 재노출 알림은 Expo의 푸시 서비스를 거쳐 Google 또는 Apple을 통해 기기로 가요. 알림에는 콘텐츠의 제목이나 내용이 들어 … | If you allow notifications in the app, we keep that device’s push token. Resurfacing notifications go to your … | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[2].paragraphs[4]` | 로그인할 때 Google 또는 Apple이 본인임을 확인해 줘요. | Google or Apple confirms who you are when you sign in. | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[2].paragraphs[5]` | 서버와 데이터베이스를 맡기는 호스팅 업체는 출시 전에 여기에 적어요. (준비 중) | The hosting providers for our servers and database will be listed here before launch. (Coming soon) | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[3].paragraphs[0]` | 저장한 콘텐츠와 그 본문, 요약, 메모는 직접 지우거나 계정을 삭제할 때까지 보관해요. 삭제한 콘텐츠는 휴지통으로 가고, 휴지통에서 완전히 지우거나 계정을 삭제할 때까지 남아요. 시간이 지났다고 자… | Things you save, with their text, summaries and notes, are kept until you delete them or delete your account. … | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[3].paragraphs[1]` | 저장·검색·재노출에서 한 행동의 기록은 남긴 날부터 1년 동안 보관해요. | Records of what you do when saving, searching and revisiting are kept for one year from the day they’re made. | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[3].paragraphs[2]` | 문의는 받은 날부터 1년 동안 보관한 뒤 지워요. 운영자에게 메일로 전달된 문의는 운영자의 메일함에 따로 남아요. | Inquiries are kept for one year from the day we receive them, then deleted. An inquiry forwarded to the operat… | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[3].paragraphs[3]` | 대기 명단의 이메일과 설문 답은 받은 날부터 1년 동안 보관한 뒤 지워요. 그 전에 지우고 싶으면 아래 연락처로 알려 주세요. | Waitlist emails and survey answers are kept for one year from the day we receive them, then deleted. To have y… | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[4].paragraphs[0]` | 계정을 삭제하면 계정, 저장한 콘텐츠(휴지통 포함), 본문, 요약, 메모, 문의, 행동 기록을 바로 지워요. 유예 기간이 없고 되돌릴 수 없어요. 남는 것은 아래에 적은 것뿐이에요. | When you delete your account, we remove your account, everything you saved (including the trash), page text, s… | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[4].paragraphs[1]` | 로그인에 쓴 Google 또는 Apple 계정을 가리키는 식별자를 되돌릴 수 없게 바꾼 값(해시)과, 삭제한 계정의 체험이 시작된 날짜는 남겨요. 같은 Google 또는 Apple 계정으로 다시 가… | We keep an irreversible hash of the identifier for the Google or Apple account you signed in with, and the dat… | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[4].paragraphs[2]` | AI 처리에 든 비용의 기록(모델, 토큰 수, 비용)은 계정·콘텐츠와의 연결을 끊은 채로 남아요. 본문과 요약은 들어 있지 않아요. | Records of what AI processing cost (model, token counts, cost) remain, with their link to your account and con… | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[4].paragraphs[3]` | 누구나 볼 수 있는 공개 페이지를 서버가 직접 읽어 만든 요약과 검색용 벡터는, 같은 페이지를 저장한 다른 사람에게도 쓰려고 따로 보관해요. 여기에는 계정도 주소도 본문도 남지 않고, 계정을 삭제해… | Summaries and search vectors that our server makes by reading a public page itself are also kept separately, s… | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[4].paragraphs[4]` | 대기 명단 등록은 계정과 따로라서 계정을 삭제해도 함께 지워지지 않아요. | A waitlist sign-up is separate from your account and isn’t removed when you delete your account. | ko·en |
| web-legal | `LEGAL_COPY.sections.privacy[5].paragraphs[0]` | 로그인했다면 마이페이지의 문의하기로 보내 주세요. 그 밖에는 아래 연락처로 알려 주세요. | If you’re signed in, use the contact form in your account. Otherwise, use the contact below. | ko·en |
| web-legal | `LEGAL_COPY.sections.terms[0].paragraphs[0]` | Rebomi는 저장한 콘텐츠를 다시 보여드리고, 필요한 순간에 찾아 드려요. 요약은 원문을 이해하고 찾는 것을 돕는 것이고 원문을 대신하지 않아요. | Rebomi shows you what you saved again, and finds it when you need it. Summaries help you understand and find t… | ko·en |
| web-legal | `LEGAL_COPY.sections.terms[1].paragraphs[0]` | Google 또는 Apple 계정으로 로그인해요. 그 계정에 확인된 이메일이 있어야 가입할 수 있어요. 계정에서 일어나는 일은 본인이 책임져요. | You sign in with a Google or Apple account. That account needs a verified email to sign up. You’re responsible… | ko·en |
| web-legal | `LEGAL_COPY.sections.terms[2].paragraphs[0]` | 저장한 것은 본인의 것이고 다른 사용자에게 보이지 않아요. 서비스를 제공하는 데 필요한 만큼 보관하고 처리하는 것을 허락해 주세요. 무엇을 어떻게 처리하는지는 개인정보처리방침에 있어요. | What you save is yours, and other users can’t see it. You allow us to store and process it as needed to run th… | ko·en |
| web-legal | `LEGAL_COPY.sections.terms[6].paragraphs[0]` | 시행일, 이용할 수 있는 나이, 책임의 범위, 분쟁에 적용할 법은 아직 정하지 않았어요. 정해지면 여기에 적어요. | The effective date, the minimum age, the limits of our responsibility and the governing law haven’t been decid… | ko·en |

## 화면 밖의 이름 (2)

| 앱 | 키 | 한국어 | 영어 | 없는 쪽 |
| --- | --- | --- | --- | --- |
| web-landing | `meta.title` | Rebomi — 잊고 있던 저장물을 다시 만나 보세요 | Rebomi — See what you forgot you saved | ko·en |
| mobile | `push.channel` | 재노출 알림 | Resurfacing | ko |

## 스토어 구독 고지 (3)

| 앱 | 키 | 한국어 | 영어 | 없는 쪽 |
| --- | --- | --- | --- | --- |
| mobile | `plan.buyDesc` | 매달 자동으로 결제돼요. 언제든 해지할 수 있어요. | Billed automatically every month. Cancel any time. | ko·en |
| mobile | `plan.storeNote.ios` | Apple 계정으로 결제해요. 해지는 App Store의 구독 관리에서 할 수 있어요. | You’ll pay with your Apple Account. Cancel in App Store subscriptions. | ko·en |
| mobile | `plan.storeNote.android` | Google Play 계정으로 결제해요. 해지는 Google Play의 구독 관리에서 할 수 있어요. | You’ll pay with your Google Play account. Cancel in Google Play subscriptions. | ko·en |
