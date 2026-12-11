import type { PlanStatus } from '@rebomi/api-contract'
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import type { LegalDoc } from '../legal-links'
import { useTheme, type Theme } from '../theme'
import { IconButton } from '../ui/icon-button'
import { ChevronLeftIcon } from '../ui/icons'
import { useStrings } from '../use-strings'
import { createPlanStore, type PlanClient, type PlanState, type PlanStore } from './plan-store'
import {
  afterTrialNote,
  comparisonRows,
  endingText,
  noticeText,
  overText,
  planSide,
  subscriptionView,
  usageOf,
} from './plan-view'
import type { PurchasesAdapter, PurchasesSession } from './purchases-session'

type Props = {
  client: PlanClient
  /** 앱 내 결제 SDK를 지금 계정의 것으로 맞추는 곳 (`src/api.ts` 의 것). */
  session: Pick<PurchasesSession, 'ready'>
  purchases: Pick<PurchasesAdapter, 'monthlyPrice' | 'purchaseMonthly' | 'restore' | 'entitled'>
  /** 기기의 플랫폼 (`Platform.OS`). 어느 스토어의 안내를 보일지 정한다. */
  platform: string
  /** 마이페이지로 돌아간다. */
  onBack(): void
  /** 이용약관·개인정보 처리방침을 기기의 브라우저로 연다. */
  onOpenLegal(doc: LegalDoc): void
  /** 스토어의 구독 관리 화면을 연다. */
  onOpenUrl(url: string): void
}

/**
 * 요금제 (디자인 RebomiPlan의 앱 화면, billing.md BILL-4, §6).
 *
 * 지금 요금제와 한도, 구독 정보는 서버가 준 것을 보이고, 결제는 스토어의 앱 내 결제로 한다.
 * 언제 무엇을 하는지는 `plan-store.ts` 가 정한다 — 여기는 그린다.
 *
 * 요금제는 체험과 유료 둘이다 (billing.md BILL-1, 2026-12-10). 체험이나 구독이 끝나고 결제하지 않은
 * 계정은 읽기 전용이고, 이 화면에서 구독한다. 체험에는 한도가 없어 사용량 막대를 보이지 않는다 —
 * 사용량은 유료에만 있다. 비교표는 체험·유료 두 열이다.
 *
 * 디자인과 다른 것:
 * - 가격은 디자인의 자리 표시("가격 미정")가 아니라 스토어가 준 현지 가격이다. 읽지 못하면 가격을
 *   보이지 않고 다시 시도하게 한다. 앱 내 결제를 쓸 수 없으면 버튼 대신 준비 중이라고 안내한다.
 * - 구독 버튼 아래에 구매 복원과 이용약관·개인정보 처리방침 링크가 있다 (스토어의 구독 화면 규칙).
 * - 유료일 때 어디서 결제했는지와 결제 문제를 보인다. "구독 관리"는 이 기기의 스토어에서 결제한
 *   구독일 때만 버튼이고, 웹이나 다른 스토어에서 결제했으면 어디서 관리하는지 글로만 알린다.
 * - 결제 뒤 서버의 요금제가 바뀌기를 기다리는 상태("확인하는 중", "반영 중 · 다시 확인")가 있다.
 * - 비교표의 유료 월 한도는 유료면 서버가 준 수이고, 아니면(서버가 주지 않는다) 디자인의 수다
 *   (`plan-view.ts` 의 `PAID_AI_MONTHLY_LIMIT`).
 */
