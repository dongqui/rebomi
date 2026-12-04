import { resurfacingFrequencySchema } from '@rebomi/api-contract'
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Svg, { Path } from 'react-native-svg'
import { useTheme, type Theme } from '../theme'
import { IconButton } from '../ui/icon-button'
import { ChevronLeftIcon } from '../ui/icons'
import { useStrings } from '../use-strings'
import {
  createSettingsStore,
  folderCountText,
  mailSwitch,
  saveFailureText,
  type SettingsClient,
} from './settings-store'

type Props = {
  client: SettingsClient
  /** 마이페이지로 돌아간다. */
  onBack(): void
}

/**
 * 재노출 설정 (디자인 RebomiSettings의 앱 화면, resurfacing.md RES-3, RES-6, RES-8).
 *
 * 저장 버튼이 없다 — 바꾸면 바로 저장하고, 저장하지 못하면 되돌리고 이유를 보인다
 * (`settings-store.ts`). 화면을 열 때마다 설정을 새로 받는다.
 *
 * 디자인과 다른 것: 푸시 알림 스위치가 없다 — 권한 동의와 기기 등록(`src/push/`, #102)만 있고 스위치는
 * 껐을 때의 동작이 정해지면 붙인다. 가져온 폴더가
 * 없으면 "아직 없어요" 카드 대신 묶음을 통째로 감춘다.
 */
export function ResurfacingSettingsScreen({ client, onBack }: Props) {
  const theme = useTheme()
  const strings = useStrings()
  const t = strings.settings
  const [store] = useState(() => createSettingsStore({ client }))
  const state = useSyncExternalStore(store.subscribe, store.getState)

  useEffect(() => {
    store.start()
  }, [store])

  const { load, values, folders } = state
  const failure = saveFailureText(state.failure, strings)

  return (
    <SafeAreaView edges={['top', 'bottom']} style={[styles.screen, { backgroundColor: theme.bg }]}>
      <View style={styles.bar}>
        <IconButton label={strings.account.back} onPress={onBack}>
          {(color) => <ChevronLeftIcon color={color} />}
        </IconButton>
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          style={[styles.barTitle, { color: theme.textStrong }]}
        >
          {t.title}
        </Text>
        {/* 제목이 가운데 오도록 뒤로 버튼만큼 비워 둔다. */}
        <View style={styles.barSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.sub, { color: theme.textSub }]}>{t.sub}</Text>

        {load.kind === 'loading' && (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel={strings.home.loading}
            style={styles.loading}
          >
            <ActivityIndicator color={theme.textSub} />
          </View>
        )}

        {load.kind === 'failed' && (
          <View style={styles.failed}>
            <Text accessibilityRole="alert" style={[styles.body, { color: theme.dangerText }]}>
              {load.reason === 'unreachable' ? strings.unreachable : t.loadFailed}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={strings.home.retry}
              onPress={store.retry}
              style={({ pressed }) => [
                styles.retry,
                { backgroundColor: pressed ? theme.fillPressed : theme.fillWeak },
              ]}
            >
              <Text style={[styles.retryLabel, { color: theme.textStrong }]}>
                {strings.home.retry}
              </Text>
            </Pressable>
          </View>
        )}

        {load.kind === 'ready' && values !== null && (
          <>
            {failure !== null && (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                style={[styles.alert, { color: theme.dangerText, borderColor: theme.dangerText }]}
              >
                {failure}
              </Text>
            )}

            <SectionTitle theme={theme}>{t.freqTitle}</SectionTitle>
            <Card theme={theme} accessibilityRole="radiogroup" accessibilityLabel={t.freqTitle}>
              {resurfacingFrequencySchema.options.map((frequency, index) => {
                const selected = values.frequency === frequency
                const { label, desc } = t.frequencies[frequency]
                return (
                  <Row
                    key={frequency}
                    first={index === 0}
                    theme={theme}
                    accessibilityRole="radio"
                    accessibilityLabel={label}
                    accessibilityHint={desc}
                    accessibilityState={{ selected, checked: selected }}
                    onPress={() => store.setFrequency(frequency)}
                  >
                    <View
                      style={[
                        styles.radio,
                        selected
                          ? { borderWidth: 7, borderColor: theme.brand }
                          : { borderWidth: 2, borderColor: theme.textMuted },
                        { backgroundColor: theme.surface },
                      ]}
                    />
                    <View style={styles.rowText}>
                      <Text style={[styles.rowLabel, { color: theme.textStrong }]}>{label}</Text>
                      <Text style={[styles.rowDesc, { color: theme.textSub }]}>{desc}</Text>
                    </View>
                  </Row>
                )
              })}
            </Card>
            <Text style={[styles.note, { color: theme.textMuted }]}>{t.freqNote}</Text>

            {/* 가져온 폴더가 있을 때만 있다. 고르기 전에는 모두 빠져 있다 (resurfacing.md §5 대상 풀). */}
            {folders.length > 0 && (
              <>
                <SectionTitle theme={theme}>{t.foldTitle}</SectionTitle>
                <Card theme={theme}>
                  {folders.map((folder, index) => {
                    const checked = values.includedFolders.includes(folder.path)
                    const count = folderCountText(folder.count, strings)
                    return (
                      <Row
                        key={folder.path}
                        first={index === 0}
                        theme={theme}
                        accessibilityRole="checkbox"
                        accessibilityLabel={`${folder.path}, ${count}`}
                        accessibilityState={{ checked }}
                        onPress={() => store.toggleFolder(folder.path)}
                      >
                        <View
                          style={[
                            styles.check,
                            checked
                              ? { borderColor: theme.brand, backgroundColor: theme.brand }
                              : { borderColor: theme.textMuted, backgroundColor: theme.surface },
                          ]}
                        >
                          {checked && (
                            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                              <Path
                                d="M6 12.5l4 4l8-9"
                                stroke={theme.onBrand}
                                strokeWidth={3}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </Svg>
                          )}
                        </View>
                        <View style={styles.rowText}>
                          <Text style={[styles.rowLabel, { color: theme.textStrong }]}>
                            {folder.path}
                          </Text>
                        </View>
                        <Text style={[styles.count, { color: theme.textMuted }]}>{count}</Text>
                      </Row>
                    )
                  })}
                </Card>
                <Text style={[styles.note, { color: theme.textMuted }]}>{t.foldNote}</Text>
              </>
            )}

            <SectionTitle theme={theme}>{t.alertTitle}</SectionTitle>
            <Card theme={theme}>
              <MailRow
                label={t.mail}
                desc={t.mailDesc(state.email)}
                {...mailSwitch(values)}
                onChange={store.setEmailEnabled}
                theme={theme}
              />
            </Card>
            {values.frequency === 'off' && (
              <Text style={[styles.note, { color: theme.textMuted }]}>{t.alertOff}</Text>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  )
}

function SectionTitle({ theme, children }: { theme: Theme; children: string }) {
  return (
    <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.textMuted }]}>
      {children}
    </Text>
  )
}

