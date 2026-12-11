import { useEffect, useSyncExternalStore } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { changeFailureText } from '../library/labels'
import { useTheme } from '../theme'
import { useStrings } from '../use-strings'
import type { MailAskStore } from './mail-ask-store'

type Props = {
  store: MailAskStore
  /** 홈이 회차를 보이고 있는가. 회차가 없으면 권하지 않는다. */
  hasRound: boolean
}

/**
 * 홈에서 회차를 처음 볼 때 메일로도 받을지 한 번 권하는 카드 (resurfacing.md §5 이메일, RES-8).
 * 모바일 디자인에는 없다 — 웹 디자인에만 있다. 문구는 웹 디자인의 것이고, 모양은 홈의 다른
 * 카드와 같게 그렸다. 언제 보일지는 `mail-ask-store.ts` 가 정한다.
 */
export function MailAskCard({ store, hasRound }: Props) {
  const theme = useTheme()
  const strings = useStrings()
  const t = strings.resurfacing
  const state = useSyncExternalStore(store.subscribe, store.getState)

  useEffect(() => {
    void store.check(hasRound)
  }, [store, hasRound])

  if (state.phase === 'hidden') return null

  if (state.phase === 'done') {
    return (
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View accessible role="status" accessibilityLiveRegion="polite">
          <Text style={[styles.title, { color: theme.textStrong }]}>{t.mailAskDone}</Text>
          <Text style={[styles.body, { color: theme.textSub }]}>{t.mailAskDoneDesc}</Text>
        </View>
        <View style={styles.buttons}>
          <SmallButton label={t.close} variant="weak" onPress={store.close} />
        </View>
      </View>
    )
  }

  return (
    <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <Text accessibilityRole="header" style={[styles.title, { color: theme.textStrong }]}>
        {t.mailAskTitle}
      </Text>
      <Text style={[styles.body, { color: theme.textSub }]}>{t.mailAskDesc}</Text>
      {state.failure !== null && (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={[styles.failure, { color: theme.dangerText }]}
        >
          {changeFailureText(state.failure, t.mailAskFailed, strings)}
        </Text>
      )}
      <View style={styles.buttons}>
        <SmallButton
          label={t.mailAskAccept}
          variant="brand"
          loading={state.busy}
          onPress={() => void store.accept()}
        />
        <SmallButton
          label={t.mailAskDismiss}
          variant="weak"
          disabled={state.busy}
          onPress={store.dismiss}
        />
      </View>
    </View>
  )
}

function SmallButton({
  label,
  variant,
  onPress,
  loading = false,
  disabled = false,
}: {
  label: string
  variant: 'brand' | 'weak'
  onPress(): void
  loading?: boolean
  disabled?: boolean
}) {
  const theme = useTheme()
  const foreground = variant === 'brand' ? theme.onBrand : theme.textStrong
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: variant === 'brand' ? theme.brand : theme.fillWeak },
        pressed && { opacity: 0.86 },
        disabled && !loading && { opacity: 0.4 },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={foreground} />
      ) : (
        <Text style={[styles.buttonLabel, { color: foreground }]}>{label}</Text>
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 16, marginTop: 8, borderRadius: 24, borderWidth: 1, padding: 20 },
  title: { fontSize: 17, fontWeight: '600', lineHeight: 25.5 },
  body: { fontSize: 15, lineHeight: 22.5, marginTop: 4 },
  failure: { fontSize: 14, lineHeight: 21, marginTop: 8 },
  buttons: { flexDirection: 'row', gap: 8, marginTop: 14 },
  button: {
    minWidth: 64,
    height: 40,
    borderRadius: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonLabel: { fontSize: 15, fontWeight: '600' },
})
