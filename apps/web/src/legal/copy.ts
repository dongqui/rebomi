import type { Locale } from '@/lib/locale'

/*
 * 개인정보처리방침과 이용약관의 문구 (Issue #62, 디자인 RebomiLegal).
 *
 * 2026-12-23에 확정했다 (시행일, 만 14세, 책임의 범위, 준거법, 호스팅 업체와 국외 이전). 법
 * 조항(개인정보 보호법 제30조·제28조의8·제22조의2, 약관법 제7조·제14조, 국제사법 제42조·제47조)
 * 에 맞춰 썼지만 **변호사의 검토를 받은 것은 아니다.** 문서(docs)에 정해진 사실만 적는다.
 * 한국어와 영어는 절이 다를 수 있다 — 영어에는 EEA·영국의 법적 근거가 있고, 한국어에는
 * 국내 구제 기관이 있다.
 * 요금제 문단은 디자인의 문구 그대로다 (billing.md BILL-1·BILL-7, 2026-12-10 — 체험·유료와 읽기
 * 전용). 결제·갱신·해지·환불 조건은 2026-12-23에 정한 대로 적는다 (billing.md BILL-9, BILL-12).
 * 운영 주체와 연락처는 여기 없다 — `operator.ts` 에 있다.
 *
 * 환불 정책(`/refund`)과 요금(`/pricing`)은 같은 틀의 문서다 (Issue #256). 이 둘에는 시행일
 * 줄이 없다. 가격은 `MONTHLY_PRICE` 한 곳에서 온다 — 문서는
 * API를 부르지 않으므로 서버의 `BILLING_MONTHLY_PRICE_LABEL` 과 손으로 맞춘다.
 *
 * 각 문단의 근거:
 * - 본문 수집: capture.md §5 "본문 저장 고지", architecture.md §8
 * - 외부로 나가는 곳(Gemini, Resend): architecture.md §8·§9
 * - 재노출 메일: resurfacing.md §5 "이메일", architecture.md §6
 * - 재노출 푸시: resurfacing.md RES-7, architecture.md §6 "푸시 기기 등록"·"재노출 푸시"
 * - 휴지통: library.md LIB-9 / 계정 삭제와 남는 것: account.md §4, architecture.md §8
 * - 다시 가입한 계정의 체험(지운 계정의 기록을 남기지 않는다): billing.md BILL-8, architecture.md §8 "다시 가입"
 * - 행동 기록 1년: architecture.md §6 / 문의 1년: mypage.md §5 (D-21) / 대기 명단 1년: waitlist.md WAIT-12
 * - 호스팅 업체와 국외 이전, 나이, 책임의 범위, 준거법: architecture.md §8 "개인정보처리방침과 이용약관"
 * - 요금제: billing.md §2·§5 / 결제·환불: billing.md BILL-9, BILL-12 / 결제를 맡는 곳: architecture.md §7 "구독 상태"
 *
 * 사실이 바뀌면 그 문서와 이 파일을 함께 고친다. 디자인의 문단은 구성과 어조를 보이는 자리
 * 표시라서 그대로 쓰지 않았다.
 */

export type LegalDoc = 'privacy' | 'terms' | 'refund' | 'pricing'

/** 칩에 보이는 순서다. */
export const LEGAL_DOCS: LegalDoc[] = ['privacy', 'terms', 'refund', 'pricing']

export const LEGAL_PATHS: Record<LegalDoc, string> = {
  privacy: '/privacy',
  terms: '/terms',
  refund: '/refund',
  pricing: '/pricing',
}

/** 시행일 줄을 보이는 문서. 환불 정책과 요금에는 그 줄이 없다. */
export const DATED_DOCS: ReadonlySet<LegalDoc> = new Set(['privacy', 'terms'])

/** 유료의 월 가격 (billing.md §2, 2026-12-07). 서버의 `BILLING_MONTHLY_PRICE_LABEL` 과 같아야 한다. */
export const MONTHLY_PRICE = '$5.99'

/** 웹 결제의 환불 기간 (billing.md BILL-9). */
export const REFUND_DAYS = 14

export type LegalSection = { heading: string; paragraphs: string[] }