export function PlanScreen({
  client,
  session,
  purchases,
  platform,
  onBack,
  onOpenLegal,
  onOpenUrl,
}: Props) {
  const theme = useTheme()
  const strings = useStrings()
  const t = strings.plan
  const [store] = useState(() => createPlanStore({ client, session, purchases }))
  const state = useSyncExternalStore(store.subscribe, store.getState)

  useEffect(() => {
    store.start()
    return store.stop
  }, [store])

  const { load, status } = state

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
            <ActionButton label={strings.home.retry} onPress={store.retry} theme={theme} />
          </View>
        )}

        {load.kind === 'ready' && status !== null && (
          <>
            <SectionTitle theme={theme}>{t.nowTitle}</SectionTitle>
            <Current
              status={status}
              state={state}
              platform={platform}
              onOpenUrl={onOpenUrl}
              theme={theme}
            />

            {status.plan !== 'paid' && (
              <>
                <SectionTitle theme={theme}>{t.buyTitle}</SectionTitle>
                <Buy
                  state={state}
                  store={store}
                  platform={platform}
                  onOpenLegal={onOpenLegal}
                  theme={theme}
                />
              </>
            )}
          </>
        )}

        <SectionTitle theme={theme}>{t.cmpTitle}</SectionTitle>
        <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.surface }]}>
          <View style={styles.tableRow}>
            <View style={styles.tableKey} />
            <Text style={[styles.tableHead, { color: theme.textMuted }]}>{t.trial}</Text>
            <Text style={[styles.tableHead, { color: theme.textMuted }]}>{t.paid}</Text>
          </View>
          {comparisonRows(status, strings).map((row) => (
            <View
              key={row.key}
              accessible
              accessibilityLabel={`${row.label}. ${t.trial}: ${row.trial}. ${t.paid}: ${row.paid}.`}
              style={[styles.tableRow, styles.tableLine, { borderTopColor: theme.border }]}
            >
              <Text style={[styles.tableKey, styles.tableCell, { color: theme.textSub }]}>
                {row.label}
              </Text>
              <Text style={[styles.tableValue, styles.tableCell, { color: theme.text }]}>
                {row.trial}
              </Text>
              <Text style={[styles.tableValue, styles.tableCell, { color: theme.text }]}>
                {row.paid}
              </Text>
            </View>
          ))}
          <Text style={[styles.note, { color: theme.textMuted }]}>
            {afterTrialNote(status, strings)}
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  )
}

/** 지금 요금제: 이름, 남은 날이나 갱신일, 유료면 이번 달 AI 처리 수와 구독 정보. */
function Current({
  status,
  state,
  platform,
  onOpenUrl,
  theme,
}: {
  status: PlanStatus
  state: PlanState
  platform: string
  onOpenUrl(url: string): void
  theme: Theme
}) {
  const strings = useStrings()
  const t = strings.plan
  const side = planSide(status, strings)
  const usage = usageOf(status, strings)
  const over = overText(status, strings)
  const ending = endingText(status, strings)
  const subscription = subscriptionView(status, platform, strings)
  // 결제에 성공하면 구독 카드가 사라진다 — 그 소식은 여기서 알린다.
  const notice = status.plan === 'paid' ? noticeText(state.notice, strings) : null

  return (
    <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.surface }]}>
      <View style={styles.now}>
        <Text style={[styles.big, { color: theme.textStrong }]}>
          {strings.account.plans[status.plan]}
        </Text>
        {side !== null && <Text style={[styles.side, { color: theme.textSub }]}>{side}</Text>}
      </View>
      <Text style={[styles.line, { color: theme.textSub }]}>{t.lines[status.plan]}</Text>

      {usage !== null && (
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={`${usage.label} ${usage.text}`}
          accessibilityValue={{ min: 0, max: 100, now: usage.percent }}
        >
          <View style={[styles.track, { backgroundColor: theme.fillPressed }]}>
            <View
              style={[styles.fill, { backgroundColor: theme.brand, width: `${usage.percent}%` }]}
            />
          </View>
          <View style={styles.progress}>
            <Text style={[styles.progressText, { color: theme.textSub }]}>{usage.label}</Text>
            <Text style={[styles.progressText, { color: theme.textSub }]}>{usage.text}</Text>
          </View>
        </View>
      )}

      {notice !== null && <Box theme={theme}>{notice.text}</Box>}
      {over !== null && <Box theme={theme}>{over}</Box>}
      {ending !== null && <Box theme={theme}>{ending}</Box>}

      {subscription !== null && (
        <>
          {subscription.billingIssue && (
            <Box theme={theme} bad>
              {t.billingIssue}
            </Box>
          )}
          {subscription.paidAt !== null && (
            <Text style={[styles.note, { color: theme.textMuted }]}>{subscription.paidAt}</Text>
          )}
          {subscription.manage.kind === 'open' ? (
            <View style={styles.buttons}>
              <ActionButton
                label={t.manage}
                onPress={() => {
                  if (subscription.manage.kind === 'open') onOpenUrl(subscription.manage.url)
                }}
                theme={theme}
              />
            </View>
          ) : (
            <Text style={[styles.note, styles.noteTight, { color: theme.textMuted }]}>
              {subscription.manage.text}
            </Text>
          )}
        </>
      )}
    </View>
  )
}

