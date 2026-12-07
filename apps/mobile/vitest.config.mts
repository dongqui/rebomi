import { defineConfig } from 'vitest/config'

// 여기서 도는 것은 React Native를 불러오지 않는 순수 로직뿐이다(토큰 저장소, 세션, 주소 해석, 최근 저장·보관함 목록의 상태와 문구, 마이페이지와 문의 폼의 상태).
// 요금제 화면과 앱 내 결제도 같다 — 결제 SDK(`react-native-purchases`)는 인터페이스 뒤에 두고 가짜로 돌린다.
// 화면 컴포넌트 테스트는 아직 없다.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
