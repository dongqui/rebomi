import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useTheme } from '../theme'

type Props = {
  text: string
  /** 알림에서 바로 할 수 있는 일 하나 (되돌리기). */
  action?: { label: string; run(): void }
}

/** 방금 한 일의 결과를 화면 아래에 잠깐 보인다. 언제 사라질지는 부르는 쪽이 정한다. */
export function Snackbar({ text, action }: Props) {
  const theme = useTheme()
  return (
    <View style={[styles.bar, { backgroundColor: theme.brand }]}>
      <Text
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[styles.text, { color: theme.onBrand }]}
      >
        {text}
      </Text>
      {action && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action.label}
          hitSlop={10}
          onPress={action.run}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          <Text style={[styles.action, { color: theme.onBrand }]}>{action.label}</Text>
        </Pressable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 16,
    minHeight: 52,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  text: { flex: 1, fontSize: 15, lineHeight: 21 },
  action: { fontSize: 15, fontWeight: '700' },
})
