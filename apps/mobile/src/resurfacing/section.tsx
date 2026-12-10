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
import type { ResurfacingState, ResurfacingStore, Tally } from './resurfacing-store'

/** 알림이 스스로 사라지기까지. */
const NOTICE_MS = 6000

type Props = {
  store: ResurfacingStore
  state: ResurfacingState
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
 */
export function ResurfacingSection({
  store,
  state,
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
  const [menuFor, setMenuFor] = useState<ResurfacingCard | null>(null)

  const { load, round, cards, index } = state
  const showing = load.kind === 'ready' && round !== null && index < cards.length
  // 작은 화면에서도 버튼까지 한눈에 들어오게 카드 높이를 화면에 맞춘다.
  const height = Math.max(440, Math.min(580, window.height - 320))
  // 자세히 보기는 카드가 처리돼 사라지면 함께 닫힌다.
  const detail = cards.find((card) => card.content.id === detailId) ?? null

  const open = (card: ResurfacingCard) => {
    store.open(card)
    openUrl(card.content.url)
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
        {showing && (
          <Text
            accessibilityLabel={t.position(index + 1, cards.length)}
            style={[styles.position, { color: theme.textMuted }]}
          >
            {index + 1} / {cards.length}
          </Text>
        )}
      </View>

      {load.kind === 'loading' && (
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
      {load.kind === 'failed' && (
        <View style={[styles.box, styles.padded, { backgroundColor: theme.surface }]}>
          <Text accessibilityRole="alert" style={[styles.body, { color: theme.textSub }]}>
            {load.reason === 'unreachable' ? strings.unreachable : t.loadFailed}
          </Text>
          <WeakButton label={strings.home.retry} onPress={store.retry} />
        </View>
      )}

      {/* 저장한 것이 하나도 없으면 카드는 하나다 — 기다리라는 말 대신 저장하는 법을 알린다. */}
      {load.kind === 'ready' && round === null && (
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

      {load.kind === 'ready' && round !== null && !showing && (
        <Done
          tally={state.tally}
          skipped={cards.length}
          onRestart={store.restart}
          onOpenLibrary={onOpenLibrary}
        />
      )}

      {showing && (
        <Deck
          cards={cards}
          index={index}
          opened={state.opened}
          now={now}
          height={height}
          onOpen={open}
          onDetail={(card) => {
            store.view(card)
            setDetailId(card.content.id)
          }}
          onSkip={store.skip}
          onBack={store.back}
          onLater={(card) => void store.later(card)}
          onAskDelete={askDelete}
          onMore={setMenuFor}
        />
      )}

      <DetailSheet
        content={detail?.content ?? null}
        onOpen={() => {
          if (detail) open(detail)
        }}
        onClose={() => setDetailId(null)}
      />

      <Sheet open={menuFor !== null} onClose={() => setMenuFor(null)} closeLabel={t.close}>
        {/* 무엇의 메뉴인지 콘텐츠 제목을 함께 보인다 (디자인의 BottomSheet title·subtitle). */}
        <View style={styles.menuHead}>
          <Text accessibilityRole="header" style={[styles.menuTitle, { color: theme.textStrong }]}>
            {t.more}
          </Text>
          {menuFor !== null && (
            <Text numberOfLines={1} style={[styles.menuSubtitle, { color: theme.textSub }]}>
              {menuFor.content.title ?? menuFor.content.url}
            </Text>
          )}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.stop}
          accessibilityHint={t.stopDesc}
          onPress={() => {
            const card = menuFor
            setMenuFor(null)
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

/** 카드에서 한 일의 결과. 화면 맨 아래에 뜨고 잠시 뒤 사라진다. */
export function ResurfacingSnackbar({
  store,
  state,
}: {
  store: ResurfacingStore
  state: ResurfacingState
}) {
  const strings = useStrings()
  const t = strings.resurfacing
  const { notice } = state

  useEffect(() => {
    if (notice === null) return
    const timer = setTimeout(store.dismissNotice, NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice, store])

  if (notice === null) return null
  const text = {
    later: t.msgLater,
    stopped: t.msgStop,
    trashed: strings.search.trashed,
    restored: t.restored,
    actionFailed: t.actionFailed,
    deleteFailed: strings.search.deleteFailed,
    undoFailed: strings.search.undoFailed,
  }[notice.kind]
  const undoable = notice.kind === 'trashed' || notice.kind === 'undoFailed'

  return (
    <Snackbar
      text={text}
      action={undoable ? { label: strings.search.undo, run: () => void store.undo() } : undefined}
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
    justifyContent: 'space-between',
  },
  heading: { fontSize: 22, lineHeight: 30.8, fontWeight: '700' },
  position: { fontSize: 14, fontVariant: ['tabular-nums'] },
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
