import type { Content } from '@rebomi/api-contract'
import { useSyncExternalStore } from 'react'
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import type { KnownPlanStore } from '../billing/known-plan'
import { MailAskCard } from '../resurfacing/mail-ask-card'
import type { MailAskStore } from '../resurfacing/mail-ask-store'
import type { ResurfacingStore } from '../resurfacing/resurfacing-store'
import { ResurfacingSection, ResurfacingSnackbar } from '../resurfacing/section'
import { useResurfacing, useResurfacingView } from '../resurfacing/use-resurfacing'
import type { ViewStore } from '../resurfacing/view-store'
import type { Strings } from '../strings'
import { useTheme, type Theme } from '../theme'
import { IconButton } from '../ui/icon-button'
import { ChevronIcon, SettingsIcon } from '../ui/icons'
import { useStrings } from '../use-strings'
import { ContentRow } from './content-row'
import { homeViewOf } from './home-view'
import type { FailReason } from './labels'
import type { RecentStore } from './recent-store'
import { useRecent } from './use-recent'

type Props = {
  store: RecentStore
  resurfacing: ResurfacingStore
  /** 회차를 처음 볼 때 한 번 권하는 메일 수신. */
  mailAsk: MailAskStore
  /** "오늘의 재발견"의 고른 보기 (RES-10). */
  resurfacingView: ViewStore
  /** 읽기 전용 안내를 정하는 요금제. 언제 받는지는 부르는 쪽(홈 탭)이 정한다. */
  plan: KnownPlanStore
  /** 원문을 연다. */
  openUrl(url: string): void
  /** 머리의 버튼이 마이페이지를 연다. */
  onOpenAccount(): void
  /** 읽기 전용 안내의 "구독하기"가 요금제 화면을 연다. */
  onOpenPlan(): void
  /** "전체 보기"와 "보관함 보기"가 보관함 탭으로 간다. */
  onOpenLibrary(): void
  now?: () => Date
}

/** 요금제를 아직 모르는 동안 "오늘의 재발견"이 보이는 상태 — 받는 중의 뼈대다. */
const PENDING = { kind: 'loading' } as const

const reasonText = (reason: FailReason, strings: Strings) =>
  reason === 'unreachable' ? strings.unreachable : strings.home.listFailed

/**
 * 홈: 오늘의 재발견과 최근 저장 (resurfacing.md RES-4·RES-5, library.md LIB-1, capture.md CAP-7).
 *
 * 디자인(RebomiMobile)의 홈은 "오늘의 재발견" 아래에 최근 저장이 온다. 오늘의 카드를 넘겨
 * 보는 동안에는 최근 저장을 보이지 않고, 저장한 것이 하나도 없으면 저장하는 법을 알리는 카드
 * 하나만 보인다 (`homeViewOf`). 목록은 끝에 닿으면 다음 쪽을 이어 받고, 당기면 재노출 피드와
 * 목록을 함께 새로 받는다. 회차를 처음 보는 기기에서는 "오늘의 재발견" 위에 메일로도 받을지 한 번
 * 권한다 (resurfacing.md §5 이메일).
 *
 * 읽기 전용 계정(체험이나 구독이 끝남, billing.md BILL-7)에게는 "오늘의 재발견"을 통째로 감추고
 * 그 자리에 이유와 "구독하기"(요금제 화면)를 둔다 — 디자인대로 메일 권유의 자리 다음, 재발견의
 * 자리 앞이다. 최근 저장과 검색 탭은 그대로다. 요금제를 아직 모르는 동안에는 재발견의 뼈대만
 * 두고 메일도 권하지 않는다 (`homeViewOf`).
 */
