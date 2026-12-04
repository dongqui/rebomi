import { useFocusEffect } from 'expo-router'
import { useCallback } from 'react'
import { LibraryScreen } from '../../src/library/library-screen'
import { openOriginal } from '../../src/open-original'
import { useAppStores } from '../../src/shell/app-stores'

/** 보관함 탭. 탭이 보일 때마다 목록을 새로 받는다 — 방금 저장한 것이 이때 나타난다. */
export default function Library() {
  const { library } = useAppStores()
  useFocusEffect(useCallback(() => library.focus(), [library]))
  return <LibraryScreen store={library} openUrl={openOriginal} />
}
