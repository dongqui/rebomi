import type {
  AuthProvider,
  ExtractionLevel,
  PlanName,
  ResurfacingFrequency,
  SubscriptionStore,
} from '@rebomi/api-contract'

/**
 * 화면 문구. 로그인 화면은 디자인 RebomiLogin, 홈·검색과 탭은 RebomiMobile, 마이페이지는 RebomiAccount, 요금제는 RebomiPlan, 문의 폼은 RebomiContact, 보관함은 RebomiLibrary의 것이다.
 * 기기 언어가 한국어면 한국어, 아니면 영어.
 *
 * 웹(`apps/web/src/shell/copy.ts`)과 같은 뜻의 문구는 같은 말로 맞춘다. 두 곳이 문구를
 * 공유하는 패키지는 두지 않았다 — 화면마다 필요한 말이 다르고, 저장일 표기는 기기의
 * 자바스크립트 엔진이 지원하는 것이 달라 따로 만든다.
 */
/** 로그인 수단의 이름. 고유한 이름이라 두 언어에서 같다. */
const PROVIDER_NAMES: Record<AuthProvider, string> = { google: 'Google', apple: 'Apple' }
const providerName = (provider: AuthProvider): string => PROVIDER_NAMES[provider]

const ko = {
  /** 이 문구의 언어. 웹의 문서(약관·방침)를 같은 언어로 열 때 쓴다. */
  lang: 'ko' as 'ko' | 'en',
  login: {
    title: 'Rebomi에 로그인',
    sub: '저장해 두고 잊은 것들을 다시 만나 보세요.',
    google: 'Google로 계속하기',
    apple: 'Apple로 계속하기',
    // 약관 문구. `terms` 와 `privacy` 가 링크다 — 웹의 두 페이지를 브라우저로 연다.
    legal: {
      before: '계속하면 ',
      terms: '이용약관',
      between: '과 ',
      privacy: '개인정보 처리방침',
      after: '에 동의하게 돼요.',
    },
    errors: {
      generic: '로그인하지 못했어요. 다시 시도해 주세요.',
      emailNotVerified: '이메일이 확인되지 않은 계정이에요. 다른 계정으로 로그인해 주세요.',
      methodUnavailable: '지금은 이 로그인 방법을 쓸 수 없어요.',
    },
  },
  unreachable: '서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.',
  retry: '다시 시도하기',
  signOut: '로그아웃',
  tabs: { nav: '주요 메뉴', home: '홈', search: '검색', library: '보관함' },
  // 마이페이지 (디자인 RebomiAccount). 웹(`copy.ts` 의 `account`)과 같은 말이다.
  account: {
    title: '마이페이지',
    back: '뒤로',
    loadFailed: '계정 정보를 불러오지 못했어요. 다시 시도해 주세요.',
    edit: '고치기',
    nameLabel: '이름',
    save: '저장',
    cancel: '취소',
    nameHint: '50자까지 쓸 수 있어요.',
    nameEmpty: '이름을 입력해 주세요.',
    saveFailed: '저장하지 못했어요. 다시 시도해 주세요.',
    // 이메일 아래의 로그인 수단 줄 (디자인의 `signedWith`, mypage.md MY-8). 수단이 둘이면 붙은
    // 순서대로 한 줄에 적는다 — 둘일 때의 문구("Google, Apple로 로그인함")는 디자인에 없다.
    signedWith: (providers: readonly AuthProvider[]) =>
      `${providers.map(providerName).join(', ')}로 로그인함`,
    // 화면 맨 아래의 버전 줄 (디자인의 `version`). `version` 은 앱 설정의 버전이다.
    version: (version: string) => `버전 ${version}`,
    subTitle: '구독',
    // 고객센터 묶음. 디자인의 "도움말" 줄은 두지 않는다 (제품 결정). 약관과 방침은 웹의 페이지를 연다.
    supportTitle: '고객센터',
    contact: '문의하기',
    terms: '이용약관',
    privacy: '개인정보 처리방침',
    // 재노출 묶음 (디자인 RebomiAccount). 재노출 설정(RebomiSettings)으로 들어가는 줄이다.
    resurfacingTitle: '재노출',
    resurfacingSettings: '재노출 설정',
    // mypage.md MY-5의 이름이고 디자인과 같다. 결제하지 않고 쓰는 요금제는 없다 (billing.md BILL-1).
    plans: { read_only: '읽기 전용', trial: '체험', paid: '유료' } as Record<PlanName, string>,
    // 계정 삭제와 그 확인 (디자인 RebomiAccount, account.md ACC-5).
    deleteAccount: '계정 삭제',
    deleteTitle: '계정을 삭제할까요?',
    deleteDesc: '저장한 것과 메모, 요약이 모두 영구히 삭제돼요. 되돌릴 수 없어요.',
    // 자동 갱신 중인 구독이 있는 계정의 삭제 확인에 보이는 안내 (billing.md BILL-11). 결제한 곳마다 다르다.
    deleteSubscription: {
      paddle:
        '구독이 아직 갱신되고 있어요. 계정을 삭제해도 구독은 해지되지 않고 계속 결제돼요. 삭제하기 전에 웹의 구독 관리에서 해지해 주세요.',
      app_store:
        '구독이 아직 갱신되고 있어요. 계정을 삭제해도 구독은 해지되지 않고 계속 결제돼요. 삭제하기 전에 App Store에서 해지해 주세요.',
      play_store:
        '구독이 아직 갱신되고 있어요. 계정을 삭제해도 구독은 해지되지 않고 계속 결제돼요. 삭제하기 전에 Google Play에서 해지해 주세요.',
      other:
        '구독이 아직 갱신되고 있어요. 계정을 삭제해도 구독은 해지되지 않고 계속 결제돼요. 삭제하기 전에 결제한 곳에서 해지해 주세요.',
    } as Record<SubscriptionStore, string>,
    // 확인 절차(계정 이메일 입력, account.md §4). 입력란의 이름과 버튼은 디자인의 것이다.
    deleteEmailLabel: '확인을 위해 계정 이메일을 입력해 주세요.',
    deleteConfirm: '삭제하기',
    deleteFailed: '계정을 삭제하지 못했어요. 다시 시도해 주세요.',
    deleteMismatch: '계정의 이메일과 달라요. 다시 확인해 주세요.',
    // 구독 카드의 설명 줄과 버튼 (디자인 RebomiAccount). 버튼은 요금제 화면을 연다.
    planLines: {
      /** 체험이나 구독이 끝나고 결제하지 않은 계정 (billing.md BILL-7). */
      readOnly: '체험이나 구독이 끝났어요. 저장한 것은 그대로 보고 찾을 수 있어요.',
      trial: (days: number) => `체험이 ${days}일 남았어요.`,
      // 구독 없이 유료인 계정(운영자가 준 것)에 쓴다.
      paid: '유료 플랜을 쓰고 있어요.',
      /** 스토어가 결제 실패를 알렸다 (디자인의 `issue`). */
      issue: '결제에 문제가 있어요. 결제 수단을 확인해 주세요.',
      /** `day` 는 `saved.date` 로 만든, 해까지 적은 날짜다. */
      renews: (day: string) => `${day}에 갱신돼요.`,
      ends: (day: string) => `${day}에 끝나요. 더 결제되지 않아요.`,
    },
    seePlans: '플랜 보기',
    /** 읽기 전용 계정의 버튼. */
    subscribe: '구독하기',
    manageSubscription: '구독 관리',
  },
  // 요금제 (디자인 RebomiPlan의 앱 화면, billing.md BILL-4). 문구는 디자인과 같다 — 스토어의 구독
  // 고지(`buyDesc`, `storeNote`)만 디자인과 다르고, 그 자리에 적어 두었다.
  plan: {
    title: '요금제',
    sub: '가입하면 14일 동안 모든 기능을 써 볼 수 있어요. 그 뒤에는 구독하면 계속 쓸 수 있어요.',
    loadFailed: '요금제를 불러오지 못했어요. 다시 시도해 주세요.',
    nowTitle: '지금 요금제',
    /** 쓴 수의 이름. 유료에만 보인다 — 체험에는 한도가 없어 사용량을 보이지 않는다. */
    usage: '이번 달 AI 요약',
    /** 날짜의 월과 일. 갱신일·끝나는 날에 쓴다. */
    monthDay: (date: Date) => `${date.getMonth() + 1}월 ${date.getDate()}일`,
    daysLeft: (days: number) => `${days}일 남음`,
    renews: (day: string) => `${day}에 갱신`,
    ends: (day: string) => `${day}에 끝남`,
    lines: {
      read_only:
        '체험이나 구독이 끝났어요. 저장한 것은 그대로 보고 찾을 수 있지만, 새로 저장할 수는 없어요.',
      trial:
        '가입하고 14일 동안 모든 기능을 한도 없이 쓸 수 있어요. 끝나고 구독하지 않으면 읽기 전용이 돼요.',
      paid: 'AI 요약과 의미 검색, 북마크 가져오기를 쓰고 있어요.',
    } as Record<PlanName, string>,
    over: '이번 달 한도를 다 썼어요. 새로 저장한 것은 기다렸다가 다음 달 한도가 돌아오면 요약해요.',
    ending: (day: string) =>
      `해지했어요. ${day}까지는 모든 기능을 쓰고, 그 뒤로 읽기 전용이 돼요. 저장한 것은 그대로 보고 찾을 수 있지만, 새로 저장할 수는 없어요.`,
    manage: '구독 관리',
    // 여기부터 `buyTitle` 앞까지: 구독 정보는 architecture §7이 정했다.
    billingIssue: '결제에 문제가 있어요. 결제한 곳에서 결제 수단을 확인해 주세요.',
    paidAt: {
      app_store: 'App Store에서 결제한 구독이에요.',
      play_store: 'Google Play에서 결제한 구독이에요.',
      paddle: '웹에서 결제한 구독이에요.',
      other: '',
    } as Record<SubscriptionStore, string>,
    // 이 기기의 스토어에서 결제하지 않은 구독은 앱에서 관리할 수 없다 — 어디서 하는지만 알린다.
    manageElsewhere: {
      app_store: 'iPhone이나 iPad의 App Store 구독 관리에서 해지하거나 결제 수단을 바꿀 수 있어요.',
      play_store: 'Google Play의 구독 관리에서 해지하거나 결제 수단을 바꿀 수 있어요.',
      paddle: '해지와 결제 수단 변경은 Rebomi 웹에서 할 수 있어요. 앱에서는 할 수 없어요.',
      other: '이 구독은 결제한 곳에서 관리할 수 있어요.',
    } as Record<SubscriptionStore, string>,
    buyTitle: '구독하기',
    /** `price` 는 스토어가 준 현지 가격 문자열이다. 디자인의 자리 표시("가격 미정")를 대신한다. */
    price: (price: string) => `월 ${price}`,
    // 디자인은 "매달 결제돼요"다. 자동으로 갱신된다는 것을 밝힌다 (스토어의 구독 표시 규칙).
    buyDesc: '매달 자동으로 결제돼요. 언제든 해지할 수 있어요.',
    subscribe: '구독하기',
    // 디자인은 "스토어 계정으로 결제해요."뿐이다. 어디서 해지하는지를 더했다 (스토어의 구독 표시 규칙).
    storeNote: {
      ios: 'Apple 계정으로 결제해요. 해지는 App Store의 구독 관리에서 할 수 있어요.',
      android: 'Google Play 계정으로 결제해요. 해지는 Google Play의 구독 관리에서 할 수 있어요.',
    },
    failed: '결제하지 못했어요. 요금제는 그대로예요.',
    restore: '구매 복원',
    terms: '이용약관',
    privacy: '개인정보 처리방침',
    preparing: '앱 내 결제를 준비하고 있어요.',
    priceUnreadable: '스토어에서 가격을 불러오지 못했어요. 다시 시도해 주세요.',
    confirming: '결제를 확인하고 있어요.',
    reflecting: '결제는 됐어요. 요금제에 반영하는 중이에요. 잠시 후 다시 확인해 주세요.',
    recheck: '다시 확인',
    purchased: '구독을 시작했어요.',
    restored: '구독을 복원했어요.',
    restoreFailed: '구매를 복원하지 못했어요. 다시 시도해 주세요.',
    nothingToRestore: '이 스토어 계정에 복원할 구독이 없어요.',
    pending: '결제가 아직 끝나지 않았어요. 스토어의 안내에 따라 마치면 요금제가 바뀌어요.',
    cmpTitle: '요금제 비교',
    // 비교표는 체험·유료 두 열이다 (디자인 RebomiPlan).
    trial: '체험',
    paid: '유료',
    rows: {
      saving: '저장',
      keyword: '키워드 검색',
      resurfacing: '다시 보여주기',
      ai: 'AI 요약 · 의미 검색',
      import: '북마크 가져오기',
    },
    unlimited: '제한 없음',
    yes: '가능',
    /** 체험의 AI 요약·의미 검색: 한도가 없다. */
    noLimit: '한도 없음',
    /**
     * 유료의 AI 월 한도. `limit` 은 세 자리마다 쉼표를 넣은 수다 — 디자인은 "월 1,000개"이고, 수는
     * 화면이 넣는다 (`plan-view.ts` 의 `paidMonthlyLimit`).
     */
    aiPaid: (limit: string) => `월 ${limit}개`,
    /** 비교표 아래의 안내: 체험이 끝난 뒤와, 가져온 북마크는 월 한도에 세지 않는다는 것. */
    afterTrialNote: (limit: string) =>
      `14일 체험이 끝나고 구독하지 않으면 읽기 전용이 돼요. 저장한 것은 그대로 보고 찾을 수 있지만, 새 저장과 다시 보여주기는 멈춰요. 가져온 북마크는 월 ${limit}개에 세지 않아요.`,
  },
  // 읽기 전용 계정의 안내 (디자인 RebomiMobile·rebomi-kit, billing.md BILL-7). 체험이나 구독이 끝나고
  // 결제하지 않은 계정이다. 홈의 안내 카드와, 서버가 거부한 저장·변경의 이유다. 웹(`copy.ts` 의
  // `readOnly`)과 같은 말이다.
  readOnly: {
    title: '체험이나 구독이 끝났어요',
    desc: '저장해 둔 것은 그대로 보고 찾을 수 있어요. 새로 저장하기와 다시 보여주기는 멈춰 있어요.',
    subscribe: '구독하기',
    /** 저장이 거부됐을 때 (공유 메뉴로 저장). */
    save: '체험이나 구독이 끝나서 새로 저장할 수 없어요.',
    // 재노출 설정과 재노출 카드의 동작이 거부됐을 때 쓴다.
    change: '체험이나 구독이 끝나서 바꿀 수 없어요.',
  },
  // 재노출 설정 (디자인 RebomiSettings의 앱 화면). 웹(`copy.ts` 의 `settings`)과 같은 말이다.
  settings: {
    title: '재노출 설정',
    sub: '저장한 것을 얼마나 자주 다시 보여드릴지 정해 주세요.',
    loadFailed: '재노출 설정을 불러오지 못했어요. 다시 시도해 주세요.',
    saveFailed: '저장하지 못했어요. 다시 시도해 주세요.',
    freqTitle: '얼마나 자주',
    frequencies: {
      off: { label: '끄기', desc: '다시 보여드리지 않아요.' },
      weekly: { label: '주 1회', desc: '월요일' },
      thrice_weekly: { label: '주 3회', desc: '월 · 수 · 금요일' },
      daily: { label: '매일', desc: '매일 아침' },
    } as Record<ResurfacingFrequency, { label: string; desc: string }>,
    freqNote: '한 번에 5개까지, 오전 8시에 골라 드려요.',
    foldTitle: '다시 보여줄 북마크 폴더',
    foldNote:
      '체크한 폴더의 북마크만 다시 보여드려요. 고르지 않은 폴더는 나오지 않아요. 직접 저장한 것은 늘 포함돼요.',
    /** 폴더의 콘텐츠 수. `grouped` 는 세 자리마다 쉼표를 넣은 수다. 영어는 하나일 때가 다르다. */
    folderCount: (grouped: string) => `${grouped}개`,
    folderCountOne: '1개',
    alertTitle: '알림',
    mail: '메일로도 받기',
    // 디자인은 "…com으로"다. 주소의 끝 글자에 따라 조사가 달라져 "주소로"로 적었다.
    mailDesc: (email: string | null) =>
      email ? `같은 날 ${email} 주소로 보내 드려요.` : '같은 날 계정 이메일로 보내 드려요.',
    alertOff: '재노출을 켜면 알림을 받을 수 있어요.',
  },
  // 푸시 권한 설명 (디자인 RebomiPushAsk). 앱에서 처음 저장한 직후에 한 번 뜬다.
  push: {
    title: '다시 보여드릴 때 알려드릴까요?',
    desc: 'Rebomi는 저장한 것이 쌓이기만 하지 않게 다시 보여드려요. 볼 것이 생기면 알림으로 알려드릴게요.',
    points: [
      '다시 보여드릴 것이 있을 때만, 하루에 한 번까지만 보내요.',
      '얼마나 자주 받을지는 설정에서 바꾸거나 끌 수 있어요.',
    ],
    allow: '알림 받기',
    later: '나중에',
    allowed: '알림을 켰어요.',
    deferred: '나중에 설정에서 켤 수 있어요.',
    // 디자인에 없는 문구다. Android의 알림 설정에 보이는 채널 이름이다.
    channel: '재노출 알림',
  },
  // 문의 폼 (디자인 RebomiContact의 앱 화면, mypage.md MY-6).
  contact: {
    title: '문의하기',
    sub: '불편한 점이나 바라는 점을 알려 주세요. 메일로 답해 드려요.',
    // 디자인은 "…com으로"다. 주소의 끝 글자에 따라 조사가 달라져 "주소로"로 적었다. 주소를 아직
    // 모르면(null) 주소 없이 적는다.
    replyTo: (email: string | null) =>
      email ? `${email} 주소로 답해 드려요.` : '답은 계정 이메일로 드려요.',
    label: '문의 내용',
    placeholder: '무엇을 도와드릴까요?',
    hint: '안 되는 것이 있으면 링크나 화면을 함께 적어 주세요.',
    tooLong: '2,000자 안으로 줄여 주세요.',
    send: '보내기',
    empty: '문의 내용을 입력해 주세요.',
    rateLimited: '잠시 뒤에 다시 보내 주세요.',
    failed: '문의를 보내지 못했어요. 다시 시도해 주세요.',
    sentTitle: '문의를 보냈어요',
    sentDesc: (email: string | null) =>
      email ? `${email} 주소로 답해 드릴게요.` : '계정 이메일로 답해 드릴게요.',
    backToAccount: '마이페이지로',
    writeAnother: '다른 문의 쓰기',
  },
  home: {
    recent: '최근 저장',
    /** 최근 저장의 제목 오른쪽 — 보관함 탭으로 간다. */
    seeAll: '전체 보기',
    loading: '불러오는 중이에요',
    retry: '다시 시도하기',
    more: '더 보기',
    openLabel: (title: string) => `원문 보기: ${title}`,
    firstTitle: '저장한 콘텐츠가 아직 없어요',
    firstDesc:
      '웹이나 브라우저 확장에서 링크를 저장하면 여기에 나타나요. 아래로 당기면 새로 받아 와요.',
    /** 공유 메뉴로 저장할 수 있는 기기(Android)의 안내. 디자인의 문구다. */
    firstDescShare:
      '다른 앱에서 공유 버튼을 누르고 Rebomi를 고르면 저장돼요. 시간이 지나면 여기에서 다시 보여드려요.',
    listFailed: '목록을 불러오지 못했어요. 다시 시도해 주세요.',
    refreshFailed: '새로 받아 오지 못했어요.',
    metadataPending: '처리 중',
    metadataFailed: '페이지 정보를 가져오지 못했어요',
  },
  resurfacing: {
    today: '오늘의 재발견',
    /** 목록 보기에서 제목 아래에 붙는 말 (디자인의 `sub`). */
    sub: '저장해 두고 잊고 있던 콘텐츠예요.',
    // 보기를 바꾸는 버튼의 이름은 누르면 바뀔 보기다 (RES-10, 디자인의 `viewLabel`).
    listView: '목록으로 보기',
    oneView: '하나씩 보기',
    /** 지금 몇 번째 카드인지 읽어 주는 말. */
    position: (index: number, total: number) => `${total}개 중 ${index}번째`,
    loadFailed: '오늘의 재발견을 불러오지 못했어요.',
    // 디자인은 왼쪽이 넘기기, 오른쪽이 보관이다. 보관을 없애면서 웹과 같이 다시 정했다 (2026-12-03).
    cardLabel: '지금 콘텐츠. 왼쪽으로 밀면 삭제하고 오른쪽으로 밀면 나중에 다시 봐요',
    hint: '밀어도 돼요. 왼쪽은 삭제, 오른쪽은 나중에 다시 보기예요.',
    skip: '넘기기',
    later: '나중에',
    laterLong: '나중에 다시 보기',
    del: '삭제',
    deleteLong: '삭제하기',
    more: '더 보기',
    stop: '재노출 중단',
    stopDesc: '홈에 다시 보여드리지 않아요. 콘텐츠는 그대로 있어요.',
    backLong: '이전 콘텐츠로 돌아가기',
    details: '자세히 보기',
    detailTitle: '자세히',
    close: '닫기',
    open: '원문 보기',
    aiSummary: 'AI 요약',
    labelPartial: 'AI 요약 · 본문 일부만 읽었어요',
    labelDead: '저장해 둔 AI 요약 · 원문은 사라졌어요',
    myNote: '내 메모',
    keyPoints: '핵심 내용',
    aiNote: 'AI가 본문에서 뽑았어요. 원문과 다를 수 있어요.',
    justOpened: '방금 열어 봄',
    opened: '열어 봄',
    sumPending: '요약을 준비하고 있어요. 제목과 출처는 먼저 볼 수 있어요.',
    sumFailed: '요약을 만들지 못했어요.\n제목과 출처를 보고 판단해 주세요.',
    noBody: '본문을 읽지 못했어요.\n제목과 주소만 저장돼 있어요.',
    deadNote: '원문 페이지가 사라져서 열 수 없어요. 저장해 둔 요약과 메모는 남아 있어요.',
    doneTitle: '오늘의 재발견을 마쳤어요',
    nextTime: '다음에 또 골라 둘게요.',
    doneSkipped: '넘긴 콘텐츠는 그대로 있어요. 다음에 또 골라 둘게요.',
    reviewSkipped: '넘긴 콘텐츠 다시 보기',
    openLibrary: '보관함 보기',
    /** 카드의 저장일: 얼마나 전에 저장했는지 (디자인 RbCard의 "3주 전 저장"). */
    savedToday: '오늘 저장',
    savedAgo: (count: number, unit: 'day' | 'week' | 'month' | 'year') =>
      `${count}${{ day: '일', week: '주', month: '달', year: '년' }[unit]} 전 저장`,
    count: (count: number) => `${count}개`,
    rowOpened: '원문을 열어 본 콘텐츠',
    rowLater: '나중에 다시 볼 콘텐츠',
    rowStopped: '다시 보여드리지 않을 콘텐츠',
    rowDeleted: '휴지통으로 옮긴 콘텐츠',
    noneTitle: '아직 다시 만나볼 콘텐츠가 없어요',
    noneDesc: '저장하고 일주일쯤 지나면 여기에서 다시 보여드려요.',
    msgLater: '다음에 다시 보여드릴게요',
    msgStop: '홈에 다시 보여드리지 않을게요',
    actionFailed: '처리하지 못했어요. 다시 시도해 주세요.',
    // 처리한 카드를 되돌리지 못했을 때 (Issue #208). 디자인의 공용 kit·웹과 같은 말이다.
    undoRoundPassed: '지난 재발견의 카드라서 되돌릴 수 없어요.',
    undoCardFailed: '휴지통에서 되살렸지만 카드는 되돌리지 못했어요.',
    // 회차를 처음 볼 때 한 번 권하는 메일 수신 (resurfacing.md §5 이메일). 문구는 웹 디자인
    // (RebomiWeb)의 것이다 — 모바일 디자인에는 이 카드가 없다.
    mailAskTitle: '메일로도 받아 보시겠어요?',
    mailAskDesc:
      '다시 보여드리는 날 아침에 계정 이메일로도 보내 드려요. 재노출 설정에서 언제든 끌 수 있어요.',
    mailAskAccept: '메일로 받기',
    mailAskDismiss: '괜찮아요',
    mailAskDone: '이제 메일로도 보내 드려요',
    mailAskDoneDesc: '재노출 설정에서 언제든 끌 수 있어요.',
    mailAskFailed: '저장하지 못했어요. 다시 시도해 주세요.',
    dSavedOn: '저장한 날',
    dSource: '출처',
    dBody: '본문',
    dGone: '원문 페이지가 사라졌어요',
    extLong: {
      full: '본문 전체를 읽고 요약했어요',
      partial: '본문 일부만 읽을 수 있었어요',
      metadata_only: '제목과 페이지 설명만 가져왔어요',
    } as Record<ExtractionLevel, string>,
  },
  share: {
    saving: '저장하고 있어요',
    created: '저장했어요',
    duplicate: '이미 저장한 링크예요. 맨 위로 올렸어요',
    restored: '휴지통에 있던 링크를 되살렸어요',
    partial: '공유된 글을 함께 저장했어요.',
    /** iOS Safari에서 공유해 페이지 본문을 함께 저장했다 (capture.md §5의 본문 저장 고지). */
    body: '본문을 함께 저장했어요.',
    loginTitle: '로그인이 필요해요',
    loginDesc: '저장되지 않았어요. Rebomi에 로그인한 뒤 다시 공유해 주세요.',
    openToLogin: '로그인하러 가기',
    noLinkTitle: '저장할 링크를 찾지 못했어요',
    noLinkDesc: '링크가 들어 있는 글만 저장할 수 있어요.',
    invalid: '저장할 수 없는 링크예요',
    failed: '저장하지 못했어요. 다시 시도해 주세요.',
    close: '닫기',
  },
  search: {
    /** 검색창의 자리표시이자 이름, 그리고 입력 전 화면의 제목. */
    placeholder: '어떤 내용을 찾고 있나요?',
    clear: '검색어 지우기',
    results: '검색 결과',
    /** 입력 전 안내 — 체험·유료. 뜻으로 찾는 검색은 이 요금제에만 있다 (search.md). */
    idleDesc: '제목이 기억나지 않아도 괜찮아요. 떠오르는 내용을 문장으로 적어 보세요.',
    /** 입력 전 안내 — 읽기 전용 계정이거나 요금제를 아직 모를 때. 글자로 찾는 검색에 맞는 말이다. */
    idleDescReadOnly: '제목이나 주소, 본문에 있던 단어로 찾아요.',
    /** 체험·유료의 입력 전 화면에 보이는 예시 검색어. 누르면 이 문장으로 찾는다. */
    exampleQuery: 'Next.js에서 여러 서비스를 독립적으로 배포하는 방법에 관한 글',
    searching: '찾고 있어요',
    found: (count: number) => `${count}개를 찾았어요`,
    /** 결과 제목 아래 — 요약을 기다리는 콘텐츠가 결과에 있을 때만 보인다. */
    pendingNote: '요약을 준비 중인 콘텐츠는 제목과 주소로 찾았어요.',
    more: '결과 더 보기',
    moreFailed: '결과를 더 받지 못했어요.',
    noMatch: '맞는 콘텐츠를 찾지 못했어요',
    emptyLine1: '다른 표현으로 다시 찾아보세요.',
    emptyLine2: '제목이나 주소의 일부만 입력해도 돼요.',
    failed: '검색하지 못했어요',
    errLine1: '연결에 잠깐 문제가 생겼어요.',
    errLine2: '잠시 후 다시 시도해주세요.',
    tooLong: '검색어가 너무 길어요',
    tooLongDesc: (maxTerms: number) => `단어를 ${maxTerms}개까지 줄여서 다시 찾아보세요.`,
    /** 일치 근거의 이름표. */
    related: '관련 문장',
    /** 글자는 달라도 뜻이 가까워 찾은 구절 (계약의 `kind: 'semantic'`). */
    similar: '뜻이 비슷한 문장',
    titleMatch: '제목이 일치해요',
    titleWords: (words: string[]) =>
      `${words.map((word) => `‘${word}’`).join(', ')} 단어가 제목에 있어요`,
    urlMatch: '주소가 일치해요',
    noteMatch: '메모가 일치해요',
    summaryMatch: 'AI 요약이 일치해요',
    open: '원문 보기',
    deleteLong: '삭제하기',
    deleteLabel: (title: string) => `삭제하기: ${title}`,
    deleteTitle: '이 콘텐츠를 삭제할까요?',
    deleteDesc: '휴지통으로 옮겨요. 휴지통에서 복구할 수 있어요.',
    cancel: '취소',
    trashed: '휴지통으로 옮겼어요',
    undo: '되돌리기',
    deleteFailed: '삭제하지 못했어요. 다시 시도해 주세요.',
    undoFailed: '되돌리지 못했어요. 다시 시도해 주세요.',
  },
  // 보관함·휴지통 (디자인 RebomiLibrary의 앱 화면). 웹(`copy.ts` 의 `library`)과 같은 말이다.
  // 삭제 알림과 되돌리기는 검색의 것(`search.trashed` 등)을 함께 쓴다.
  library: {
    title: '보관함',
    // 디자인에 없는 문구다 (묶음의 이름은 화면에 보이지 않는다).
    views: '보기',
    all: '전체',
    trash: '휴지통',
    more: '더보기',
    /** 줄의 더보기 버튼을 보조 기술이 읽는 이름. */
    moreLabel: (title: string) => `더보기: ${title}`,
    open: '원문 열기',
    del: '삭제',
    restore: '복구',
    forever: '완전히 지우기',
    emptyTrash: '휴지통 비우기',
    memo: '메모',
    deadNote: '원문 페이지가 사라졌어요. 저장해 둔 요약과 메모는 남아 있어요.',
    trashNote: '삭제한 콘텐츠는 완전히 지우기 전까지 여기 남아 있어요.',
    /** 비어 있을 때의 제목과 설명. */
    emptyAll: [
      '저장한 콘텐츠가 아직 없어요',
      '링크를 저장하거나, 다른 앱에서 Rebomi로 공유해 보세요.',
    ],
    emptyTrashed: ['휴지통이 비어 있어요', '삭제한 콘텐츠가 여기 보여요.'],
    deleteTitle: '이 콘텐츠를 삭제할까요?',
    deleteDesc: '휴지통으로 옮겨요. 휴지통에서 복구할 수 있어요.',
    foreverTitle: '완전히 지울까요?',
    foreverDesc: '콘텐츠와 요약, 메모가 영구히 삭제돼요. 되돌릴 수 없어요.',
    emptyTitle: '휴지통을 비울까요?',
    /** 휴지통을 다 받지 못했으면 개수를 모른다(null). */
    emptyDesc: (count: number | null) =>
      count === null
        ? '휴지통의 콘텐츠와 요약, 메모가 모두 영구히 삭제돼요. 되돌릴 수 없어요.'
        : `${count}개의 콘텐츠와 요약, 메모가 모두 영구히 삭제돼요. 되돌릴 수 없어요.`,
    restored: '보관함으로 되돌렸어요',
    restoreFailed: '복구하지 못했어요. 다시 시도해 주세요.',
    foreverFailed: '완전히 지우지 못했어요. 다시 시도해 주세요.',
    emptyFailed: '휴지통을 비우지 못했어요. 다시 시도해 주세요.',
  },
  /** 추출 수준 (capture.md CAP-7). */
  extraction: {
    full: '본문 확보',
    partial: '본문 일부',
    metadata_only: '메타데이터만',
  } as Record<ExtractionLevel, string>,
  /** 요약 자리에 보이는 말 (summary.md §5). */
  summary: {
    aiSummary: 'AI 요약',
    pageDescription: '페이지 설명',
    pending: '요약을 준비하고 있어요',
    failed: '요약을 만들지 못했어요',
    no_content: '본문을 읽지 못했어요',
    plan_required: '요약은 유료 기능이에요',
    limit_waiting: 'AI 한도를 넘어서 요약을 기다리고 있어요',
  },
  /** 저장일 표기. `date` 는 해까지 적은 날짜다 — 구독의 갱신일·끝나는 날에도 쓴다. */
  saved: {
    justNow: '방금',
    minutes: (count: number) => `${count}분 전`,
    hours: (count: number) => `${count}시간 전`,
    yesterday: '어제',
    days: (count: number) => `${count}일 전`,
    date: (date: Date) => `${date.getFullYear()}년 ${date.getMonth() + 1}월 ${date.getDate()}일`,
  },
}

