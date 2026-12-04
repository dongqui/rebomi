import type { BottomTabBarProps } from 'expo-router/js-tabs'
import type { ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { Strings } from '../strings'
import { useTheme } from '../theme'
import { HomeIcon, LibraryIcon, SearchIcon } from '../ui/icons'
import { useStrings } from '../use-strings'

type TabIcon = (props: { color: string; strokeWidth: number }) => ReactNode

/**
 * 탭마다의 이름과 아이콘. 키는 `app/(app)` 의 화면 파일 이름이다.
 *
 * 디자인의 탭은 홈·검색·보관함 셋이다. 화면이 있는 탭만 둔다 — 눌러도 되지 않는 탭을
 * 두지 않는다.
 */
const TABS: Record<string, { label(strings: Strings): string; Icon: TabIcon }> = {
  index: { label: (strings) => strings.tabs.home, Icon: HomeIcon },
  search: { label: (strings) => strings.tabs.search, Icon: SearchIcon },
  library: { label: (strings) => strings.tabs.library, Icon: LibraryIcon },
}

/** 하단 탭 (디자인 RebomiMobile의 `nav`): 위 테두리, 높이 56, 아이콘 24와 11px 이름. */
export function TabBar({ state, navigateToTab }: BottomTabBarProps) {
  const theme = useTheme()
  const strings = useStrings()
  const insets = useSafeAreaInsets()

  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={strings.tabs.nav}
      style={[
        styles.bar,
        { borderTopColor: theme.border, backgroundColor: theme.bg, paddingBottom: insets.bottom },
      ]}
    >
      {state.routes.map((route, index) => {
        const tab = TABS[route.name]
        if (!tab) return null
        const selected = state.index === index
        const color = selected ? theme.textStrong : theme.textMuted
        const label = tab.label(strings)

        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected }}
            onPress={() => navigateToTab(route.key)}
            style={styles.tab}
          >
            <tab.Icon color={color} strokeWidth={selected ? 2.6 : 2} />
            <Text style={[styles.label, { color, fontWeight: selected ? '700' : '500' }]}>
              {label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', paddingHorizontal: 8, borderTopWidth: StyleSheet.hairlineWidth },
  tab: {
    flex: 1,
    minHeight: 56,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  label: { fontSize: 11, lineHeight: 13.2 },
})
