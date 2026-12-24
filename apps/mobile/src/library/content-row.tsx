import type { Content } from '@rebomi/api-contract'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useTheme } from '../theme'
import { useStrings } from '../use-strings'
import { factsOf, summaryViewOf } from './labels'

type Props = {
  content: Content
  /** 저장일 표기의 기준 시각. */
  now: Date
  /** 원문을 연다. */
  onOpen(content: Content): void
}

/**
 * 최근 저장의 한 줄 (디자인 RebomiMobile의 "최근 저장" 줄): 제목(없으면 주소), 요약 자리,
 * 출처 · 저장일 · 추출 수준. 줄 전체가 원문을 여는 버튼이다. 요약 앞에는 "AI 요약", 페이지가
 * 밝힌 설명 앞에는 "페이지 설명" 이름표를 단다.
 */
export function ContentRow({ content, now, onOpen }: Props) {
  const theme = useTheme()
  const strings = useStrings()
  const title = content.title ?? content.url
  const summary = summaryViewOf(content)

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={strings.home.openLabel(title)}
      onPress={() => onOpen(content)}
      style={({ pressed }) => [
        styles.row,
        { borderTopColor: theme.border },
        pressed && { backgroundColor: theme.fillWeak },
      ]}
    >
      <Text numberOfLines={1} style={[styles.title, { color: theme.textStrong }]}>
        {title}
      </Text>

      {(summary.kind === 'summary' || summary.kind === 'description') && (
        <Text numberOfLines={1} style={[styles.summary, { color: theme.textSub }]}>
          <Text style={[styles.label, { color: theme.textMuted }]}>
            {summary.kind === 'summary'
              ? strings.summary.aiSummary
              : strings.summary.pageDescription}
            {' · '}
          </Text>
          {summary.text}
        </Text>
      )}
      {summary.kind === 'pending' && (
        <View style={styles.pending}>
          <View style={[styles.dot, { backgroundColor: theme.brand }]} />
          <Text style={[styles.summary, { color: theme.textMuted }]}>
            {strings.summary.pending}
          </Text>
        </View>
      )}
      {summary.kind !== 'summary' &&
        summary.kind !== 'description' &&
        summary.kind !== 'pending' && (
          <Text numberOfLines={1} style={[styles.summary, { color: theme.textMuted }]}>
            {strings.summary[summary.kind]}
          </Text>
        )}

      <Text numberOfLines={1} style={[styles.facts, { color: theme.textMuted }]}>
        {factsOf(content, now, strings).join(' · ')}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  row: {
    minHeight: 64,
    paddingVertical: 12,
    paddingHorizontal: 24,
    gap: 2,
    borderTopWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
  },
  title: { fontSize: 15, lineHeight: 22.5, fontWeight: '600' },
  summary: { fontSize: 14, lineHeight: 21 },
  label: { fontWeight: '600' },
  pending: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  facts: { fontSize: 13, lineHeight: 19.5 },
})
