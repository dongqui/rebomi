import type { LandingHeadline, LandingLocale } from './locale'

/*
 * 랜딩의 문구. 디자인(RebomiLanding)의 문구 그대로다. 다른 것은 히어로의
 * 휴대폰 그림에 있는 "삭제" 하나다 — 디자인의 "보관" 자리이고, 보관을 제품에서 없애서 일부러
 * 바꿨다 (`phone-preview.tsx`). 디자인에 없어 더한 문구는 그 자리에 적어 두었다.
 */

export type LandingCopy = {
  meta: { title: string; description: string }
  /** 두 줄로 나눠 쓴다. 한 줄짜리는 둘째가 빈 문자열이다. */
  headlines: Record<LandingHeadline, readonly [string, string]>
  lede: string
  /** `progress` 헤드라인에만 붙는 설명. */
  ledeProgress: string
  /** 버튼. 로그인하지 않았으면 `login`, 로그인해 있으면 `openApp` 이다 (WAIT-14). */
  login: string
  openApp: string
  problemTitle: readonly [string, string]
  problemBody: string
  pileNote: string
  pilesAlt: string
  piles: { app: string; name: string; count: string }[]
  doesTitle: string
  rediscover: { title: string; text: string; head: string; items: string[] }
  summary: { title: string; text: string; cardTitle: string; label: string; cardText: string }
  search: { title: string; text: string; query: string; result: string; note: string }
  save: { title: string; text: string; url: string; saved: string; note: string }
  endTitle: string
  footer: string
  /** 첫 화면 그림 "카드". */
  card: {
    alt: string
    thumb: string
    duration: string
    title: string
    source: string
    saved: string
    summaryLabel: string
    summary: string
    details: string
    open: string
  }
  /** 첫 화면 그림 "알림". */
  notice: { alt: string; app: string; when: string; title: string; body: string }
  /** 첫 화면 그림 "휴대폰". */
  phone: {
    label: string
    today: string
    position: string
    listView: string
    thumbAlt: string
    title: string
    source: string
    saved: string
    summaryLabel: string
    summary: string
    noteLabel: string
    note: string
    details: string
    open: string
    skip: string
    later: string
    delete: string
    tabs: { home: string; search: string; library: string }
  }
}

