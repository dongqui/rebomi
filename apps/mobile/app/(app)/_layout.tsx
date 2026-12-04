import { Tabs } from 'expo-router/js-tabs'
import { api } from '../../src/api'
import { AppStoresProvider } from '../../src/shell/app-stores'
import { TabBar } from '../../src/shell/tab-bar'
import { useTheme } from '../../src/theme'

/**
 * 로그인해야 보이는 화면들과 하단 탭 (디자인 RebomiMobile). 탭의 이름과 아이콘은
 * `TabBar` 가 정한다 — 화면을 더하면 거기에도 더한다. 화면들의 상태는 여기서 만들어
 * 탭을 오가도 남고, 로그아웃하면 함께 사라진다.
 */
export default function AppLayout() {
  const theme = useTheme()
  return (
    <AppStoresProvider client={api}>
      <Tabs
        tabBar={(props) => <TabBar {...props} />}
        screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: theme.bg } }}
      >
        <Tabs.Screen name="index" />
        <Tabs.Screen name="search" />
        <Tabs.Screen name="library" />
      </Tabs>
    </AppStoresProvider>
  )
}