export function HomeScreen({
  store,
  resurfacing,
  mailAsk,
  resurfacingView,
  plan,
  openUrl,
  onOpenAccount,
  onOpenPlan,
  onOpenLibrary,
  now: clock = () => new Date(),
}: Props) {
  const theme = useTheme()
  const strings = useStrings()
  const recent = useRecent(store)
  const feed = useResurfacing(resurfacing)
  const knownPlan = useSyncExternalStore(plan.subscribe, plan.getState)
  // 저장일 표기의 기준 시각. 목록이 바뀔 때마다 다시 잡는다.
  const now = clock()

  const feedView = useResurfacingView(resurfacingView)

  const view = homeViewOf(feed, recent, knownPlan, feedView)

  return (
    <SafeAreaView edges={['top']} style={[styles.screen, { backgroundColor: theme.bg }]}>
      <FlatList<Content>
        data={view.showRecent ? recent.items : []}
        keyExtractor={(content) => content.id}
        renderItem={({ item }) => (
          <ContentRow content={item} now={now} onOpen={(content) => openUrl(content.url)} />
        )}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={recent.refreshing}
            onRefresh={() => {
              void plan.refresh()
              void resurfacing.refresh()
              void store.refresh()
            }}
            tintColor={theme.textSub}
            colors={[theme.textStrong]}
            progressBackgroundColor={theme.surfaceFloating}
          />
        }
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          // 실패한 뒤에는 사용자가 누를 때만 다시 받는다 — 끝에 닿아 있는 동안 계속 묻지 않는다.
          if (view.showRecent && recent.moreError === null) void store.loadMore()
        }}
        ListHeaderComponent={
          <View>
            <View style={styles.top}>
              <Text
                accessibilityRole="header"
                style={[styles.wordmark, { color: theme.textStrong }]}
              >
                Rebomi
              </Text>
              <IconButton label={strings.account.title} onPress={onOpenAccount}>
                {(color) => <SettingsIcon color={color} size={22} />}
              </IconButton>
            </View>

            {/* 재발견을 보이는 계정에게만 권한다 — 읽기 전용 계정에는 재노출이 없어 카드도 없다. */}
            {!view.readOnly && (
              <MailAskCard
                store={mailAsk}
                hasRound={
                  view.resurfacing === 'shown' && feed.load.kind === 'ready' && feed.round !== null
                }
              />
            )}

            {view.readOnly && <ReadOnlyNotice onSubscribe={onOpenPlan} theme={theme} />}

            {view.resurfacing !== 'hidden' && (
              <ResurfacingSection
                store={resurfacing}
                // 요금제를 알기 전에는 받은 카드가 있어도 뼈대만 보인다.
                state={view.resurfacing === 'pending' ? { ...feed, load: PENDING } : feed}
                view={feedView}
                onChangeView={resurfacingView.set}
                first={view.first}
                openUrl={openUrl}
                onOpenLibrary={onOpenLibrary}
                now={now}
              />
            )}

            {view.showRecent && (
              <View style={styles.sectionHead}>
                <Text
                  accessibilityRole="header"
                  style={[styles.heading, { color: theme.textStrong }]}
                >
                  {strings.home.recent}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={strings.home.seeAll}
                  hitSlop={10}
                  onPress={onOpenLibrary}
                  style={({ pressed }) => [styles.seeAll, { opacity: pressed ? 0.6 : 1 }]}
                >
                  <Text style={[styles.seeAllLabel, { color: theme.textSub }]}>
                    {strings.home.seeAll}
                  </Text>
                  <ChevronIcon color={theme.textSub} size={16} />
                </Pressable>
              </View>
            )}

            {recent.refreshError !== null && (
              <Text accessibilityRole="alert" style={[styles.notice, { color: theme.dangerText }]}>
                {recent.refreshError === 'unreachable'
                  ? strings.unreachable
                  : strings.home.refreshFailed}
              </Text>
            )}
          </View>
        }
        ListEmptyComponent={
          view.showRecent ? (
            <Empty load={recent.load} onRetry={store.retry} theme={theme} />
          ) : undefined
        }
        ListFooterComponent={
          view.showRecent ? (
            <Footer
              loading={recent.loadingMore}
              error={recent.moreError}
              onMore={() => void store.loadMore()}
              theme={theme}
            />
          ) : undefined
        }
      />
      <ResurfacingSnackbar store={resurfacing} state={feed} />
    </SafeAreaView>
  )
}

/**
 * 읽기 전용 계정의 안내 (디자인 RebomiMobile의 `isReadOnly`, billing.md BILL-7): 체험이나 구독이
 * 끝났다는 것과 요금제 화면으로 가는 "구독하기". 모양은 디자인의 메일 권유 카드와 같다.
 */
