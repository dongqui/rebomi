import type { Account } from '@rebomi/api-contract'
import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useSession } from '../auth/session'
import {
  deleteSubscriptionNotice,
  planSummary as planSummaryOf,
  type PlanSummary,
  type PlanSummaryStore,
} from '../billing/plan-view'
import type { LegalDoc } from '../legal-links'
import { useTheme, type Theme } from '../theme'
import { Button } from '../ui/button'
import { IconButton } from '../ui/icon-button'
import { ChevronIcon, ChevronLeftIcon } from '../ui/icons'
import { useStrings } from '../use-strings'
import {
  createAccountStore,
  deleteMessage,
  displayName,
  emailMatches,
  initialOf,
  nameMessage,
  nameProblem,
  signedWithLine,
  versionLine,
  type AccountClient,
  type AccountStore,
  type NameEdit,
  type Removal,
} from './account-store'

type Props = {
  client: AccountClient
  /** 구독 카드에 보일 요금제 상태. 화면이 앞에 올 때마다 새로 받는 것은 부른 쪽이 한다. */
  planSummary: PlanSummaryStore
  /** 앱 설정의 버전. 화면 맨 아래에 보인다. 모르면 null이고 그 줄이 없다. */
  appVersion: string | null
  /** 앞 화면으로 돌아간다. */
  onBack(): void
  /** 요금제 화면을 연다. */
  onPlan(): void
  /** 문의 폼을 연다. */
  onContact(): void
  /** 재노출 설정을 연다. */
  onResurfacingSettings(): void
  /** 이용약관·개인정보 처리방침을 기기의 브라우저로 연다 — 웹의 페이지다. */
  onOpenLegal(doc: LegalDoc): void
}

/**
 * 마이페이지 (디자인 RebomiAccount의 앱 화면, mypage.md MY-1~7).
 *
 * 화면을 열 때마다 계정 정보를 새로 받는다 — 웹에서 고친 이름이 이때 들어온다.
 *
 * 구독 카드의 버튼은 요금제 화면을 연다 — 디자인은 구독 중일 때 결제한 곳의 관리 화면으로 바로
 * 보내지만, 어디서 결제했는지에 따라 앱에서 관리할 수 없는 구독이 있어 요금제 화면이 안내한다.
 *
 * 이메일 아래에 로그인 수단 줄("Google로 로그인함", mypage.md MY-8)이, 화면 맨 아래에 버전
 * 줄이 있다. 디자인에 있지만 없는 것: 고객센터의 "도움말" 줄(두지 않기로 했다). 고객센터의
 * 이용약관과 개인정보 처리방침은 웹의 페이지를 연다.
 * 계정 삭제는 로그아웃 아래의 조용한 붉은 글자 버튼이고, 확인 창에서 계정 이메일을 입력받는다
 * (디자인 RebomiAccount, account.md ACC-5). "재노출" 묶음의 재노출 설정 줄도 디자인의 것이다.
 */
