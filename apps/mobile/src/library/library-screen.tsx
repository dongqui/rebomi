import type { Content } from '@rebomi/api-contract'
import { useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { Strings } from '../strings'
import { useTheme, type Theme } from '../theme'
import { Button } from '../ui/button'
import { IconButton } from '../ui/icon-button'
import { MoreIcon } from '../ui/icons'
import { Sheet } from '../ui/sheet'
import { Snackbar } from '../ui/snackbar'
import { useStrings } from '../use-strings'
import type { ContentListState } from './content-list'
import { factsOf, summaryViewOf, type FailReason } from './labels'
import type { LibraryNotice, LibraryStore, LibraryView } from './library-store'
import { useLibrary } from './use-library'

type Props = {
  store: LibraryStore
  /** 원문을 연다. */
  openUrl(url: string): void
  now?: () => Date
}

/** 알림이 스스로 사라질 때까지의 시간. 되돌리기를 누를 틈이다. */
const NOTICE_MS = 6000

const reasonText = (reason: FailReason, strings: Strings) =>
  reason === 'unreachable' ? strings.unreachable : strings.home.listFailed

function noticeText(notice: LibraryNotice, strings: Strings): string {
  switch (notice.kind) {
    case 'trashed':
      return strings.search.trashed
    case 'deleteFailed':
      return strings.search.deleteFailed
    case 'undoFailed':
      return strings.search.undoFailed
    case 'restored':
      return strings.library.restored
    case 'restoreFailed':
      return strings.library.restoreFailed
    case 'purgeFailed':
      return strings.library.foreverFailed
    case 'emptyFailed':
      return strings.library.emptyFailed
  }
}

/**
 * 보관함과 휴지통 (library.md LIB-3·LIB-4·LIB-9, 디자인 RebomiLibrary의 앱 화면).
 *
 * 휴지통은 따로 된 화면이 아니라 이 화면의 보기다("전체 / 휴지통" 칩). 앱은 하나씩만
 * 처리한다 — 줄의 더보기가 시트를 열고, 거기서 원문을 열거나 삭제·복구·완전히 지운다.
 * 정렬·폴더·메모 편집·여러 개 고르기·정리 보기는 웹에만 있다.
 */
export function LibraryScreen({ store, openUrl, now: clock = () => new Date() }: Props) {
  const theme = useTheme()
  const strings = useStrings()
  const t = strings.library
  // 탭을 처음 열 때도 상태 표시줄 아래에서 시작하도록 여백을 직접 준다.
  const insets = useSafeAreaInsets()
  const library = useLibrary(store)
  const { view, notice } = library
  const list = library[view]
  const trash = view === 'trash'
  // 저장일 표기의 기준 시각. 목록이 바뀔 때마다 다시 잡는다.
  const now = clock()
  /** 더보기 시트가 열린 콘텐츠. */
  const [menuFor, setMenuFor] = useState<Content | null>(null)
  const scroller = useRef<FlatList<Content>>(null)

  // 알림은 잠깐 보이고 사라진다.
  useEffect(() => {
    if (notice === null) return
    const timer = setTimeout(store.dismissNotice, NOTICE_MS)
    return () => clearTimeout(timer)
  }, [store, notice])

  const show = (next: LibraryView) => {
    if (next === view) return
    setMenuFor(null)
    store.show(next)
    scroller.current?.scrollToOffset({ offset: 0, animated: false })
  }

  // 확인 창은 시트 위에 뜬다. 확인하면 시트를 닫고, 취소하면 시트로 돌아간다.
  const askDelete = (content: Content) => {
    Alert.alert(t.deleteTitle, t.deleteDesc, [
      { text: strings.search.cancel, style: 'cancel' },
      {
        text: t.del,
        style: 'destructive',
        onPress: () => {
          setMenuFor(null)
          void store.trash(content)
        },
      },
    ])
  }

  /** 되돌릴 수 없는 일의 확인. 스토어가 묻는 중일 때만 `confirm()` 이 서버에 보낸다. */
  const confirmForever = (title: string, description: string, confirmLabel: string) => {
    Alert.alert(
      title,
      description,
      [
        { text: strings.search.cancel, style: 'cancel', onPress: store.cancel },
        {
          text: confirmLabel,
          style: 'destructive',
          onPress: () => {
            setMenuFor(null)
            void store.confirm()
          },
        },
      ],
      { cancelable: true, onDismiss: store.cancel },
    )
  }

  const askPurge = (content: Content) => {
    store.askPurge(content)
    confirmForever(t.foreverTitle, t.foreverDesc, t.forever)
  }

  const askEmptyTrash = () => {
    store.askEmptyTrash()
    const asked = store.getState().confirming
    if (asked?.kind !== 'empty') return
    confirmForever(t.emptyTitle, t.emptyDesc(asked.count), t.emptyTrash)
  }

  const ready = list.load.kind === 'ready'
  const canEmpty = trash && ready && list.items.length > 0

  return (
    <View style={[styles.screen, { backgroundColor: theme.bg, paddingTop: insets.top }]}>
      <FlatList<Content>
        ref={scroller}
        data={list.items}
        keyExtractor={(content) => content.id}
        renderItem={({ item, index }) => (
          <Row
            content={item}
            first={index === 0}
            now={now}
            theme={theme}
            strings={strings}
            onMore={() => setMenuFor(item)}
          />
        )}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={list.refreshing}
            onRefresh={() => void store.refresh()}
            tintColor={theme.textSub}
            colors={[theme.textStrong]}
            progressBackgroundColor={theme.surfaceFloating}
          />
        }
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          // 실패한 뒤에는 사용자가 누를 때만 다시 받는다 — 끝에 닿아 있는 동안 계속 묻지 않는다.
          if (list.moreError === null) void store.loadMore()
        }}
        ListHeaderComponent={
          <View style={styles.head}>
            <Text accessibilityRole="header" style={[styles.h1, { color: theme.textStrong }]}>
              {t.title}
            </Text>

            <View accessibilityLabel={t.views} style={styles.chips}>
              <Chip label={t.all} selected={!trash} onPress={() => show('all')} theme={theme} />
              <Chip label={t.trash} selected={trash} onPress={() => show('trash')} theme={theme} />
            </View>

            {trash && (
              <View style={styles.trashBar}>
                <Text style={[styles.body, { color: theme.textSub }]}>{t.trashNote}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t.emptyTrash}
                  accessibilityState={{ disabled: !canEmpty }}
                  disabled={!canEmpty}
                  onPress={askEmptyTrash}
                  style={({ pressed }) => [
                    styles.smallButton,
                    { backgroundColor: pressed ? theme.fillPressed : theme.fillWeak },
                    !canEmpty && styles.disabled,
                  ]}
                >
                  <Text style={[styles.smallButtonLabel, { color: theme.dangerText }]}>
                    {t.emptyTrash}
                  </Text>
                </Pressable>
              </View>
            )}

            {list.refreshError !== null && (
              <Text accessibilityRole="alert" style={[styles.notice, { color: theme.dangerText }]}>
                {list.refreshError === 'unreachable'
                  ? strings.unreachable
                  : strings.home.refreshFailed}
              </Text>
            )}
          </View>
        }
        ListEmptyComponent={
          <Empty list={list} trash={trash} onRetry={store.retry} theme={theme} strings={strings} />
        }
        ListFooterComponent={
          <Footer
            list={list}
            onMore={() => void store.loadMore()}
            theme={theme}
            strings={strings}
          />
        }
      />

      <Sheet
        open={menuFor !== null}
        onClose={() => setMenuFor(null)}
        closeLabel={strings.resurfacing.close}
      >
        {menuFor !== null && (
          <View style={styles.menu}>
            <Text
              accessibilityRole="header"
              numberOfLines={2}
              style={[styles.menuTitle, { color: theme.textStrong }]}
            >
              {menuFor.title ?? menuFor.url}
            </Text>
            <Text numberOfLines={1} style={[styles.meta, { color: theme.textMuted }]}>
              {factsOf(menuFor, now, strings).join(' · ')}
            </Text>
            <View style={styles.menuActions}>
              {trash ? (
                <>
                  <Button
                    label={t.restore}
                    variant="brand"
                    onPress={() => {
                      const content = menuFor
                      setMenuFor(null)
                      void store.restore(content)
                    }}
                  />
                  <Button label={t.forever} variant="weak" onPress={() => askPurge(menuFor)} />
                </>
              ) : (
                <>
                  {/* 원문이 사라진 콘텐츠는 열 수 없다. */}
                  {menuFor.linkState !== 'dead' && (
                    <Button
                      label={t.open}
                      variant="brand"
                      onPress={() => {
                        const { url } = menuFor
                        setMenuFor(null)
                        openUrl(url)
                      }}
                    />
                  )}
                  <Button label={t.del} variant="weak" onPress={() => askDelete(menuFor)} />
                </>
              )}
            </View>
          </View>
        )}
      </Sheet>

      {notice !== null && (
        <Snackbar
          text={noticeText(notice, strings)}
          // 되돌리지 못했을 때도 다시 눌러 볼 수 있다.
          action={
            notice.kind === 'trashed' || notice.kind === 'undoFailed'
              ? { label: strings.search.undo, run: () => void store.undo() }
              : undefined
          }
        />
      )}
    </View>
  )
}