/** 구독하기: 스토어의 가격, 구독 버튼, 구매 복원, 약관. 체험·읽기 전용일 때만 있다. */
function Buy({
  state,
  store,
  platform,
  onOpenLegal,
  theme,
}: {
  state: PlanState
  store: PlanStore
  platform: string
  onOpenLegal(doc: LegalDoc): void
  theme: Theme
}) {
  const strings = useStrings()
  const t = strings.plan
  const { offer, busy, reflecting } = state
  const notice = noticeText(state.notice, strings)
  const card = [styles.card, { borderColor: theme.border, backgroundColor: theme.surface }]

  if (offer.kind === 'checking') {
    return (
      <View
        accessibilityRole="progressbar"
        accessibilityLabel={strings.home.loading}
        style={[card, styles.checking]}
      >
        <ActivityIndicator color={theme.textSub} />
      </View>
    )
  }

  if (offer.kind === 'unavailable') {
    return (
      <View style={card}>
        <Text style={[styles.body, { color: theme.textSub }]}>{t.preparing}</Text>
      </View>
    )
  }

  return (
    <View style={card}>
      {offer.kind === 'ready' ? (
        <>
          <Text style={[styles.price, { color: theme.textStrong }]}>{t.price(offer.price)}</Text>
          <Text style={[styles.line, { color: theme.textSub }]}>{t.buyDesc}</Text>
        </>
      ) : (
        <Text accessibilityRole="alert" style={[styles.body, { color: theme.dangerText }]}>
          {t.priceUnreadable}
        </Text>
      )}

      {notice !== null && (
        <Box theme={theme} bad={notice.bad}>
          {notice.text}
        </Box>
      )}
      {busy === 'confirming' && <Box theme={theme}>{t.confirming}</Box>}
      {reflecting && busy === null && <Box theme={theme}>{t.reflecting}</Box>}

      <View style={styles.buttons}>
        {offer.kind === 'unreadable' ? (
          <ActionButton
            label={strings.home.retry}
            disabled={busy !== null}
            onPress={store.retryOffer}
            theme={theme}
          />
        ) : reflecting ? (
          <ActionButton
            wide
            label={t.recheck}
            loading={busy === 'confirming'}
            disabled={busy !== null}
            onPress={() => void store.recheck()}
            theme={theme}
          />
        ) : (
          <ActionButton
            wide
            brand
            label={t.subscribe}
            loading={busy === 'purchasing' || busy === 'confirming'}
            disabled={busy !== null}
            onPress={() => void store.purchase()}
            theme={theme}
          />
        )}
      </View>

      {offer.kind === 'ready' && (platform === 'ios' || platform === 'android') && (
        <Text style={[styles.note, { color: theme.textMuted }]}>{t.storeNote[platform]}</Text>
      )}

      <View style={styles.links}>
        <LinkText
          label={t.restore}
          busy={busy === 'restoring'}
          disabled={busy !== null}
          onPress={() => void store.restore()}
          theme={theme}
        />
        <LinkText label={t.terms} link onPress={() => onOpenLegal('terms')} theme={theme} />
        <LinkText label={t.privacy} link onPress={() => onOpenLegal('privacy')} theme={theme} />
      </View>
    </View>
  )
}

function SectionTitle({ theme, children }: { theme: Theme; children: ReactNode }) {
  return (
    <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.textMuted }]}>
      {children}
    </Text>
  )
}

/** 카드 안의 안내 상자 (디자인의 `rbp-warn`, 나쁜 소식은 `rbp-err`). */
function Box({ theme, bad = false, children }: { theme: Theme; bad?: boolean; children: string }) {
  return (
    <View
      accessibilityRole={bad ? 'alert' : undefined}
      accessibilityLiveRegion="polite"
      style={[styles.box, { backgroundColor: theme.fillWeak }]}
    >
      <Text style={[styles.boxText, { color: bad ? theme.dangerText : theme.text }]}>
        {children}
      </Text>
    </View>
  )
}

