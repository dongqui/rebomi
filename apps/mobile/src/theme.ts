import { useColorScheme } from 'react-native'

/**
 * 색 토큰. 디자인의 `rebomi-tokens.css` 가운데 웜 페이퍼 톤 — 웹(`globals.css`)과 같은 값이다.
 * 이름은 디자인의 `--rb-*` 를 따른다.
 */
const light = {
  bg: 'rgb(245,242,234)',
  /** 카드·안내 상자의 바탕. */
  surface: 'rgb(236,232,222)',
  /** 시트·메뉴처럼 떠 있는 것의 바탕. */
  surfaceFloating: 'rgb(251,249,244)',
  textStrong: 'rgb(28,25,20)',
  text: 'rgba(28,25,20,0.88)',
  textSub: 'rgba(28,25,20,0.74)',
  textMuted: 'rgba(28,25,20,0.66)',
  border: 'rgba(28,25,20,0.14)',
  fillWeak: 'rgba(28,25,20,0.06)',
  fillPressed: 'rgba(28,25,20,0.1)',
  brand: 'rgb(28,25,20)',
  onBrand: 'rgb(245,242,234)',
  dangerText: 'rgb(228,41,57)',
  /** 누르면 어디로 가는 글자와 그 옅은 바탕 (디자인의 `--rb-brand-text`, `--rb-brand-weak`). */
  link: 'rgb(39,63,199)',
  linkWeak: 'rgba(39,63,199,0.1)',
  /** 검색 결과에서 일치한 글자의 바탕. */
  mark: 'rgba(39,63,199,0.14)',
  /** 시트 뒤를 가리는 막. */
  scrim: 'rgba(0,0,0,0.4)',
}

type Colors = typeof light

const dark: Colors = {
  bg: 'rgb(26,24,21)',
  surface: 'rgb(37,34,30)',
  surfaceFloating: 'rgb(37,34,30)',
  textStrong: 'rgb(245,240,230)',
  text: 'rgba(245,240,230,0.92)',
  textSub: 'rgba(245,240,230,0.74)',
  textMuted: 'rgba(245,240,230,0.64)',
  border: 'rgba(245,240,230,0.14)',
  fillWeak: 'rgba(245,240,230,0.09)',
  fillPressed: 'rgba(245,240,230,0.14)',
  brand: 'rgb(245,240,230)',
  onBrand: 'rgb(26,24,21)',
  dangerText: 'rgb(250,97,109)',
  link: 'rgb(157,180,255)',
  linkWeak: 'rgba(157,180,255,0.14)',
  mark: 'rgba(157,180,255,0.2)',
  scrim: 'rgba(0,0,0,0.6)',
}

export type Theme = Colors & { dark: boolean }

/** 기기의 밝은/어두운 화면 설정을 따른다. */
export function useTheme(): Theme {
  const isDark = useColorScheme() === 'dark'
  return { ...(isDark ? dark : light), dark: isDark }
}
