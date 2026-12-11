import { useEffect, useSyncExternalStore } from 'react'
import { ActivityIndicator, BackHandler, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useSession } from '../auth/session'
import { useTheme } from '../theme'
import { Button } from '../ui/button'
import { useStrings } from '../use-strings'
import { leaveToCaller, onShare, takePendingShare } from './native'
import { shareFailureView, type ShareStore } from './share-store'

/** 저장 결과를 보여 준 뒤 원래 앱으로 돌아가기까지. */
const LEAVE_MS = 1600

/**
 * 공유 메뉴로 들어온 저장을 처리하는 저장 전용 화면 (capture.md CAP-4·CAP-6·CAP-11).
 *
 * 공유가 들어오면 앱의 다른 화면 위를 덮고, 저장 결과를 보인 뒤 앱을 뒤로 보내 공유를
 * 시작한 앱으로 돌아간다. 로그인은 메인 앱의 세션을 그대로 쓴다 — 로그아웃 상태면 저장하지
 * 않고 로그인이 필요하다고 알린다.
 *
 * 읽기 전용 계정(체험이나 구독이 끝남)의 저장은 서버가 거부한다 (403 `PAID_PLAN_REQUIRED`,
 * billing.md BILL-7). 그때는 "저장하지 못했어요" 대신 이유와 "구독하기"를 보인다 — 디자인
 * (rebomi-kit의 저장 거부)은 이유와 "구독하기"가 달린 알림이고, 공유 메뉴 전용 화면은 디자인에
 * 없어 같은 말을 이 화면에 둔다. "구독하기"는 앱에 남아 요금제 화면을 연다. 요금제를 보고 미리
 * 막지 않는다.
 */
export function ShareOverlay({
  store,
  askAfterSave,
  onSubscribe,
}: {
  store: ShareStore
  /** 읽기 전용이라 저장이 거부된 뒤의 "구독하기". 요금제 화면을 연다. */
  onSubscribe(): void
  /**
   * 저장 결과를 보여 준 뒤에 부른다. true면 앱이 사용자에게 물을 것이 있다(푸시 권한 설명) —
   * 그때는 원래 앱으로 돌아가지 않고 앱에 남는다. 던지지 않는다.
   */
  askAfterSave(): Promise<boolean>
}) {
  const theme = useTheme()
  const strings = useStrings()
  const t = strings.share
  const insets = useSafeAreaInsets()
  const session = useSession()
  const state = useSyncExternalStore(store.subscribe, store.getState)

  // 앱을 띄운 공유와, 앱이 떠 있는 동안 들어오는 공유.
  useEffect(() => {
    const pending = takePendingShare()
    if (pending) store.receive(pending)
    return onShare((share) => store.receive(share))
  }, [store])

  // 로그인이 확인되면 보낸다. 확인 중에는 기다린다.
  useEffect(() => {
    if (state.kind === 'ready' && session.status === 'signed-in') void store.save()
  }, [state.kind, session.status, store])

  const close = () => {
    store.clear()
    leaveToCaller()
  }

  // 결과를 보여 준 뒤 원래 앱으로 돌아간다.
  const saved = state.kind === 'saved'
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => {
      store.clear()
      // 앱에서 처음 저장한 직후면 푸시 권한 설명이 뜬다 — 그때만 앱에 남는다.
      void askAfterSave().then((asking) => {
        if (!asking) leaveToCaller()
      })
    }, LEAVE_MS)
    return () => clearTimeout(timer)
  }, [saved, store, askAfterSave])

  // 기기의 뒤로 가기도 원래 앱으로 돌아가는 것이다.
  const active = state.kind !== 'idle'
  useEffect(() => {
    if (!active) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      store.clear()
      leaveToCaller()
      return true
    })
    return () => subscription.remove()
  }, [active, store])

  if (!active) return null

  const waiting =
    state.kind === 'saving' || (state.kind === 'ready' && session.status === 'checking')
  const needsLogin = state.kind === 'ready' && session.status === 'signed-out'
  const offline = state.kind === 'ready' && session.status === 'unreachable'

  const failure = state.kind === 'failed' ? shareFailureView(state.reason, strings) : null

  let title: string
  let detail: string | null = null
  if (waiting) title = t.saving
  else if (needsLogin) [title, detail] = [t.loginTitle, t.loginDesc]
  else if (offline) title = strings.unreachable
  else if (state.kind === 'saved') {
    title = t[state.status]
    detail = state.content.title ?? state.content.url
  } else if (state.kind === 'noLink') [title, detail] = [t.noLinkTitle, t.noLinkDesc]
  else if (failure !== null) title = failure.title
  else title = t.saving

  const failed = offline || state.kind === 'failed' || state.kind === 'noLink' || needsLogin
  const canRetry = offline || failure?.canRetry === true

  return (
    <View
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, styles.root, { backgroundColor: theme.scrim }]}
    >
      <View
        style={[
          styles.sheet,
          { backgroundColor: theme.surfaceFloating, paddingBottom: insets.bottom + 24 },
        ]}
      >
        <Text style={[styles.brand, { color: theme.textMuted }]}>Rebomi</Text>
        <View style={styles.status}>
          {waiting && <ActivityIndicator color={theme.textSub} />}
          <Text
            accessibilityRole={failed ? 'alert' : 'header'}
            accessibilityLiveRegion="polite"
            style={[styles.title, { color: theme.textStrong }]}
          >
            {title}
          </Text>
        </View>
        {detail !== null && (
          <Text numberOfLines={2} style={[styles.detail, { color: theme.textSub }]}>
            {detail}
          </Text>
        )}
        {state.kind === 'saved' &&
          state.status === 'created' &&
          state.content.extractionLevel === 'partial' && (
            <Text style={[styles.note, { color: theme.textMuted }]}>{t.partial}</Text>
          )}

        {failed && (
          <View style={styles.buttons}>
            {canRetry && (
              <Button
                label={strings.home.retry}
                variant="brand"
                onPress={() => (offline ? session.retry() : void store.save())}
              />
            )}
            {failure?.canSubscribe && (
              // 앱에 남아 요금제 화면으로 간다. 공유는 버린다 — 구독한 뒤 다시 공유한다.
              <Button
                label={strings.readOnly.subscribe}
                variant="brand"
                onPress={() => {
                  store.clear()
                  onSubscribe()
                }}
              />
            )}
            {needsLogin && (
              // 앱에 남아 로그인 화면으로 간다. 공유는 버린다 — 로그인한 뒤 다시 공유한다.
              <Button label={t.openToLogin} variant="brand" onPress={store.clear} />
            )}
            <Button label={t.close} variant="weak" onPress={close} />
          </View>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 20,
    paddingHorizontal: 24,
    gap: 8,
  },
  brand: { fontSize: 13, fontWeight: '700', letterSpacing: -0.1 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 32 },
  title: { flex: 1, fontSize: 20, lineHeight: 28, fontWeight: '700' },
  detail: { fontSize: 15, lineHeight: 22.5 },
  note: { fontSize: 13, lineHeight: 19.5 },
  buttons: { marginTop: 16, gap: 8 },
})