export function AccountScreen({
  client,
  planSummary,
  appVersion,
  onBack,
  onPlan,
  onContact,
  onResurfacingSettings,
  onOpenLegal,
}: Props) {
  const theme = useTheme()
  const strings = useStrings()
  const { signOut } = useSession()
  const [store] = useState(() => createAccountStore({ client }))
  const state = useSyncExternalStore(store.subscribe, store.getState)
  const planStatus = useSyncExternalStore(planSummary.subscribe, planSummary.getState)
  const [leaving, setLeaving] = useState(false)
  const version = versionLine(appVersion, strings)

  useEffect(() => {
    store.start()
  }, [store])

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
          {strings.account.title}
        </Text>
        {/* 제목이 가운데 오도록 뒤로 버튼만큼 비워 둔다. */}
        <View style={styles.barSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {state.load.kind === 'loading' && (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel={strings.home.loading}
            style={styles.loading}
          >
            <ActivityIndicator color={theme.textSub} />
          </View>
        )}

        {state.load.kind === 'failed' && (
          <View style={styles.failed}>
            <Text accessibilityRole="alert" style={[styles.body, { color: theme.dangerText }]}>
              {state.load.reason === 'unreachable'
                ? strings.unreachable
                : strings.account.loadFailed}
            </Text>
            <SmallButton
              label={strings.home.retry}
              variant="weak"
              onPress={store.retry}
              theme={theme}
            />
          </View>
        )}

        {state.load.kind === 'ready' && state.account !== null && (
          <>
            <Identity account={state.account} edit={state.edit} store={store} theme={theme} />

            <Text
              accessibilityRole="header"
              style={[styles.sectionTitle, { color: theme.textMuted }]}
            >
              {strings.account.subTitle}
            </Text>
            <PlanCard
              summary={planSummaryOf(state.account.plan, planStatus, strings)}
              onPress={onPlan}
              theme={theme}
            />
          </>
        )}

        {/* 계정 정보를 받지 못했어도 재노출 설정과 문의, 로그아웃은 할 수 있다. */}
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.textMuted }]}>
          {strings.account.resurfacingTitle}
        </Text>
        <LinkRow
          label={strings.account.resurfacingSettings}
          onPress={onResurfacingSettings}
          theme={theme}
        />

        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.textMuted }]}>
          {strings.account.supportTitle}
        </Text>
        {/* 디자인처럼 한 카드 안에 줄을 쌓는다. */}
        <View style={[styles.rows, { borderColor: theme.border, backgroundColor: theme.surface }]}>
          <LinkRow
            label={strings.account.contact}
            grouped="first"
            onPress={onContact}
            theme={theme}
          />
          <LinkRow
            label={strings.account.terms}
            role="link"
            grouped="next"
            onPress={() => onOpenLegal('terms')}
            theme={theme}
          />
          <LinkRow
            label={strings.account.privacy}
            role="link"
            grouped="next"
            onPress={() => onOpenLegal('privacy')}
            theme={theme}
          />
        </View>

        <View style={styles.signOut}>
          <Button
            label={strings.signOut}
            variant="weak"
            loading={leaving}
            onPress={() => {
              setLeaving(true)
              // 끝나면 세션이 `signed-out` 이 되어 이 화면이 통째로 사라진다.
              void signOut()
            }}
          />
          {/* 확인할 이메일을 알아야 하므로 계정 정보를 받은 뒤에만 있다. */}
          {state.account !== null && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={strings.account.deleteAccount}
              hitSlop={8}
              onPress={store.beginDelete}
              style={({ pressed }) => [styles.deleteButton, pressed && { opacity: 0.6 }]}
            >
              <Text style={[styles.deleteLabel, { color: theme.dangerText }]}>
                {strings.account.deleteAccount}
              </Text>
            </Pressable>
          )}
        </View>

        {version !== null && (
          <Text style={[styles.version, { color: theme.textMuted }]}>{version}</Text>
        )}
      </ScrollView>

      {state.account !== null && (
        <DeleteDialog
          removal={state.removal}
          email={state.account.email}
          subscriptionNotice={deleteSubscriptionNotice(planStatus, strings)}
          store={store}
          theme={theme}
        />
      )}
    </SafeAreaView>
  )
}

/** 구독 카드: 요금제 이름, 설명 줄, 요금제 화면을 여는 버튼 (디자인 RebomiAccount의 앱 화면). */
function PlanCard({
  summary,
  onPress,
  theme,
}: {
  summary: PlanSummary
  onPress(): void
  theme: Theme
}) {
  const foreground = summary.emphasized ? theme.onBrand : theme.textStrong
  return (
    <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.surface }]}>
      <Text style={[styles.plan, { color: theme.textStrong }]}>{summary.name}</Text>
      {summary.line !== '' && (
        <Text style={[styles.planLine, { color: theme.textSub }]}>{summary.line}</Text>
      )}
      {/* 디자인의 카드에는 없는 줄이다 — 유료의 이번 달 사용량을 마이페이지에서 본다 (billing.md §6). 체험에는 한도가 없어 보이지 않는다. */}
      {summary.usage !== null && (
        <Text style={[styles.planLine, { color: theme.textSub }]}>{summary.usage}</Text>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={summary.button}
        onPress={onPress}
        style={({ pressed }) => [
          styles.planButton,
          { backgroundColor: summary.emphasized ? theme.brand : theme.fillWeak },
          pressed && { opacity: 0.86 },
        ]}
      >
        <Text numberOfLines={1} style={[styles.planButtonLabel, { color: foreground }]}>
          {summary.button}
        </Text>
      </Pressable>
    </View>
  )
}

