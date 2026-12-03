import { openURL } from 'expo-linking'

/** 원문을 기기의 브라우저(또는 그 주소를 맡은 앱)로 연다. 열지 못해도 화면은 그대로다. */
export function openOriginal(url: string): void {
  openURL(url).catch(() => {})
}
