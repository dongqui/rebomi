import type { ResurfacingCard } from '@rebomi/api-contract'
import { useEffect, useState } from 'react'
import {
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native'
import { useTheme } from '../theme'
import { Sheet } from '../ui/sheet'
import { Snackbar } from '../ui/snackbar'
import { useStrings } from '../use-strings'
import { Deck } from './deck'
import { DetailSheet } from './detail-sheet'
import { ResurfacingList } from './list'
import {
  isUndoable,
  noticeText,
  type ResurfacingState,
  type ResurfacingStore,
  type Tally,
} from './resurfacing-store'
import { sectionViewOf, toggleLabelOf } from './section-view'
import type { ResurfacingView } from './view-store'

/** 알림이 스스로 사라지기까지. "되돌리기"는 이 동안만 누를 수 있다. */
const NOTICE_MS = 6000

type Props = {
  store: ResurfacingStore
  state: ResurfacingState
  /** 하나씩 보기인가 목록인가 (RES-10). 기기에 남겨 둔 값을 아직 읽지 못했으면 null이다. */
  view: ResurfacingView | null
  onChangeView(view: ResurfacingView): void
  /** 저장한 콘텐츠가 하나도 없다 — 회차가 없다는 안내 대신 저장하는 법을 알린다. */
  first?: boolean
  /** 원문을 연다. */
  openUrl(url: string): void
  /** 마친 화면의 "보관함 보기"가 보관함 탭으로 간다. */
  onOpenLibrary(): void
  now: Date
}

/**
 * 홈의 "오늘의 재발견" (resurfacing.md RES-4·RES-5, 디자인 RebomiMobile의 홈).
 *
 * 받는 중 · 받지 못함 · 회차 없음(저장한 것이 없음) · 카드 · 마침을 서로 다르게 보인다.
 * 카드에서 한 일은 스토어가 서버에 알리고, 결과 알림은 화면 아래 `ResurfacingSnackbar` 가 보인다.
 *
 * 카드가 있으면 머리의 버튼으로 하나씩 넘기는 보기와 목록 보기를 오간다 (RES-10, Issue #210,
 * `section-view.ts`). 목록의 줄은 카드와 같은 스토어를 쓴다 — 목록에서 한 처리는 하나씩 보기로
 * 돌아가도 그대로이고, 알림과 되돌리기도 같다. 줄의 더 보기 메뉴에는 "자세히 보기"가 먼저 온다.
 */
export function ResurfacingSection({
  store,
  state,
  view,
  onChangeView,
  first = false,
  openUrl,
  onOpenLibrary,
  now,
}: Props) {
  const theme = useTheme()
  const strings = useStrings()
  const t = strings.resurfacing
  const window = useWindowDimensions()
  const [detailId, setDetailId] = useState<string | null>(null)
  // 목록의 줄에서 연 메뉴에는 "자세히 보기"가 있다 — 카드에는 카드 안에 있다.
  const [menu, setMenu] = useState<{ card: ResurfacingCard; details: boolean } | null>(null)

  const { load, cards, index } = state
  const shown = sectionViewOf(state, view)
  const { toggleTo } = shown
  // 작은 화면에서도 버튼까지 한눈에 들어오게 카드 높이를 화면에 맞춘다.
  const height = Math.max(440, Math.min(580, window.height - 320))
  // 자세히 보기는 카드가 처리돼 사라지면 함께 닫힌다.
  const detail = cards.find((card) => card.content.id === detailId) ?? null

  const open = (card: ResurfacingCard) => {
    store.open(card)
    openUrl(card.content.url)
  }
  const openDetail = (card: ResurfacingCard) => {
    store.view(card)
    setDetailId(card.content.id)
  }
  const askDelete = (card: ResurfacingCard) => {
    Alert.alert(strings.search.deleteTitle, strings.search.deleteDesc, [
      { text: strings.search.cancel, style: 'cancel' },
      {
        text: strings.search.deleteLong,
        style: 'destructive',
        onPress: () => void store.trash(card),
      },
    ])
  }

  return (
    <View style={styles.section}>
      <View style={styles.head}>
        <Text accessibilityRole="header" style={[styles.heading, { color: theme.textStrong }]}>
          {t.today}
        </Text>
        {shown.position && (
          <Text
            accessibilityLabel={t.position(index + 1, cards.length)}
            style={[styles.position, { color: theme.textMuted }]}
          >
            {index + 1} / {cards.length}
          </Text>
        )}
        {/* 이름이 누르면 바뀔 보기라서 눌린 상태를 따로 두지 않는다 (디자인의 TextButton M). */}
        {toggleTo !== null && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={toggleLabelOf(toggleTo, strings)}
            hitSlop={10}
            onPress={() => onChangeView(toggleTo)}
            style={({ pressed }) => [styles.toggle, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Text style={[styles.toggleLabel, { color: theme.textSub }]}>
              {toggleLabelOf(toggleTo, strings)}
            </Text>
          </Pressable>
        )}
      </View>
      {shown.sub && <Text style={[styles.sub, { color: theme.textSub }]}>{t.sub}</Text>}

      {shown.body === 'loading' && (
        <View
          accessibilityRole="progressbar"
          accessibilityLabel={strings.home.loading}
          style={[styles.box, styles.skeleton, { height, backgroundColor: theme.surface }]}
        >
          <View style={[styles.bone, styles.boneTitle, { backgroundColor: theme.fillWeak }]} />
          <View style={[styles.bone, styles.boneShort, { backgroundColor: theme.fillWeak }]} />
          <View style={[styles.bone, { backgroundColor: theme.fillWeak }]} />
          <View style={[styles.bone, { backgroundColor: theme.fillWeak }]} />
        </View>
      )}

      {/* 받지 못한 것을 "다시 만나볼 콘텐츠가 없어요"로 보이게 하지 않는다. */}
      {shown.body === 'failed' && load.kind === 'failed' && (
        <View style={[styles.box, styles.padded, { backgroundColor: theme.surface }]}>
          <Text accessibilityRole="alert" style={[styles.body, { color: theme.textSub }]}>
            {load.reason === 'unreachable' ? strings.unreachable : t.loadFailed}
          </Text>
          <WeakButton label={strings.home.retry} onPress={store.retry} />
        </View>
      )}

      {/* 저장한 것이 하나도 없으면 카드는 하나다 — 기다리라는 말 대신 저장하는 법을 알린다. */}
      {shown.body === 'none' && (
        <View style={[styles.box, styles.padded, { backgroundColor: theme.surface }]}>
          <Text accessibilityRole="header" style={[styles.title, { color: theme.textStrong }]}>
            {first ? strings.home.firstTitle : t.noneTitle}
          </Text>
          <Text style={[styles.body, { color: theme.textSub }]}>
            {/* 공유 메뉴로 저장하는 것은 아직 Android에만 있다 (#68, iOS는 #69). */}
            {!first
              ? t.noneDesc
              : Platform.OS === 'android'
                ? strings.home.firstDescShare
                : strings.home.firstDesc}
          </Text>
        </View>
      )}

      {shown.body === 'done' && (
        <Done
          tally={state.tally}
          skipped={cards.length}
          onRestart={store.restart}
          onOpenLibrary={onOpenLibrary}
        />
      )}

      {shown.body === 'list' && (
        <ResurfacingList
          cards={cards}
          opened={state.opened}
          now={now}
          onOpen={open}
          onLater={(card) => void store.later(card)}
          onAskDelete={askDelete}
          onMore={(card) => setMenu({ card, details: true })}
        />
      )}

      {shown.body === 'deck' && (
        <Deck
          cards={cards}
          index={index}
          opened={state.opened}
          now={now}
          height={height}
          onOpen={open}
          onDetail={openDetail}
          onSkip={store.skip}
          onBack={store.back}
          onLater={(card) => void store.later(card)}
          onAskDelete={askDelete}
          onMore={(card) => setMenu({ card, details: false })}
        />
      )}

      <DetailSheet
        content={detail?.content ?? null}
        onOpen={() => {
          if (detail) open(detail)
        }}
        onClose={() => setDetailId(null)}
      />

      <Sheet open={menu !== null} onClose={() => setMenu(null)} closeLabel={t.close}>
        {/* 무엇의 메뉴인지 콘텐츠 제목을 함께 보인다 (디자인의 BottomSheet title·subtitle). */}
        <View style={styles.menuHead}>
          <Text accessibilityRole="header" style={[styles.menuTitle, { color: theme.textStrong }]}>
            {t.more}
          </Text>
          {menu !== null && (
            <Text numberOfLines={1} style={[styles.menuSubtitle, { color: theme.textSub }]}>
              {menu.card.content.title ?? menu.card.content.url}
            </Text>
          )}
        </View>
        {menu?.details === true && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t.details}
            onPress={() => {
              const { card } = menu
              setMenu(null)
              openDetail(card)
            }}
            style={({ pressed }) => [
              styles.menuRow,
              pressed && { backgroundColor: theme.fillWeak },
            ]}
          >
            <Text style={[styles.menuLabel, { color: theme.textStrong }]}>{t.details}</Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.stop}
          accessibilityHint={t.stopDesc}
          onPress={() => {
            const card = menu?.card
            setMenu(null)
            if (card) void store.stop(card)
          }}
          style={({ pressed }) => [styles.menuRow, pressed && { backgroundColor: theme.fillWeak }]}
        >
          <Text style={[styles.menuLabel, { color: theme.textStrong }]}>{t.stop}</Text>
          <Text style={[styles.menuDesc, { color: theme.textSub }]}>{t.stopDesc}</Text>
        </Pressable>
      </Sheet>
    </View>
  )
}

/** 끝까지 본 화면. 이번에 한 일을 조용히 돌려준다. */
function Done({
  tally,
  skipped,
  onRestart,
  onOpenLibrary,
}: {
  tally: Tally
  skipped: number
  onRestart(): void
  onOpenLibrary(): void
}) {
  const theme = useTheme()
  const t = useStrings().resurfacing
  const rows: [string, number][] = [
    [t.rowOpened, tally.opened],
    [t.rowLater, tally.later],
    [t.rowStopped, tally.stopped],
    [t.rowDeleted, tally.deleted],
  ]
  const shown = rows.filter(([, count]) => count > 0)

  return (
    <View style={[styles.box, styles.padded, { backgroundColor: theme.surface }]}>
      <Text accessibilityRole="header" style={[styles.title, { color: theme.textStrong }]}>
        {t.doneTitle}
      </Text>
      <Text style={[styles.body, { color: theme.textSub }]}>
        {skipped > 0 ? t.doneSkipped : t.nextTime}
      </Text>
      {shown.length > 0 && (
        <View style={styles.rows}>
          {shown.map(([label, count]) => (
            <View key={label} style={[styles.row, { borderTopColor: theme.border }]}>
              <Text style={[styles.body, styles.flex, { color: theme.text }]}>{label}</Text>
              <Text style={[styles.count, { color: theme.textStrong }]}>{t.count(count)}</Text>
            </View>
          ))}
        </View>
      )}
      <View style={styles.doneButtons}>
        {skipped > 0 && <WeakButton label={t.reviewSkipped} onPress={onRestart} />}
        <WeakButton label={t.openLibrary} onPress={onOpenLibrary} />
      </View>
    </View>
  )
}

function WeakButton({ label, onPress }: { label: string; onPress(): void }) {
  const theme = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.weak,
        { backgroundColor: pressed ? theme.fillPressed : theme.fillWeak },
      ]}
    >
      <Text style={[styles.weakLabel, { color: theme.textStrong }]}>{label}</Text>
    </Pressable>
  )
}