/** 다른 화면을 여는 줄 (재노출 설정, 문의하기). 브라우저로 나가는 줄(약관, 방침)은 `link` 다. */
function LinkRow({
  label,
  onPress,
  theme,
  role = 'button',
  grouped,
}: {
  label: string
  onPress(): void
  theme: Theme
  role?: 'button' | 'link'
  /** 여러 줄이 한 카드에 쌓일 때의 자리. 테두리는 카드가 그리고, 줄 사이에는 선을 긋는다. */
  grouped?: 'first' | 'next'
}) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        grouped === undefined
          ? [styles.rowAlone, { borderColor: theme.border, backgroundColor: theme.surface }]
          : grouped === 'next' && [styles.rowNext, { borderTopColor: theme.border }],
        pressed && { opacity: 0.86 },
      ]}
    >
      <Text style={[styles.rowLabel, { color: theme.textStrong }]}>{label}</Text>
      <ChevronIcon color={theme.textMuted} size={20} />
    </Pressable>
  )
}

/**
 * 계정 삭제의 확인 (디자인 RebomiAccount의 삭제 확인 창 — 계정 이메일 입력이 있다, account.md ACC-5).
 * 이메일을 똑같이 써야 삭제 버튼이 켜진다. 지우는 동안에는 닫히지 않는다 — 끝나면 세션이
 * `signed-out` 이 되어 화면이 통째로 사라진다.
 */
function DeleteDialog({
  removal,
  email,
  subscriptionNotice,
  store,
  theme,
}: {
  removal: Removal | null
  email: string
  /** 계속 결제되는 구독이 있으면 먼저 해지하라는 안내 (billing.md BILL-11). 없으면 null. */
  subscriptionNotice: string | null
  store: AccountStore
  theme: Theme
}) {
  const strings = useStrings()
  const failure = deleteMessage(removal?.failure ?? null, strings)
  const matches = removal !== null && emailMatches(removal.draft, email)
  const deleting = removal?.deleting ?? false

  return (
    <Modal
      visible={removal !== null}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={store.cancelDelete}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.dialogRoot}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={strings.account.cancel}
          onPress={store.cancelDelete}
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]}
        />
        <View
          accessibilityViewIsModal
          style={[styles.dialog, { backgroundColor: theme.surfaceFloating }]}
        >
          <Text
            accessibilityRole="header"
            style={[styles.dialogTitle, { color: theme.textStrong }]}
          >
            {strings.account.deleteTitle}
          </Text>
          <Text style={[styles.dialogBody, { color: theme.textSub }]}>
            {strings.account.deleteDesc}
          </Text>
          {subscriptionNotice !== null && (
            <Text
              style={[
                styles.dialogSubscription,
                { backgroundColor: theme.fillWeak, color: theme.text },
              ]}
            >
              {subscriptionNotice}
            </Text>
          )}

          <Text style={[styles.label, styles.dialogLabel, { color: theme.textMuted }]}>
            {strings.account.deleteEmailLabel}
          </Text>
          {/* 써야 할 이메일을 보여 준다 — 뒤의 화면은 가려져 있고, 이메일 숨기기를 쓴 계정은 외우기 어렵다. */}
          <Text selectable style={[styles.dialogEmail, { color: theme.textSub }]}>
            {email}
          </Text>
          <TextInput
            value={removal?.draft ?? ''}
            onChangeText={store.setDeleteDraft}
            onSubmitEditing={() => void store.confirmDelete()}
            accessibilityLabel={strings.account.deleteEmailLabel}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            keyboardType="email-address"
            returnKeyType="done"
            enterKeyHint="done"
            editable={!deleting}
            selectionColor={theme.link}
            style={[
              styles.input,
              {
                color: theme.textStrong,
                backgroundColor: theme.surface,
                borderColor: failure !== null ? theme.dangerText : theme.border,
              },
            ]}
          />
          {failure !== null && (
            <Text
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              style={[styles.hint, { color: theme.dangerText }]}
            >
              {failure}
            </Text>
          )}

          <View style={styles.dialogButtons}>
            <DialogButton
              label={strings.account.cancel}
              color={theme.textStrong}
              disabled={deleting}
              onPress={store.cancelDelete}
              theme={theme}
            />
            <DialogButton
              label={strings.account.deleteConfirm}
              color={theme.dangerText}
              disabled={!matches}
              loading={deleting}
              onPress={() => void store.confirmDelete()}
              theme={theme}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

