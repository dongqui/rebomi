'use client'

import { api } from '@/lib/api'
import { LibraryScreen } from '@/library/library-screen'

/**
 * 보관함: 전체·정리·휴지통 (디자인 RebomiLibrary). 보기·정렬·폴더는 주소의 `?` 뒤에 있고 화면이 브라우저에서 읽는다.
 * 로그인 확인과 앱 틀은 `/app` 레이아웃이 한다.
 */
export default function Library() {
  return <LibraryScreen client={api} />
}