const en: LandingCopy = {
  meta: {
    title: 'Rebomi — See what you forgot you saved',
    description:
      'Rebomi brings back the links, videos and posts you saved, a few at a time, with a short summary so you know what’s worth opening.',
  },
  headlines: {
    progress: ['Saving feels like progress.', 'Then you never see it again.'],
    forgot: ['You saved it.', 'Then forgot it.'],
    scattered: ['Your saves are scattered across five apps.', ''],
    find: ['You know you saved it.', 'You just can’t find it.'],
  },
  lede: 'Rebomi brings back the links, videos and posts you saved, a few at a time, with a short summary so you know what’s worth opening.',
  ledeProgress: 'Rebomi brings back what caught your interest, so it can move you forward.',
  login: 'Log in',
  openApp: 'Open Rebomi',
  problemTitle: ['Your apps don’t care what you saved.', 'They care what you watch next.'],
  problemBody:
    'Meanwhile, your saves keep piling up across apps—until you don’t know where to start.',
  pileNote: 'Yours probably looks something like this.',
  pilesAlt: 'Saved lists in five different apps, holding between 96 and 1,140 items each.',
  piles: [
    { app: 'Instagram', name: 'Saved', count: '847' },
    { app: 'YouTube', name: 'Watch later', count: '312' },
    { app: 'Reddit', name: 'Saved', count: '96' },
    { app: 'X', name: 'Bookmarks', count: '203' },
    { app: 'Your browser', name: 'Bookmarks', count: '1,140' },
  ],
  doesTitle: 'What Rebomi does with your saves',
  rediscover: {
    title: 'Rediscover what you forgot you saved.',
    text: 'Every so often, Rebomi brings back a few of your saves.',
    head: 'Today’s finds',
    items: [
      'I tracked every dollar for a year. Here’s what changed.',
      'Lisbon on a budget: 12 places locals actually eat',
      'One-pan tomato orzo',
    ],
  },
  summary: {
    title: 'Know if it’s worth your time.',
    text: 'Get the gist in a few lines. Then decide what deserves a closer look.',
    cardTitle: 'I tracked every dollar for a year. Here’s what changed.',
    label: 'AI summary',
    cardText:
      'A year of logging every purchase. Most of the savings came from three forgotten subscriptions and weekday lunches, not coffee.',
  },
  search: {
    title: 'Find it by what you remember.',
    text: 'Forgot the title? Describe it in a sentence.',
    query: 'that post about cheap places to eat in Lisbon',
    result: 'Lisbon on a budget: 12 places locals actually eat',
    note: 'Found by what it’s about, not by its title',
  },
  save: {
    title: 'Save from the apps you use.',
    text: 'Share a link from your phone, use the Chrome extension, or paste it in.',
    url: 'youtube.com/watch?v=…',
    saved: 'Saved to Rebomi',
    note: 'Shared from YouTube',
  },
  endTitle: 'See what you forgot you saved.',
  footer: 'Try Rebomi free for 14 days. After that it’s $5.99 a month.',
  card: {
    alt: 'A video saved three weeks ago, brought back with a short AI summary.',
    thumb: 'video thumbnail',
    duration: '18:24',
    title: 'I tracked every dollar for a year. Here’s what changed.',
    source: 'YouTube',
    saved: 'Saved 3 weeks ago',
    summaryLabel: 'AI summary',
    summary:
      'A year of logging every purchase. Most of the savings came from three forgotten subscriptions and weekday lunches, not coffee.',
    details: 'See details',
    open: 'Open original',
  },
  notice: {
    alt: 'A Rebomi notification bringing back a video saved three weeks ago.',
    app: 'Rebomi',
    when: 'now',
    title: 'You saved this 3 weeks ago',
    body: 'One-pan tomato orzo · YouTube',
  },
  phone: {
    label: 'A preview of the Rebomi app showing one saved article with its summary',
    today: 'Today’s finds',
    position: '1 / 4',
    listView: 'List view',
    thumbAlt: 'Thumbnail placeholder',
    title:
      'Shipping multiple services independently with Next.js Multi-Zones: how we split releases by team in a monorepo',
    source: 'dev.to',
    saved: 'Saved 3 weeks ago',
    summaryLabel: 'AI summary',
    summary:
      'A write-up of building and deploying several Next.js apps separately under one domain with Multi-Zones. Moving between zones triggers a full page reload, so the author recommends keeping screens people switch between often in the same zone.',
    noteLabel: 'My note',
    note: 'Revisit when we look at the monorepo move',
    details: 'See details',
    open: 'Open original',
    skip: 'Skip',
    later: 'Later',
    delete: 'Delete',
    tabs: { home: 'Home', search: 'Search', library: 'Library' },
  },
}

