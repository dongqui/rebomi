import type {
  AuthProvider,
  ExtractionLevel,
  PlanName,
  ResurfacingFrequency,
  SubscriptionStore,
} from '@rebomi/api-contract'
import type { Locale } from '@/lib/locale'
import type { Theme } from '@/theme/theme'

/*
 * 로그인한 뒤의 화면(`/app`)의 문구. 디자인(RebomiWeb, rebomi-kit과 화면별 파일)의 문구와 같다.
 * 코드에서 먼저 정한 것(링크 저장 대화상자, 오류, 주소 일치 등)은 디자인에 그대로 넣었다 (#212).
 * 디자인에 넣지 않은 것은 그 자리에 적어 두었다.
 */
/** 로그인 수단의 이름. 고유한 이름이라 두 언어에서 같다. */
const PROVIDER_NAMES: Record<AuthProvider, string> = { google: 'Google', apple: 'Apple' }
const providerName = (provider: AuthProvider): string => PROVIDER_NAMES[provider]

export type AppCopy = {
  nav: { label: string; home: string; search: string; library: string; account: string }
  saveLink: string
  /** 마이페이지 (디자인 RebomiAccount, mypage.md). */
  account: {
    title: string
    loadFailed: string
    edit: string
    nameLabel: string
    save: string
    cancel: string
    nameHint: string
    nameEmpty: string
    saveFailed: string
    /**
     * 이메일 아래의 로그인 수단 줄 (디자인 RebomiAccount의 `signedWith`, mypage.md MY-8).
     * 수단이 둘이면 붙은 순서대로 한 줄에 적는다. 빈 목록으로는 부르지 않는다.
     */
    signedWith: (providers: readonly AuthProvider[]) => string
    subTitle: string
    /** 요금제 이름 (mypage.md MY-5). */
    plans: Record<PlanName, string>
    /** 구독 카드의 설명 줄과 요금제 화면으로 가는 링크 (디자인 RebomiAccount, billing.md BILL-4). */
    planLines: {
      readOnly: string
      trial: (daysLeft: number) => string
      renews: (date: Date) => string
      ends: (date: Date) => string
      billingIssue: string
    }
    seePlans: string
    /** 읽기 전용 계정의 버튼. 요금제 화면으로 간다. */
    subscribe: string
    manageSub: string
    /** 재노출 묶음과 그 안의 재노출 설정 줄 (resurfacing.md RES-6). */
    resurfacing: string
    resurfacingSettings: string
    appearance: string
    themes: Record<Theme, string>
    /** 내 데이터 묶음과 그 안의 내보내기 줄 (account.md ACC-4). */
    data: string
    exportData: string
    exportDesc: string
    exportFailed: string
    exportRateLimited: string
    /** 내 데이터 묶음의 북마크 가져오기 줄 (import.md §3). */
    importBookmarks: string
    importDesc: string
    /** 고객센터 묶음과 그 안의 줄: 문의하기, 이용약관, 개인정보 처리방침. */
    support: string
    contact: string
    terms: string
    privacy: string
    signOut: string
    /** 계정 삭제와 그 확인 (디자인 RebomiAccount, account.md ACC-5). */
    deleteAccount: string
    deleteTitle: string
    deleteDesc: string
    /**
     * 자동 갱신 중인 구독이 있는 계정의 삭제 확인에 보이는 안내 (billing.md BILL-11). 결제한 곳에
     * 따라 어디서 해지하는지가 다르다.
     */
    deleteSubscription: Record<SubscriptionStore, string>
    /** 웹 결제의 구독 관리로 가는 링크. */
    deleteSubscriptionLink: string
    deleteEmailLabel: string
    deleteConfirm: string
    deleteFailed: string
    deleteMismatch: string
  }
  /** 재노출 설정 (디자인 RebomiSettings, resurfacing.md RES-3, RES-6, RES-8). */
  settings: {
    title: string
    back: string
    sub: string
    loadFailed: string
    saveFailed: string
    freqTitle: string
    frequencies: Record<ResurfacingFrequency, { label: string; desc: string }>
    freqNote: string
    foldTitle: string
    foldNote: string
    /** 폴더의 콘텐츠 수 (`1,212개`). */
    folderCount: (count: number) => string
    alertTitle: string
    mail: string
    /** 메일이 어디로 가는지. 계정 이메일을 모르면 null이다. */
    mailDesc: (email: string | null) => string
    alertOff: string
  }
  /** 문의 폼 (디자인 RebomiContact, mypage.md MY-6). */
  contact: {
    title: string
    back: string
    sub: string
    /** 답이 어디로 가는지. 계정 이메일을 모르면 null이다. */
    replyNote: (email: string | null) => string
    label: string
    placeholder: string
    /** 입력란 아래의 안내. 길이를 넘으면 `tooLong` 이 붉게 대신 보인다. */
    hint: string
    tooLong: string
    /** 글자 수 표기 (`12 / 2,000`). */
    count: (length: number, max: number) => string
    send: string
    sending: string
    empty: string
    rateLimited: string
    failed: string
    sentTitle: string
    sentDesc: (email: string | null) => string
    again: string
  }
  /** 북마크 가져오기 (디자인 RebomiImport, import.md). */
  imports: {
    title: string
    back: string
    sub: string
    howTitle: string
    steps: readonly string[]
    upTitle: string
    dropTitle: string
    choose: string
    uploading: string
    dropHint: string
    /** 올린 파일이 거부된 이유. */
    badFile: string
    noBookmarks: string
    tooLarge: string
    failed: string
    retry: string
    /** 새로 등록한 수. */
    imported: (count: number) => string
    nothingNew: string
    /** 이미 저장돼 있어(또는 파일 안에서 겹쳐) 등록하지 않은 수. */
    duplicates: (count: number) => string
    /** 웹 주소가 아니어서 등록하지 않은 수. */
    skipped: (count: number) => string
    reading: string
    /** 전체 대비 처리가 끝난 수 (`412 / 1,284`). */
    progress: (done: number, total: number) => string
    leave: string
    progressFailed: string
    openLibrary: string
    doneTitle: (count: number) => string
    doneDesc: string
    nextTitle: string
    /** "이어서 할 일"의 첫 줄: 재노출 설정에서 다시 보여줄 폴더를 고른다 (resurfacing.md RES-3). */
    folders: string
    foldersDesc: string
    tidy: string
    tidyDesc: string
    libraryDesc: string
    again: string
    /** 가져온 것의 요약은 시간을 두고 만들어진다 (billing.md BILL-6). 읽는 중인 화면의 안내다. */
    summaryNote: string
    /** 읽기 전용 계정은 가져올 수 없다 (billing.md BILL-2). 이유와 요금제 화면으로 가는 버튼. */
    readOnlyTitle: string
    readOnlyDesc: string
    subscribe: string
  }
  /** 요금제 (디자인 RebomiPlan, billing.md BILL-4·§6). */
  plan: {
    title: string
    back: string
    sub: string
    loadFailed: string
    nowTitle: string
    /** 쓴 수의 이름. 유료에만 보인다 — 체험에는 한도가 없어 사용량을 보이지 않는다. */
    usage: string
    usageText: (used: number, limit: number) => string
    trialSide: (daysLeft: number) => string
    renewsSide: (date: Date) => string
    endsSide: (date: Date) => string
    lines: Record<PlanName, string>
    over: string
    ending: (date: Date) => string
    billingIssue: string
    /** 구독을 결제한 곳. `other` 는 결제한 곳을 모르는 구독이다. */
    paidVia: Record<SubscriptionStore, string>
    /** 결제한 곳에서만 관리할 수 있다는 안내. */
    manageHint: Record<SubscriptionStore, string>
    manage: string
    manageStore: Record<'app_store' | 'play_store', string>
    manageUnavailable: string
    contact: string
    buyTitle: string
    buyDesc: string
    subscribe: string
    noteWeb: string
    /** 웹 결제가 꺼져 있을 때. */
    notReady: string
    configFailed: string
    opening: string
    openFailed: string
    payFailed: string
    confirming: string
    /** 결제는 끝났고 요금제에는 아직 반영되지 않았다. */
    pending: string
    recheck: string
    rechecking: string
    stillPending: string
    started: string
    cmpTitle: string
    trial: string
    paid: string
    rows: {
      saving: string
      keyword: string
      resurfacing: string
      ai: string
      importing: string
    }
    unlimited: string
    yes: string
    /** 체험의 AI 요약·의미 검색: 한도가 없다. */
    noLimit: string
    /** 유료의 AI 월 한도. */
    paidAi: (limit: number) => string
    /** 비교표 아래의 안내: 체험이 끝난 뒤와, 가져온 북마크는 월 한도에 세지 않는다는 것. */
    afterTrialNote: (limit: number) => string
  }
  /**
   * 읽기 전용 계정의 안내 (디자인 RebomiWeb·rebomi-kit, billing.md BILL-7). 체험이나 구독이 끝나고
   * 결제하지 않은 계정이다. 홈의 안내 카드와, 서버가 거부한 저장·변경의 이유다.
   */
  readOnly: {
    title: string
    desc: string
    subscribe: string
    /** 저장이 거부됐을 때의 알림. */
    save: string
    /** 메모 수정, 재노출 설정, 재노출 카드의 동작이 거부됐을 때. */
    change: string
  }
  home: {
    recent: string
    /** 최근 저장에서 보관함으로 가는 링크. */
    seeAll: string
    loading: string
    retry: string
    more: string
    open: string
    /** 원문 링크의 이름. 화면에는 `open` 만 보이고 보조 기술에는 제목까지 읽힌다. */
    openLabel: (title: string) => string
    pending: string
    failed: string
    firstTitle: string
    firstDesc: string
    saveLinkLong: string
    importBookmarks: string
  }
  /** 추출 수준 (capture.md CAP-7). */
  extraction: Record<ExtractionLevel, string>
  saved: { justNow: string }
  saveDialog: {
    title: string
    label: string
    save: string
    close: string
    created: string
    duplicate: string
    restored: string
    empty: string
    invalid: string
    failed: string
  }
  errors: { unreachable: string; list: string }
  /** 요약 자리에 보이는 말. 요약이 없을 때 그 이유를 서로 다르게 알린다. */
  summary: {
    /** 요약 위의 이름표. 요약은 AI가 본문을 읽고 만든 것임을 밝힌다 (목록·검색·최근 저장). */
    aiSummary: string
    pageDescription: string
    pending: string
    failed: string
    no_content: string
    plan_required: string
    limit_waiting: string
  }
  /** 홈의 "오늘의 재발견" (resurfacing.md RES-4~5). */
  resurfacing: {
    today: string
    /** 지금 몇 번째 카드인지 읽어 주는 말. */
    position: (index: number, total: number) => string
    loadFailed: string
    cardLabel: string
    hint: string
    skip: string
    later: string
    laterLong: string
    del: string
    deleteLong: string
    more: string
    stop: string
    prev: string
    backLong: string
    details: string
    /** 줄마다 있는 "자세히 보기" 버튼의 이름 (보관함·검색). */
    detailsLabel: (title: string) => string
    detailTitle: string
    close: string
    aiSummary: string
    labelPartial: string
    labelDead: string
    myNote: string
    keyPoints: string
    aiNote: string
    justOpened: string
    opened: string
    sumPending: string
    /** 두 줄로 나눠 적는다. */
    sumFailed: [string, string]
    noBody: [string, string]
    deadNote: string
    doneTitle: string
    nextTime: string
    doneSkipped: string
    reviewSkipped: string
    openLibrary: string
    count: (count: number) => string
    rowOpened: string
    rowLater: string
    rowStopped: string
    rowDeleted: string
    noneTitle: string
    noneDesc: string
    noneDesc2: string
    /** 회차가 없을 때 재노출 설정으로 가는 버튼. */
    chooseFolders: string
    /** 카드의 저장일: 얼마나 전에 저장했는지 ("3주 전 저장"). 모바일의 같은 문구와 맞춘다. */
    savedToday: string
    savedAgo: (count: number, unit: 'day' | 'week' | 'month' | 'year') => string
    msgLater: string
    msgStop: string
    actionFailed: string
    /** 지나간 회차의 카드라 처리를 되돌릴 수 없다 (409 `RESURFACING_ROUND_PASSED`). */
    undoRoundPassed: string
    /** 삭제를 되돌릴 때 콘텐츠는 복구했지만 카드는 되돌리지 못했다. */
    undoCardFailed: string
    /** 재노출 설정으로 가는 링크. */
    settings: string
    /** 보기를 바꾸는 버튼. 누르면 바뀔 보기의 이름이다 (디자인 RebomiWeb, Issue #209). */
    listView: string
    oneView: string
    /** 목록 보기에서 머리 아래에 붙는 한 줄. */
    sub: string
    /** 첫 회차를 볼 때 한 번 권하는 메일 수신 (resurfacing.md §5 이메일, 디자인 RebomiWeb의 홈). */
    mailAskTitle: string
    mailAskDesc: string
    mailAskAccept: string
    mailAskDismiss: string
    mailAskDone: string
    mailAskFailed: string
    dSavedOn: string
    dSource: string
    dBody: string
    dGone: string
    extLong: Record<ExtractionLevel, string>
  }
  /** 보관함: 전체·정리·휴지통 (디자인 RebomiLibrary, library.md). */
  library: {
    title: string
    /** 전체·정리·휴지통을 고르는 묶음의 이름. */
    views: string
    all: string
    tidy: string
    trash: string
    sortLabel: string
    newest: string
    oldest: string
    folderLabel: string
    allFolders: string
    count: (count: number) => string
    open: string
    /** 줄의 동작 이름. 화면에는 짧은 말만 보이고 보조 기술에는 제목까지 읽힌다. */
    openLabel: (title: string) => string
    del: string
    delLabel: (title: string) => string
    restore: string
    restoreLabel: (title: string) => string
    forever: string
    foreverLabel: (title: string) => string
    emptyTrash: string
    deadNote: string
    trashNote: string
    /** 비어 있을 때의 제목과 설명. */
    emptyAll: [string, string]
    emptyFolder: [string, string]
    emptyTrashed: [string, string]
    deleteTitle: string
    deleteDesc: string
    foreverTitle: string
    foreverDesc: string
    emptyTitle: string
    /** 휴지통을 다 받지 못했으면 개수를 모른다(null). */
    emptyDesc: (count: number | null) => string
    restored: string
    restoreFailed: string
    foreverFailed: string
    emptyFailed: string
    /** 한 줄 메모 (LIB-5). `memo` 는 메모 상자와 입력란의 이름표다. */
    memo: string
    memoAdd: string
    memoAddLabel: (title: string) => string
    memoEdit: string
    memoEditLabel: (title: string) => string
    memoPlaceholder: string
    memoHint: (max: number) => string
    memoSave: string
    memoFailed: string
    /** 여러 개 고르기 (LIB-8). */
    select: string
    picked: (count: number) => string
    pickLabel: (title: string) => string
    bulkTitle: (count: number) => string
    bulkDesc: (count: number) => string
    bulkTrashed: (count: number) => string
    /** 정리 (LIB-7): 원문이 사라진 콘텐츠를 모아 한 번에 삭제한다. */
    tidyTitle: (count: number) => string
    tidyDesc: string
    tidyAll: string
    emptyTidy: [string, string]
  }
  search: {
    /** 검색창의 자리표시이자 이름, 그리고 입력 전 화면의 제목. */
    placeholder: string
    clear: string
    results: string
    /** 입력 전 화면의 설명. 뜻으로도 찾는 체험·유료. */
    idleDesc: string
    /** 입력 전 화면의 설명. 키워드로만 찾는 읽기 전용 계정과, 요금제를 아직 모를 때. */
    idleDescReadOnly: string
    /** 입력 전 화면의 예시 검색어. 체험·유료에서만 보이고, 누르면 그대로 찾는다. */
    idleExample: string
    searching: string
    found: (count: number) => string
    more: string
    noMatch: string
    emptyLine1: string
    emptyLine2: string
    failed: string
    errLine1: string
    errLine2: string
    tooLong: string
    tooLongDesc: (maxTerms: number) => string
    /** 다 준비되지 않은 결과가 섞여 있을 때 제목 옆에 붙는 안내. */
    pendingNote: string
    /** 일치 근거의 이름표. `similar` 는 글자는 달라도 뜻이 가까운 문장이다. */
    related: string
    similar: string
    titleMatch: string
    titleWords: (words: string[]) => string
    urlMatch: string
    noteMatch: string
    summaryMatch: string
    /** 결과 하나의 더 보기 메뉴. */
    menu: string
    deleteLong: string
    deleteTitle: string
    deleteDesc: string
    cancel: string
    trashed: string
    undo: string
    deleteFailed: string
    undoFailed: string
  }
}

