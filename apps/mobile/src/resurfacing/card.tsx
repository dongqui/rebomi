import type { ResurfacingCard } from '@rebomi/api-contract'
import { useState } from 'react'
import { Image, Pressable, StyleSheet, Text, View } from 'react-native'
import { formatSavedAgo, summaryViewOf } from '../library/labels'
import { useTheme } from '../theme'
import { ChevronIcon } from '../ui/icons'
import { useStrings } from '../use-strings'

type Props = {
  card: ResurfacingCard
  /** 저장일 표기의 기준 시각. */
  now: Date
  /** 이번에 원문을 열었는가. */
  justOpened?: boolean
  /** 카드가 낮다 — 요약을 한 줄 덜 보인다. */
  compact?: boolean
  onOpen?(): void
  onDetail?(): void
}

/**
 * 재노출 카드 한 장 (디자인 RbCard).
 *
 * 제목 → 출처 → 요약 → 메모 → 자세히 보기 → 원문 보기. 이미지가 없으면 글자를 한 단계
 * 키워 카드를 채운다. `onOpen`·`onDetail` 이 없으면 뒤에 깔린 카드다 — 누를 것이 없다.
 */
export function ResurfacingCardView({
  card,
  now,
  justOpened = false,
  compact = false,
  onOpen,
  onDetail,
}: Props) {
  const theme = useTheme()
  const strings = useStrings()
  const t = strings.resurfacing
  const { content } = card
  const [imageFailed, setImageFailed] = useState(false)

  const hasThumb = content.imageUrl !== null && !imageFailed
  const hasNote = content.note !== null && content.note !== ''
  const dead = content.linkState === 'dead'
  const view = summaryViewOf(content)
  const title = content.title ?? content.url
  const textStyle = hasThumb ? styles.text16 : styles.text17
  // 이미지와 메모가 차지한 만큼 요약 줄 수를 줄인다.
  const clamp = (hasThumb && hasNote ? 3 : hasThumb ? 4 : hasNote ? 6 : 8) - (compact ? 1 : 0)
  const label = dead
    ? t.labelDead
    : content.extractionLevel === 'partial'
      ? t.labelPartial
      : t.aiSummary
  const openedLabel = justOpened ? t.justOpened : card.openedAt !== null ? t.opened : null
  const facts = [content.domain, formatSavedAgo(content.savedAt, now, strings)]
  if (openedLabel !== null) facts.push(openedLabel)

  return (
    <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.surface }]}>
      {hasThumb && (
        <Image
          source={{ uri: content.imageUrl! }}
          onError={() => setImageFailed(true)}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
          style={[styles.thumb, { backgroundColor: theme.fillWeak }]}
        />
      )}

      <View style={[styles.body, hasThumb ? styles.bodyWithThumb : styles.bodyPlain]}>
        <Text
          accessibilityRole="header"
          numberOfLines={hasThumb ? 2 : 3}
          style={[hasThumb ? styles.title20 : styles.title22, { color: theme.textStrong }]}
        >
          {title}
        </Text>
        <Text numberOfLines={1} style={[styles.facts, { color: theme.textMuted }]}>
          {facts.join(' · ')}
        </Text>

        {(view.kind === 'summary' || view.kind === 'description') && (
          <View style={styles.block}>
            <Text style={[styles.label, { color: theme.textMuted }]}>
              {view.kind === 'summary' ? label : strings.summary.pageDescription}
            </Text>
            <Text numberOfLines={clamp} style={[textStyle, { color: theme.text }]}>
              {view.text}
            </Text>
          </View>
        )}
        {view.kind === 'pending' && (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel={t.sumPending}
            style={styles.gap8}
          >
            <Text style={[styles.label, { color: theme.textMuted }]}>{t.aiSummary}</Text>
            <View style={[styles.bone, { backgroundColor: theme.fillWeak }]} />
            <View style={[styles.bone, { backgroundColor: theme.fillWeak }]} />
            <View style={[styles.bone, styles.boneShort, { backgroundColor: theme.fillWeak }]} />
            <Text style={[styles.text14, { color: theme.textSub }]}>{t.sumPending}</Text>
          </View>
        )}
        {(view.kind === 'failed' || view.kind === 'no_content') && (
          <Text style={[textStyle, styles.block, { color: theme.text }]}>
            {view.kind === 'failed' ? t.sumFailed : t.noBody}
          </Text>
        )}
        {(view.kind === 'plan_required' || view.kind === 'limit_waiting') && (
          <Text style={[textStyle, styles.block, { color: theme.textSub }]}>
            {strings.summary[view.kind]}
          </Text>
        )}

        {hasNote && (
          <View style={[styles.note, { backgroundColor: theme.bg }]}>
            <Text style={[styles.label, { color: theme.textMuted }]}>{t.myNote}</Text>
            <Text numberOfLines={2} style={[styles.text15, { color: theme.textStrong }]}>
              {content.note}
            </Text>
          </View>
        )}

        <View style={styles.bottom}>
          {onDetail && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t.details}
              hitSlop={10}
              onPress={onDetail}
              style={({ pressed }) => [styles.details, { opacity: pressed ? 0.6 : 1 }]}
            >
              <Text style={[styles.detailsLabel, { color: theme.textSub }]}>{t.details}</Text>
              <ChevronIcon color={theme.textSub} size={16} />
            </Pressable>
          )}
          {dead ? (
            <Text style={[styles.dead, { backgroundColor: theme.bg, color: theme.text }]}>
              {t.deadNote}
            </Text>
          ) : (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={strings.home.openLabel(title)}
              disabled={!onOpen}
              onPress={onOpen}
              style={({ pressed }) => [
                styles.open,
                { backgroundColor: theme.brand, opacity: pressed ? 0.85 : 1 },
              ]}
            >
              <Text style={[styles.openLabel, { color: theme.onBrand }]}>{t.open}</Text>
            </Pressable>
          )}
        </View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  thumb: { width: '100%', flexBasis: 150, flexShrink: 1, minHeight: 76 },
  body: { flexGrow: 1, flexShrink: 0, paddingHorizontal: 20, paddingBottom: 20, gap: 8 },
  bodyWithThumb: { paddingTop: 16 },
  bodyPlain: { paddingTop: 24 },
  title20: { fontSize: 20, lineHeight: 28, fontWeight: '700' },
  title22: { fontSize: 22, lineHeight: 30.8, fontWeight: '700' },
  facts: { fontSize: 13, lineHeight: 19.5 },
  block: { marginTop: 4, gap: 2 },
  gap8: { marginTop: 4, gap: 8 },
  label: { fontSize: 12, lineHeight: 18, fontWeight: '600' },
  text14: { fontSize: 14, lineHeight: 21 },
  text15: { fontSize: 15, lineHeight: 22.5 },
  text16: { fontSize: 16, lineHeight: 24.8 },
  text17: { fontSize: 17, lineHeight: 26.35 },
  bone: { height: 14, borderRadius: 6 },
  boneShort: { width: '62%' },
  note: { marginTop: 4, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12 },
  bottom: { marginTop: 'auto', paddingTop: 8, gap: 12 },
  details: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 2 },
  detailsLabel: { fontSize: 15, fontWeight: '500' },
  dead: {
    fontSize: 14,
    lineHeight: 21,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 14,
    overflow: 'hidden',
  },
  open: { height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  openLabel: { fontSize: 17, fontWeight: '600' },
})
