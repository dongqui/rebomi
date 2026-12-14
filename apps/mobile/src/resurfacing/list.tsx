import type { ResurfacingCard } from '@rebomi/api-contract'
import { useState } from 'react'
import { Image, Pressable, StyleSheet, Text, View } from 'react-native'
import { useTheme } from '../theme'
import { IconButton } from '../ui/icon-button'
import { MoreIcon } from '../ui/icons'
import { useStrings } from '../use-strings'
import { listRowOf } from './section-view'

type Props = {
  /** 아직 처리하지 않은 카드 — 넘긴 것도 모두. */
  cards: ResurfacingCard[]
  /** 이번에 원문을 연 콘텐츠. */
  opened: ReadonlySet<string>
  now: Date
  onOpen(card: ResurfacingCard): void
  onLater(card: ResurfacingCard): void
  /** 삭제할지 묻는다. 확인은 부르는 쪽이 받는다. */
  onAskDelete(card: ResurfacingCard): void
  /** 더 보기 메뉴(자세히 보기·재노출 중단)를 연다. */
  onMore(card: ResurfacingCard): void
}

/**
 * 목록으로 보기 (RES-10, 디자인 RebomiMobile의 목록 시안 — 공용 kit의 text 레이아웃).
 *
 * 이번 회차에서 아직 처리하지 않은 카드를 회차의 순서대로 모두 줄로 보인다. 줄의 동작은 카드와
 * 같은 상태·같은 알림(되돌리기 포함)을 쓴다. 목록에는 넘기기가 없다.
 */
export function ResurfacingList({
  cards,
  opened,
  now,
  onOpen,
  onLater,
  onAskDelete,
  onMore,
}: Props) {
  return (
    <View style={styles.list}>
      {cards.map((card) => (
        <ListRow
          key={card.content.id}
          card={card}
          justOpened={opened.has(card.content.id)}
          now={now}
          onOpen={() => onOpen(card)}
          onLater={() => onLater(card)}
          onAskDelete={() => onAskDelete(card)}
          onMore={() => onMore(card)}
        />
      ))}
    </View>
  )
}

/**
 * 목록의 한 줄: 출처·저장일·본문 상태 → 제목(오른쪽에 대표 이미지) → 요약 → 동작(RbActions
 * `two`, L). 원문이 사라진 줄에는 디자인대로 "원문 보기"와 "나중에"가 없다.
 */
function ListRow({
  card,
  justOpened,
  now,
  onOpen,
  onLater,
  onAskDelete,
  onMore,
}: {
  card: ResurfacingCard
  justOpened: boolean
  now: Date
  onOpen(): void
  onLater(): void
  onAskDelete(): void
  onMore(): void
}) {
  const theme = useTheme()
  const strings = useStrings()
  const t = strings.resurfacing
  const [imageFailed, setImageFailed] = useState(false)
  const row = listRowOf(card, justOpened, now, strings)
  const { imageUrl } = card.content

  return (
    <View style={[styles.row, { borderTopColor: theme.border }]}>
      <Text style={[styles.facts, { color: theme.textMuted }]}>{row.facts.join(' · ')}</Text>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.textStrong }]}>
          {row.title}
        </Text>
        {imageUrl !== null && !imageFailed && (
          <Image
            source={{ uri: imageUrl }}
            onError={() => setImageFailed(true)}
            resizeMode="cover"
            accessibilityIgnoresInvertColors
            style={[styles.thumb, { backgroundColor: theme.fillWeak }]}
          />
        )}
      </View>
      {row.labels.map((label) => (
        <Text key={label} style={[styles.label, { color: theme.textMuted }]}>
          {label}
        </Text>
      ))}
      <Text
        style={[styles.summary, { color: row.summary.muted ? theme.textMuted : theme.textSub }]}
      >
        {row.summary.text}
      </Text>

      <View style={styles.actions}>
        {!row.dead && (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={strings.home.openLabel(row.title)}
            onPress={onOpen}
            style={({ pressed }) => [
              styles.button,
              styles.open,
              { backgroundColor: theme.brand, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Text numberOfLines={1} style={[styles.buttonLabel, { color: theme.onBrand }]}>
              {strings.search.open}
            </Text>
          </Pressable>
        )}
        {!row.dead && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t.laterLong}
            onPress={onLater}
            style={({ pressed }) => [
              styles.button,
              { backgroundColor: pressed ? theme.fillPressed : theme.fillWeak },
            ]}
          >
            <Text numberOfLines={1} style={[styles.buttonLabel, { color: theme.textStrong }]}>
              {t.later}
            </Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={strings.search.deleteLabel(row.title)}
          onPress={onAskDelete}
          style={({ pressed }) => [
            styles.button,
            { backgroundColor: pressed ? theme.fillPressed : theme.fillWeak },
          ]}
        >
          <Text numberOfLines={1} style={[styles.buttonLabel, { color: theme.dangerText }]}>
            {t.del}
          </Text>
        </Pressable>
        <View style={styles.more}>
          <IconButton label={strings.library.moreLabel(row.title)} onPress={onMore}>
            {(color) => <MoreIcon color={color} size={22} />}
          </IconButton>
        </View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: 24 },
  row: { paddingVertical: 18, gap: 6, borderTopWidth: StyleSheet.hairlineWidth },
  facts: { fontSize: 13, lineHeight: 19.5 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  title: { flex: 1, fontSize: 17, lineHeight: 24.65, fontWeight: '600' },
  thumb: { width: 64, height: 64, borderRadius: 12 },
  label: { fontSize: 12, lineHeight: 18, fontWeight: '600' },
  summary: { fontSize: 15, lineHeight: 22.5 },
  actions: {
    paddingTop: 8,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  // 디자인의 TDS Button L — 카드의 "원문 보기"와 같은 크기다.
  button: {
    height: 48,
    paddingHorizontal: 16,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  open: { flexGrow: 1 },
  buttonLabel: { fontSize: 17, fontWeight: '600' },
  more: { marginLeft: 'auto' },
})
