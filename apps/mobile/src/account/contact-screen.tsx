import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useTheme } from '../theme'
import { Button } from '../ui/button'
import { IconButton } from '../ui/icon-button'
import { ChevronLeftIcon } from '../ui/icons'
import { useStrings } from '../use-strings'
import {
  contactCounter,
  contactFailureText,
  contactHint,
  createContactStore,
  inquiryProblem,
  type AppInquiryClient,
  type ContactClient,
} from './contact-store'

type Props = {
  client: ContactClient
  /** 문의에 남길 클라이언트 종류 (iOS / Android). */
  inquiryClient: AppInquiryClient
  /** 문의에 남길 앱 버전. 모르면 null. */
  appVersion: string | null
  /** 마이페이지로 돌아간다. */
  onBack(): void
}

/**
 * 문의 폼 (디자인 RebomiContact의 앱 화면, mypage.md MY-6).
 *
 * 화면을 열 때마다 상태를 새로 만든다 — 다시 열면 빈 입력란이다. 보낸 문의를 다시 보는 곳은
 * 없고(2026-11-30 결정), 답은 계정 이메일로 간다고 그 주소와 함께 알린다. 주소는 화면을 열 때
 * 받는다 — 받기 전이나 받지 못했을 때는 주소 없이 적는다.
 */
export function ContactScreen({ client, inquiryClient, appVersion, onBack }: Props) {
  const theme = useTheme()
  const strings = useStrings()
  const [store] = useState(() => createContactStore({ client, inquiryClient, appVersion }))
  const state = useSyncExternalStore(store.subscribe, store.getState)

  useEffect(() => {
    store.start()
  }, [store])

  const hint = contactHint(state.draft, strings)
  const counter = contactCounter(state.draft)
  const failure = contactFailureText(state.failure, strings)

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
          {strings.contact.title}
        </Text>
        {/* 제목이 가운데 오도록 뒤로 버튼만큼 비워 둔다. */}
        <View style={styles.barSpacer} />
      </View>

      {state.sent ? (
        <View style={styles.sent}>
          <View
            accessible
            role="status"
            accessibilityLiveRegion="polite"
            style={styles.sentMessage}
          >
            <Text style={[styles.sentTitle, { color: theme.textStrong }]}>
              {strings.contact.sentTitle}
            </Text>
            <Text style={[styles.body, styles.centered, { color: theme.textSub }]}>
              {strings.contact.sentDesc(state.email)}
            </Text>
          </View>
          <View style={styles.sentButtons}>
            <Button label={strings.contact.backToAccount} variant="weak" onPress={onBack} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={strings.contact.writeAnother}
              onPress={store.writeAnother}
              style={({ pressed }) => [styles.another, pressed && { opacity: 0.6 }]}
            >
              <Text style={[styles.anotherLabel, { color: theme.link }]}>
                {strings.contact.writeAnother}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : (
        // 키보드가 올라오면 그만큼 아래를 비워 보내기 버튼이 키보드 위에 남는다.
        <KeyboardAvoidingView behavior="padding" style={styles.form}>
          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
          >
            <Text style={[styles.body, { color: theme.textSub }]}>{strings.contact.sub}</Text>
            <Text style={[styles.body, { color: theme.textSub }]}>
              {strings.contact.replyTo(state.email)}
            </Text>

            <Text style={[styles.label, { color: theme.textMuted }]}>{strings.contact.label}</Text>
            {/* 길이를 2000자로 막지 않는다 — 막으면 왜 더 써지지 않는지 알 수 없다. */}
            <TextInput
              value={state.draft}
              onChangeText={store.setDraft}
              accessibilityLabel={strings.contact.label}
              placeholder={strings.contact.placeholder}
              placeholderTextColor={theme.textMuted}
              multiline
              textAlignVertical="top"
              editable={!state.sending}
              selectionColor={theme.link}
              style={[
                styles.input,
                {
                  color: theme.textStrong,
                  backgroundColor: theme.surface,
                  borderColor: hint.bad ? theme.dangerText : theme.border,
                },
              ]}
            />
            <View style={styles.under}>
              <Text
                accessibilityRole={hint.bad ? 'alert' : undefined}
                accessibilityLiveRegion={hint.bad ? 'polite' : 'none'}
                style={[
                  styles.hint,
                  styles.hintText,
                  { color: hint.bad ? theme.dangerText : theme.textMuted },
                ]}
              >
                {hint.text}
              </Text>
              <Text
                style={[styles.hint, { color: counter.over ? theme.dangerText : theme.textMuted }]}
              >
                {counter.text}
              </Text>
            </View>

            {failure !== null && (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                style={[styles.body, styles.failure, { color: theme.dangerText }]}
              >
                {failure}
              </Text>
            )}
          </ScrollView>

          <View style={styles.footer}>
            <Button
              label={strings.contact.send}
              variant="brand"
              loading={state.sending}
              disabled={inquiryProblem(state.draft) !== null}
              onPress={() => void store.send()}
            />
          </View>
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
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
  form: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 16, paddingBottom: 16 },
  body: { fontSize: 15, lineHeight: 22.5 },
  label: { fontSize: 14, lineHeight: 19.6, fontWeight: '600', marginTop: 24, marginBottom: 6 },
  input: {
    minHeight: 240,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    lineHeight: 24,
  },
  under: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginTop: 6 },
  hint: { fontSize: 13, lineHeight: 19.5 },
  hintText: { flex: 1 },
  failure: { marginTop: 12 },
  footer: { paddingHorizontal: 24, paddingTop: 12, paddingBottom: 16 },
  sent: { flex: 1, paddingHorizontal: 24, paddingBottom: 16 },
  sentMessage: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  sentTitle: { fontSize: 22, lineHeight: 28.6, fontWeight: '700', textAlign: 'center' },
  centered: { textAlign: 'center' },
  sentButtons: { gap: 4 },
  another: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  anotherLabel: { fontSize: 15, fontWeight: '600' },
})