function Card({
  theme,
  children,
  ...rest
}: {
  theme: Theme
  children: ReactNode
  accessibilityRole?: 'radiogroup'
  accessibilityLabel?: string
}) {
  return (
    <View
      {...rest}
      style={[styles.card, { borderColor: theme.border, backgroundColor: theme.surface }]}
    >
      {children}
    </View>
  )
}

function Row({
  first,
  theme,
  children,
  onPress,
  ...rest
}: {
  first: boolean
  theme: Theme
  children: ReactNode
  onPress(): void
  accessibilityRole: 'radio' | 'checkbox'
  accessibilityLabel: string
  accessibilityHint?: string
  accessibilityState: { selected?: boolean; checked: boolean }
}) {
  return (
    <Pressable
      {...rest}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        !first && { borderTopWidth: 1, borderTopColor: theme.border },
        pressed && { backgroundColor: theme.fillWeak },
      ]}
    >
      {children}
    </Pressable>
  )
}

/** 메일 수신 스위치. 재노출을 끄면 잠기고 흐려진다. */
function MailRow({
  label,
  desc,
  on,
  disabled,
  onChange,
  theme,
}: {
  label: string
  desc: string
  on: boolean
  disabled: boolean
  onChange(enabled: boolean): void
  theme: Theme
}) {
  return (
    <View style={[styles.row, disabled && styles.rowOff]}>
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, { color: theme.textStrong }]}>{label}</Text>
        <Text style={[styles.rowDesc, { color: theme.textSub }]}>{desc}</Text>
      </View>
      <Switch
        accessibilityLabel={label}
        accessibilityHint={desc}
        value={on}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ false: theme.fillPressed, true: theme.brand }}
        thumbColor={on ? theme.onBrand : '#ffffff'}
        ios_backgroundColor={theme.fillPressed}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  bar: {
    height: 48,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
  },
  barTitle: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600' },
  barSpacer: { width: 44 },
  content: { flexGrow: 1, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 32 },
  sub: { fontSize: 17, lineHeight: 26.35 },
  loading: { minHeight: 120, alignItems: 'center', justifyContent: 'center' },
  failed: { alignItems: 'flex-start', gap: 12, paddingVertical: 24 },
  body: { fontSize: 15, lineHeight: 22.5 },
  retry: {
    height: 40,
    borderRadius: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryLabel: { fontSize: 15, fontWeight: '600' },
  alert: {
    marginTop: 20,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    lineHeight: 22.5,
  },
  sectionTitle: {
    fontSize: 14,
    lineHeight: 19.6,
    fontWeight: '600',
    marginTop: 32,
    marginBottom: 10,
  },
  card: { borderWidth: 1, borderRadius: 20, overflow: 'hidden' },
  row: {
    minHeight: 60,
    paddingHorizontal: 20,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  rowOff: { opacity: 0.45 },
  rowText: { flex: 1, minWidth: 0 },
  rowLabel: { fontSize: 17, lineHeight: 23.8 },
  rowDesc: { fontSize: 14, lineHeight: 20.3, marginTop: 1 },
  radio: { width: 24, height: 24, borderRadius: 12 },
  check: {
    width: 24,
    height: 24,
    borderRadius: 8,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  count: { fontSize: 14 },
  note: { fontSize: 14, lineHeight: 21, marginTop: 10, marginHorizontal: 4 },
})
