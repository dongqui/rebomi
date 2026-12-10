import type { Content } from '@rebomi/api-contract'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { withoutScheme } from '../library/labels'
import { useTheme } from '../theme'
import { IconButton } from '../ui/icon-button'
import { CloseIcon } from '../ui/icons'
import { Sheet } from '../ui/sheet'
import { useStrings } from '../use-strings'

type Props = {
  /** 보여 줄 콘텐츠. null이면 닫혀 있다. */
  content: Content | null
  onOpen(): void
  onClose(): void
}

/**
 * 자세히 보기 (디자인의 "자세히" 시트). 제목 → 요약 → 자세히 → 원문으로 이어지는 세 번째
 * 단계다: 핵심 내용, 메모, 저장한 날·출처·본문 상태.
 */
export function DetailSheet({ content, onOpen, onClose }: Props) {
  const theme = useTheme()
  const strings = useStrings()
  const t = strings.resurfacing

  return (
    <Sheet open={content !== null} onClose={onClose} closeLabel={t.close}>
      {content !== null && (
        <Body content={content} onOpen={onOpen} onClose={onClose} theme={theme} strings={strings} />
      )}
    </Sheet>
  )
}

function Body({
  content,
  onOpen,
  onClose,
  theme,
  strings,
}: {
  content: Content
  onOpen(): void
  onClose(): void
  theme: ReturnType<typeof useTheme>
  strings: ReturnType<typeof useStrings>
}) {
  const t = strings.resurfacing
  const dead = content.linkState === 'dead'
  const title = content.title ?? content.url
  const rows: [string, string][] = [
    [t.dSavedOn, strings.saved.date(new Date(content.savedAt))],
    [t.dSource, withoutScheme(content.url)],
    [t.dBody, dead ? t.dGone : t.extLong[content.extractionLevel]],
  ]

  return (
    <>
      <View style={styles.head}>
        <Text accessibilityRole="header" style={[styles.headLabel, { color: theme.textMuted }]}>
          {t.detailTitle}
        </Text>
        <IconButton label={t.close} onPress={onClose}>
          {(color) => <CloseIcon color={color} size={20} />}
        </IconButton>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.title, { color: theme.textStrong }]}>{title}</Text>

        {content.summary !== null && content.summary !== '' && (
          <Text style={[styles.text16, { color: theme.text }]}>{content.summary}</Text>
        )}

        {content.summaryPoints.length > 0 && (
          <View style={styles.gap8}>
            <Text style={[styles.label13, { color: theme.textMuted }]}>{t.keyPoints}</Text>
            {content.summaryPoints.map((point) => (
              <View key={point} style={styles.point}>
                <Text style={[styles.text16, { color: theme.textMuted }]}>•</Text>
                <Text style={[styles.text16, styles.flex, { color: theme.text }]}>{point}</Text>
              </View>
            ))}
            <Text style={[styles.label12, { color: theme.textMuted }]}>{t.aiNote}</Text>
          </View>
        )}

        {content.note !== null && content.note !== '' && (
          <View style={[styles.note, { backgroundColor: theme.fillWeak }]}>
            <Text style={[styles.label12, styles.semibold, { color: theme.textMuted }]}>
              {t.myNote}
            </Text>
            <Text style={[styles.text15, { color: theme.textStrong }]}>{content.note}</Text>
          </View>
        )}

        <View style={styles.gap8}>
          {rows.map(([key, value]) => (
            <View key={key} style={styles.row}>
              <Text style={[styles.text14, styles.rowKey, { color: theme.textMuted }]}>{key}</Text>
              <Text style={[styles.text14, styles.flex, { color: theme.text }]}>{value}</Text>
            </View>
          ))}
        </View>

        {!dead && (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={strings.home.openLabel(title)}
            onPress={onOpen}
            style={({ pressed }) => [
              styles.open,
              { backgroundColor: theme.brand, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Text style={[styles.openLabel, { color: theme.onBrand }]}>{t.open}</Text>
          </Pressable>
        )}
      </ScrollView>
    </>
  )
}

const styles = StyleSheet.create({
  head: {
    height: 44,
    paddingLeft: 24,
    paddingRight: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headLabel: { fontSize: 13, fontWeight: '600' },
  content: { paddingHorizontal: 24, paddingTop: 4, paddingBottom: 12, gap: 16 },
  title: { fontSize: 20, lineHeight: 28, fontWeight: '700' },
  gap8: { gap: 8 },
  flex: { flex: 1 },
  semibold: { fontWeight: '600' },
  label13: { fontSize: 13, fontWeight: '600' },
  label12: { fontSize: 12, lineHeight: 18 },
  text14: { fontSize: 14, lineHeight: 21 },
  text15: { fontSize: 15, lineHeight: 22.5 },
  text16: { fontSize: 16, lineHeight: 24.8 },
  point: { flexDirection: 'row', gap: 8 },
  note: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12 },
  row: { flexDirection: 'row', gap: 12 },
  rowKey: { width: 72 },
  open: { height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  openLabel: { fontSize: 17, fontWeight: '600' },
})
