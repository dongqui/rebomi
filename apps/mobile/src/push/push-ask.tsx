import { useRouter } from 'expo-router'
import { useEffect, useSyncExternalStore } from 'react'
import { AppState, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { SessionStatus, SessionStore } from '../auth/session-store'
import { useTheme } from '../theme'
import { Button } from '../ui/button'
import { Sheet } from '../ui/sheet'
import { Snackbar } from '../ui/snackbar'
import { useStrings } from '../use-strings'
import { onPushOpened } from './notifications'
import { openHomeFromPush, type PushStore } from './push-store'

/** 답한 뒤의 알림이 떠 있는 시간. */
const NOTICE_MS = 3000

type Props = {
  store: PushStore
  session: Pick<SessionStore, 'getStatus' | 'subscribe'>
  /**
   * iOS 공유 확장으로 저장한 것이 있으면 묻는다 (`share/ios/extension-saved.ts`). 앱이 열릴 때와
   * 앞으로 돌아올 때 부른다.
   */
  askAfterExtensionSave?: (status: SessionStatus) => Promise<void>
}

/**
 * 푸시 권한 설명과 그 뒤의 알림 (디자인 RebomiPushAsk, resurfacing.md §5 알림). 언제 묻고 무엇을
 * 등록할지는 `push-store.ts` 가 정한다 — 여기는 그리고, 기기의 일을 store에 알린다.
 *
 * 화면 트리 밖(루트)에 둔다: 처음 저장은 공유 메뉴로 들어와 어느 화면 위에서든 끝난다.
 * iOS는 저장이 공유 확장 안에서 끝나므로, 그 뒤 앱을 처음 열 때 묻는다.
 *
 * 디자인과 다른 것: 시트와 버튼은 앱의 다른 시트(`ui/sheet.tsx`, `ui/button.tsx`)와 같은 모양이다.
 * 뒤의 막을 누르거나 기기의 뒤로 가기로 닫는 것은 '나중에'와 같다 — 디자인에는 정해져 있지 않다.
 */
export function PushAsk({ store, session, askAfterExtensionSave }: Props) {
  const theme = useTheme()
  const t = useStrings().push
  const insets = useSafeAreaInsets()
  const router = useRouter()
  const state = useSyncExternalStore(store.subscribe, store.getState)
  const status = useSyncExternalStore(session.subscribe, session.getStatus)

  // 앱을 켰거나 방금 로그인했다 — 동의한 기기면 다시 등록한다.
  useEffect(() => {
    if (status === 'signed-in') void store.start()
  }, [status, store])

  // 공유 확장은 권한을 묻지 못한다 — 확장으로 저장한 뒤 앱을 처음 열 때 여기서 묻는다.
  useEffect(() => {
    if (askAfterExtensionSave === undefined) return
    void askAfterExtensionSave(status)
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void askAfterExtensionSave(session.getStatus())
    })
    return () => subscription.remove()
  }, [status, session, askAfterExtensionSave])

  // 푸시를 누르면 홈이 열린다.
  useEffect(
    () => onPushOpened(() => openHomeFromPush(router, session.getStatus())),
    [router, session],
  )

  const { notice } = state
  useEffect(() => {
    if (notice === null) return
    const timer = setTimeout(store.closeNotice, NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice, store])

  return (
    <>
      <Sheet open={state.asking} onClose={store.later} closeLabel={t.later}>
        <View style={styles.sheet}>
          <Text accessibilityRole="header" style={[styles.title, { color: theme.textStrong }]}>
            {t.title}
          </Text>
          <Text style={[styles.desc, { color: theme.textSub }]}>{t.desc}</Text>
          <View style={styles.points}>
            {t.points.map((point) => (
              <Text
                key={point}
                style={[styles.point, { color: theme.text, backgroundColor: theme.fillWeak }]}
              >
                {point}
              </Text>
            ))}
          </View>
          <View style={styles.buttons}>
            <Button label={t.allow} variant="brand" onPress={() => void store.accept()} />
            <Button label={t.later} variant="weak" onPress={store.later} />
          </View>
        </View>
      </Sheet>
      {notice !== null && (
        <View pointerEvents="none" style={[styles.notice, { bottom: insets.bottom + 8 }]}>
          <Snackbar text={notice === 'allowed' ? t.allowed : t.deferred} />
        </View>
      )}
    </>
  )
}

const styles = StyleSheet.create({
  // 시트의 위쪽 여백 12에 더해 디자인의 28이 된다.
  sheet: { paddingTop: 16, paddingHorizontal: 24, paddingBottom: 12 },
  title: { fontSize: 22, lineHeight: 30, fontWeight: '700' },
  desc: { marginTop: 10, fontSize: 16, lineHeight: 25 },
  points: { marginTop: 16, gap: 8 },
  point: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 14,
    overflow: 'hidden',
    fontSize: 15,
    lineHeight: 22.5,
  },
  buttons: { marginTop: 22, gap: 8 },
  notice: { position: 'absolute', left: 0, right: 0, height: 84 },
})
