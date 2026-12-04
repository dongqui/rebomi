import type { Content } from '@rebomi/api-contract'
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { MailAskCard } from '../resurfacing/mail-ask-card'
import type { MailAskStore } from '../resurfacing/mail-ask-store'
import type { ResurfacingStore } from '../resurfacing/resurfacing-store'
import { ResurfacingSection, ResurfacingSnackbar } from '../resurfacing/section'
import { useResurfacing } from '../resurfacing/use-resurfacing'
import type { Strings } from '../strings'
import { useTheme, type Theme } from '../theme'
import { IconButton } from '../ui/icon-button'
import { SettingsIcon } from '../ui/icons'
import { useStrings } from '../use-strings'
import { ContentRow } from './content-row'
import type { FailReason } from './labels'
import type { RecentStore } from './recent-store'
import { useRecent } from './use-recent'

type Props = {
  store: RecentStore
  resurfacing: ResurfacingStore
  /** 회차를 처음 볼 때 한 번 권하는 메일 수신. */
  mailAsk: MailAskStore
  /** 원문을 연다. */
  openUrl(url: string): void
  /** 머리의 버튼이 마이페이지를 연다. */
  onOpenAccount(): void
  now?: () => Date
}

const reasonText = (reason: FailReason, strings: Strings) =>
  reason === 'unreachable' ? strings.unreachable : strings.home.listFailed

/**
 * 홈: 오늘의 재발견과 최근 저장 (resurfacing.md RES-4·RES-5, library.md LIB-1, capture.md CAP-7).
 *
 * 디자인(RebomiMobile)의 홈은 "오늘의 재발견" 아래에 최근 저장이 온다. 목록은 끝에 닿으면
 * 다음 쪽을 이어 받고, 당기면 재노출 피드와 목록을 함께 새로 받는다. 회차를 처음 보는 기기에서는
 * "오늘의 재발견" 위에 메일로도 받을지 한 번 권한다 (resurfacing.md §5 이메일) — 디자인에 없다.
 */
export function HomeScreen({
  store,
  resurfacing,
  mailAsk,
  openUrl,
  onOpenAccount,
  now: clock = () => new Date(),
}: Props) {
  const theme = useTheme()
  const strings = useStrings()
  const recent = useRecent(store)
  const feed = useResurfacing(resurfacing)
  // 저장일 표기의 기준 시각. 목록이 바뀔 때마다 다시 잡는다.
  const now = clock()

  const ready = recent.load.kind === 'ready'

  return (
    <SafeAreaView edges={['top']} style={[styles.screen, { backgroundColor: theme.bg }]}>
      <FlatList<Content>
        data={recent.items}
        keyExtractor={(content) => content.id}
        renderItem={({ item }) => (
          <ContentRow content={item} now={now} onOpen={(content) => openUrl(content.url)} />
        )}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={recent.refreshing}
            onRefresh={() => {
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
          if (recent.moreError === null) void store.loadMore()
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

            <MailAskCard
              store={mailAsk}
              hasRound={feed.load.kind === 'ready' && feed.round !== null}
            />

            <ResurfacingSection store={resurfacing} state={feed} openUrl={openUrl} now={now} />

            {/* 저장한 것이 하나도 없으면 목록 제목 대신 안내만 보인다. */}
            {!(ready && recent.items.length === 0) && (
              <View style={styles.sectionHead}>
                <Text
                  accessibilityRole="header"
                  style={[styles.heading, { color: theme.textStrong }]}
                >
                  {strings.home.recent}
                </Text>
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
        ListEmptyComponent={<Empty load={recent.load} onRetry={store.retry} theme={theme} />}
        ListFooterComponent={
          <Footer
            loading={recent.loadingMore}
            error={recent.moreError}
            onMore={() => void store.loadMore()}
            theme={theme}
          />
        }
      />
      <ResurfacingSnackbar store={resurfacing} state={feed} />
    </SafeAreaView>
  )
}

/** 목록이 비어 있을 때: 불러오는 중, 받지 못함, 저장한 것이 없음을 서로 다르게 보인다. */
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

  return (
    <View style={[styles.card, { backgroundColor: theme.surface }]}>
      <Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.textStrong }]}>
        {strings.home.firstTitle}
      </Text>
      <Text style={[styles.body, { color: theme.textSub }]}>
        {/* 공유 메뉴로 저장하는 것은 아직 Android에만 있다 (#68, iOS는 #69). */}
        {Platform.OS === 'android' ? strings.home.firstDescShare : strings.home.firstDesc}
      </Text>
    </View>
  )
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
  sectionHead: { minHeight: 44, paddingHorizontal: 24, marginTop: 28, justifyContent: 'center' },
  heading: { fontSize: 17, fontWeight: '600' },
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
  card: { marginHorizontal: 16, marginTop: 8, padding: 24, borderRadius: 24, gap: 4 },
  cardTitle: { fontSize: 17, fontWeight: '600', lineHeight: 25.5 },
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
