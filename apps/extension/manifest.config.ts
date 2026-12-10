import { fileURLToPath } from 'node:url'
import { defineManifest } from '@crxjs/vite-plugin'
import { config } from 'dotenv'
import packageJson from './package.json' with { type: 'json' }

// 이 모듈이 평가되는 시점에 환경변수가 있어야 host_permissions 를 채울 수 있다.
config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true })

const apiBaseUrl = process.env.VITE_API_BASE_URL

if (!apiBaseUrl) {
  throw new Error('VITE_API_BASE_URL이 없습니다. `cp .env.example .env` 를 실행하세요.')
}

const ICONS = {
  16: 'icons/icon-16.png',
  32: 'icons/icon-32.png',
  48: 'icons/icon-48.png',
  128: 'icons/icon-128.png',
}

export default defineManifest({
  manifest_version: 3,
  name: 'Rebomi',
  // 버전은 package.json 하나로 관리한다. 스토어는 올릴 때마다 더 큰 버전을 요구한다.
  version: packageJson.version,
  description: '보던 페이지를 한 번에 저장합니다. Rebomi가 요약하고, 잊기 전에 다시 보여 줍니다.',
  homepage_url: 'https://rebomi.app',
  // 임시 아이콘이다(먹색 바탕의 R). 브랜드 아이콘이 정해지면 `public/icons/` 를 바꾼다.
  icons: ICONS,
  action: { default_popup: 'src/popup/index.html', default_icon: ICONS },
  // `activeTab` + `scripting`: 사용자가 확장 버튼을 누른 그 탭에만, 그때만 추출 스크립트를
  // 넣을 수 있다. 모든 사이트를 상시로 읽는 권한은 요청하지 않는다 (capture CAP-2).
  permissions: ['activeTab', 'scripting'],
  // API 오리진이 있어야 Chrome이 팝업의 요청에 웹의 갱신 쿠키(SameSite=Lax)를 붙여 준다 —
  // 확장이 웹 로그인을 재사용하는 방법이다(account ACC-9). 쿠키를 직접 읽지 않으므로
  // `cookies` 권한은 없고, 토큰을 저장하지 않으므로 `storage` 도 없다. 로그인 페이지를
  // 새 탭으로 여는 데는 권한이 필요 없다.
  host_permissions: [`${apiBaseUrl.replace(/\/+$/, '')}/*`],
})