const ko: LandingCopy = {
  meta: {
    title: 'Rebomi — 잊고 있던 저장물을 다시 만나 보세요',
    description:
      'Rebomi는 저장해 둔 링크와 영상, 게시물을 몇 개씩 다시 보여드려요. 짧은 요약이 함께 있어서 열어 볼지 바로 정할 수 있어요.',
  },
  headlines: {
    progress: ['저장하면 뭔가 한 것 같죠.', '그러고는 다시 안 봐요.'],
    forgot: ['저장해 놓고,', '잊어버렸죠.'],
    scattered: ['저장한 것들이 앱 다섯 곳에 흩어져 있어요.', ''],
    find: ['분명히 저장했는데,', '찾을 수가 없죠.'],
  },
  lede: 'Rebomi는 저장해 둔 링크와 영상, 게시물을 몇 개씩 다시 보여드려요. 짧은 요약이 함께 있어서 열어 볼지 바로 정할 수 있어요.',
  ledeProgress:
    'Rebomi가 관심 갔던 것들을 다시 꺼내 드려요. 저장한 것이 실제로 앞으로 나아가는 힘이 되도록요.',
  login: '로그인',
  openApp: 'Rebomi 열기',
  problemTitle: ['앱은 뭘 저장했는지에는 관심이 없어요.', '다음에 뭘 볼지에만 관심이 있죠.'],
  problemBody: '그러는 사이 저장한 것들은 여러 앱에 계속 쌓여서, 어디서부터 봐야 할지 모르게 돼요.',
  pileNote: '당신 저장함도 아마 이런 모습일걸요.',
  pilesAlt: '앱 다섯 곳의 저장함. 적게는 96개, 많게는 1,140개가 쌓여 있어요.',
  piles: [
    { app: '인스타그램', name: '저장됨', count: '847' },
    { app: '유튜브', name: '나중에 볼 동영상', count: '312' },
    { app: '레딧', name: '저장됨', count: '96' },
    { app: 'X', name: '북마크', count: '203' },
    { app: '브라우저', name: '북마크', count: '1,140' },
  ],
  doesTitle: 'Rebomi가 저장한 것들로 하는 일',
  rediscover: {
    title: '저장해 놓고 잊은 것들을 다시 만나요.',
    text: '가끔씩 Rebomi가 저장한 것 몇 개를 다시 꺼내 드려요.',
    head: '오늘의 재발견',
    items: [
      '1년 동안 쓴 돈을 전부 기록해 봤더니 달라진 것',
      '리스본 가성비 맛집: 현지인이 가는 12곳',
      '원팬 토마토 오르조 파스타',
    ],
  },
  summary: {
    title: '볼 만한지 바로 알 수 있어요.',
    text: '몇 줄로 핵심만 보여드려요. 더 볼지는 그다음에 정하면 돼요.',
    cardTitle: '1년 동안 쓴 돈을 전부 기록해 봤더니 달라진 것',
    label: 'AI 요약',
    cardText:
      '1년간 모든 지출을 기록한 이야기예요. 아낀 돈의 대부분은 커피가 아니라 잊고 있던 구독 세 개와 평일 점심에서 나왔어요.',
  },
  search: {
    title: '기억나는 내용으로 찾아요.',
    text: '제목이 생각나지 않나요? 떠오르는 대로 한 문장으로 적어 보세요.',
    query: '리스본에서 싸게 먹을 수 있는 곳 알려주던 글',
    result: '리스본 가성비 맛집: 현지인이 가는 12곳',
    note: '제목이 아니라 내용으로 찾았어요',
  },
  save: {
    title: '쓰던 앱에서 바로 저장해요.',
    text: '휴대폰에서 링크를 공유하거나, 크롬 확장 프로그램을 쓰거나, 링크를 붙여 넣으세요.',
    url: 'youtube.com/watch?v=…',
    saved: 'Rebomi에 저장했어요',
    note: '유튜브에서 공유함',
  },
  endTitle: '잊고 있던 저장물을 다시 만나 보세요.',
  footer: 'Rebomi를 14일 동안 무료로 써 보세요. 그 뒤에는 월 $5.99예요.',
  card: {
    alt: '3주 전에 저장한 영상을 짧은 AI 요약과 함께 다시 꺼낸 카드.',
    thumb: 'video thumbnail',
    duration: '18:24',
    title: '1년 동안 쓴 돈을 전부 기록해 봤더니 달라진 것',
    source: '유튜브',
    saved: '3주 전 저장',
    summaryLabel: 'AI 요약',
    summary:
      '1년간 모든 지출을 기록한 이야기예요. 아낀 돈의 대부분은 커피가 아니라 잊고 있던 구독 세 개와 평일 점심에서 나왔어요.',
    details: '자세히 보기',
    open: '원문 열기',
  },
  notice: {
    alt: '3주 전에 저장한 영상을 다시 알려 주는 Rebomi 알림.',
    app: 'Rebomi',
    when: '지금',
    title: '3주 전에 저장한 영상이에요',
    body: '원팬 토마토 오르조 파스타 · 유튜브',
  },
  phone: {
    label: '저장한 글 하나와 요약을 보여 주는 Rebomi 앱 미리보기',
    today: '오늘의 재발견',
    position: '1 / 4',
    listView: '목록으로 보기',
    thumbAlt: '썸네일 자리',
    title:
      'Next.js Multi-Zones로 여러 서비스를 독립 배포하기 — 모노레포에서 팀별 릴리스를 분리한 과정',
    source: 'velog.io',
    saved: '3주 전 저장',
    summaryLabel: 'AI 요약',
    summary:
      'Multi-Zones로 하나의 도메인 아래 여러 Next.js 앱을 따로 빌드하고 배포한 경험을 정리한 글이에요. zone 사이를 오갈 때는 전체 새로고침이 일어나서, 자주 오가는 화면은 같은 zone에 두라고 권해요.',
    noteLabel: '내 메모',
    note: '모노레포 전환 검토할 때 다시 보기',
    details: '자세히 보기',
    open: '원문 보기',
    skip: '넘기기',
    later: '나중에',
    delete: '삭제',
    tabs: { home: '홈', search: '검색', library: '보관함' },
  },
}

export const COPY: Record<LandingLocale, LandingCopy> = { en, ko }
