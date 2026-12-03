import { useState } from 'react'
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useSession } from '../auth/session'
import { useTheme } from '../theme'
import { useStrings } from '../use-strings'

type Props = { open: boolean; onClose(): void }

/**
 * 홈 머리의 설정 버튼이 여는 시트. 설정 화면이 아직 없어 로그아웃만 있다 — 웹의 설정 자리
 * 메뉴와 같은 임시 자리다. 마이페이지가 생기면 그리로 옮긴다.
 */
export function SettingsSheet({ open, onClose }: Props) {
  const theme = useTheme()
  const strings = useStrings()
  const insets = useSafeAreaInsets()
  const { signOut } = useSession()
  const [leaving, setLeaving] = useState(false)

  return (
    <Modal
      visible={open}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={strings.settings.close}
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]}
        />
        <View
          accessibilityViewIsModal
          style={[
            styles.sheet,
            { backgroundColor: theme.surfaceFloating, paddingBottom: insets.bottom + 12 },
          ]}
        >
          <Text accessibilityRole="header" style={[styles.title, { color: theme.textStrong }]}>
            {strings.settings.title}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={strings.signOut}
            accessibilityState={{ disabled: leaving, busy: leaving }}
            disabled={leaving}
            onPress={() => {
              setLeaving(true)
              // 끝나면 세션이 `signed-out` 이 되어 이 화면이 통째로 사라진다.
              void signOut()
            }}
            style={({ pressed }) => [styles.row, pressed && { backgroundColor: theme.fillPressed }]}
          >
            <Text style={[styles.rowLabel, { color: theme.textStrong }]}>{strings.signOut}</Text>
            {leaving && <ActivityIndicator color={theme.textSub} />}
          </Pressable>
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 20,
    paddingHorizontal: 14,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    lineHeight: 28,
    paddingHorizontal: 10,
    marginBottom: 8,
  },
  row: {
    minHeight: 60,
    paddingHorizontal: 10,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowLabel: { fontSize: 17, fontWeight: '500' },
})
