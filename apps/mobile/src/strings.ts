import type { ExtractionLevel } from '@rebomi/api-contract'

/**
 * 화면 문구. 로그인 화면은 디자인 RebomiLogin, 홈·검색과 탭은 RebomiMobile의 것이다.
 * 기기 언어가 한국어면 한국어, 아니면 영어.
 *
 * 웹(`apps/web/src/shell/copy.ts`)과 같은 뜻의 문구는 같은 말로 맞춘다. 두 곳이 문구를
 * 공유하는 패키지는 두지 않았다 — 화면마다 필요한 말이 다르고, 저장일 표기는 기기의
 * 자바스크립트 엔진이 지원하는 것이 달라 따로 만든다.
 */
const ko = {
  login: {
    title: 'Rebomi에 로그인',
    sub: '저장해 두고 잊은 것들을 다시 만나 보세요.',
    google: 'Google로 계속하기',
    apple: 'Apple로 계속하기',
    errors: {
      generic: '로그인하지 못했어요. 다시 시도해 주세요.',
      emailNotVerified: '이메일이 확인되지 않은 계정이에요. 다른 계정으로 로그인해 주세요.',
      methodUnavailable: '지금은 이 로그인 방법을 쓸 수 없어요.',
    },
  },
  unreachable: '서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.',
  retry: '다시 시도',
  signOut: '로그아웃',
  tabs: { nav: '주요 메뉴', home: '홈', search: '검색' },
  settings: { title: '설정', close: '닫기' },
  home: {
    recent: '최근 저장',
    loading: '불러오는 중이에요',
    retry: '다시 시도하기',
    more: '더 보기',
    openLabel: (title: string) => `원문 보기: ${title}`,
    firstTitle: '저장한 콘텐츠가 아직 없어요',
    firstDesc:
      '웹이나 브라우저 확장에서 링크를 저장하면 여기에 나타나요. 아래로 당기면 새로 받아 와요.',
    listFailed: '목록을 불러오지 못했어요. 다시 시도해 주세요.',
    refreshFailed: '새로 받아 오지 못했어요.',
    metadataPending: '처리 중',
    metadataFailed: '페이지 정보를 가져오지 못했어요',
  },
  search: {
    /** 검색창의 자리표시이자 이름, 그리고 입력 전 화면의 제목. */
    placeholder: '어떤 내용을 찾고 있나요?',
    clear: '검색어 지우기',
    results: '검색 결과',
    // 디자인은 "떠오르는 내용을 문장으로 적어 보세요"다. 뜻으로 찾는 검색이 생길 때 그 문구로 바꾼다.
    idleDesc: '제목이나 주소, 본문에 있던 단어로 찾아요.',
    searching: '찾고 있어요',
    found: (count: number) => `${count}개를 찾았어요`,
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
    deleteDesc: '휴지통으로 옮겨요. 30일 안에 복구할 수 있어요.',
    cancel: '취소',
    trashed: '휴지통으로 옮겼어요',
    undo: '되돌리기',
    deleteFailed: '삭제하지 못했어요. 다시 시도해 주세요.',
    undoFailed: '되돌리지 못했어요. 다시 시도해 주세요.',
  },
  /** 추출 수준 (capture.md CAP-7). */
  extraction: {
    full: '본문 확보',
    partial: '본문 일부',
    metadata_only: '메타데이터만',
  } as Record<ExtractionLevel, string>,
  /** 요약 자리에 보이는 말 (summary.md §5). */
  summary: {
    pageDescription: '페이지 설명',
    pending: '요약을 준비하고 있어요',
    failed: '요약을 만들지 못했어요',
    no_content: '본문을 읽지 못했어요',
    plan_required: '요약은 유료 기능이에요',
    limit_waiting: 'AI 한도를 넘어서 요약을 기다리고 있어요',
  },
  /** 저장일 표기. */
  saved: {
    justNow: '방금',
    minutes: (count: number) => `${count}분 전`,
    hours: (count: number) => `${count}시간 전`,
    yesterday: '어제',
    days: (count: number) => `${count}일 전`,
    date: (date: Date) => `${date.getFullYear()}. ${date.getMonth() + 1}. ${date.getDate()}.`,
  },
}

export type Strings = typeof ko

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'} ago`

const en: Strings = {
  login: {
    title: 'Sign in to Rebomi',
    sub: 'Pick up the things you saved and forgot about.',
    google: 'Continue with Google',
    apple: 'Continue with Apple',
    errors: {
      generic: 'We couldn’t sign you in. Please try again.',
      emailNotVerified: 'This account’s email isn’t verified. Please use a different account.',
      methodUnavailable: 'This sign-in method isn’t available right now.',
    },
  },
  unreachable: 'We couldn’t reach the server. Please try again in a moment.',
  retry: 'Try again',
  signOut: 'Sign out',
  tabs: { nav: 'Main menu', home: 'Home', search: 'Search' },
  settings: { title: 'Settings', close: 'Close' },
  home: {
    recent: 'Recently saved',
    loading: 'Loading',
    retry: 'Try again',
    more: 'More',
    openLabel: (title) => `Open original: ${title}`,
    firstTitle: 'Nothing saved yet',
    firstDesc:
      'Links you save on the web or with the browser extension show up here. Pull down to refresh.',
    listFailed: 'We couldn’t load your list. Please try again.',
    refreshFailed: 'We couldn’t refresh the list.',
    metadataPending: 'Processing',
    metadataFailed: 'Couldn’t fetch the page details',
  },
  search: {
    placeholder: 'What are you looking for?',
    clear: 'Clear search',
    results: 'Search results',
    idleDesc: 'Search by words from the title, URL, or text.',
    searching: 'Searching',
    found: (count) => `${count} found`,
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
    titleMatch: 'Title match',
    titleWords: (words) => `${words.map((word) => `‘${word}’`).join(', ')} in the title`,
    urlMatch: 'URL match',
    noteMatch: 'Note match',
    summaryMatch: 'AI summary match',
    open: 'Open original',
    deleteLong: 'Delete',
    deleteLabel: (title) => `Delete: ${title}`,
    deleteTitle: 'Delete this item?',
    deleteDesc: 'It moves to the trash. You can restore it within 30 days.',
    cancel: 'Cancel',
    trashed: 'Moved to trash',
    undo: 'Undo',
    deleteFailed: 'We couldn’t delete that. Please try again.',
    undoFailed: 'We couldn’t undo that. Please try again.',
  },
  extraction: { full: 'Full text', partial: 'Partial text', metadata_only: 'Metadata only' },
  summary: {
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
