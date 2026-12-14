import type { Locale } from '@/lib/locale'

/*
 * 개인정보처리방침과 이용약관의 문구 (Issue #62, 디자인 RebomiLegal).
 *
 * **초안이다.** 법률 검토를 받지 않았다. 문서(docs)에 정해진 사실만 적었고, 정해지지 않은
 * 것(시행일, 나이, 책임 범위, 준거법, 호스팅 업체)은 지어내지 않고 "준비 중"이라고 적었다.
 * 요금제 문단은 디자인의 문구 그대로다 (billing.md BILL-1·BILL-7, 2026-12-10 — 체험·유료와 읽기
 * 전용). 결제·환불 조건은 정해지지 않아(D-29) "준비 중"이라고 적는다. 운영 주체와 연락처는 여기 없다 —
 * 환경변수에서 온다 (`operator.ts`). 값이 없으면 그 줄을 그리지 않아서 "준비 중" 문구도 두지
 * 않는다 (2026-12-10 결정).
 *
 * 각 문단의 근거:
 * - 본문 수집: capture.md §5 "본문 저장 고지", architecture.md §8
 * - 외부로 나가는 곳(Gemini, Resend): architecture.md §8·§9
 * - 재노출 메일: resurfacing.md §5 "이메일", architecture.md §6
 * - 재노출 푸시: resurfacing.md RES-7, architecture.md §6 "푸시 기기 등록"·"재노출 푸시"
 * - 휴지통: library.md LIB-9 / 계정 삭제와 남는 것: account.md §4, architecture.md §8
 * - 계정을 지워도 남는 신원 해시와 체험 시작일: billing.md BILL-8, architecture.md §8 "다시 가입"
 * - 행동 기록 1년: architecture.md §6 / 문의 1년: mypage.md §5 (D-21) / 대기 명단 1년: waitlist.md WAIT-12
 * - 요금제: billing.md §2·§5
 *
 * 사실이 바뀌면 그 문서와 이 파일을 함께 고친다. 디자인의 문단은 구성과 어조를 보이는 자리
 * 표시라서 그대로 쓰지 않았다.
 */

export type LegalDoc = 'privacy' | 'terms'

export const LEGAL_PATHS: Record<LegalDoc, string> = { privacy: '/privacy', terms: '/terms' }

export type LegalSection = { heading: string; paragraphs: string[] }

export type LegalCopy = {
  toHome: string
  /** 두 문서를 오가는 링크 묶음의 이름. */
  nav: string
  titles: Record<LegalDoc, string>
  /** 시행일 자리. 정해지지 않았다. */
  date: string
  sections: Record<LegalDoc, LegalSection[]>
  operator: string
  contact: string
}

/** 로그인 화면의 약관 문구 (디자인 RebomiLogin). `terms` 와 `privacy` 가 링크다. */
export type LegalConsentCopy = {
  before: string
  terms: string
  between: string
  privacy: string
  after: string
}

export const LEGAL_CONSENT_COPY: Record<Locale, LegalConsentCopy> = {
  ko: {
    before: '계속하면 ',
    terms: '이용약관',
    between: '과 ',
    privacy: '개인정보 처리방침',
    after: '에 동의하게 돼요.',
  },
  en: {
    before: 'By continuing, you agree to our ',
    terms: 'Terms',
    between: ' and ',
    privacy: 'Privacy Policy',
    after: '.',
  },
}