export type Strings = typeof ko

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'} ago`

const en: Strings = {
  lang: 'en',
  login: {
    title: 'Sign in to Rebomi',
    sub: 'Pick up the things you saved and forgot about.',
    google: 'Continue with Google',
    apple: 'Continue with Apple',
    legal: {
      before: 'By continuing, you agree to our ',
      terms: 'Terms',
      between: ' and ',
      privacy: 'Privacy Policy',
      after: '.',
    },
    errors: {
      generic: 'We couldn’t sign you in. Please try again.',
      emailNotVerified: 'This account’s email isn’t verified. Please use a different account.',
      methodUnavailable: 'This sign-in method isn’t available right now.',
    },
  },
  unreachable: 'We couldn’t reach the server. Please try again in a moment.',
  retry: 'Try again',
  signOut: 'Sign out',
  tabs: { nav: 'Main menu', home: 'Home', search: 'Search', library: 'Library' },
  account: {
    title: 'Account',
    back: 'Back',
    loadFailed: 'We couldn’t load your account. Please try again.',
    edit: 'Edit',
    nameLabel: 'Name',
    save: 'Save',
    cancel: 'Cancel',
    nameHint: 'Up to 50 characters.',
    nameEmpty: 'Enter a name.',
    saveFailed: 'We couldn’t save that. Please try again.',
    signedWith: (providers) => `Signed in with ${providers.map(providerName).join(' and ')}`,
    version: (version) => `Version ${version}`,
    subTitle: 'Subscription',
    supportTitle: 'Help',
    contact: 'Contact us',
    terms: 'Terms',
    privacy: 'Privacy Policy',
    resurfacingTitle: 'Resurfacing',
    resurfacingSettings: 'Resurfacing settings',
    plans: { read_only: 'Read-only', trial: 'Trial', paid: 'Paid' },
    deleteAccount: 'Delete account',
    deleteTitle: 'Delete your account?',
    deleteDesc:
      'Everything you saved, with its notes and summaries, will be deleted for good. This can’t be undone.',
    deleteSubscription: {
      paddle:
        'Your subscription is still renewing. Deleting your account doesn’t cancel it, and you’ll keep being charged. Cancel it in subscription management on the web first.',
      app_store:
        'Your subscription is still renewing. Deleting your account doesn’t cancel it, and you’ll keep being charged. Cancel it in the App Store first.',
      play_store:
        'Your subscription is still renewing. Deleting your account doesn’t cancel it, and you’ll keep being charged. Cancel it on Google Play first.',
      other:
        'Your subscription is still renewing. Deleting your account doesn’t cancel it, and you’ll keep being charged. Cancel it where you subscribed first.',
    },
    deleteEmailLabel: 'Type your account email to confirm.',
    deleteConfirm: 'Delete account',
    deleteFailed: 'We couldn’t delete your account. Please try again.',
    deleteMismatch: 'That doesn’t match your account email. Please check it.',
    planLines: {
      readOnly:
        'Your trial or subscription has ended. You can still view and search what you saved.',
      trial: (days) =>
        days === 1 ? '1 day left in your trial.' : `${days} days left in your trial.`,
      paid: 'You’re on the paid plan.',
      issue: 'There’s a problem with your payment. Please check your payment method.',
      renews: (day) => `Renews on ${day}.`,
      ends: (day) => `Ends on ${day}. You won’t be charged again.`,
    },
    seePlans: 'See plans',
    subscribe: 'Subscribe',
    manageSubscription: 'Manage subscription',
  },
  plan: {
    title: 'Plan',
    sub: 'You get every feature for 14 days after signing up. After that, a subscription keeps everything going.',
    loadFailed: 'We couldn’t load your plan. Please try again.',
    nowTitle: 'Your plan',
    usage: 'AI summaries this month',
    monthDay: (date) => `${MONTHS[date.getMonth()]} ${date.getDate()}`,
    daysLeft: (days) => (days === 1 ? '1 day left' : `${days} days left`),
    renews: (day) => `Renews ${day}`,
    ends: (day) => `Ends ${day}`,
    lines: {
      read_only:
        'Your trial or subscription has ended. You can still view and search what you saved, but you can’t save anything new.',
      trial:
        'You have every feature, with no limits, for 14 days after signing up. After that, without a subscription, your account becomes read-only.',
      paid: 'AI summaries, search by meaning and bookmark import are on.',
    },
    over: 'You’ve reached this month’s limit. New saves wait and are summarized when the limit comes back next month.',
    ending: (day) =>
      `You cancelled. You keep every feature until ${day}, then your account becomes read-only. You can still view and search what you saved, but you can’t save anything new.`,
    manage: 'Manage subscription',
    billingIssue:
      'There’s a problem with your payment. Check your payment method where you subscribed.',
    paidAt: {
      app_store: 'Subscribed through the App Store.',
      play_store: 'Subscribed through Google Play.',
      paddle: 'Subscribed on the web.',
      other: '',
    },
    manageElsewhere: {
      app_store:
        'Cancel or change your payment method in App Store subscriptions on your iPhone or iPad.',
      play_store: 'Cancel or change your payment method in Google Play subscriptions.',
      paddle:
        'Cancel or change your payment method on the Rebomi website. You can’t do that in the app.',
      other: 'Manage this subscription where you bought it.',
    },
    buyTitle: 'Subscribe',
    price: (price) => `${price} / month`,
    buyDesc: 'Billed automatically every month. Cancel any time.',
    subscribe: 'Subscribe',
    storeNote: {
      ios: 'You’ll pay with your Apple Account. Cancel in App Store subscriptions.',
      android: 'You’ll pay with your Google Play account. Cancel in Google Play subscriptions.',
    },
    failed: 'The payment didn’t go through. Your plan hasn’t changed.',
    restore: 'Restore purchases',
    terms: 'Terms',
    privacy: 'Privacy Policy',
    preparing: 'In-app subscriptions aren’t ready yet.',
    priceUnreadable: 'We couldn’t load the price from the store. Please try again.',
    confirming: 'Confirming your payment.',
    reflecting: 'Your payment went through. We’re updating your plan — check again in a moment.',
    recheck: 'Check again',
    purchased: 'Your subscription has started.',
    restored: 'Your subscription is restored.',
    restoreFailed: 'We couldn’t restore your purchases. Please try again.',
    nothingToRestore: 'There’s no subscription to restore on this store account.',
    pending:
      'Your payment isn’t finished yet. Follow the store’s instructions and your plan will change once it’s done.',
    cmpTitle: 'What’s included',
    trial: 'Trial',
    paid: 'Paid',
    rows: {
      saving: 'Saving',
      keyword: 'Keyword search',
      resurfacing: 'Bringing things back',
      ai: 'AI summaries · search by meaning',
      import: 'Bookmark import',
    },
    unlimited: 'Unlimited',
    yes: 'Yes',
    noLimit: 'No limit',
    aiPaid: (limit) => `${limit} a month`,
    afterTrialNote: (limit) =>
      `When the 14-day trial ends without a subscription, your account becomes read-only: you can still view and search what you saved, but saving and bringing things back are paused. Imported bookmarks don’t count toward the ${limit} a month.`,
  },
  readOnly: {
    title: 'Your trial or subscription has ended',
    desc: 'You can still view and search what you saved. Saving new things and bringing them back are paused.',
    subscribe: 'Subscribe',
    save: 'Your trial or subscription has ended, so you can’t save anything new.',
    change: 'Your trial or subscription has ended, so you can’t change this.',
  },
  settings: {
    title: 'Resurfacing settings',
    sub: 'Choose how often Rebomi brings back things you saved.',
    loadFailed: 'We couldn’t load your resurfacing settings. Please try again.',
    saveFailed: 'We couldn’t save that. Please try again.',
    freqTitle: 'How often',
    frequencies: {
      off: { label: 'Off', desc: 'Nothing is brought back.' },
      weekly: { label: 'Once a week', desc: 'Mondays' },
      thrice_weekly: { label: '3 times a week', desc: 'Mondays, Wednesdays and Fridays' },
      daily: { label: 'Every day', desc: 'Every morning' },
    },
    freqNote: 'Up to 5 items each time, picked at 8 a.m.',
    foldTitle: 'Bookmark folders to bring back',
    foldNote:
      'Only bookmarks in the folders you check come back. Unchecked folders stay out. Things you save yourself are always included.',
    folderCount: (grouped) => `${grouped} items`,
    folderCountOne: '1 item',
    alertTitle: 'Alerts',
    mail: 'Get them by email too',
    mailDesc: (email) =>
      email ? `Sent to ${email} on the same days.` : 'Sent to your account email on the same days.',
    alertOff: 'Turn resurfacing on to get alerts.',
  },
  push: {
    title: 'Want a nudge when we bring something back?',
    desc: 'Rebomi shows you things you saved again, so they don’t just pile up. A notification tells you when there’s something to look at.',
    points: [
      'Only when there’s something to bring back — at most once a day.',
      'You can change how often, or turn it off, in settings.',
    ],
    allow: 'Get notifications',
    later: 'Not now',
    allowed: 'Notifications are on.',
    deferred: 'You can turn them on later in settings.',
    channel: 'Resurfacing',
  },
  contact: {
    title: 'Contact us',
    sub: 'Tell us what went wrong or what you’d like to see. We’ll reply by email.',
    replyTo: (email) => (email ? `We’ll reply to ${email}.` : 'We’ll reply to your account email.'),
    label: 'Your message',
    placeholder: 'What can we help with?',
    hint: 'Include the link or screen if something isn’t working.',
    tooLong: 'Keep it within 2,000 characters.',
    send: 'Send',
    empty: 'Enter your message.',
    rateLimited: 'Please try again in a little while.',
    failed: 'We couldn’t send your message. Please try again.',
    sentTitle: 'Message sent',
    sentDesc: (email) =>
      email ? `We’ll reply to ${email}.` : 'We’ll reply to your account email.',
    backToAccount: 'Back to account',
    writeAnother: 'Write another',
  },
  home: {
    recent: 'Recently saved',
    seeAll: 'See all',
    loading: 'Loading',
    retry: 'Try again',
    more: 'More',
    openLabel: (title) => `Open original: ${title}`,
    firstTitle: 'Nothing saved yet',
    firstDesc:
      'Links you save on the web or with the browser extension show up here. Pull down to refresh.',
    firstDescShare:
      'Tap Share in another app and choose Rebomi to save. After a while, it shows up here again.',
    listFailed: 'We couldn’t load your list. Please try again.',
    refreshFailed: 'We couldn’t refresh the list.',
    metadataPending: 'Processing',
    metadataFailed: 'Couldn’t fetch the page details',
  },
  resurfacing: {
    today: 'Today’s finds',
    sub: 'Things you saved and forgot about.',
    listView: 'List view',
    oneView: 'One at a time',
    position: (index, total) => `${index} of ${total}`,
    loadFailed: 'We couldn’t load today’s finds.',
    cardLabel: 'Current item. Swipe left to delete, right to see it again later',
    hint: 'Or swipe: left deletes, right brings it back later.',
    skip: 'Skip',
    later: 'Later',
    laterLong: 'See it again later',
    del: 'Delete',
    deleteLong: 'Delete',
    more: 'More',
    stop: 'Stop resurfacing',
    stopDesc: 'We won’t show it on home again. The item itself stays.',
    backLong: 'Go back to the previous item',
    details: 'See details',
    detailTitle: 'Details',
    close: 'Close',
    open: 'Open original',
    aiSummary: 'AI summary',
    labelPartial: 'AI summary · Only part of the page was read',
    labelDead: 'Saved AI summary · The original is gone',
    myNote: 'My note',
    keyPoints: 'Key points',
    aiNote: 'Pulled from the text by AI. It may differ from the original.',
    justOpened: 'Opened just now',
    opened: 'Opened',
    sumPending: 'The summary is on its way. The title and source are ready now.',
    sumFailed: 'We couldn’t create a summary.\nGo by the title and source for now.',
    noBody: 'We couldn’t read the page.\nOnly the title and URL are saved.',
    deadNote:
      'The original page is gone, so it can’t be opened. Your saved summary and note are still here.',
    doneTitle: 'That’s all for today',
    nextTime: 'We’ll pick more for next time.',
    doneSkipped: 'Skipped items stay as they are. We’ll pick more for next time.',
    reviewSkipped: 'Review skipped items',
    openLibrary: 'Open library',
    savedToday: 'Saved today',
    savedAgo: (count, unit) => `Saved ${plural(count, unit)}`,
    count: (count) => String(count),
    rowOpened: 'Originals you opened',
    rowLater: 'Coming back later',
    rowStopped: 'Won’t show again',
    rowDeleted: 'Moved to trash',
    noneTitle: 'Nothing to rediscover yet',
    noneDesc: 'Items show up here about a week after you save them.',
    msgLater: 'We’ll show it again later',
    msgStop: 'We won’t show it on home again',
    actionFailed: 'That didn’t go through. Please try again.',
    undoRoundPassed: 'That card is from an earlier set of finds, so we can’t bring it back.',
    undoCardFailed: 'Restored from the trash, but we couldn’t bring the card back.',
    mailAskTitle: 'Get these by email too?',
    mailAskDesc:
      'We’ll also email them to your account address on the same mornings. You can turn it off anytime in resurfacing settings.',
    mailAskAccept: 'Email me',
    mailAskDismiss: 'No thanks',
    mailAskDone: 'We’ll email them too from now on',
    mailAskDoneDesc: 'You can turn it off anytime in resurfacing settings.',
    mailAskFailed: 'We couldn’t save that. Please try again.',
    dSavedOn: 'Saved on',
    dSource: 'Source',
    dBody: 'Page text',
    dGone: 'The original page is gone',
    extLong: {
      full: 'Summarized from the full text',
      partial: 'Only part of the page could be read',
      metadata_only: 'Only the title and page description were fetched',
    },
  },
  share: {
    saving: 'Saving',
    created: 'Saved',
    duplicate: 'You’ve already saved this link. Moved it to the top',
    restored: 'Restored this link from the trash',
    partial: 'Saved the shared text with it.',
    body: 'Saved the page text with it.',
    loginTitle: 'Sign in to save',
    loginDesc: 'Nothing was saved. Sign in to Rebomi, then share again.',
    openToLogin: 'Go to sign in',
    noLinkTitle: 'We couldn’t find a link to save',
    noLinkDesc: 'Only text that contains a link can be saved.',
    invalid: 'This link can’t be saved',
    failed: 'We couldn’t save that. Please try again.',
    close: 'Close',
  },
  search: {
    placeholder: 'What are you looking for?',
    clear: 'Clear search',
    results: 'Search results',
    idleDesc: 'You don’t need the title. Describe what you remember in a sentence.',
    idleDescReadOnly: 'Search by words from the title, URL, or text.',
    exampleQuery: 'that article about deploying several services independently with Next.js',
    searching: 'Searching',
    found: (count) => `${count} found`,
    pendingNote: 'Items still being summarized were matched by title and URL.',
    more: 'More results',
    moreFailed: 'We couldn’t load more results.',
    noMatch: 'No matching items',
    emptyLine1: 'Try different words.',
    emptyLine2: 'Part of a title or URL works too.',
    failed: 'Search didn’t work',
    errLine1: 'There was a brief connection problem.',
    errLine2: 'Please try again in a moment.',
    tooLong: 'That search is too long',
    tooLongDesc: (maxTerms) => `Use up to ${maxTerms} words and try again.`,
    related: 'Related sentence',
    similar: 'Sentence with a similar meaning',
    titleMatch: 'Title match',
    titleWords: (words) => `${words.map((word) => `‘${word}’`).join(', ')} in the title`,
    urlMatch: 'URL match',
    noteMatch: 'Note match',
    summaryMatch: 'AI summary match',
    // 디자인의 `openShort` — 줄의 버튼은 짧게 적는다.
    open: 'Open',
    deleteLong: 'Delete',
    deleteLabel: (title) => `Delete: ${title}`,
    deleteTitle: 'Delete this item?',
    deleteDesc: 'It moves to the trash. You can restore it from there.',
    cancel: 'Cancel',
    trashed: 'Moved to trash',
    undo: 'Undo',
    deleteFailed: 'We couldn’t delete that. Please try again.',
    undoFailed: 'We couldn’t undo that. Please try again.',
  },
  library: {
    title: 'Library',
    views: 'View',
    all: 'All',
    trash: 'Trash',
    more: 'More',
    moreLabel: (title) => `More: ${title}`,
    open: 'Open original',
    del: 'Delete',
    restore: 'Restore',
    forever: 'Delete forever',
    emptyTrash: 'Empty trash',
    memo: 'Note',
    deadNote: 'The original page is gone. The saved summary and note are still here.',
    trashNote: 'Deleted items stay here until you delete them forever.',
    emptyAll: ['Nothing saved yet', 'Save a link, or share a page to Rebomi from another app.'],
    emptyTrashed: ['Trash is empty', 'Items you delete show up here.'],
    deleteTitle: 'Delete this item?',
    deleteDesc: 'It moves to the trash. You can restore it from there.',
    foreverTitle: 'Delete this forever?',
    foreverDesc:
      'The item, its summary and its note will be deleted for good. This can’t be undone.',
    emptyTitle: 'Empty the trash?',
    emptyDesc: (count) =>
      count === null
        ? 'Everything in the trash, with summaries and notes, will be deleted for good. This can’t be undone.'
        : count === 1
          ? 'The 1 item, with its summary and note, will be deleted for good. This can’t be undone.'
          : `All ${count} items, with their summaries and notes, will be deleted for good. This can’t be undone.`,
    restored: 'Moved back to the library',
    restoreFailed: 'We couldn’t restore that. Please try again.',
    foreverFailed: 'We couldn’t delete that forever. Please try again.',
    emptyFailed: 'We couldn’t empty the trash. Please try again.',
  },
  extraction: { full: 'Full text', partial: 'Partial text', metadata_only: 'Metadata only' },
  summary: {
    aiSummary: 'AI summary',
    pageDescription: 'Page description',
    pending: 'Preparing the summary',
    failed: 'Couldn’t create a summary',
    no_content: 'We couldn’t read the page',
    plan_required: 'Summaries are a paid feature',
    limit_waiting: 'Over the AI limit. The summary is waiting.',
  },
  saved: {
    justNow: 'Just now',
    minutes: (count) => plural(count, 'minute'),
    hours: (count) => plural(count, 'hour'),
    yesterday: 'Yesterday',
    days: (count) => plural(count, 'day'),
    date: (date) => `${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`,
  },
}

export function stringsFor(languageCode: string | null | undefined): Strings {
  return languageCode === 'ko' ? ko : en
}
