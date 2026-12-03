import type { ResurfacingCard } from '@rebomi/api-contract'
import { useMemo, useRef } from 'react'
import { Animated, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native'
import { useTheme } from '../theme'
import { IconButton } from '../ui/icon-button'
import { BackIcon, MoreIcon } from '../ui/icons'
import { useStrings } from '../use-strings'
import { ResurfacingCardView } from './card'

/** 이만큼 밀고 놓으면 그 방향의 일을 한다. 웹과 같은 값이다. */
const SWIPE_PX = 96

type Props = {
  /** 아직 처리하지 않은 카드. */
  cards: ResurfacingCard[]
  /** 맨 위 카드의 자리. `cards.length` 보다 작아야 한다. */
  index: number
  /** 이번에 원문을 연 콘텐츠. */
  opened: ReadonlySet<string>
  now: Date
  height: number
  onOpen(card: ResurfacingCard): void
  onDetail(card: ResurfacingCard): void
  onSkip(): void
  onBack(): void
  onLater(card: ResurfacingCard): void
  /** 삭제할지 묻는다. 확인은 부르는 쪽이 받는다. */
  onAskDelete(card: ResurfacingCard): void
  onMore(card: ResurfacingCard): void
}

/**
 * 카드 넘기기 (디자인 RebomiMobile의 홈, "카드 넘기기").
 *
 * 맨 위 카드를 옆으로 밀거나 아래 버튼으로 처리한다. 오른쪽은 나중에 다시 보기, 왼쪽은
 * 삭제(확인을 받는다)다 — 웹의 덱과 같다. 넘기기는 버튼으로만 한다.
 */
export function Deck({
  cards,
  index,
  opened,
  now,
  height,
  onOpen,
  onDetail,
  onSkip,
  onBack,
  onLater,
  onAskDelete,
  onMore,
}: Props) {
  const theme = useTheme()
  const t = useStrings().resurfacing
  const top = cards[index]
  const next = cards[index + 1]
  const third = cards[index + 2]
  if (top === undefined) return null

  return (
    <View>
      <View style={[styles.stack, { height }]}>
        {third !== undefined && (
          <View
            style={[styles.ghost, { borderColor: theme.border, backgroundColor: theme.surface }]}
          />
        )}
        {next !== undefined && (
          <View
            key={next.content.id}
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={styles.behind}
          >
            <ResurfacingCardView
              card={next}
              now={now}
              justOpened={opened.has(next.content.id)}
              compact={height < 470}
            />
          </View>
        )}
        <TopCard
          key={top.content.id}
          card={top}
          now={now}
          justOpened={opened.has(top.content.id)}
          compact={height < 470}
          onOpen={() => onOpen(top)}
          onDetail={() => onDetail(top)}
          onLater={() => onLater(top)}
          onAskDelete={() => onAskDelete(top)}
        />
      </View>

      <View style={styles.actions}>
        <IconButton label={t.backLong} disabled={index === 0} onPress={onBack}>
          {(color) => <BackIcon color={color} size={22} />}
        </IconButton>
        <View style={styles.buttons}>
          <ActionButton label={t.skip} onPress={onSkip} />
          <ActionButton label={t.later} longLabel={t.laterLong} onPress={() => onLater(top)} />
          <ActionButton label={t.del} longLabel={t.deleteLong} onPress={() => onAskDelete(top)} />
        </View>
        <IconButton label={t.more} onPress={() => onMore(top)}>
          {(color) => <MoreIcon color={color} size={22} />}
        </IconButton>
      </View>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{t.hint}</Text>
    </View>
  )
}

/** 맨 위 카드. 카드가 바뀌면 새로 만들어져 제자리에서 시작한다. */
function TopCard({
  card,
  now,
  justOpened,
  compact,
  onOpen,
  onDetail,
  onLater,
  onAskDelete,
}: {
  card: ResurfacingCard
  now: Date
  justOpened: boolean
  compact: boolean
  onOpen(): void
  onDetail(): void
  onLater(): void
  onAskDelete(): void
}) {
  const theme = useTheme()
  const t = useStrings().resurfacing
  const x = useRef(new Animated.Value(0)).current
  // 손을 떼는 순간의 처리 함수는 그때의 것을 쓴다.
  const handlers = useRef({ onLater, onAskDelete })
  handlers.current = { onLater, onAskDelete }

  const pan = useMemo(
    () =>
      PanResponder.create({
        // 세로로 움직이면 목록이 스크롤하고, 옆으로 움직일 때만 카드가 받는다.
        onMoveShouldSetPanResponder: (_event, gesture) =>
          Math.abs(gesture.dx) > 8 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.5,
        onPanResponderTerminationRequest: () => false,
        onPanResponderMove: (_event, gesture) => x.setValue(gesture.dx),
        onPanResponderRelease: (_event, gesture) => {
          if (gesture.dx > SWIPE_PX) {
            // 나중에 다시 보기: 카드가 날아간 뒤에 처리한다.
            Animated.timing(x, { toValue: 480, duration: 160, useNativeDriver: true }).start(() =>
              handlers.current.onLater(),
            )
            return
          }
          // 삭제는 확인을 받아야 하니 카드는 제자리로 돌아온다.
          if (gesture.dx < -SWIPE_PX) handlers.current.onAskDelete()
          Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 4 }).start()
        },
        onPanResponderTerminate: () => {
          Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 4 }).start()
        },
      }),
    [x],
  )

  const rotate = x.interpolate({ inputRange: [-320, 320], outputRange: ['-8deg', '8deg'] })
  const laterOpacity = x.interpolate({
    inputRange: [24, SWIPE_PX],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  })
  const deleteOpacity = x.interpolate({
    inputRange: [-SWIPE_PX, -24],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  })

  return (
    <Animated.View
      {...pan.panHandlers}
      accessibilityLabel={t.cardLabel}
      accessibilityActions={[
        { name: 'later', label: t.laterLong },
        { name: 'delete', label: t.deleteLong },
      ]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'later') onLater()
        if (event.nativeEvent.actionName === 'delete') onAskDelete()
      }}
      style={[StyleSheet.absoluteFill, { transform: [{ translateX: x }, { rotate }] }]}
    >
      <ResurfacingCardView
        card={card}
        now={now}
        justOpened={justOpened}
        compact={compact}
        onOpen={onOpen}
        onDetail={onDetail}
      />
      <Animated.View
        pointerEvents="none"
        style={[styles.stamp, styles.stampLeft, { borderColor: theme.link, opacity: laterOpacity }]}
      >
        <Text style={[styles.stampLabel, { color: theme.link }]}>{t.later}</Text>
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        style={[
          styles.stamp,
          styles.stampRight,
          { borderColor: theme.dangerText, opacity: deleteOpacity },
        ]}
      >
        <Text style={[styles.stampLabel, { color: theme.dangerText }]}>{t.del}</Text>
      </Animated.View>
    </Animated.View>
  )
}