export const LEGAL_COPY: Record<Locale, LegalCopy> = {
  ko: {
    toHome: 'Rebomi 홈',
    nav: '문서',
    titles: { privacy: '개인정보처리방침', terms: '이용약관' },
    date: '초안 · 시행일: 정해지면 적어요',
    sections: {
      privacy: [
        {
          heading: '수집하는 것',
          paragraphs: [
            'Google 또는 Apple 계정으로 로그인하면 그 계정의 이메일과 이름을 받아요. 비밀번호는 받지 않아요.',
            '콘텐츠를 저장하면 그 페이지의 주소, 제목, 설명, 대표 이미지 주소와 함께 페이지 본문을 저장해요. 브라우저 확장이나 앱으로 저장하면, 보고 있던 페이지의 본문을 저장하는 순간에 브라우저나 앱이 함께 보내요. 로그인해야 보이는 페이지나 유료 구독 페이지의 본문도 여기에 들어가요. 주소만 저장하면 서버가 공개된 페이지를 읽어 본문을 가져와요. 원본 HTML은 보관하지 않고 뽑아낸 글만 보관해요.',
            '다른 앱에서 공유한 글, 직접 쓴 메모, 가져온 북마크와 그 폴더 이름, 문의하기로 보낸 내용(쓴 앱의 종류와 버전 포함)도 보관해요.',
            '화면 언어와 기기의 시간대를 받고, 저장·검색·재노출에서 한 행동의 기록을 남겨요. 이 기록은 외부 분석 도구로 보내지 않아요.',
            '웹에서는 로그인 상태를 유지하려고 쿠키를 하나 써요.',
            '출시 전 대기 명단에 등록하면 이메일과 설문 답, 타고 오신 광고 링크의 정보(있을 때)를 받아요.',
            '소개 페이지의 방문 수는 Vercel Web Analytics로 세요. 쿠키를 쓰지 않고 누구인지 알아보지 않아요.',
          ],
        },
        {
          heading: '본문을 받는 이유',
          paragraphs: [
            '요약을 보여드리고, 저장한 것을 검색할 수 있게 하려는 거예요. 다른 데에는 쓰지 않아요.',
          ],
        },
        {
          heading: '함께 처리하는 곳',
          paragraphs: [
            '요약과 검색용 벡터를 만들 때 본문의 앞부분과 제목을 Google Gemini API로 보내요. YouTube 영상은 영상 주소를 보내요. 요약과 의미 검색을 쓰지 않는 요금제에서는 보내지 않아요.',
            '문의하기로 보낸 내용은 메일 발송 서비스 Resend를 거쳐 운영자에게 메일로 전달돼요. 이 메일에는 문의 내용과 계정 이메일이 들어 있어요.',
            '재노출 설정에서 “메일로도 받기”를 켠 분께는 재노출 콘텐츠의 제목과 출처를 Resend를 거쳐 계정 이메일로 보내요. 메일 아래의 수신 거부 링크나 재노출 설정에서 끌 수 있어요.',
            '앱에서 알림을 허용한 기기는 그 기기의 푸시 토큰을 보관해요. 재노출 알림은 Expo의 푸시 서비스를 거쳐 Google 또는 Apple을 통해 기기로 가요. 알림에는 콘텐츠의 제목이나 내용이 들어 있지 않아요. 로그아웃하면 토큰을 지우고, 기기 설정에서 알림 권한을 끄면 다음에 앱을 열 때 지워요.',
            '로그인할 때 Google 또는 Apple이 본인임을 확인해 줘요.',
            '서버와 데이터베이스를 맡기는 호스팅 업체는 출시 전에 여기에 적어요. (준비 중)',
          ],
        },
        {
          heading: '보관 기간',
          paragraphs: [
            '저장한 콘텐츠와 그 본문, 요약, 메모는 직접 지우거나 계정을 삭제할 때까지 보관해요. 삭제한 콘텐츠는 휴지통으로 가고, 휴지통에서 완전히 지우거나 계정을 삭제할 때까지 남아요. 시간이 지났다고 자동으로 지우지 않아요.',
            '저장·검색·재노출에서 한 행동의 기록은 남긴 날부터 1년 동안 보관해요.',
            '문의는 받은 날부터 1년 동안 보관한 뒤 지워요. 운영자에게 메일로 전달된 문의는 운영자의 메일함에 따로 남아요.',
            '대기 명단의 이메일과 설문 답은 받은 날부터 1년 동안 보관한 뒤 지워요. 그 전에 지우고 싶으면 아래 연락처로 알려 주세요.',
          ],
        },
        {
          heading: '계정 삭제',
          paragraphs: [
            '계정을 삭제하면 계정, 저장한 콘텐츠(휴지통 포함), 본문, 요약, 메모, 문의, 행동 기록을 바로 지워요. 유예 기간이 없고 되돌릴 수 없어요. 남는 것은 아래에 적은 것뿐이에요.',
            '로그인에 쓴 Google 또는 Apple 계정을 가리키는 식별자를 되돌릴 수 없게 바꾼 값(해시)과, 삭제한 계정의 체험이 시작된 날짜는 남겨요. 같은 Google 또는 Apple 계정으로 다시 가입했을 때 체험을 다시 드리지 않으려는 용도로만 쓰고, 기한 없이 보관해요. 이 값으로는 이메일이나 계정, 삭제한 데이터를 되찾을 수 없어요.',
            'AI 처리에 든 비용의 기록(모델, 토큰 수, 비용)은 계정·콘텐츠와의 연결을 끊은 채로 남아요. 본문과 요약은 들어 있지 않아요.',
            '누구나 볼 수 있는 공개 페이지를 서버가 직접 읽어 만든 요약과 검색용 벡터는, 같은 페이지를 저장한 다른 사람에게도 쓰려고 따로 보관해요. 여기에는 계정도 주소도 본문도 남지 않고, 계정을 삭제해도 지워지지 않아요. 확장 프로그램이나 앱이 보낸 본문으로 만든 것은 함께 쓰지 않아요.',
            '대기 명단 등록은 계정과 따로라서 계정을 삭제해도 함께 지워지지 않아요.',
          ],
        },
        {
          heading: '문의',
          paragraphs: [
            '로그인했다면 마이페이지의 문의하기로 보내 주세요. 그 밖에는 아래 연락처로 알려 주세요.',
          ],
        },
      ],
      terms: [
        {
          heading: '서비스',
          paragraphs: [
            'Rebomi는 저장한 콘텐츠를 다시 보여드리고, 필요한 순간에 찾아 드려요. 요약은 원문을 이해하고 찾는 것을 돕는 것이고 원문을 대신하지 않아요.',
          ],
        },
        {
          heading: '계정',
          paragraphs: [
            'Google 또는 Apple 계정으로 로그인해요. 그 계정에 확인된 이메일이 있어야 가입할 수 있어요. 계정에서 일어나는 일은 본인이 책임져요.',
          ],
        },
        {
          heading: '저장한 것',
          paragraphs: [
            '저장한 것은 본인의 것이고 다른 사용자에게 보이지 않아요. 서비스를 제공하는 데 필요한 만큼 보관하고 처리하는 것을 허락해 주세요. 무엇을 어떻게 처리하는지는 개인정보처리방침에 있어요.',
          ],
        },
        {
          heading: '요금제',
          paragraphs: [
            '가입하면 14일 동안 모든 기능을 체험할 수 있어요. 그 뒤에는 유료(월 $5.99 구독)로 쓸 수 있어요. 체험이나 구독이 끝나고 결제하지 않으면 계정이 읽기 전용이 돼요. 저장한 것을 보고 찾고 내보낼 수는 있지만 새로 저장할 수는 없어요. 저장한 것은 그대로 남아요.',
            '결제·환불 조건은 준비 중이에요.',
          ],
        },
        {
          heading: '하면 안 되는 것',
          paragraphs: ['법을 어기거나 서비스와 다른 사람에게 해를 끼치는 데 쓰면 안 돼요.'],
        },
        {
          heading: '변경과 종료',
          paragraphs: ['약관이 바뀌면 미리 알려드려요. 언제든 그만 쓰고 계정을 삭제할 수 있어요.'],
        },
        {
          heading: '아직 정하지 않은 것 (준비 중)',
          paragraphs: [
            '시행일, 이용할 수 있는 나이, 책임의 범위, 분쟁에 적용할 법은 아직 정하지 않았어요. 정해지면 여기에 적어요.',
          ],
        },
      ],
    },
    operator: '운영 주체',
    contact: '연락처',
  },
  en: {
    toHome: 'Rebomi home',
    nav: 'Documents',
    titles: { privacy: 'Privacy policy', terms: 'Terms of service' },
    date: 'Draft · Effective date: to be set',
    sections: {
      privacy: [
        {
          heading: 'What we collect',
          paragraphs: [
            'When you sign in with a Google or Apple account, we receive that account’s email and name. We never receive your password.',
            'For each thing you save, we store its address, title, description, the address of its preview image, and the text of the page. When you save with the browser extension or the app, your browser or app sends the text of the page you’re looking at, at the moment you save. That includes pages behind a sign-in or a paywall. When you save an address only, our server reads the public page to get its text. We don’t keep the original HTML, only the extracted text.',
            'We also keep text you share from other apps, notes you write, bookmarks you import along with their folder names, and messages you send through the contact form (including which app and version you used).',
            'We receive your display language and your device’s time zone, and we record what you do when saving, searching and revisiting. These records aren’t sent to any outside analytics tool.',
            'On the web, we use one cookie to keep you signed in.',
            'If you join the pre-launch waitlist, we receive your email, your survey answers, and the campaign link you arrived from (if any).',
            'We count visits to the landing page with Vercel Web Analytics. It uses no cookies and doesn’t identify you.',
          ],
        },
        {
          heading: 'Why we collect page text',
          paragraphs: [
            'So you can read a summary and search what you saved. We don’t use it for anything else.',
          ],
        },
        {
          heading: 'Who else processes it',
          paragraphs: [
            'To write summaries and build search vectors, we send the first part of the page text and the title to the Google Gemini API. For YouTube videos, we send the video’s address. On a plan without summaries and semantic search, nothing is sent.',
            'Messages from the contact form are forwarded to the operator by email through Resend, a mail delivery service. That email contains your message and your account email.',
            'If you turn on email in your resurfacing settings, we send the titles and sources of your resurfaced items to your account email through Resend. You can turn it off from the unsubscribe link at the bottom of the email or in your resurfacing settings.',
            'If you allow notifications in the app, we keep that device’s push token. Resurfacing notifications go to your device through Expo’s push service and then Google or Apple. They don’t contain the titles or contents of what you saved. We delete the token when you sign out, or the next time you open the app after turning off notification permission in your device settings.',
            'Google or Apple confirms who you are when you sign in.',
            'The hosting providers for our servers and database will be listed here before launch. (Coming soon)',
          ],
        },
        {
          heading: 'How long we keep it',
          paragraphs: [
            'Things you save, with their text, summaries and notes, are kept until you delete them or delete your account. Things you delete go to the trash and stay there until you remove them for good or delete your account. We don’t delete them automatically after a set time.',
            'Records of what you do when saving, searching and revisiting are kept for one year from the day they’re made.',
            'Inquiries are kept for one year from the day we receive them, then deleted. An inquiry forwarded to the operator by email also remains in the operator’s mailbox.',
            'Waitlist emails and survey answers are kept for one year from the day we receive them, then deleted. To have yours deleted sooner, use the contact below.',
          ],
        },
        {
          heading: 'Deleting your account',
          paragraphs: [
            'When you delete your account, we remove your account, everything you saved (including the trash), page text, summaries, notes, inquiries and activity records right away. There is no grace period and it can’t be undone. Only what’s listed below is kept.',
            'We keep an irreversible hash of the identifier for the Google or Apple account you signed in with, and the date your deleted account’s trial started. We use them only so that signing up again with the same Google or Apple account doesn’t start another trial, and we keep them with no time limit. They can’t be turned back into your email, your account or anything you deleted.',
            'Records of what AI processing cost (model, token counts, cost) remain, with their link to your account and content removed. They contain no page text or summaries.',
            'Summaries and search vectors that our server makes by reading a public page itself are also kept separately, so they can be reused for other people who save the same page. That copy holds no account, address or page text, and isn’t removed when you delete your account. Anything made from text sent by the extension or the app is never shared.',
            'A waitlist sign-up is separate from your account and isn’t removed when you delete your account.',
          ],
        },
        {
          heading: 'Contact',
          paragraphs: [
            'If you’re signed in, use the contact form in your account. Otherwise, use the contact below.',
          ],
        },
      ],
      terms: [
        {
          heading: 'The service',
          paragraphs: [
            'Rebomi shows you what you saved again, and finds it when you need it. Summaries help you understand and find the original; they don’t replace it.',
          ],
        },
        {
          heading: 'Your account',
          paragraphs: [
            'You sign in with a Google or Apple account. That account needs a verified email to sign up. You’re responsible for what happens in your account.',
          ],
        },
        {
          heading: 'What you save',
          paragraphs: [
            'What you save is yours, and other users can’t see it. You allow us to store and process it as needed to run the service for you. The privacy policy explains what we process and how.',
          ],
        },
        {
          heading: 'Plans',
          paragraphs: [
            'When you sign up you get a 14-day trial with every feature. After that, Rebomi is a paid monthly subscription at $5.99 a month. If a trial or subscription ends without payment, your account becomes read-only: you can still view, search and export what you saved, but you can’t save anything new. What you saved is kept.',
            'Payment and refund terms are coming soon.',
          ],
        },
        {
          heading: 'What you may not do',
          paragraphs: ['Don’t use the service to break the law or to harm it or other people.'],
        },
        {
          heading: 'Changes and ending',
          paragraphs: [
            'We’ll tell you before these terms change. You can stop using Rebomi and delete your account at any time.',
          ],
        },
        {
          heading: 'Not decided yet (coming soon)',
          paragraphs: [
            'The effective date, the minimum age, the limits of our responsibility and the governing law haven’t been decided yet. They’ll be added here once they are.',
          ],
        },
      ],
    },
    operator: 'Operator',
    contact: 'Contact',
  },
}