/** 천 단위 쉼표. 두 언어가 같은 표기를 쓴다 (`2,000`). */
const formatCount = (value: number) => value.toLocaleString('en-US')

/** 날짜는 이 브라우저의 시간대로 보인다. */
const koDay = (date: Date) => `${date.getMonth() + 1}월 ${date.getDate()}일`
const koFullDay = (date: Date) => `${date.getFullYear()}년 ${koDay(date)}`
const enDay = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
const enFullDay = (date: Date) =>
  date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })

const ko: AppCopy = {
  nav: { label: '주요 메뉴', home: '홈', search: '검색', library: '보관함', account: '마이페이지' },
  saveLink: '링크 저장',
  account: {
    title: '마이페이지',
    loadFailed: '계정 정보를 불러오지 못했어요. 다시 시도해 주세요.',
    edit: '고치기',
    nameLabel: '이름',
    save: '저장',
    cancel: '취소',
    nameHint: '50자까지 쓸 수 있어요.',
    nameEmpty: '이름을 입력해 주세요.',
    saveFailed: '저장하지 못했어요. 다시 시도해 주세요.',
    // 수단이 하나일 때가 디자인의 문구다. 둘일 때("Google, Apple로 로그인함")는 디자인에 없다.
    signedWith: (providers) => `${providers.map(providerName).join(', ')}로 로그인함`,
    subTitle: '구독',
    // mypage.md MY-5의 이름이고 디자인과 같다. 무료 요금제는 없다 (billing.md BILL-1).
    plans: { read_only: '읽기 전용', trial: '체험', paid: '유료' },
    planLines: {
      readOnly: '체험이나 구독이 끝났어요. 저장한 것은 그대로 보고 찾을 수 있어요.',
      trial: (daysLeft) => `체험이 ${daysLeft}일 남았어요.`,
      renews: (date) => `${koFullDay(date)}에 갱신돼요.`,
      ends: (date) => `${koFullDay(date)}에 끝나요. 더 결제되지 않아요.`,
      billingIssue: '결제에 문제가 있어요. 결제 수단을 확인해 주세요.',
    },
    seePlans: '플랜 보기',
    subscribe: '구독하기',
    manageSub: '구독 관리',
    // 재노출 설정(RebomiSettings)으로 들어가는 줄이다.
    resurfacing: '재노출',
    resurfacingSettings: '재노출 설정',
    // 화면 테마. 고른 값은 이 브라우저에만 남는다.
    appearance: '화면',
    themes: { system: '시스템 설정', light: '라이트', dark: '다크' },
    // 웹에만 있는 묶음이다.
    data: '내 데이터',
    exportData: '데이터 내보내기',
    exportDesc: '저장한 링크와 메모, 요약을 JSON 파일로 받아요.',
    exportFailed: '내보내지 못했어요. 다시 시도해 주세요.',
    exportRateLimited: '잠시 뒤에 다시 시도해 주세요.',
    importBookmarks: '북마크 가져오기',
    importDesc: '브라우저에 저장해 둔 북마크를 가져와요.',
    support: '고객센터',
    contact: '문의하기',
    // 디자인의 "도움말" 줄은 만들지 않는다 (mypage.md §2).
    terms: '이용약관',
    privacy: '개인정보 처리방침',
    signOut: '로그아웃',
    deleteAccount: '계정 삭제',
    deleteTitle: '계정을 삭제할까요?',
    deleteDesc: '저장한 것과 메모, 요약이 모두 영구히 삭제돼요. 되돌릴 수 없어요.',
    deleteSubscription: {
      paddle:
        '구독이 아직 갱신되고 있어요. 계정을 삭제해도 구독은 해지되지 않고 계속 결제돼요. 삭제하기 전에 웹의 구독 관리에서 해지해 주세요.',
      app_store:
        '구독이 아직 갱신되고 있어요. 계정을 삭제해도 구독은 해지되지 않고 계속 결제돼요. 삭제하기 전에 App Store에서 해지해 주세요.',
      play_store:
        '구독이 아직 갱신되고 있어요. 계정을 삭제해도 구독은 해지되지 않고 계속 결제돼요. 삭제하기 전에 Google Play에서 해지해 주세요.',
      other:
        '구독이 아직 갱신되고 있어요. 계정을 삭제해도 구독은 해지되지 않고 계속 결제돼요. 삭제하기 전에 결제한 곳에서 해지해 주세요.',
    },
    deleteSubscriptionLink: '구독 관리 열기',
    // 확인 절차(계정 이메일 입력)는 account.md §4가 정했다.
    deleteEmailLabel: '확인을 위해 계정 이메일을 입력해 주세요.',
    deleteConfirm: '삭제하기',
    deleteFailed: '계정을 삭제하지 못했어요. 다시 시도해 주세요.',
    deleteMismatch: '계정의 이메일과 달라요. 다시 확인해 주세요.',
  },
  settings: {
    title: '재노출 설정',
    back: '마이페이지로',
    sub: '저장한 것을 얼마나 자주 다시 보여드릴지 정해 주세요.',
    loadFailed: '재노출 설정을 불러오지 못했어요. 다시 시도해 주세요.',
    saveFailed: '저장하지 못했어요. 다시 시도해 주세요.',
    freqTitle: '얼마나 자주',
    frequencies: {
      off: { label: '끄기', desc: '다시 보여드리지 않아요.' },
      weekly: { label: '주 1회', desc: '월요일' },
      thrice_weekly: { label: '주 3회', desc: '월 · 수 · 금요일' },
      daily: { label: '매일', desc: '매일 아침' },
    },
    freqNote: '한 번에 5개까지, 오전 8시에 골라 드려요.',
    foldTitle: '다시 보여줄 북마크 폴더',
    foldNote:
      '체크한 폴더의 북마크만 다시 보여드려요. 고르지 않은 폴더는 나오지 않아요. 직접 저장한 것은 늘 포함돼요.',
    folderCount: (count) => `${count.toLocaleString('en-US')}개`,
    alertTitle: '알림',
    mail: '메일로도 받기',
    // 디자인은 "…com으로"다. 주소의 끝 글자에 따라 조사가 달라져 "주소로"로 적었다.
    mailDesc: (email) =>
      email ? `같은 날 ${email} 주소로 보내 드려요.` : '같은 날 계정 이메일로 보내 드려요.',
    alertOff: '재노출을 켜면 알림을 받을 수 있어요.',
  },
  contact: {
    title: '문의하기',
    back: '마이페이지로',
    sub: '불편한 점이나 바라는 점을 알려 주세요. 메일로 답해 드려요.',
    // 디자인은 "…com으로"다. 주소의 끝 글자에 따라 조사가 달라져 "주소로"로 적었다 (sentDesc도).
    replyNote: (email) => (email ? `${email} 주소로 답해 드려요.` : '답은 계정 이메일로 드려요.'),
    label: '문의 내용',
    placeholder: '무엇을 도와드릴까요?',
    hint: '안 되는 것이 있으면 링크나 화면을 함께 적어 주세요.',
    tooLong: '2,000자 안으로 줄여 주세요.',
    count: (length, max) => `${formatCount(length)} / ${formatCount(max)}`,
    send: '보내기',
    sending: '보내는 중이에요',
    // empty는 서버가 빈 문의를
    // 거부했을 때만 보인다 — 화면에서는 보내기 버튼이 꺼져 있다.
    empty: '문의 내용을 입력해 주세요.',
    rateLimited: '잠시 뒤에 다시 보내 주세요.',
    failed: '문의를 보내지 못했어요. 다시 시도해 주세요.',
    sentTitle: '문의를 보냈어요',
    sentDesc: (email) =>
      email ? `${email} 주소로 답해 드릴게요.` : '계정 이메일로 답해 드릴게요.',
    again: '다른 문의 쓰기',
  },
  imports: {
    title: '북마크 가져오기',
    back: '마이페이지로',
    sub: '브라우저에 저장해 둔 북마크를 가져와요.',
    howTitle: '먼저 브라우저에서 내보내 주세요',
    steps: [
      '브라우저에서 북마크 관리자를 열어요.',
      '메뉴에서 북마크 내보내기를 골라요. Safari는 파일 메뉴의 내보내기에 있어요.',
      '저장된 HTML 파일을 여기에 올려요.',
    ],
    upTitle: '파일 올리기',
    dropTitle: '파일을 여기에 끌어다 놓거나 골라 주세요.',
    choose: '파일 고르기',
    // 디자인은 버튼의 도는 표시로 보인다. 글자로 옮겼다.
    uploading: '올리는 중이에요',
    dropHint: '브라우저에서 내보낸 HTML 파일',
    badFile: '북마크 파일이 아니에요. 브라우저에서 내보낸 HTML 파일을 올려 주세요.',
    noBookmarks: '이 파일에는 가져올 수 있는 북마크가 없어요.',
    tooLarge: '파일이 너무 커요. 북마크를 나눠서 내보낸 뒤 다시 올려 주세요.',
    failed: '가져오지 못했어요. 다시 시도해 주세요.',
    retry: '다시 시도',
    imported: (count) => `북마크 ${formatCount(count)}개를 가져왔어요`,
    nothingNew: '새로 가져온 북마크가 없어요',
    duplicates: (count) => `이미 저장한 ${formatCount(count)}개는 건너뛰었어요.`,
    skipped: (count) => `웹 주소가 아닌 ${formatCount(count)}개는 가져오지 않았어요.`,
    reading: '페이지를 읽는 중이에요',
    progress: (done, total) => `${formatCount(done)} / ${formatCount(total)}`,
    leave: '이 화면을 떠나도 계속돼요. 가져온 북마크는 벌써 보관함과 검색에 나와요.',
    progressFailed: '진행 상태를 불러오지 못했어요. 곧 다시 확인할게요.',
    openLibrary: '보관함 열기',
    doneTitle: (count) => `${formatCount(count)}개를 모두 읽었어요`,
    doneDesc:
      '읽을 수 있는 페이지는 제목과 본문이 준비됐어요. 요약은 시간을 두고 만들어져요. 하루쯤 걸릴 수 있어요.',
    nextTitle: '이어서 할 일',
    folders: '다시 보여줄 폴더 고르기',
    foldersDesc: '가져온 북마크는 폴더를 고르기 전까지 다시 보여드리지 않아요.',
    tidy: '정리하기',
    tidyDesc: '열리지 않는 링크가 여기 모여요. 확인에 일주일쯤 걸릴 수 있어요.',
    libraryDesc: '가져온 것을 모두 볼 수 있어요.',
    again: '다른 파일 가져오기',
    summaryNote: '요약은 시간을 두고 만들어져요. 하루쯤 걸릴 수 있어요.',
    readOnlyTitle: '지금은 북마크를 가져올 수 없어요',
    readOnlyDesc: '체험이나 구독이 끝났어요. 구독하면 북마크를 개수 제한 없이 가져올 수 있어요.',
    subscribe: '구독하기',
  },
  plan: {
    title: '요금제',
    back: '마이페이지로',
    sub: '가입하면 14일 동안 모든 기능을 써 볼 수 있어요. 그 뒤에는 구독하면 계속 쓸 수 있어요.',
    loadFailed: '요금제를 불러오지 못했어요. 다시 시도해 주세요.',
    nowTitle: '지금 요금제',
    usage: '이번 달 AI 요약',
    usageText: (used, limit) => `${formatCount(used)} / ${formatCount(limit)}`,
    trialSide: (daysLeft) => `${daysLeft}일 남음`,
    renewsSide: (date) => `${koDay(date)}에 갱신`,
    endsSide: (date) => `${koDay(date)}에 끝남`,
    lines: {
      read_only:
        '체험이나 구독이 끝났어요. 저장한 것은 그대로 보고 찾을 수 있지만, 새로 저장할 수는 없어요.',
      trial:
        '가입하고 14일 동안 모든 기능을 한도 없이 쓸 수 있어요. 끝나고 구독하지 않으면 읽기 전용이 돼요.',
      paid: 'AI 요약과 의미 검색, 북마크 가져오기를 쓰고 있어요.',
    },
    over: '이번 달 한도를 다 썼어요. 새로 저장한 것은 기다렸다가 다음 달 한도가 돌아오면 요약해요.',
    ending: (date) =>
      `해지했어요. ${koDay(date)}까지는 모든 기능을 쓰고, 그 뒤로 읽기 전용이 돼요. 저장한 것은 그대로 보고 찾을 수 있지만, 새로 저장할 수는 없어요.`,
    billingIssue: '결제에 문제가 있어요. 결제한 곳에서 결제 수단을 확인해 주세요.',
    paidVia: {
      paddle: '웹에서 결제한 구독이에요.',
      app_store: 'App Store에서 결제한 구독이에요.',
      play_store: 'Google Play에서 결제한 구독이에요.',
      other: '결제한 곳을 확인할 수 없는 구독이에요.',
    },
    manageHint: {
      paddle: '해지와 결제 수단 변경은 결제 서비스의 구독 관리 화면에서 해요.',
      app_store: '해지와 결제 수단 변경은 App Store의 구독 관리에서 해요. 웹에서는 바꿀 수 없어요.',
      play_store:
        '해지와 결제 수단 변경은 Google Play의 구독 관리에서 해요. 웹에서는 바꿀 수 없어요.',
      other: '이 구독은 여기서 관리할 수 없어요. 바꾸려면 문의해 주세요.',
    },
    manage: '구독 관리',
    manageStore: { app_store: 'App Store에서 관리', play_store: 'Google Play에서 관리' },
    manageUnavailable: '구독 관리 화면의 주소를 아직 받지 못했어요. 급하면 문의해 주세요.',
    contact: '문의하기',
    buyTitle: '구독하기',
    buyDesc: '매달 결제돼요. 언제든 해지할 수 있어요.',
    subscribe: '구독하기',
    noteWeb: '결제 화면으로 이어져요.',
    notReady: '웹 결제를 준비하고 있어요. 아직 여기서 구독할 수 없어요.',
    configFailed: '결제 정보를 불러오지 못했어요. 다시 시도해 주세요.',
    opening: '결제 화면을 여는 중이에요',
    openFailed: '결제 화면을 열지 못했어요. 화면을 새로 고친 뒤 다시 시도해 주세요.',
    payFailed: '결제하지 못했어요. 요금제는 그대로예요.',
    confirming: '결제를 확인하고 있어요.',
    pending:
      '결제는 됐어요. 요금제에 반영하는 중이에요. 잠시 뒤 다시 확인해 주세요. 다시 결제하지 않아도 돼요.',
    recheck: '다시 확인',
    rechecking: '확인하는 중이에요',
    stillPending: '아직 반영되지 않았어요. 잠시 뒤 다시 확인해 주세요.',
    started: '구독을 시작했어요. AI 요약과 의미 검색, 북마크 가져오기를 쓸 수 있어요.',
    cmpTitle: '요금제 비교',
    trial: '체험',
    paid: '유료',
    rows: {
      saving: '저장',
      keyword: '키워드 검색',
      resurfacing: '다시 보여주기',
      ai: 'AI 요약 · 의미 검색',
      importing: '북마크 가져오기',
    },
    unlimited: '제한 없음',
    yes: '가능',
    noLimit: '한도 없음',
    // 디자인은 수를 적어 두었다(월 1,000개). 수는 화면이 넣는다 — 유료면 서버가 준 한도다.
    paidAi: (limit) => `월 ${formatCount(limit)}개`,
    afterTrialNote: (limit) =>
      `14일 체험이 끝나고 구독하지 않으면 읽기 전용이 돼요. 저장한 것은 그대로 보고 찾을 수 있지만, 새 저장과 다시 보여주기는 멈춰요. 가져온 북마크는 월 ${formatCount(limit)}개에 세지 않아요.`,
  },
  readOnly: {
    title: '체험이나 구독이 끝났어요',
    desc: '저장해 둔 것은 그대로 보고 찾을 수 있어요. 새로 저장하기와 다시 보여주기는 멈춰 있어요.',
    subscribe: '구독하기',
    save: '체험이나 구독이 끝나서 새로 저장할 수 없어요.',
    // 저장이 아닌 바꾸기가 거부됐을 때. 저장의 알림과 같은 말투로 썼다.
    change: '체험이나 구독이 끝나서 바꿀 수 없어요.',
  },
  home: {
    recent: '최근 저장',
    seeAll: '전체 보기',
    loading: '불러오는 중이에요',
    retry: '다시 시도하기',
    more: '더 보기',
    open: '원문 보기',
    openLabel: (title) => `원문 보기: ${title}`,
    pending: '처리 중',
    failed: '페이지 정보를 가져오지 못했어요',
    firstTitle: '저장한 콘텐츠가 아직 없어요',
    firstDesc: '링크를 저장하면 짧게 요약해 두고, 시간이 지나면 여기에서 다시 보여드려요.',
    saveLinkLong: '링크 저장하기',
    importBookmarks: '북마크 가져오기',
  },
  extraction: { full: '본문 확보', partial: '본문 일부', metadata_only: '메타데이터만' },
  saved: { justNow: '방금' },
  saveDialog: {
    title: '링크 저장하기',
    label: '링크 주소',
    save: '저장',
    close: '닫기',
    created: '저장했어요.',
    duplicate: '이미 저장한 링크예요. 맨 위로 올렸어요.',
    restored: '휴지통에 있던 링크를 되살렸어요.',
    empty: '주소를 입력해 주세요.',
    invalid: 'http 또는 https 주소만 저장할 수 있어요.',
    failed: '저장하지 못했어요. 다시 시도해 주세요.',
  },
  errors: {
    unreachable: '서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.',
    list: '목록을 불러오지 못했어요. 다시 시도해 주세요.',
  },
  summary: {
    aiSummary: 'AI 요약',
    pageDescription: '페이지 설명',
    pending: '요약을 준비하고 있어요',
    failed: '요약을 만들지 못했어요. 주소로는 찾을 수 있어요.',
    no_content: '본문을 읽지 못했어요. 제목과 주소만 저장돼 있어요.',
    // 아래 둘은 디자인에 아직 없는 상태다 (summary.md §5).
    plan_required: '요약은 유료 기능이에요',
    limit_waiting: 'AI 한도를 넘어서 요약을 기다리고 있어요',
  },
  resurfacing: {
    today: '오늘의 재발견',
    position: (index, total) => `${total}개 중 ${index}번째`,
    loadFailed: '오늘의 재발견을 불러오지 못했어요.',
    // 디자인은 왼쪽이 넘기기, 오른쪽이 보관이다. 밀기를 다시 정하면서 고쳤다 (2026-12-03).
    cardLabel: '지금 콘텐츠. 왼쪽으로 밀면 삭제하고 오른쪽으로 밀면 나중에 다시 봐요',
    hint: '카드를 옆으로 끌거나 키보드 ← → 를 눌러요. 왼쪽은 삭제, 오른쪽은 나중에 다시 보기예요.',
    skip: '넘기기',
    later: '나중에',
    laterLong: '나중에 다시 보기',
    del: '삭제',
    deleteLong: '삭제하기',
    more: '더 보기',
    stop: '재노출 중단',
    prev: '이전 콘텐츠',
    backLong: '이전 콘텐츠로 돌아가기',
    details: '자세히 보기',
    detailsLabel: (title) => `자세히 보기: ${title}`,
    detailTitle: '자세히',
    close: '닫기',
    aiSummary: 'AI 요약',
    labelPartial: 'AI 요약 · 본문 일부만 읽었어요',
    labelDead: '저장해 둔 AI 요약 · 원문은 사라졌어요',
    myNote: '내 메모',
    keyPoints: '핵심 내용',
    aiNote: 'AI가 본문에서 뽑았어요. 원문과 다를 수 있어요.',
    justOpened: '방금 열어 봄',
    // 이전에 들어왔을 때 연 카드.
    opened: '열어 봄',
    sumPending: '요약을 준비하고 있어요. 제목과 출처는 먼저 볼 수 있어요.',
    sumFailed: ['요약을 만들지 못했어요.', '제목과 출처를 보고 판단해 주세요.'],
    noBody: ['본문을 읽지 못했어요.', '제목과 주소만 저장돼 있어요.'],
    deadNote: '원문 페이지가 사라져서 열 수 없어요. 저장해 둔 요약과 메모는 남아 있어요.',
    doneTitle: '오늘의 재발견을 마쳤어요',
    nextTime: '다음에 또 골라 둘게요.',
    doneSkipped: '넘긴 콘텐츠는 그대로 있어요. 다음에 또 골라 둘게요.',
    reviewSkipped: '넘긴 콘텐츠 다시 보기',
    openLibrary: '보관함 보기',
    count: (count) => `${count}개`,
    rowOpened: '원문을 열어 본 콘텐츠',
    rowLater: '나중에 다시 볼 콘텐츠',
    rowStopped: '다시 보여드리지 않을 콘텐츠',
    rowDeleted: '휴지통으로 옮긴 콘텐츠',
    noneTitle: '아직 다시 만나볼 콘텐츠가 없어요',
    noneDesc: '저장하고 일주일쯤 지나면 여기에서 다시 보여드려요.',
    noneDesc2: '가져온 북마크는 폴더를 골라야 포함돼요.',
    chooseFolders: '가져온 폴더 고르기',
    savedToday: '오늘 저장',
    savedAgo: (count, unit) =>
      `${count}${{ day: '일', week: '주', month: '달', year: '년' }[unit]} 전 저장`,
    msgLater: '다음에 다시 보여드릴게요',
    msgStop: '홈에 다시 보여드리지 않을게요',
    actionFailed: '처리하지 못했어요. 다시 시도해 주세요.',
    undoRoundPassed: '지난 재발견의 카드라서 되돌릴 수 없어요.',
    undoCardFailed: '휴지통에서 되살렸지만 카드는 되돌리지 못했어요.',
    settings: '재노출 설정',
    listView: '목록으로 보기',
    oneView: '하나씩 보기',
    sub: '저장해 두고 잊고 있던 콘텐츠예요.',
    mailAskTitle: '메일로도 받아 보시겠어요?',
    mailAskDesc:
      '다시 보여드리는 날 아침에 계정 이메일로도 보내 드려요. 재노출 설정에서 언제든 끌 수 있어요.',
    mailAskAccept: '메일로 받기',
    mailAskDismiss: '괜찮아요',
    // 권유에 답한 뒤의 알림.
    mailAskDone: '이제 메일로도 보내 드려요',
    mailAskFailed: '저장하지 못했어요. 다시 시도해 주세요.',
    dSavedOn: '저장한 날',
    dSource: '출처',
    dBody: '본문',
    dGone: '원문 페이지가 사라졌어요',
    extLong: {
      full: '본문 전체를 읽고 요약했어요',
      partial: '본문 일부만 읽을 수 있었어요',
      metadata_only: '제목과 페이지 설명만 가져왔어요',
    },
  },
  library: {
    title: '보관함',
    // 디자인에 없는 문구다 (묶음의 이름은 화면에 보이지 않는다).
    views: '보기',
    all: '전체',
    tidy: '정리',
    trash: '휴지통',
    sortLabel: '정렬',
    newest: '최근순',
    oldest: '오래된 순',
    folderLabel: '가져온 폴더',
    allFolders: '모든 폴더',
    count: (count) => `${count}개`,
    open: '원문 열기',
    openLabel: (title) => `원문 열기: ${title}`,
    del: '삭제',
    delLabel: (title) => `삭제: ${title}`,
    restore: '복구',
    restoreLabel: (title) => `복구: ${title}`,
    forever: '완전히 지우기',
    foreverLabel: (title) => `완전히 지우기: ${title}`,
    emptyTrash: '휴지통 비우기',
    deadNote: '원문 페이지가 사라졌어요. 저장해 둔 요약과 메모는 남아 있어요.',
    trashNote: '삭제한 콘텐츠는 완전히 지우기 전까지 여기 남아 있어요.',
    emptyAll: [
      '저장한 콘텐츠가 아직 없어요',
      '링크를 저장하거나, 다른 앱에서 Rebomi로 공유해 보세요.',
    ],
    // 고른 폴더에 남은 것이 없을 때.
    emptyFolder: ['이 폴더에는 콘텐츠가 없어요', '다른 폴더를 고르거나 모든 폴더를 보세요.'],
    emptyTrashed: ['휴지통이 비어 있어요', '삭제한 콘텐츠가 여기 보여요.'],
    deleteTitle: '이 콘텐츠를 삭제할까요?',
    deleteDesc: '휴지통으로 옮겨요. 휴지통에서 복구할 수 있어요.',
    foreverTitle: '완전히 지울까요?',
    foreverDesc: '콘텐츠와 요약, 메모가 영구히 삭제돼요. 되돌릴 수 없어요.',
    emptyTitle: '휴지통을 비울까요?',
    emptyDesc: (count) =>
      count === null
        ? '휴지통의 콘텐츠와 요약, 메모가 모두 영구히 삭제돼요. 되돌릴 수 없어요.'
        : `${count}개의 콘텐츠와 요약, 메모가 모두 영구히 삭제돼요. 되돌릴 수 없어요.`,
    restored: '보관함으로 되돌렸어요',
    restoreFailed: '복구하지 못했어요. 다시 시도해 주세요.',
    foreverFailed: '완전히 지우지 못했어요. 다시 시도해 주세요.',
    emptyFailed: '휴지통을 비우지 못했어요. 다시 시도해 주세요.',
    memo: '메모',
    memoAdd: '메모 쓰기',
    memoAddLabel: (title) => `메모 쓰기: ${title}`,
    memoEdit: '메모 고치기',
    memoEditLabel: (title) => `메모 고치기: ${title}`,
    memoPlaceholder: '왜 저장했는지 적어 두세요',
    memoHint: (max) => `한 줄, ${max}자까지 쓸 수 있어요.`,
    memoSave: '저장',
    memoFailed: '메모를 저장하지 못했어요. 다시 시도해 주세요.',
    select: '고르기',
    picked: (count) => `${count}개 골랐어요`,
    pickLabel: (title) => `‘${title}’ 고르기`,
    bulkTitle: (count) => `${count}개를 삭제할까요?`,
    bulkDesc: () => '휴지통으로 옮겨요. 휴지통에서 복구할 수 있어요.',
    bulkTrashed: (count) => `${count}개를 휴지통으로 옮겼어요`,
    tidyTitle: (count) => `열리지 않는 링크가 ${count}개 있어요`,
    tidyDesc: '삭제하면 휴지통으로 옮겨요. 휴지통에서 복구할 수 있어요.',
    tidyAll: '모두 삭제',
    emptyTidy: ['정리할 것이 없어요', '저장한 링크가 모두 잘 열려요.'],
  },
  search: {
    placeholder: '어떤 내용을 찾고 있나요?',
    clear: '검색어 지우기',
    results: '검색 결과',
    // 문장으로 찾으라는 말은 뜻으로 찾을 수 있는 요금제에만 한다 (2026-12-10 결정).
    idleDesc: '제목이 기억나지 않아도 괜찮아요. 떠오르는 내용을 문장으로 적어 보세요.',
    idleDescReadOnly: '제목이나 주소, 본문에 있던 단어로 찾아요.',
    idleExample: 'Next.js에서 여러 서비스를 독립적으로 배포하는 방법에 관한 글',
    searching: '찾고 있어요',
    found: (count) => `${count}개를 찾았어요`,
    pendingNote: '요약을 준비 중인 콘텐츠는 제목과 주소로 찾았어요.',
    more: '결과 더 보기',
    noMatch: '맞는 콘텐츠를 찾지 못했어요',
    emptyLine1: '다른 표현으로 다시 찾아보세요.',
    emptyLine2: '제목이나 주소의 일부만 입력해도 돼요.',
    failed: '검색하지 못했어요',
    errLine1: '연결에 잠깐 문제가 생겼어요.',
    errLine2: '잠시 후 다시 시도해주세요.',
    tooLong: '검색어가 너무 길어요',
    tooLongDesc: (maxTerms) => `단어를 ${maxTerms}개까지 줄여서 다시 찾아보세요.`,
    related: '관련 문장',
    similar: '뜻이 비슷한 문장',
    titleMatch: '제목이 일치해요',
    titleWords: (words) => `${words.map((word) => `‘${word}’`).join(', ')} 단어가 제목에 있어요`,
    urlMatch: '주소가 일치해요',
    noteMatch: '메모가 일치해요',
    summaryMatch: 'AI 요약이 일치해요',
    menu: '더 보기',
    deleteLong: '삭제하기',
    deleteTitle: '이 콘텐츠를 삭제할까요?',
    deleteDesc: '휴지통으로 옮겨요. 휴지통에서 복구할 수 있어요.',
    cancel: '취소',
    trashed: '휴지통으로 옮겼어요',
    undo: '되돌리기',
    deleteFailed: '삭제하지 못했어요. 다시 시도해 주세요.',
    undoFailed: '되돌리지 못했어요. 다시 시도해 주세요.',
  },
}