/** 카드 아래의 옅은 버튼 (디자인의 TDS Button M, weak). */
function ActionButton({
  label,
  longLabel,
  onPress,
}: {
  label: string
  longLabel?: string
  onPress(): void
}) {
  const theme = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={longLabel ?? label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: pressed ? theme.fillPressed : theme.fillWeak },
      ]}
    >
      <Text numberOfLines={1} style={[styles.buttonLabel, { color: theme.textStrong }]}>
        {label}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  stack: { marginHorizontal: 16 },
  ghost: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    opacity: 0.5,
    transform: [{ translateY: 20 }, { scale: 0.9 }],
  },
  behind: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    opacity: 0.85,
    transform: [{ translateY: 10 }, { scale: 0.95 }],
  },
  stamp: {
    position: 'absolute',
    top: 20,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 2,
  },
  stampLeft: { left: 20, transform: [{ rotate: '-8deg' }] },
  stampRight: { right: 20, transform: [{ rotate: '8deg' }] },
  stampLabel: { fontSize: 15, fontWeight: '700' },
  actions: {
    marginTop: 24,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  buttons: { flex: 1, flexDirection: 'row', gap: 8 },
  button: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  buttonLabel: { fontSize: 15, fontWeight: '600' },
  hint: {
    fontSize: 13,
    lineHeight: 19.5,
    textAlign: 'center',
    paddingHorizontal: 24,
    marginTop: 12,
  },
})