export type LegalCopy = {
  toHome: string
  /** 두 문서를 오가는 링크 묶음의 이름. */
  nav: string
  titles: Record<LegalDoc, string>
  /** 시행일. `DATED_DOCS` 의 문서에만 보인다. 문서의 내용이 바뀌면 함께 고친다. */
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
    titles: {
      privacy: '개인정보처리방침',
      terms: '이용약관',
      refund: '환불 정책',
      pricing: '요금',
    },
    date: '시행일: 2026년 12월 23일',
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
            '2026년 12월까지 받던 출시 전 대기 명단에 등록했다면, 그때 이메일과 설문 답, 타고 오신 광고 링크의 정보(있을 때)를 받았어요. 지금은 대기 명단을 받지 않아요.',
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
          heading: '쓰는 목적',
          paragraphs: [
            '계정을 만들고 본인임을 확인하는 일, 저장한 것을 보관하고 다시 보여드리고 찾아 드리는 일, 요약을 만드는 일, 구독 상태를 확인하는 일, 문의에 답하는 일, 오류를 찾고 서비스를 고치는 일에만 써요.',
            '광고에 쓰지 않고, 팔지 않아요. 아래에 적은 업체에 처리를 맡기는 것 말고는 다른 곳에 제공하지 않아요. 법에 따라 요구받은 경우는 예외예요.',
          ],
        },
        {
          heading: '함께 처리하는 곳',
          paragraphs: [
            '요약과 검색용 벡터를 만들 때 본문의 앞부분과 제목을 Google Gemini API로 보내요. YouTube 영상은 영상 주소를 보내요. 요약과 의미 검색을 쓰지 않는 요금제에서는 보내지 않아요.',
            '검색하면 검색어도 Google Gemini API로 보내요. 검색어는 저희 서버에 저장하지 않아요. 의미 검색을 쓰지 않는 요금제에서는 보내지 않아요.',
            '저희는 저장한 것을 AI를 학습시키는 데 쓰지 않아요. Gemini는 유료 API로 쓰고 있고, Google의 유료 API 약관은 보낸 내용을 Google의 모델을 학습시키는 데 쓰지 않는다고 정하고 있어요.',
            '문의하기로 보낸 내용은 메일 발송 서비스 Resend를 거쳐 운영자에게 메일로 전달돼요. 이 메일에는 문의 내용과 계정 이메일이 들어 있어요.',
            '재노출 설정에서 “메일로도 받기”를 켠 분께는 재노출 콘텐츠의 제목과 출처를 Resend를 거쳐 계정 이메일로 보내요. 메일 아래의 수신 거부 링크나 재노출 설정에서 끌 수 있어요.',
            '앱에서 알림을 허용한 기기는 그 기기의 푸시 토큰을 보관해요. 재노출 알림은 Expo의 푸시 서비스를 거쳐 Google 또는 Apple을 통해 기기로 가요. 알림에는 콘텐츠의 제목이나 내용이 들어 있지 않아요. 로그아웃하면 토큰을 지우고, 기기 설정에서 알림 권한을 끄면 다음에 앱을 열 때 지워요.',
            '로그인할 때 Google 또는 Apple이 본인임을 확인해 줘요.',
            '유료 구독의 결제는 웹에서는 Paddle이, 앱에서는 App Store나 Google Play가 처리해요. 카드 정보는 저희에게 오지 않아요. 웹에서 결제할 때 결제 화면에 넣는 이메일과 결제 정보는 Paddle이 받아요. 구독 상태를 확인하려고 구독 관리 서비스 RevenueCat에 계정의 식별 번호를 보내요. 이 번호는 이메일이나 이름이 아니에요.',
            '서버는 Railway에, 데이터베이스는 Supabase에, 웹 페이지는 Vercel에 두고 있어요. 계정과 저장한 것은 모두 Supabase의 데이터베이스에 보관돼요.',
          ],
        },
        {
          heading: '한국 밖으로 옮기는 것',
          paragraphs: [
            '위의 업체들은 한국 밖에 있어요. 서비스를 제공하는 계약을 이행하는 데 필요한 처리 위탁과 보관이라서, 개인정보 보호법 제28조의8 제1항 제3호에 따라 따로 동의를 받지 않고 여기에 알려요. 정보는 서비스를 쓸 때마다 암호화된 통신(HTTPS)으로 옮겨져요.',
            'Supabase (미국, supabase.com) — 데이터베이스 보관. 계정의 이메일과 이름, 저장한 콘텐츠와 그 본문·요약·메모, 설정, 행동 기록, 문의, 푸시 토큰. 지우거나 보관 기간이 끝날 때까지 보관해요.',
            'Railway (미국, railway.com) — 서버 운영. 서버가 처리하는 위의 정보가 거쳐 가요. 요청을 처리하는 동안만 다뤄요.',
            'Vercel (미국, vercel.com) — 웹 페이지 제공과 소개 페이지의 방문 수 세기. 접속 정보(IP 주소, 브라우저 종류). 요청을 처리하는 동안만 다뤄요.',
            'Google (미국, google.com) — 로그인 확인, 요약과 검색(Gemini API), Android 알림 전달. 계정의 이메일과 이름(Google로 로그인할 때), 본문의 앞부분과 제목, YouTube 영상 주소, 검색어, 푸시 토큰. Google의 약관이 정한 기간 동안 다뤄요.',
            'Apple (미국, apple.com) — 로그인 확인과 iOS 알림 전달. 계정의 이메일과 이름(Apple로 로그인할 때), 푸시 토큰. Apple의 약관이 정한 기간 동안 다뤄요.',
            'Resend (미국, resend.com) — 문의 전달과 재노출 메일 발송. 계정 이메일, 문의 내용, 재노출 콘텐츠의 제목과 출처. 메일을 보내고 발송 기록을 남기는 동안 다뤄요.',
            'Expo (미국, expo.dev) — 앱 알림 발송. 푸시 토큰. 알림을 보내는 동안만 다뤄요.',
            'RevenueCat (미국, revenuecat.com) — 구독 상태 확인. 계정의 식별 번호와 구독 상태. RevenueCat의 약관이 정한 기간 동안 보관해요.',
            'Paddle (영국, paddle.com) — 웹 결제와 그에 따른 세금·영수증 처리. 결제 화면에 넣은 이메일과 결제 정보, 계정의 식별 번호. Paddle은 판매자로서 법이 정한 기간 동안 결제 기록을 보관해요.',
            '옮기는 것을 원하지 않으면 서비스를 쓰지 않거나 계정을 삭제하면 돼요. 이 업체들 없이는 서비스를 제공할 수 없어서, 옮기는 것만 따로 거부할 수는 없어요. 재노출 메일과 알림은 설정에서 끄면 보내지 않아요.',
          ],
        },
        {
          heading: '보관 기간',
          paragraphs: [
            '저장한 콘텐츠와 그 본문, 요약, 메모는 직접 지우거나 계정을 삭제할 때까지 보관해요. 삭제한 콘텐츠는 휴지통으로 가고, 휴지통에서 완전히 지우거나 계정을 삭제할 때까지 남아요. 시간이 지났다고 자동으로 지우지 않아요.',
            '저장·검색·재노출에서 한 행동의 기록은 남긴 날부터 1년 동안 보관해요.',
            '문의는 받은 날부터 1년 동안 보관한 뒤 지워요. 운영자에게 메일로 전달된 문의는 운영자의 메일함에 따로 남아요.',
            '대기 명단의 이메일과 설문 답은 받은 날부터 1년 동안 보관한 뒤 지워요. 그 전에 지우고 싶으면 아래 연락처로 알려 주세요.',
            '보관 기간이 끝났거나 지운 것은 데이터베이스에서 삭제해요. 호스팅 업체의 백업에 남은 사본은 그 업체의 백업 주기에 따라 지워져요.',
          ],
        },
        {
          heading: '계정 삭제',
          paragraphs: [
            '계정을 삭제하면 계정, 저장한 콘텐츠(휴지통 포함), 본문, 요약, 메모, 문의, 행동 기록을 바로 지워요. 유예 기간이 없고 되돌릴 수 없어요. 남는 것은 아래에 적은 것뿐이에요.',
            'AI 처리에 든 비용의 기록(모델, 토큰 수, 비용)은 계정·콘텐츠와의 연결을 끊은 채로 남아요. 본문과 요약은 들어 있지 않아요.',
            '누구나 볼 수 있는 공개 페이지를 서버가 직접 읽어 만든 요약과 검색용 벡터는, 같은 페이지를 저장한 다른 사람에게도 쓰려고 따로 보관해요. 여기에는 계정도 주소도 본문도 남지 않고, 계정을 삭제해도 지워지지 않아요. 확장 프로그램이나 앱이 보낸 본문으로 만든 것은 함께 쓰지 않아요.',
            '대기 명단에 등록했던 정보는 계정과 따로라서 계정을 삭제해도 함께 지워지지 않아요.',
          ],
        },
        {
          heading: '내 정보에 대한 권리',
          paragraphs: [
            '언제든 내 정보를 보고, 고치고, 지우고, 처리를 멈춰 달라고 요청할 수 있어요. 이름은 마이페이지에서 고칠 수 있고, 저장한 것은 마이페이지의 데이터 내보내기로 받아 볼 수 있고, 계정 삭제로 모두 지울 수 있어요.',
            '그 밖의 요청은 아래 연락처로 보내 주세요. 받은 날부터 10일 안에 답해요. 법정대리인이나 위임받은 분도 요청할 수 있어요.',
          ],
        },
        {
          heading: '쿠키',
          paragraphs: [
            '웹에서는 로그인 상태를 유지하는 쿠키 하나만 써요. 광고나 추적에 쓰는 쿠키는 없어요. 브라우저 설정에서 쿠키를 막을 수 있지만, 그러면 로그인이 유지되지 않아요.',
          ],
        },
        {
          heading: '안전하게 지키는 방법',
          paragraphs: [
            '모든 통신을 암호화(HTTPS)해요. 비밀번호는 받지도 보관하지도 않아요. 데이터베이스는 호스팅 업체가 암호화해 보관하고, 운영자만 접근할 수 있어요.',
          ],
        },
        {
          heading: '어린이',
          paragraphs: [
            '만 14세 미만은 Rebomi를 쓸 수 없어요. 만 14세 미만의 정보를 알면서 받지 않고, 받은 것을 알게 되면 바로 지워요.',
          ],
        },
        {
          heading: '개인정보 보호책임자와 도움받을 곳',
          paragraphs: [
            '이 서비스의 운영자가 개인정보 보호책임자예요. 개인정보에 관한 문의와 불만은 아래 연락처로 보내 주세요.',
            '개인정보 침해로 도움이 필요하면 개인정보침해신고센터(privacy.kisa.or.kr, 국번 없이 118)나 개인정보분쟁조정위원회(www.kopico.go.kr, 1833-6972)에 문의할 수 있어요.',
          ],
        },
        {
          heading: '방침의 변경',
          paragraphs: [
            '이 방침을 바꿀 때는 시행하기 7일 전에 이 페이지에 알려요. 수집하는 것이나 쓰는 목적처럼 중요한 것이 바뀔 때는 30일 전에 알려요.',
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
            '만 14세 이상이어야 가입할 수 있어요.',
          ],
        },
        {
          heading: '저장한 것',
          paragraphs: [
            '저장한 것은 본인의 것이고 다른 사용자에게 보이지 않아요. 서비스를 제공하는 데 필요한 만큼 보관하고 처리하는 것을 허락해 주세요. 무엇을 어떻게 처리하는지는 개인정보처리방침에 있어요.',
          ],
        },
        {
          heading: 'AI가 만든 요약',
          paragraphs: [
            '요약과 검색 결과는 AI가 만들어서 틀리거나 빠진 것이 있을 수 있어요. 중요한 내용은 원문에서 확인해 주세요.',
          ],
        },
        {
          heading: '요금제',
          paragraphs: [
            `가입하면 14일 동안 모든 기능을 체험할 수 있어요. 그 뒤에는 유료(월 ${MONTHLY_PRICE} 구독)로 쓸 수 있어요. 체험이나 구독이 끝나고 결제하지 않으면 계정이 읽기 전용이 돼요. 저장한 것을 보고 찾고 내보낼 수는 있지만 새로 저장할 수는 없어요. 저장한 것은 그대로 남아요.`,
          ],
        },
        {
          heading: '결제, 갱신, 해지',
          paragraphs: [
            '구독은 한 달 치를 미리 결제하고, 해지하기 전까지 매달 자동으로 갱신돼요. 웹에서는 판매 대행사인 Paddle이 판매자(Merchant of Record)로서 결제를 처리하고, 앱에서는 App Store나 Google Play가 처리해요.',
            '언제든 결제한 곳에서 해지할 수 있어요. 해지해도 결제한 기간이 끝날 때까지 쓸 수 있고, 더 결제되지 않아요.',
          ],
        },
        {
          heading: '환불',
          paragraphs: [
            `웹에서 결제한 구독은 결제한 날부터 ${REFUND_DAYS}일 안에 요청하면 전액 환불해요. 앱에서 결제한 구독의 환불은 Apple과 Google이 정해요. 자세한 것은 환불 정책에 있어요.`,
            '법이 소비자에게 보장하는 청약철회 권리는 이 약관과 상관없이 그대로 있어요.',
          ],
        },
        {
          heading: '하면 안 되는 것',
          paragraphs: [
            '법을 어기거나 서비스와 다른 사람에게 해를 끼치는 데 쓰면 안 돼요.',
            '어기면 미리 알린 뒤에 이용을 제한하거나 계정을 닫을 수 있어요. 급한 경우에는 먼저 제한하고 바로 알려요.',
          ],
        },
        {
          heading: '서비스의 변경과 중단',
          paragraphs: [
            '기능을 바꾸거나 점검하느라 서비스를 잠시 멈출 수 있어요. 미리 알 수 있는 경우에는 미리 알려요.',
            '서비스를 끝내게 되면 30일 전에 알리고, 그동안 저장한 것을 내보낼 수 있게 해요. 이미 결제한 기간 가운데 쓰지 못하게 된 부분은 환불해요.',
          ],
        },
        {
          heading: '변경과 종료',
          paragraphs: [
            '약관을 바꿀 때는 시행하기 7일 전에 이 페이지에 알려요. 이용자에게 불리하거나 중요한 변경은 30일 전에 알리고, 계정 이메일로도 알려요. 바뀐 약관에 동의하지 않으면 계정을 삭제하고 그만 쓸 수 있어요.',
            '언제든 그만 쓰고 계정을 삭제할 수 있어요.',
          ],
        },
        {
          heading: '책임의 범위',
          paragraphs: [
            'Rebomi는 지금 있는 그대로 제공해요. 저장한 것은 원문을 대신하지 않고, 원문 페이지가 바뀌거나 없어지는 것은 저희가 막을 수 없어요.',
            '저희의 고의나 중대한 과실로 생긴 손해는 제한 없이 책임져요. 그 밖의 경우에 저희가 배상하는 금액은, 법이 허용하는 범위에서, 손해가 생기기 전 12개월 동안 Rebomi에 결제한 금액까지예요. 개인정보 보호법에 따른 책임처럼 법이 제한하지 못하게 한 책임에는 이 한도를 적용하지 않아요.',
            '천재지변처럼 저희가 어찌할 수 없는 일로 서비스를 제공하지 못한 것은 책임지지 않아요.',
          ],
        },
        {
          heading: '준거법과 분쟁',
          paragraphs: [
            '이 약관은 대한민국 법을 따라요. 분쟁이 생기면 먼저 아래 연락처로 알려 주세요. 소송은 민사소송법에 따른 관할 법원에서 해요.',
            '한국 밖에 사는 소비자라면, 사는 나라의 법이 소비자에게 보장하는 보호를 그대로 받고, 사는 나라의 법원에 소송을 낼 수 있어요.',
          ],
        },
      ],
      refund: [
        {
          heading: '웹에서 결제한 구독',
          paragraphs: [
            `결제한 날부터 ${REFUND_DAYS}일 안에 요청하면 그 결제를 전액 환불해요. 이유는 묻지 않아요.`,
          ],
        },
        {
          heading: '요청하는 방법',
          paragraphs: [
            '아래 연락처로 계정 이메일을 적어 보내 주세요. 웹 결제는 Paddle이 처리하고, 환불은 결제한 수단으로 돌아가요.',
          ],
        },
        {
          heading: '환불되면',
          paragraphs: ['구독이 바로 끝나고 계정이 읽기 전용이 돼요. 저장한 것은 그대로 남아요.'],
        },
        {
          heading: `${REFUND_DAYS}일이 지난 뒤`,
          paragraphs: [
            `${REFUND_DAYS}일이 지난 결제는 환불하지 않아요. 해지하면 결제한 기간이 끝날 때까지 쓸 수 있어요.`,
          ],
        },
        {
          heading: '앱에서 결제한 구독',
          paragraphs: [
            'App Store나 Google Play에서 결제한 구독의 환불은 Apple과 Google이 정하고 처리해요. 각 스토어에 요청해 주세요.',
          ],
        },
      ],
      pricing: [
        {
          heading: '무료 체험 — 14일',
          paragraphs: ['가입한 날부터 14일 동안 모든 기능을 써요. 카드를 등록하지 않아요.'],
        },
        {
          heading: `유료 — 월 ${MONTHLY_PRICE}`,
          paragraphs: [
            '저장, 재노출, AI 요약(월 1,000개까지), 의미 검색, 북마크 가져오기를 써요. 매달 결제되고 언제든 해지할 수 있어요. 현지 통화와 세금은 결제 화면에 표시돼요.',
          ],
        },
        {
          heading: '체험이나 구독이 끝나면',
          paragraphs: [
            '계정이 읽기 전용이 돼요. 저장한 것을 보고 찾고 내보낼 수는 있지만 새로 저장할 수는 없어요. 저장한 것은 그대로 남아요.',
          ],
        },
        {
          heading: '환불',
          paragraphs: [
            `웹에서 결제한 구독은 결제한 날부터 ${REFUND_DAYS}일 안에 요청하면 전액 환불해요. 환불 정책을 봐 주세요.`,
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
    titles: {
      privacy: 'Privacy policy',
      terms: 'Terms of service',
      refund: 'Refund policy',
      pricing: 'Pricing',
    },
    date: 'Effective 23 December 2026',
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
            'If you joined the pre-launch waitlist, which ran until December 2026, we received your email, your survey answers, and the campaign link you arrived from (if any). We no longer take waitlist sign-ups.',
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
          heading: 'What we use it for',
          paragraphs: [
            'Only to create your account and confirm who you are, to keep what you save and show and find it for you, to write summaries, to check your subscription, to answer your inquiries, and to find errors and fix the service.',
            'We don’t use it for advertising and we don’t sell it. Apart from the providers listed below, who process it for us, we don’t share it with anyone unless the law requires it.',
          ],
        },
        {
          heading: 'Who else processes it',
          paragraphs: [
            'To write summaries and build search vectors, we send the first part of the page text and the title to the Google Gemini API. For YouTube videos, we send the video’s address. On a plan without summaries and semantic search, nothing is sent.',
            'When you search, we also send your search words to the Google Gemini API. We don’t store them on our servers. On a plan without semantic search, nothing is sent.',
            'We don’t use what you save to train AI. We use Gemini through its paid API, and Google’s terms for the paid API say that what we send isn’t used to train Google’s models.',
            'Messages from the contact form are forwarded to the operator by email through Resend, a mail delivery service. That email contains your message and your account email.',
            'If you turn on email in your resurfacing settings, we send the titles and sources of your resurfaced items to your account email through Resend. You can turn it off from the unsubscribe link at the bottom of the email or in your resurfacing settings.',
            'If you allow notifications in the app, we keep that device’s push token. Resurfacing notifications go to your device through Expo’s push service and then Google or Apple. They don’t contain the titles or contents of what you saved. We delete the token when you sign out, or the next time you open the app after turning off notification permission in your device settings.',
            'Google or Apple confirms who you are when you sign in.',
            'Payment for a paid subscription is handled by Paddle on the web, and by the App Store or Google Play in the apps. Your card details never reach us. When you pay on the web, Paddle receives the email and payment details you enter at checkout. To check your subscription status we send your account’s ID number to RevenueCat, a subscription management service. That number isn’t your email or name.',
            'Our servers run on Railway, our database on Supabase, and our web pages on Vercel. Your account and everything you save are kept in the Supabase database.',
          ],
        },
        {
          heading: 'Where your information goes',
          paragraphs: [
            'Rebomi is run from South Korea, and the providers above are outside it. Using them is necessary to provide the service to you, so under Korea’s Personal Information Protection Act (Article 28-8(1)(3)) we tell you here rather than ask for separate consent. Information travels over encrypted connections (HTTPS) each time you use the service.',
            'Supabase (United States, supabase.com) — database storage. Your account email and name, what you save with its text, summaries and notes, your settings, activity records, inquiries and push tokens. Kept until you delete it or its retention period ends.',
            'Railway (United States, railway.com) — running our servers. The information above passes through while our servers handle it. Handled only while a request is processed.',
            'Vercel (United States, vercel.com) — serving web pages and counting landing-page visits. Connection details (IP address, browser type). Handled only while a request is processed.',
            'Google (United States, google.com) — sign-in, summaries and search (Gemini API), and delivering Android notifications. Your account email and name (when you sign in with Google), the first part of the page text and the title, YouTube video addresses, search words and push tokens. Handled for the period set by Google’s terms.',
            'Apple (United States, apple.com) — sign-in and delivering iOS notifications. Your account email and name (when you sign in with Apple) and push tokens. Handled for the period set by Apple’s terms.',
            'Resend (United States, resend.com) — forwarding inquiries and sending resurfacing emails. Your account email, your message, and the titles and sources of resurfaced items. Handled while the email is sent and its delivery record is kept.',
            'Expo (United States, expo.dev) — sending app notifications. Push tokens. Handled only while a notification is sent.',
            'RevenueCat (United States, revenuecat.com) — checking your subscription. Your account’s ID number and subscription status. Kept for the period set by RevenueCat’s terms.',
            'Paddle (United Kingdom, paddle.com) — web payments, with the tax and receipts that go with them. The email and payment details you enter at checkout, and your account’s ID number. As the seller, Paddle keeps payment records for as long as the law requires.',
            'If you don’t want your information to go to these providers, don’t use the service, or delete your account. We can’t run the service without them, so you can’t refuse the transfer on its own. Resurfacing emails and notifications stop when you turn them off in settings.',
          ],
        },
        {
          heading: 'How long we keep it',
          paragraphs: [
            'Things you save, with their text, summaries and notes, are kept until you delete them or delete your account. Things you delete go to the trash and stay there until you remove them for good or delete your account. We don’t delete them automatically after a set time.',
            'Records of what you do when saving, searching and revisiting are kept for one year from the day they’re made.',
            'Inquiries are kept for one year from the day we receive them, then deleted. An inquiry forwarded to the operator by email also remains in the operator’s mailbox.',
            'Waitlist emails and survey answers are kept for one year from the day we receive them, then deleted. To have yours deleted sooner, use the contact below.',
            'When a retention period ends or you delete something, we delete it from the database. Copies left in our hosting provider’s backups are removed on that provider’s backup cycle.',
          ],
        },
        {
          heading: 'Deleting your account',
          paragraphs: [
            'When you delete your account, we remove your account, everything you saved (including the trash), page text, summaries, notes, inquiries and activity records right away. There is no grace period and it can’t be undone. Only what’s listed below is kept.',
            'Records of what AI processing cost (model, token counts, cost) remain, with their link to your account and content removed. They contain no page text or summaries.',
            'Summaries and search vectors that our server makes by reading a public page itself are also kept separately, so they can be reused for other people who save the same page. That copy holds no account, address or page text, and isn’t removed when you delete your account. Anything made from text sent by the extension or the app is never shared.',
            'A past waitlist sign-up is separate from your account and isn’t removed when you delete your account.',
          ],
        },
        {
          heading: 'Your rights',
          paragraphs: [
            'You can ask at any time to see, correct or delete your information, or to have us stop processing it. You can change your name in your account, download what you saved with the data export in your account, and remove everything by deleting your account.',
            'For anything else, write to the contact below and we’ll answer within 10 days. Depending on where you live, you may also have the right to receive your information in a portable form, to object to how we use it, to withdraw consent you gave, and to complain to your local data protection authority.',
          ],
        },
        {
          heading: 'Legal bases (EEA and UK)',
          paragraphs: [
            'If you live in the European Economic Area or the United Kingdom: we process your account, what you save, and your subscription because it’s necessary for our contract with you; we keep activity records and connection details because of our legitimate interest in keeping the service working and secure; and we send resurfacing emails and notifications only with your consent, which you can withdraw in settings at any time.',
          ],
        },
        {
          heading: 'Cookies',
          paragraphs: [
            'On the web we use a single cookie, to keep you signed in. There are no advertising or tracking cookies. You can block cookies in your browser settings, but then you won’t stay signed in.',
          ],
        },
        {
          heading: 'How we protect it',
          paragraphs: [
            'All connections are encrypted (HTTPS). We never receive or store your password. The database is stored encrypted by our hosting provider, and only the operator can access it.',
          ],
        },
        {
          heading: 'Children',
          paragraphs: [
            'Rebomi isn’t for anyone under 14, or under the age at which you can agree to this on your own where you live (up to 16 in parts of the EEA). We don’t knowingly collect information from children under that age, and we delete it as soon as we learn we have.',
          ],
        },
        {
          heading: 'Who is responsible',
          paragraphs: [
            'The operator named below is the controller of your information and the person responsible for protecting it. Send privacy questions and complaints to the contact below.',
          ],
        },
        {
          heading: 'Changes to this policy',
          paragraphs: [
            'When this policy changes, we post the change on this page 7 days before it takes effect. For important changes, such as what we collect or what we use it for, we post it 30 days before.',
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
            'You must be at least 14 to sign up, or older if the law where you live sets a higher age for agreeing to this on your own (up to 16 in parts of the EEA).',
          ],
        },
        {
          heading: 'What you save',
          paragraphs: [
            'What you save is yours, and other users can’t see it. You allow us to store and process it as needed to run the service for you. The privacy policy explains what we process and how.',
          ],
        },
        {
          heading: 'AI summaries',
          paragraphs: [
            'Summaries and search results are made by AI and can be wrong or incomplete. For anything important, check the original.',
          ],
        },
        {
          heading: 'Plans',
          paragraphs: [
            `When you sign up you get a 14-day trial with every feature. After that, Rebomi is a paid monthly subscription at ${MONTHLY_PRICE} a month. If a trial or subscription ends without payment, your account becomes read-only: you can still view, search and export what you saved, but you can’t save anything new. What you saved is kept.`,
          ],
        },
        {
          heading: 'Payment, renewal and cancelling',
          paragraphs: [
            'A subscription is paid a month in advance and renews automatically each month until you cancel. On the web, our reseller Paddle is the merchant of record and handles payment; in the apps, the App Store or Google Play does.',
            'You can cancel any time where you subscribed. You keep access until the end of the period you paid for, and you aren’t charged again.',
          ],
        },
        {
          heading: 'Refunds',
          paragraphs: [
            `For a subscription bought on the web, ask within ${REFUND_DAYS} days of a payment and we refund it in full. Refunds for subscriptions bought in the apps are decided by Apple and Google. The refund policy has the details.`,
            'Any right the law gives you as a consumer to withdraw from a purchase stays in place regardless of these terms.',
          ],
        },
        {
          heading: 'What you may not do',
          paragraphs: [
            'Don’t use the service to break the law or to harm it or other people.',
            'If you do, we may limit your use or close your account after telling you first. In urgent cases we may limit it first and tell you right away.',
          ],
        },
        {
          heading: 'Changes and interruptions to the service',
          paragraphs: [
            'We may change features, or pause the service briefly for maintenance. When we can know in advance, we tell you in advance.',
            'If we ever close the service, we’ll tell you 30 days before and let you export what you saved during that time. We’ll refund the part of any period you paid for that you can no longer use.',
          ],
        },
        {
          heading: 'Changes and ending',
          paragraphs: [
            'When these terms change, we post the change on this page 7 days before it takes effect. If the change is important or works against you, we post it 30 days before and also email your account address. If you don’t agree to the new terms, you can delete your account and stop using Rebomi.',
            'You can stop using Rebomi and delete your account at any time.',
          ],
        },
        {
          heading: 'Limits of our responsibility',
          paragraphs: [
            'Rebomi is provided as it is. What you save doesn’t replace the original, and we can’t prevent an original page from changing or disappearing.',
            'We are fully responsible for harm caused by our intent or gross negligence. In other cases, to the extent the law allows, what we pay is limited to the amount you paid for Rebomi in the 12 months before the harm occurred. This limit doesn’t apply to any responsibility the law doesn’t allow us to limit, such as under personal data protection law.',
            'We aren’t responsible for failing to provide the service because of events beyond our control, such as natural disasters.',
          ],
        },
        {
          heading: 'Governing law and disputes',
          paragraphs: [
            'These terms are governed by the law of the Republic of Korea. If there’s a dispute, please contact us first using the contact below. Lawsuits go to the court that has jurisdiction under Korea’s Civil Procedure Act.',
            'If you’re a consumer living outside Korea, you keep the protections that the law of your country guarantees to consumers, and you may bring a claim in the courts of the country where you live.',
          ],
        },
      ],
      refund: [
        {
          heading: 'Subscriptions bought on the web',
          paragraphs: [
            `Ask within ${REFUND_DAYS} days of a payment and we refund that payment in full. You don’t need to give a reason.`,
          ],
        },
        {
          heading: 'How to ask',
          paragraphs: [
            'Email the contact below and include your account email. Web payments are handled by Paddle, and the refund goes back to the payment method you used.',
          ],
        },
        {
          heading: 'After a refund',
          paragraphs: [
            'Your subscription ends right away and your account becomes read-only. What you saved is kept.',
          ],
        },
        {
          heading: `After ${REFUND_DAYS} days`,
          paragraphs: [
            `We don’t refund payments older than ${REFUND_DAYS} days. If you cancel, you keep access until the end of the period you paid for.`,
          ],
        },
        {
          heading: 'Subscriptions bought in the apps',
          paragraphs: [
            'Refunds for subscriptions bought through the App Store or Google Play are decided and handled by Apple and Google. Please ask them.',
          ],
        },
      ],
      pricing: [
        {
          heading: 'Free trial — 14 days',
          paragraphs: ['Every feature, for 14 days from sign-up. No card needed.'],
        },
        {
          heading: `Paid — ${MONTHLY_PRICE} a month`,
          paragraphs: [
            'Saving, resurfacing, AI summaries (up to 1,000 a month), search by meaning, and bookmark import. Billed monthly; cancel any time. Your local currency and any tax are shown at checkout.',
          ],
        },
        {
          heading: 'When a trial or subscription ends',
          paragraphs: [
            'Your account becomes read-only: you can still view, search and export what you saved, but you can’t save anything new. What you saved is kept.',
          ],
        },
        {
          heading: 'Refunds',
          paragraphs: [
            `For a subscription bought on the web, ask within ${REFUND_DAYS} days of a payment and we refund it in full. See the refund policy.`,
          ],
        },
      ],
    },
    operator: 'Operator',
    contact: 'Contact',
  },
}