/** 전체·휴지통을 고르는 칩 (디자인의 TDS Chip). */
function Chip({
  label,
  selected,
  onPress,
  theme,
}: {
  label: string
  selected: boolean
  onPress(): void
  theme: Theme
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: selected ? theme.brand : pressed ? theme.fillPressed : theme.fillWeak },
      ]}
    >
      <Text style={[styles.chipLabel, { color: selected ? theme.onBrand : theme.textSub }]}>
        {label}
      </Text>
    </Pressable>
  )
}

/**
 * 콘텐츠 한 줄 (디자인의 `rbl-item`): 제목(없으면 주소), 출처 · 저장일 · 추출 수준, 요약(있을
 * 때만), 원문이 사라졌다는 안내, 메모(있을 때만 — 고치는 것은 웹에서 한다), 더보기.
 */
function Row({
  content,
  first,
  now,
  theme,
  strings,
  onMore,
}: {
  content: Content
  first: boolean
  now: Date
  theme: Theme
  strings: Strings
  onMore(): void
}) {
  const t = strings.library
  const title = content.title ?? content.url
  const summary = summaryViewOf(content)
  const dead = content.linkState === 'dead'

  return (
    <View
      style={[
        styles.row,
        { borderTopColor: theme.border },
        !first && { borderTopWidth: StyleSheet.hairlineWidth },
      ]}
    >
      <View style={styles.rowMain}>
        <Text style={[styles.title, { color: theme.textStrong }]}>{title}</Text>
        <Text style={[styles.meta, { color: theme.textMuted }]}>
          {factsOf(content, now, strings).join(' · ')}
        </Text>
        {(summary.kind === 'summary' || summary.kind === 'description') && (
          <View style={styles.gap8}>
            <Text style={[styles.memoLabel, { color: theme.textMuted }]}>
              {summary.kind === 'summary'
                ? strings.summary.aiSummary
                : strings.summary.pageDescription}
            </Text>
            <Text numberOfLines={2} style={[styles.body, { color: theme.textSub }]}>
              {summary.text}
            </Text>
          </View>
        )}
        {/* 요약이 없으면 그 까닭을 같은 자리에 적는다. 원문이 사라진 줄은 아래의 안내가 대신한다. */}
        {summary.kind !== 'summary' && summary.kind !== 'description' && !dead && (
          <Text style={[styles.body, styles.gap8, { color: theme.textMuted }]}>
            {strings.summary[summary.kind]}
          </Text>
        )}
        {dead && (
          <Text style={[styles.dead, styles.gap8, { color: theme.textSub }]}>{t.deadNote}</Text>
        )}
        {content.note !== null && content.note !== '' && (
          <View style={[styles.memo, { backgroundColor: theme.fillWeak }]}>
            <Text style={[styles.memoLabel, { color: theme.textMuted }]}>{t.memo}</Text>
            <Text style={[styles.memoText, { color: theme.text }]}>{content.note}</Text>
          </View>
        )}
      </View>
      <IconButton label={t.moreLabel(title)} onPress={onMore}>
        {(color) => <MoreIcon color={color} size={22} />}
      </IconButton>
    </View>
  )
}

