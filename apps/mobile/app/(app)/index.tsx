import { openURL } from 'expo-linking'
import { useState } from 'react'
import { api } from '../../src/api'
import { HomeScreen } from '../../src/library/home-screen'
import { createRecentStore } from '../../src/library/recent-store'

/** 원문을 기기의 브라우저(또는 그 주소를 맡은 앱)로 연다. 열지 못해도 화면은 그대로다. */
const openOriginal = (url: string) => {
  openURL(url).catch(() => {})
}

/** 홈 탭. 목록의 상태는 로그인해 있는 동안만 산다 — 로그아웃하면 이 화면과 함께 사라진다. */
export default function Home() {
  const [store] = useState(() => createRecentStore({ client: api }))
  return <HomeScreen store={store} openUrl={openOriginal} />
}
