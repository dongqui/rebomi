import type { ReactNode } from 'react'
import { Modal, Pressable, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../theme'

type Props = {
  open: boolean
  onClose(): void
  /** 뒤의 막을 눌러 닫는 버튼의 이름. */
  closeLabel: string
  children: ReactNode
}

/** 아래에서 올라오는 시트. 뒤를 누르거나 기기의 뒤로 가기로 닫는다. */
export function Sheet({ open, onClose, closeLabel, children }: Props) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()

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
          accessibilityLabel={closeLabel}
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]}
        />
        <View
          accessibilityViewIsModal
          style={[
            styles.sheet,
            {
              backgroundColor: theme.surfaceFloating,
              paddingBottom: insets.bottom + 12,
              marginTop: insets.top + 24,
            },
          ]}
        >
          {children}
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  sheet: { flexShrink: 1, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 12 },
})