/** 목록이 비어 있을 때: 불러오는 중, 받지 못함, 아무것도 없음을 서로 다르게 보인다. */
function Empty({
  list,
  trash,
  onRetry,
  theme,
  strings,
}: {
  list: ContentListState
  trash: boolean
  onRetry(): void
  theme: Theme
  strings: Strings
}) {
  if (list.load.kind === 'loading') {
    return (
      <View accessibilityRole="progressbar" accessibilityLabel={strings.home.loading}>
        {[0.8, 0.62, 0.72].map((width, index) => (
          <View
            key={width}
            style={[
              styles.skeletonRow,
              { borderTopColor: theme.border },
              index > 0 && { borderTopWidth: StyleSheet.hairlineWidth },
            ]}
          >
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
  if (list.load.kind === 'failed') {
    return (
      <View style={styles.failed}>
        <Text accessibilityRole="alert" style={[styles.body, { color: theme.textSub }]}>
          {reasonText(list.load.reason, strings)}
        </Text>
        <SmallButton label={strings.home.retry} onPress={onRetry} theme={theme} />
      </View>
    )
  }

  const [title, description] = trash ? strings.library.emptyTrashed : strings.library.emptyAll
  return (
    <View style={[styles.empty, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <Text accessibilityRole="header" style={[styles.emptyTitle, { color: theme.textStrong }]}>
        {title}
      </Text>
      <Text style={[styles.body, styles.center, { color: theme.textSub }]}>{description}</Text>
    </View>
  )
}

/** 목록의 끝: 다음 쪽을 받는 중이거나, 받지 못해 다시 누를 수 있다. */
function Footer({
  list,
  onMore,
  theme,
  strings,
}: {
  list: ContentListState
  onMore(): void
  theme: Theme
  strings: Strings
}) {
  if (list.loadingMore) return <ActivityIndicator color={theme.textSub} style={styles.spinner} />
  if (list.moreError === null) return null
  return (
    <View style={styles.moreFailed}>
      <Text accessibilityRole="alert" style={[styles.dead, { color: theme.dangerText }]}>
        {reasonText(list.moreError, strings)}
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
  // 아래 여백은 알림이 마지막 줄을 가리지 않을 만큼이다.
  content: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 96, flexGrow: 1 },
  head: { paddingBottom: 12 },
  h1: { fontSize: 22, lineHeight: 29.7, fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  chip: {
    height: 36,
    paddingHorizontal: 16,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipLabel: { fontSize: 14, fontWeight: '600' },
  trashBar: { marginTop: 16, gap: 12, alignItems: 'flex-start' },
  notice: { fontSize: 14, lineHeight: 21, marginTop: 12 },
  body: { fontSize: 15, lineHeight: 22.5 },
  center: { textAlign: 'center' },
  gap8: { marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, paddingVertical: 20 },
  rowMain: { flex: 1, minWidth: 0 },
  title: { fontSize: 17, lineHeight: 23.8, fontWeight: '600' },
  meta: { fontSize: 13, lineHeight: 19.5, marginTop: 3 },
  dead: { fontSize: 14, lineHeight: 21 },
  memo: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginTop: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  memoLabel: { fontSize: 12, fontWeight: '600' },
  memoText: { flex: 1, fontSize: 14, lineHeight: 21 },
  skeletonRow: { minHeight: 64, paddingVertical: 20, gap: 10 },
  bone: { height: 16, borderRadius: 6 },
  boneSmall: { height: 12, borderRadius: 6 },
  failed: { paddingVertical: 20, gap: 16, alignItems: 'flex-start' },
  empty: {
    marginTop: 12,
    paddingVertical: 36,
    paddingHorizontal: 24,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: { fontSize: 20, lineHeight: 27, fontWeight: '700', textAlign: 'center' },
  spinner: { paddingVertical: 20 },
  moreFailed: { paddingTop: 14, gap: 10, alignItems: 'flex-start' },
  smallButton: {
    height: 38,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallButtonLabel: { fontSize: 15, fontWeight: '600' },
  disabled: { opacity: 0.4 },
  menu: { paddingHorizontal: 24, paddingTop: 12, paddingBottom: 8 },
  menuTitle: { fontSize: 18, lineHeight: 25.2, fontWeight: '700' },
  menuActions: { marginTop: 20, gap: 8 },
})