/** 카드 안의 버튼. `wide` 는 폭을 채운다 (디자인의 TDS Button L, 높이 48). 아니면 M, 높이 40. */
function ActionButton({
  label,
  onPress,
  theme,
  wide = false,
  brand = false,
  loading = false,
  disabled = false,
}: {
  label: string
  onPress(): void
  theme: Theme
  wide?: boolean
  brand?: boolean
  loading?: boolean
  disabled?: boolean
}) {
  const foreground = brand ? theme.onBrand : theme.textStrong
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        wide ? styles.wideButton : styles.smallButton,
        { backgroundColor: brand ? theme.brand : theme.fillWeak },
        pressed && { opacity: 0.86 },
        disabled && !loading && { opacity: 0.4 },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={foreground} />
      ) : (
        <Text
          numberOfLines={1}
          style={[wide ? styles.wideButtonLabel : styles.smallButtonLabel, { color: foreground }]}
        >
          {label}
        </Text>
      )}
    </Pressable>
  )
}

/** 글자뿐인 버튼 (구매 복원)과 링크 (약관). */
function LinkText({
  label,
  onPress,
  theme,
  link = false,
  busy = false,
  disabled = false,
}: {
  label: string
  onPress(): void
  theme: Theme
  link?: boolean
  busy?: boolean
  disabled?: boolean
}) {
  return (
    <Pressable
      accessibilityRole={link ? 'link' : 'button'}
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [
        styles.linkButton,
        pressed && { opacity: 0.6 },
        disabled && !busy && { opacity: 0.4 },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={theme.textSub} />
      ) : (
        <Text style={[styles.linkLabel, { color: theme.textSub }]}>{label}</Text>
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
  content: { flexGrow: 1, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 32 },
  sub: { fontSize: 17, lineHeight: 26.35 },
  loading: { minHeight: 120, alignItems: 'center', justifyContent: 'center' },
  failed: { alignItems: 'flex-start', gap: 12, paddingVertical: 24 },
  body: { fontSize: 15, lineHeight: 22.5 },
  sectionTitle: {
    fontSize: 14,
    lineHeight: 19.6,
    fontWeight: '600',
    marginTop: 28,
    marginBottom: 10,
  },
  card: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 22, paddingVertical: 20 },
  checking: { minHeight: 96, alignItems: 'center', justifyContent: 'center' },
  now: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },
  big: { fontSize: 22, lineHeight: 28.6, fontWeight: '700' },
  side: { fontSize: 15 },
  line: { fontSize: 15, lineHeight: 22.5, marginTop: 4 },
  track: { height: 8, borderRadius: 999, marginTop: 16, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 999 },
  progress: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, marginTop: 8 },
  progressText: { fontSize: 14, lineHeight: 21 },
  box: { marginTop: 14, paddingHorizontal: 16, paddingVertical: 14, borderRadius: 14 },
  boxText: { fontSize: 15, lineHeight: 22.5 },
  price: { fontSize: 28, lineHeight: 33.6, fontWeight: '700' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 18 },
  wideButton: {
    flex: 1,
    height: 48,
    borderRadius: 14,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wideButtonLabel: { fontSize: 17, fontWeight: '600' },
  smallButton: {
    minWidth: 64,
    height: 40,
    borderRadius: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallButtonLabel: { fontSize: 15, fontWeight: '600' },
  note: { fontSize: 14, lineHeight: 21, marginTop: 12 },
  noteTight: { marginTop: 4 },
  links: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    columnGap: 20,
    marginTop: 8,
  },
  linkButton: { minHeight: 44, justifyContent: 'center' },
  linkLabel: { fontSize: 14, textDecorationLine: 'underline' },
  tableRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  tableLine: { borderTopWidth: 1 },
  tableKey: { flex: 44 },
  tableHead: { flex: 28, fontSize: 14, lineHeight: 19.6, fontWeight: '600', paddingBottom: 12 },
  tableValue: { flex: 28 },
  tableCell: { fontSize: 15, lineHeight: 22.5, paddingVertical: 12 },
})
