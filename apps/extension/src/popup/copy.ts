import type { CreateContentStatus, ExtractionLevel } from '@rebomi/api-contract'

export type PopupLocale = 'ko' | 'en'

/** 브라우저의 언어가 한국어면 한국어, 아니면 영어다. 계정의 화면 언어는 받지 않는다 — 로그인 전에도 떠야 한다. */
export function popupLocale(language: string | undefined): PopupLocale {
  return language?.toLowerCase().startsWith('ko') ? 'ko' : 'en'
}

type Copy = {
  open: string
  checking: string
  saving: string
  /** 저장 결과. 새로 저장 / 이미 저장함 / 휴지통에서 되살림을 구분해 알린다 (capture.md §5). */
  saved: Record<CreateContentStatus, { title: string; sub: string; undo: string }>
  /** 추출 수준. 본문이 저장됐음을 결과에서 알린다 (capture.md CAP-7, §5 본문 저장 고지). */
  extraction: Record<ExtractionLevel, string>
  removing: string
  removed: string
  removedSub: string
  saveAgain: string
  signin: string
  signinSub: string
  signinButton: string
  failed: string
  removeFailed: string
  unreachable: string
  offlineSub: string
  rejectedSub: (code: string) => string
  retry: string
  blocked: string
  blockedSub: string
  /** 읽기 전용 계정이라 저장이 거부됐을 때. 버튼은 웹의 요금제 화면을 연다 (billing BILL-7). */
  readOnly: string
  readOnlySub: string
  readOnlyButton: string
}

export const COPY: Record<PopupLocale, Copy> = {
  ko: {
    open: 'Rebomi 열기',
    checking: '확인하는 중…',
    saving: '저장하는 중…',
    saved: {
      created: {
        title: '저장했어요',
        sub: '나중에 짧은 요약과 함께 다시 보여드릴게요.',
        undo: '실행 취소',
      },
      duplicate: {
        title: '이미 저장한 페이지예요',
        sub: '저장 목록의 맨 위로 올렸어요.',
        undo: '삭제',
      },
      restored: {
        title: '휴지통에서 되살렸어요',
        sub: '전에 삭제한 페이지예요. 다시 저장 목록에 있어요.',
        undo: '삭제',
      },
    },
    extraction: {
      full: '본문까지 저장',
      partial: '글 일부 저장',
      metadata_only: '주소와 제목만 저장',
    },
    removing: '삭제하는 중…',
    removed: '삭제했어요',
    removedSub: '이 페이지는 이제 저장 목록에 없어요.',
    saveAgain: '다시 저장',
    signin: '로그인하면 저장할 수 있어요',
    signinSub: '금방 끝나고, 다음부터는 다시 할 필요가 없어요.',
    signinButton: '로그인',
    failed: '저장하지 못했어요',
    removeFailed: '삭제하지 못했어요',
    unreachable: '서버에 연결할 수 없어요',
    offlineSub: '인터넷 연결을 확인하고 다시 시도해 주세요.',
    rejectedSub: (code) => `잠시 뒤에 다시 시도해 주세요. (${code})`,
    retry: '다시 시도',
    blocked: '저장할 수 없는 페이지예요',
    blockedSub: '새 탭이나 브라우저 설정 화면에는 저장할 링크가 없어요.',
    readOnly: '지금은 저장할 수 없어요',
    readOnlySub: '체험이나 구독이 끝났어요. 구독하면 다시 저장할 수 있어요.',
    readOnlyButton: '구독하기',
  },
  en: {
    open: 'Open Rebomi',
    checking: 'Checking…',
    saving: 'Saving…',
    saved: {
      created: {
        title: 'Saved',
        sub: 'Rebomi will bring it back later, with a short summary.',
        undo: 'Undo',
      },
      duplicate: {
        title: 'Already saved',
        sub: 'Moved to the top of your saves.',
        undo: 'Remove',
      },
      restored: {
        title: 'Restored from trash',
        sub: 'You removed this page before. It’s back in your saves.',
        undo: 'Remove',
      },
    },
    extraction: {
      full: 'Page text saved',
      partial: 'Part of the text saved',
      metadata_only: 'Link and title only',
    },
    removing: 'Removing…',
    removed: 'Removed',
    removedSub: 'This page is no longer in your saves.',
    saveAgain: 'Save again',
    signin: 'Sign in to save this page',
    signinSub: 'It only takes a moment, and you won’t need to do it again.',
    signinButton: 'Sign in',
    failed: 'Couldn’t save this page',
    removeFailed: 'Couldn’t remove this page',
    unreachable: 'Can’t reach the server',
    offlineSub: 'Check your connection and try again.',
    rejectedSub: (code) => `Try again in a moment. (${code})`,
    retry: 'Try again',
    blocked: 'This page can’t be saved',
    blockedSub: 'New tabs and browser settings don’t have a link to save.',
    readOnly: 'You can’t save right now',
    readOnlySub: 'Your trial or subscription has ended. Subscribe to save again.',
    readOnlyButton: 'Subscribe',
  },
}
