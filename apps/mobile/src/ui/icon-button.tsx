import type { ReactNode } from 'react'
import { Pressable, StyleSheet } from 'react-native'
import { useTheme } from '../theme'

type Props = {
  /** 보조 기술이 읽는 이름. 아이콘만 있는 버튼이라 꼭 있어야 한다. */
  label: string
  onPress(): void
  /** 누를 수 없다 — 흐리게 보인다. */
  disabled?: boolean
  /** 아이콘. 버튼의 색을 받아 그린다. */
  children(color: string): ReactNode
}

/** 아이콘만 있는 버튼 (디자인의 TDS IconButton L, clear). 누르는 자리는 44×44다. */
export function IconButton({ label, onPress, disabled = false, children }: Props) {
  const theme = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        pressed && { backgroundColor: theme.fillPressed },
        disabled && styles.disabled,
      ]}
    >
      {children(theme.textSub)}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  button: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.3 },
})