const en: AppCopy = {
  nav: {
    label: 'Main menu',
    home: 'Home',
    search: 'Search',
    library: 'Library',
    account: 'Account',
  },
  saveLink: 'Save link',
  account: {
    title: 'Account',
    loadFailed: 'We couldn’t load your account. Please try again.',
    edit: 'Edit',
    nameLabel: 'Name',
    save: 'Save',
    cancel: 'Cancel',
    nameHint: 'Up to 50 characters.',
    nameEmpty: 'Enter a name.',
    saveFailed: 'We couldn’t save that. Please try again.',
    signedWith: (providers) => `Signed in with ${providers.map(providerName).join(' and ')}`,
    subTitle: 'Subscription',
    plans: { read_only: 'Read-only', trial: 'Trial', paid: 'Paid' },
    planLines: {
      readOnly:
        'Your trial or subscription has ended. You can still view and search what you saved.',
      trial: (daysLeft) =>
        daysLeft === 1 ? '1 day left in your trial.' : `${daysLeft} days left in your trial.`,
      renews: (date) => `Renews on ${enFullDay(date)}.`,
      ends: (date) => `Ends on ${enFullDay(date)}. You won’t be charged again.`,
      billingIssue: 'There’s a problem with your payment. Please check your payment method.',
    },
    seePlans: 'See plans',
    subscribe: 'Subscribe',
    manageSub: 'Manage subscription',
    resurfacing: 'Resurfacing',
    resurfacingSettings: 'Resurfacing settings',
    appearance: 'Appearance',
    themes: { system: 'System', light: 'Light', dark: 'Dark' },
    data: 'Your data',
    exportData: 'Export data',
    exportDesc: 'Download your saved links, notes and summaries as a JSON file.',
    exportFailed: 'We couldn’t export your data. Please try again.',
    exportRateLimited: 'Please try again in a little while.',
    importBookmarks: 'Import bookmarks',
    importDesc: 'Bring in the bookmarks you saved in your browser.',
    support: 'Help',
    contact: 'Contact us',
    terms: 'Terms',
    privacy: 'Privacy Policy',
    signOut: 'Sign out',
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
    deleteSubscriptionLink: 'Manage subscription',
    deleteEmailLabel: 'Type your account email to confirm.',
    deleteConfirm: 'Delete account',
    deleteFailed: 'We couldn’t delete your account. Please try again.',
    deleteMismatch: 'That doesn’t match your account email. Please check it.',
  },
  settings: {
    title: 'Resurfacing settings',
    back: 'Back to account',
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
    folderCount: (count) => `${count.toLocaleString('en-US')} ${count === 1 ? 'item' : 'items'}`,
    alertTitle: 'Alerts',
    mail: 'Get them by email too',
    mailDesc: (email) =>
      email ? `Sent to ${email} on the same days.` : 'Sent to your account email on the same days.',
    alertOff: 'Turn resurfacing on to get alerts.',
  },
  contact: {
    title: 'Contact us',
    back: 'Back to account',
    sub: 'Tell us what went wrong or what you’d like to see. We’ll reply by email.',
    replyNote: (email) =>
      email ? `We’ll reply to ${email}.` : 'We’ll reply to your account email.',
    label: 'Your message',
    placeholder: 'What can we help with?',
    hint: 'Include the link or screen if something isn’t working.',
    tooLong: 'Keep it within 2,000 characters.',
    count: (length, max) => `${formatCount(length)} / ${formatCount(max)}`,
    send: 'Send',
    sending: 'Sending',
    empty: 'Enter a message.',
    rateLimited: 'Please try again in a little while.',
    failed: 'We couldn’t send your message. Please try again.',
    sentTitle: 'Message sent',
    sentDesc: (email) =>
      email ? `We’ll reply to ${email}.` : 'We’ll reply to your account email.',
    again: 'Write another',
  },
  imports: {
    title: 'Import bookmarks',
    back: 'Back to account',
    sub: 'Bring in the bookmarks you saved in your browser.',
    howTitle: 'Export from your browser first',
    steps: [
      'Open the bookmark manager in your browser.',
      'From its menu, choose Export bookmarks. In Safari, it’s under File › Export.',
      'Upload the HTML file it saves.',
    ],
    upTitle: 'Upload the file',
    dropTitle: 'Drop the file here, or choose it.',
    choose: 'Choose file',
    uploading: 'Uploading…',
    dropHint: 'An HTML file exported from your browser',
    badFile: 'This doesn’t look like a bookmarks file. Upload the HTML file your browser exported.',
    noBookmarks: 'There are no bookmarks we can import in this file.',
    tooLarge: 'This file is too large. Export your bookmarks in smaller parts and try again.',
    failed: 'We couldn’t import that. Please try again.',
    retry: 'Try again',
    imported: (count) =>
      count === 1 ? '1 bookmark imported' : `${formatCount(count)} bookmarks imported`,
    nothingNew: 'No new bookmarks imported',
    duplicates: (count) =>
      count === 1
        ? '1 you had already saved was skipped.'
        : `${formatCount(count)} you had already saved were skipped.`,
    skipped: (count) =>
      count === 1
        ? '1 that isn’t a web address was left out.'
        : `${formatCount(count)} that aren’t web addresses were left out.`,
    reading: 'Reading the pages',
    progress: (done, total) => `${formatCount(done)} of ${formatCount(total)}`,
    leave: 'You can leave this page. The bookmarks already show up in your library and in search.',
    progressFailed: 'We couldn’t check the progress. We’ll check again shortly.',
    openLibrary: 'Open library',
    doneTitle: (count) =>
      count === 1 ? 'Your bookmark is ready' : `All ${formatCount(count)} are ready`,
    doneDesc:
      'Titles and text are in for the pages we could read. Summaries are made over time and can take up to about a day.',
    nextTitle: 'What’s next',
    folders: 'Choose folders to bring back',
    foldersDesc: 'Imported bookmarks stay out of your finds until you pick their folder.',
    tidy: 'Tidy up',
    tidyDesc: 'Links that no longer open gather there. Confirming can take about a week.',
    libraryDesc: 'See everything you imported.',
    again: 'Import another file',
    summaryNote: 'Summaries are made over time. It can take up to about a day.',
    readOnlyTitle: 'You can’t import bookmarks right now',
    readOnlyDesc:
      'Your trial or subscription has ended. Subscribe to bring in your bookmarks, as many as you have.',
    subscribe: 'Subscribe',
  },
  plan: {
    title: 'Plan',
    back: 'Back to account',
    sub: 'You get every feature for 14 days after signing up. After that, a subscription keeps everything going.',
    loadFailed: 'We couldn’t load your plan. Please try again.',
    nowTitle: 'Your plan',
    usage: 'AI summaries this month',
    usageText: (used, limit) => `${formatCount(used)} / ${formatCount(limit)}`,
    trialSide: (daysLeft) => (daysLeft === 1 ? '1 day left' : `${daysLeft} days left`),
    renewsSide: (date) => `Renews ${enDay(date)}`,
    endsSide: (date) => `Ends ${enDay(date)}`,
    lines: {
      read_only:
        'Your trial or subscription has ended. You can still view and search what you saved, but you can’t save anything new.',
      trial:
        'You have every feature, with no limits, for 14 days after signing up. After that, without a subscription, your account becomes read-only.',
      paid: 'AI summaries, search by meaning and bookmark import are on.',
    },
    over: 'You’ve reached this month’s limit. New saves wait and are summarized when the limit comes back next month.',
    ending: (date) =>
      `You cancelled. You keep every feature until ${enDay(date)}, then your account becomes read-only. You can still view and search what you saved, but you can’t save anything new.`,
    billingIssue:
      'There’s a problem with your payment. Please check your payment method where you subscribed.',
    paidVia: {
      paddle: 'You subscribed on the web.',
      app_store: 'You subscribed through the App Store.',
      play_store: 'You subscribed through Google Play.',
      other: 'We can’t tell where this subscription was paid for.',
    },
    manageHint: {
      paddle: 'Cancel or change your payment method on the payment service’s subscription page.',
      app_store:
        'Cancel or change your payment method in your App Store subscriptions. It can’t be changed on the web.',
      play_store:
        'Cancel or change your payment method in your Google Play subscriptions. It can’t be changed on the web.',
      other: 'This subscription can’t be managed here. Contact us to change it.',
    },
    manage: 'Manage subscription',
    manageStore: { app_store: 'Manage in the App Store', play_store: 'Manage in Google Play' },
    manageUnavailable:
      'We don’t have the link to your subscription page yet. Contact us if it’s urgent.',
    contact: 'Contact us',
    buyTitle: 'Subscribe',
    buyDesc: 'Billed monthly. Cancel any time.',
    subscribe: 'Subscribe',
    noteWeb: 'You’ll continue on the payment page.',
    notReady: 'Web payments aren’t ready yet. You can’t subscribe here for now.',
    configFailed: 'We couldn’t load the payment details. Please try again.',
    opening: 'Opening the payment page',
    openFailed: 'We couldn’t open the payment page. Reload this page and try again.',
    payFailed: 'The payment didn’t go through. Your plan hasn’t changed.',
    confirming: 'Confirming your payment.',
    pending:
      'Your payment went through. We’re still updating your plan. Check again in a moment — you don’t need to pay again.',
    recheck: 'Check again',
    rechecking: 'Checking',
    stillPending: 'It hasn’t updated yet. Please check again in a moment.',
    started:
      'Your subscription has started. AI summaries, search by meaning and bookmark import are on.',
    cmpTitle: 'What’s included',
    trial: 'Trial',
    paid: 'Paid',
    rows: {
      saving: 'Saving',
      keyword: 'Keyword search',
      resurfacing: 'Bringing things back',
      ai: 'AI summaries · search by meaning',
      importing: 'Bookmark import',
    },
    unlimited: 'Unlimited',
    yes: 'Yes',
    noLimit: 'No limit',
    paidAi: (limit) => `${formatCount(limit)} a month`,
    afterTrialNote: (limit) =>
      `When the 14-day trial ends without a subscription, your account becomes read-only: you can still view and search what you saved, but saving and bringing things back are paused. Imported bookmarks don’t count toward the ${formatCount(limit)} a month.`,
  },
  readOnly: {
    title: 'Your trial or subscription has ended',
    desc: 'You can still view and search what you saved. Saving new things and bringing them back are paused.',
    subscribe: 'Subscribe',
    save: 'Your trial or subscription has ended, so you can’t save anything new.',
    change: 'Your trial or subscription has ended, so you can’t change this.',
  },
  home: {
    recent: 'Recently saved',
    seeAll: 'See all',
    loading: 'Loading',
    retry: 'Try again',
    more: 'More',
    open: 'Open original',
    openLabel: (title) => `Open original: ${title}`,
    pending: 'Processing',
    failed: 'Couldn’t fetch the page details',
    firstTitle: 'Nothing saved yet',
    firstDesc: 'Save a link and we’ll summarize it, then bring it back here after a while.',
    saveLinkLong: 'Save a link',
    importBookmarks: 'Import bookmarks',
  },
  extraction: { full: 'Full text', partial: 'Partial text', metadata_only: 'Metadata only' },
  saved: { justNow: 'Just now' },
  saveDialog: {
    title: 'Save a link',
    label: 'Link URL',
    save: 'Save',
    close: 'Close',
    created: 'Saved.',
    duplicate: 'You’ve already saved this link. Moved it to the top.',
    restored: 'Restored this link from the trash.',
    empty: 'Enter a URL.',
    invalid: 'Only http or https URLs can be saved.',
    failed: 'We couldn’t save that. Please try again.',
  },
  errors: {
    unreachable: 'Can’t reach the server. Please try again in a moment.',
    list: 'We couldn’t load your list. Please try again.',
  },
  summary: {
    aiSummary: 'AI summary',
    pageDescription: 'Page description',
    pending: 'Preparing the summary',
    failed: 'Couldn’t create a summary. You can still find it by URL.',
    no_content: 'We couldn’t read the page. Only the title and URL are saved.',
    plan_required: 'Summaries are a paid feature',
    limit_waiting: 'Over the AI limit. The summary is waiting.',
  },
  resurfacing: {
    today: 'Today’s finds',
    position: (index, total) => `${index} of ${total}`,
    loadFailed: 'We couldn’t load today’s finds.',
    cardLabel: 'Current item. Swipe left to delete, right to see it again later',
    hint: 'Drag the card or use the ← → keys. Left deletes, right brings it back later.',
    skip: 'Skip',
    later: 'Later',
    laterLong: 'See it again later',
    del: 'Delete',
    deleteLong: 'Delete',
    more: 'More',
    stop: 'Stop resurfacing',
    prev: 'Previous item',
    backLong: 'Go back to the previous item',
    details: 'See details',
    detailsLabel: (title) => `See details: ${title}`,
    detailTitle: 'Details',
    close: 'Close',
    aiSummary: 'AI summary',
    labelPartial: 'AI summary · Only part of the page was read',
    labelDead: 'Saved AI summary · The original is gone',
    myNote: 'My note',
    keyPoints: 'Key points',
    aiNote: 'Pulled from the text by AI. It may differ from the original.',
    justOpened: 'Opened just now',
    opened: 'Opened',
    sumPending: 'The summary is on its way. The title and source are ready now.',
    sumFailed: ['We couldn’t create a summary.', 'Go by the title and source for now.'],
    noBody: ['We couldn’t read the page.', 'Only the title and URL are saved.'],
    deadNote:
      'The original page is gone, so it can’t be opened. Your saved summary and note are still here.',
    doneTitle: 'That’s all for today',
    nextTime: 'We’ll pick more for next time.',
    doneSkipped: 'Skipped items stay as they are. We’ll pick more for next time.',
    reviewSkipped: 'Review skipped items',
    openLibrary: 'Open library',
    count: (count) => String(count),
    rowOpened: 'Originals you opened',
    rowLater: 'Coming back later',
    rowStopped: 'Won’t show again',
    rowDeleted: 'Moved to trash',
    noneTitle: 'Nothing to rediscover yet',
    noneDesc: 'Items show up here about a week after you save them.',
    noneDesc2: 'Imported bookmarks are included once you choose folders.',
    chooseFolders: 'Choose imported folders',
    savedToday: 'Saved today',
    savedAgo: (count, unit) => `Saved ${count} ${unit}${count === 1 ? '' : 's'} ago`,
    msgLater: 'We’ll show it again later',
    msgStop: 'We won’t show it on home again',
    actionFailed: 'That didn’t go through. Please try again.',
    undoRoundPassed: 'That card is from an earlier set of finds, so we can’t bring it back.',
    undoCardFailed: 'Restored from the trash, but we couldn’t bring the card back.',
    settings: 'Resurfacing settings',
    listView: 'List view',
    oneView: 'One at a time',
    sub: 'Things you saved and forgot about.',
    mailAskTitle: 'Get these by email too?',
    mailAskDesc:
      'We’ll also email them to your account address on the same mornings. You can turn it off anytime in resurfacing settings.',
    mailAskAccept: 'Email me',
    mailAskDismiss: 'No thanks',
    mailAskDone: 'We’ll email them too from now on',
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
  library: {
    title: 'Library',
    views: 'View',
    all: 'All',
    tidy: 'Tidy up',
    trash: 'Trash',
    sortLabel: 'Sort',
    newest: 'Newest first',
    oldest: 'Oldest first',
    folderLabel: 'Imported folder',
    allFolders: 'All folders',
    count: (count) => (count === 1 ? '1 item' : `${count} items`),
    open: 'Open original',
    openLabel: (title) => `Open original: ${title}`,
    del: 'Delete',
    delLabel: (title) => `Delete: ${title}`,
    restore: 'Restore',
    restoreLabel: (title) => `Restore: ${title}`,
    forever: 'Delete forever',
    foreverLabel: (title) => `Delete forever: ${title}`,
    emptyTrash: 'Empty trash',
    deadNote: 'The original page is gone. The saved summary and note are still here.',
    trashNote: 'Deleted items stay here until you delete them forever.',
    emptyAll: ['Nothing saved yet', 'Save a link, or share a page to Rebomi from another app.'],
    emptyFolder: ['Nothing in this folder', 'Pick another folder, or see all folders.'],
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
    memo: 'Note',
    memoAdd: 'Add note',
    memoAddLabel: (title) => `Add note: ${title}`,
    memoEdit: 'Edit note',
    memoEditLabel: (title) => `Edit note: ${title}`,
    memoPlaceholder: 'Why did you save this?',
    memoHint: (max) => `One line, up to ${max} characters.`,
    memoSave: 'Save',
    memoFailed: 'We couldn’t save the note. Please try again.',
    select: 'Select',
    picked: (count) => `${count} selected`,
    pickLabel: (title) => `Select “${title}”`,
    bulkTitle: (count) => (count === 1 ? 'Delete 1 item?' : `Delete ${count} items?`),
    bulkDesc: (count) =>
      count === 1
        ? 'It moves to the trash. You can restore it from there.'
        : 'They move to the trash. You can restore them from there.',
    bulkTrashed: (count) =>
      count === 1 ? 'Moved 1 item to trash' : `Moved ${count} items to trash`,
    tidyTitle: (count) =>
      count === 1 ? '1 link no longer opens' : `${count} links no longer open`,
    tidyDesc: 'They move to the trash. You can restore them from there.',
    tidyAll: 'Delete all',
    emptyTidy: ['Nothing to tidy up', 'Every link you saved still opens.'],
  },
  search: {
    placeholder: 'What are you looking for?',
    clear: 'Clear search',
    results: 'Search results',
    idleDesc: 'You don’t need the title. Describe what you remember in a sentence.',
    idleDescReadOnly: 'Search by words from the title, URL, or text.',
    idleExample: 'that article about deploying several services independently with Next.js',
    searching: 'Searching',
    found: (count) => `${count} found`,
    pendingNote: 'Items still being summarized were matched by title and URL.',
    more: 'More results',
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
    menu: 'More',
    deleteLong: 'Delete',
    deleteTitle: 'Delete this item?',
    deleteDesc: 'It moves to the trash. You can restore it from there.',
    cancel: 'Cancel',
    trashed: 'Moved to trash',
    undo: 'Undo',
    deleteFailed: 'We couldn’t delete that. Please try again.',
    undoFailed: 'We couldn’t undo that. Please try again.',
  },
}

export const APP_COPY: Record<Locale, AppCopy> = { ko, en }