/** 확인 창의 버튼. 둘이 폭을 나눠 갖는다 (디자인의 TDS Button L, 높이 48). */
function DialogButton({
  label,
  color,
  onPress,
  theme,
  loading = false,
  disabled = false,
}: {
  label: string
  color: string
  onPress(): void
  theme: Theme
  loading?: boolean
  disabled?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.dialogButton,
        { backgroundColor: theme.fillWeak },
        pressed && { opacity: 0.86 },
        disabled && !loading && { opacity: 0.4 },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={color} />
      ) : (
        <Text numberOfLines={1} style={[styles.dialogButtonLabel, { color }]}>
          {label}
        </Text>
      )}
    </Pressable>
  )
}

/** 머리글자, 이름(고치기), 이메일. 이메일은 글자일 뿐이고 고칠 수 없다 (MY-4). */
function Identity({
  account,
  edit,
  store,
  theme,
}: {
  account: Account
  edit: NameEdit | null
  store: AccountStore
  theme: Theme
}) {
  const strings = useStrings()
  const name = displayName(account)
  const signedWith = signedWithLine(account, strings)

  return (
    <View style={styles.identity}>
      <View
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={[styles.avatar, { backgroundColor: theme.fillPressed }]}
      >
        <Text style={[styles.initial, { color: theme.textStrong }]}>{initialOf(name)}</Text>
      </View>

      <View style={styles.identityText}>
        {edit === null ? (
          <View style={styles.nameRow}>
            <Text style={[styles.name, { color: theme.textStrong }]}>{name}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={strings.account.edit}
              hitSlop={8}
              onPress={store.beginEdit}
              style={({ pressed }) => [styles.editButton, pressed && { opacity: 0.6 }]}
            >
              <Text style={[styles.editLabel, { color: theme.link }]}>{strings.account.edit}</Text>
            </Pressable>
          </View>
        ) : (
          <NameForm edit={edit} store={store} theme={theme} />
        )}
        <Text selectable style={[styles.email, { color: theme.textSub }]}>
          {account.email}
        </Text>
        {signedWith !== null && (
          <Text style={[styles.signedWith, { color: theme.textMuted }]}>{signedWith}</Text>
        )}
      </View>
    </View>
  )
}

/** 이름 입력과 저장·취소. 실패하면 이유를 보이고 쓰던 이름을 그대로 둔다. */
function NameForm({ edit, store, theme }: { edit: NameEdit; store: AccountStore; theme: Theme }) {
  const strings = useStrings()
  const message = nameMessage(edit, strings)
  const blocked = nameProblem(edit.draft) !== null

  return (
    <View style={styles.form}>
      <Text style={[styles.label, { color: theme.textMuted }]}>{strings.account.nameLabel}</Text>
      <TextInput
        value={edit.draft}
        onChangeText={store.setDraft}
        onSubmitEditing={() => void store.save()}
        accessibilityLabel={strings.account.nameLabel}
        autoFocus
        autoComplete="name"
        textContentType="name"
        autoCorrect={false}
        returnKeyType="done"
        enterKeyHint="done"
        editable={!edit.saving}
        selectionColor={theme.link}
        style={[
          styles.input,
          {
            color: theme.textStrong,
            backgroundColor: theme.surface,
            borderColor: message.bad ? theme.dangerText : theme.border,
          },
        ]}
      />
      <Text
        accessibilityRole={message.bad ? 'alert' : undefined}
        accessibilityLiveRegion={message.bad ? 'polite' : 'none'}
        style={[styles.hint, { color: message.bad ? theme.dangerText : theme.textMuted }]}
      >
        {message.text}
      </Text>
      <View style={styles.formButtons}>
        <SmallButton
          label={strings.account.save}
          variant="brand"
          loading={edit.saving}
          disabled={blocked}
          onPress={() => void store.save()}
          theme={theme}
        />
        <SmallButton
          label={strings.account.cancel}
          variant="weak"
          disabled={edit.saving}
          onPress={store.cancel}
          theme={theme}
        />
      </View>
    </View>
  )
}