function ReadOnlyNotice({ onSubscribe, theme }: { onSubscribe(): void; theme: Theme }) {
  const t = useStrings().readOnly

  return (
    <View style={[styles.readOnly, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <Text accessibilityRole="header" style={[styles.readOnlyTitle, { color: theme.textStrong }]}>
        {t.title}
      </Text>
      <Text style={[styles.readOnlyDesc, { color: theme.textSub }]}>{t.desc}</Text>
      <View style={styles.readOnlyButtons}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.subscribe}
          onPress={onSubscribe}
          style={({ pressed }) => [
            styles.smallButton,
            { backgroundColor: theme.brand },
            pressed && { opacity: 0.86 },
          ]}
        >
          <Text style={[styles.smallButtonLabel, { color: theme.onBrand }]}>{t.subscribe}</Text>
        </Pressable>
      </View>
    </View>
  )
}

/**
 * 목록이 비어 있을 때: 불러오는 중과 받지 못함을 서로 다르게 보인다. 저장한 것이 없을 때는
 * 최근 저장 자체가 없다 — "오늘의 재발견" 자리의 카드가 알린다.
 */
function Empty({
  load,
  onRetry,
  theme,
}: {
  load: ReturnType<RecentStore['getState']>['load']
  onRetry(): void
  theme: Theme
}) {
  const strings = useStrings()

  if (load.kind === 'loading') {
    return (
      <View accessibilityRole="progressbar" accessibilityLabel={strings.home.loading}>
        {[0.8, 0.62, 0.72].map((width) => (
          <View key={width} style={[styles.skeletonRow, { borderTopColor: theme.border }]}>
            <View
              style={[styles.bone, { width: `${width * 100}%`, backgroundColor: theme.fillWeak }]}
            />
            <View style={[styles.boneSmall, { width: '42%', backgroundColor: theme.fillWeak }]} />
          </View>
        ))}
      </View>
    )
  }

  // 받지 못한 것을 빈 목록처럼 보이게 하지 않는다.
  if (load.kind === 'failed') {
    return (
      <View style={[styles.failed, { borderTopColor: theme.border }]}>
        <Text accessibilityRole="alert" style={[styles.body, { color: theme.textSub }]}>
          {reasonText(load.reason, strings)}
        </Text>
        <SmallButton label={strings.home.retry} onPress={onRetry} theme={theme} />
      </View>
    )
  }

  return null
}

/** 목록의 끝: 다음 쪽을 받는 중이거나, 받지 못해 다시 누를 수 있다. */
function Footer({
  loading,
  error,
  onMore,
  theme,
}: {
  loading: boolean
  error: FailReason | null
  onMore(): void
  theme: Theme
}) {
  const strings = useStrings()

  if (loading) return <ActivityIndicator color={theme.textSub} style={styles.footer} />
  if (error === null) return null
  return (
    <View style={styles.moreFailed}>
      <Text accessibilityRole="alert" style={[styles.notice, { color: theme.dangerText }]}>
        {reasonText(error, strings)}
      </Text>
      <SmallButton label={strings.home.more} onPress={onMore} theme={theme} />
    </View>
  )
}

/** 옅게 채운 작은 버튼 (디자인의 TDS Button M, weak). */
function SmallButton({ label, onPress, theme }: { label: string; onPress(): void; theme: Theme }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.smallButton,
        { backgroundColor: pressed ? theme.fillPressed : theme.fillWeak },
      ]}
    >
      <Text style={[styles.smallButtonLabel, { color: theme.textStrong }]}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 24, flexGrow: 1 },
  top: {
    height: 48,
    paddingLeft: 24,
    paddingRight: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  wordmark: { fontSize: 20, fontWeight: '700', letterSpacing: -0.2 },
  sectionHead: {
    minHeight: 44,
    paddingHorizontal: 24,
    marginTop: 28,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  heading: { fontSize: 17, fontWeight: '600' },
  readOnly: {
    marginHorizontal: 16,
    marginTop: 6,
    marginBottom: 10,
    padding: 18,
    borderRadius: 20,
    borderWidth: 1,
  },
  readOnlyTitle: { fontSize: 17, fontWeight: '600', lineHeight: 25.5 },
  readOnlyDesc: { fontSize: 15, lineHeight: 22.5, marginTop: 4 },
  readOnlyButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  seeAll: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  seeAllLabel: { fontSize: 15, fontWeight: '500' },
  notice: { fontSize: 14, lineHeight: 21, paddingHorizontal: 24, paddingBottom: 10 },
  body: { fontSize: 15, lineHeight: 22.5 },
  skeletonRow: {
    minHeight: 64,
    paddingVertical: 14,
    marginHorizontal: 24,
    gap: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  bone: { height: 16, borderRadius: 6 },
  boneSmall: { height: 12, borderRadius: 6 },
  failed: {
    marginHorizontal: 24,
    paddingVertical: 20,
    gap: 16,
    alignItems: 'flex-start',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  footer: { paddingVertical: 20 },
  moreButton: { paddingHorizontal: 24 },
  moreFailed: { paddingTop: 14, alignItems: 'flex-start' },
  smallButton: {
    height: 38,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallButtonLabel: { fontSize: 15, fontWeight: '600' },
})