/**
 * 카드에서 한 일의 결과. 화면 맨 아래에 뜨고 잠시 뒤 사라진다. "나중에"·"재노출 중단"·삭제의
 * 알림에는 "되돌리기"가 있다 (Issue #208). 되돌리지 못했다는 알림에는 다시 붙지 않는다.
 */
export function ResurfacingSnackbar({
  store,
  state,
}: {
  store: ResurfacingStore
  state: ResurfacingState
}) {
  const strings = useStrings()
  const { notice } = state

  useEffect(() => {
    if (notice === null) return
    const timer = setTimeout(store.dismissNotice, NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice, store])

  if (notice === null) return null
  const text = noticeText(notice, strings)

  return (
    <Snackbar
      text={text}
      action={
        isUndoable(notice)
          ? { label: strings.search.undo, run: () => void store.undo() }
          : undefined
      }
    />
  )
}

const styles = StyleSheet.create({
  section: { paddingTop: 8 },
  head: {
    minHeight: 48,
    paddingHorizontal: 24,
    paddingBottom: 8,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 10,
  },
  heading: { fontSize: 22, lineHeight: 30.8, fontWeight: '700' },
  position: { fontSize: 14, fontVariant: ['tabular-nums'] },
  toggle: { marginLeft: 'auto' },
  toggleLabel: { fontSize: 15, fontWeight: '500' },
  sub: { fontSize: 15, lineHeight: 22.5, paddingHorizontal: 24, marginTop: -6, paddingBottom: 14 },
  box: { marginHorizontal: 16, borderRadius: 24 },
  padded: { padding: 24, gap: 8, alignItems: 'flex-start' },
  skeleton: { padding: 24, gap: 12 },
  bone: { height: 14, borderRadius: 6 },
  boneTitle: { height: 22, width: '78%' },
  boneShort: { width: '46%', marginBottom: 8 },
  title: { fontSize: 17, fontWeight: '600', lineHeight: 25.5 },
  body: { fontSize: 15, lineHeight: 22.5 },
  flex: { flex: 1 },
  rows: { alignSelf: 'stretch', marginTop: 8 },
  row: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  count: { fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  doneButtons: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 8 },
  weak: {
    height: 38,
    marginTop: 8,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weakLabel: { fontSize: 15, fontWeight: '600' },
  menuHead: { paddingHorizontal: 24, paddingTop: 8, paddingBottom: 8, gap: 2 },
  menuTitle: { fontSize: 20, lineHeight: 28, fontWeight: '700' },
  menuSubtitle: { fontSize: 14, lineHeight: 21 },
  menuRow: { paddingVertical: 14, paddingHorizontal: 24, gap: 2 },
  menuLabel: { fontSize: 17, fontWeight: '600' },
  menuDesc: { fontSize: 14, lineHeight: 21 },
})