/** 내용만큼의 폭을 갖는 작은 버튼 (디자인의 TDS Button M, 높이 40). */
function SmallButton({
  label,
  variant,
  onPress,
  theme,
  loading = false,
  disabled = false,
}: {
  label: string
  variant: 'brand' | 'weak'
  onPress(): void
  theme: Theme
  loading?: boolean
  disabled?: boolean
}) {
  const foreground = variant === 'brand' ? theme.onBrand : theme.textStrong
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.smallButton,
        { backgroundColor: variant === 'brand' ? theme.brand : theme.fillWeak },
        pressed && { opacity: 0.86 },
        disabled && !loading && { opacity: 0.4 },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={foreground} />
      ) : (
        <Text style={[styles.smallButtonLabel, { color: foreground }]}>{label}</Text>
      )}
    </Pressable>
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
  content: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 16, paddingBottom: 24 },
  loading: { minHeight: 120, alignItems: 'center', justifyContent: 'center' },
  failed: { alignItems: 'flex-start', gap: 12, paddingVertical: 12 },
  body: { fontSize: 15, lineHeight: 22.5 },
  identity: { flexDirection: 'row', alignItems: 'flex-start', gap: 16 },
  avatar: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initial: { fontSize: 24, fontWeight: '700' },
  identityText: { flex: 1, minWidth: 0 },
  nameRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10 },
  name: { flexShrink: 1, fontSize: 22, lineHeight: 28.6, fontWeight: '700' },
  editButton: { minHeight: 32, paddingHorizontal: 4, justifyContent: 'center' },
  editLabel: { fontSize: 15 },
  email: { fontSize: 16, lineHeight: 24 },
  signedWith: { fontSize: 13, lineHeight: 19.5, marginTop: 2 },
  form: { marginBottom: 6 },
  label: { fontSize: 14, lineHeight: 19.6, fontWeight: '600', marginBottom: 6 },
  input: {
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 0,
    fontSize: 17,
  },
  hint: { fontSize: 13, lineHeight: 19.5, marginTop: 6 },
  formButtons: { flexDirection: 'row', gap: 8, marginTop: 10 },
  smallButton: {
    minWidth: 64,
    height: 40,
    borderRadius: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallButtonLabel: { fontSize: 15, fontWeight: '600' },
  sectionTitle: {
    fontSize: 14,
    lineHeight: 19.6,
    fontWeight: '600',
    marginTop: 32,
    marginBottom: 10,
  },
  card: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 20, paddingVertical: 18 },
  plan: { fontSize: 20, lineHeight: 26, fontWeight: '700' },
  planLine: { fontSize: 15, lineHeight: 21.75, marginTop: 2 },
  planButton: {
    height: 48,
    borderRadius: 14,
    paddingHorizontal: 16,
    marginTop: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  planButtonLabel: { fontSize: 17, fontWeight: '600' },
  row: {
    minHeight: 64,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rowLabel: { flex: 1, fontSize: 17, lineHeight: 24 },
  rowAlone: { borderWidth: 1, borderRadius: 20 },
  rowNext: { borderTopWidth: 1 },
  rows: { borderWidth: 1, borderRadius: 20, overflow: 'hidden' },
  signOut: { marginTop: 32 },
  deleteButton: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', marginTop: 12 },
  deleteLabel: { fontSize: 15 },
  version: { fontSize: 13, lineHeight: 19.5, marginTop: 16, textAlign: 'center' },
  dialogRoot: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  dialog: { width: '100%', maxWidth: 340, borderRadius: 24, padding: 24 },
  dialogTitle: { fontSize: 20, lineHeight: 28, fontWeight: '700' },
  dialogBody: { fontSize: 15, lineHeight: 22.5, marginTop: 8 },
  dialogSubscription: {
    marginTop: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 14,
    overflow: 'hidden',
    fontSize: 14,
    lineHeight: 21,
  },
  dialogLabel: { marginTop: 16 },
  dialogEmail: { fontSize: 14, lineHeight: 19.6, marginBottom: 8 },
  dialogButtons: { flexDirection: 'row', gap: 8, marginTop: 24 },
  dialogButton: {
    flex: 1,
    height: 48,
    borderRadius: 14,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialogButtonLabel: { fontSize: 17, fontWeight: '600' },
})
