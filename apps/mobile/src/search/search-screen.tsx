import { SEARCH_MAX_TERMS, SEARCH_QUERY_MAX_LENGTH } from '@rebomi/api-contract'
import type { PlanName, SearchMatch, SearchResult } from '@rebomi/api-contract'
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from 'react'
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { factsOf, summaryViewOf } from '../library/labels'
import type { Strings } from '../strings'
import { useTheme, type Theme } from '../theme'
import { CloseIcon, SearchIcon } from '../ui/icons'
import { useStrings } from '../use-strings'
import { evidenceLabelOf, hasPendingSummary, matchedWords, pickMatch, segmentsOf } from './evidence'
import { idleGuideOf } from './idle'
import type { SearchNotice, SearchState, SearchStore } from './search-store'

type Props = {
  store: SearchStore
  /** 지금 요금제. 아직 받지 못했거나 받지 못했으면 null — 입력 전 안내를 읽기 전용의 것으로 보인다. */
  plan: PlanName | null
  /** 원문을 연다. */
  openUrl(url: string): void
  now?: () => Date
}

/** 알림이 스스로 사라질 때까지의 시간. 되돌리기를 누를 틈이다. */
const NOTICE_MS = 6000

/**
 * 검색 화면 (search.md SRCH-4~6, 디자인 RebomiMobile의 검색).
 *
 * 키보드의 검색을 눌렀을 때 찾는다 — 글자마다 찾지 않는다. 근거는 서버가 준 것을 그대로
 * 그린다: 글자가 일치한 곳은 강조하고, 뜻이 가까워 찾은 구절(`kind: 'semantic'`)에는
 * "뜻이 비슷한 문장"이라고 적는다.
 */
export function SearchScreen({ store, plan, openUrl, now: clock = () => new Date() }: Props) {
  const theme = useTheme()
  const strings = useStrings()
  // 탭을 처음 열 때도 상태 표시줄 아래에서 시작하도록 여백을 직접 준다.
  const insets = useSafeAreaInsets()
  const search = useSyncExternalStore(store.subscribe, store.getState)
  const [text, setText] = useState(search.query)
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  // 저장일 표기의 기준 시각. 결과가 바뀔 때마다 다시 잡는다.
  const now = clock()
  const { view } = search

  // 알림은 잠깐 보이고 사라진다.
  useEffect(() => {
    if (search.notice === null) return
    const timer = setTimeout(store.dismissNotice, NOTICE_MS)
    return () => clearTimeout(timer)
  }, [store, search.notice])

  const confirmDelete = (result: SearchResult) => {
    Alert.alert(strings.search.deleteTitle, strings.search.deleteDesc, [
      { text: strings.search.cancel, style: 'cancel' },
      {
        text: strings.search.deleteLong,
        style: 'destructive',
        onPress: () => void store.trash(result),
      },
    ])
  }

  const items = view.kind === 'results' ? view.items : []

  return (
    <View style={[styles.screen, { backgroundColor: theme.bg, paddingTop: insets.top }]}>
      <View accessibilityRole="search" style={styles.fieldWrap}>
        <View style={[styles.field, { backgroundColor: theme.fillWeak }]}>
          <SearchIcon color={theme.textMuted} size={20} />
          <TextInput
            ref={input}
            value={text}
            onChangeText={setText}
            onSubmitEditing={() => store.submit(text)}
            placeholder={strings.search.placeholder}
            placeholderTextColor={theme.textMuted}
            accessibilityLabel={strings.search.placeholder}
            returnKeyType="search"
            enterKeyHint="search"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={SEARCH_QUERY_MAX_LENGTH}
            selectionColor={theme.link}
            style={[styles.input, { color: theme.textStrong }]}
          />
          {text !== '' && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={strings.search.clear}
              hitSlop={10}
              onPress={() => {
                setText('')
                store.submit('')
                input.current?.focus()
              }}
              style={({ pressed }) => [
                styles.clear,
                { backgroundColor: pressed ? theme.fillPressed : 'transparent' },
              ]}
            >
              <CloseIcon color={theme.textSub} size={18} />
            </Pressable>
          )}
        </View>
      </View>

      <FlatList<SearchResult>
        data={items}
        keyExtractor={(result) => result.content.id}
        accessibilityLabel={strings.search.results}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.content}
        renderItem={({ item, index }) => (
          <ResultRow
            result={item}
            now={now}
            theme={theme}
            strings={strings}
            onOpen={() => {
              store.opened(item, index + 1)
              openUrl(item.content.url)
            }}
            onDelete={() => confirmDelete(item)}
          />
        )}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          // 실패한 뒤에는 사용자가 누를 때만 다시 받는다.
          if (search.moreError === null) void store.loadMore()
        }}
        ListHeaderComponent={
          <Head
            search={search}
            plan={plan}
            onRetry={store.retry}
            onExample={(query) => {
              // 입력하고 검색을 누른 것과 같은 길이다.
              setText(query)
              store.submit(query)
            }}
            theme={theme}
            strings={strings}
          />
        }
        ListFooterComponent={
          <Foot search={search} onMore={() => void store.loadMore()} theme={theme} />
        }
      />

      {search.notice !== null && (
        <Notice
          notice={search.notice}
          onUndo={() => void store.undo()}
          theme={theme}
          strings={strings}
        />
      )}
    </View>
  )
}

/** 결과 위의 자리: 입력 전 안내, 찾는 중, 결과 없음, 실패, 결과의 제목. */
function Head({
  search,
  plan,
  onRetry,
  onExample,
  theme,
  strings,
}: {
  search: SearchState
  plan: PlanName | null
  onRetry(): void
  /** 예시 검색어를 눌렀다. */
  onExample(query: string): void
  theme: Theme
  strings: Strings
}) {
  const { view } = search

  if (view.kind === 'idle') {
    const { desc, example } = idleGuideOf(plan, strings)
    return (
      <View style={styles.message}>
        <Text accessibilityRole="header" style={[styles.idleTitle, { color: theme.textStrong }]}>
          {strings.search.placeholder}
        </Text>
        <Text style={[styles.body, { color: theme.textSub }]}>{desc}</Text>
        {example !== null && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={example}
            onPress={() => onExample(example)}
            style={({ pressed }) => [
              styles.example,
              { backgroundColor: pressed ? theme.fillPressed : theme.fillWeak },
            ]}
          >
            <Text style={[styles.exampleLabel, { color: theme.text }]}>{example}</Text>
          </Pressable>
        )}
      </View>
    )
  }

  if (view.kind === 'loading') {
    return (
      <View>
        <Text
          accessibilityRole="progressbar"
          accessibilityLiveRegion="polite"
          style={[styles.body, styles.searching, { color: theme.textSub }]}
        >
          {strings.search.searching}
        </Text>
        {(
          [
            ['40%', '80%', '94%'],
            ['32%', '66%', '88%'],
          ] as const
        ).map(([meta, title, line]) => (
          <View key={title} style={[styles.skeleton, { borderTopColor: theme.border }]}>
            <View style={[styles.bone12, { width: meta, backgroundColor: theme.fillWeak }]} />
            <View style={[styles.bone18, { width: title, backgroundColor: theme.fillWeak }]} />
            <View style={[styles.bone14, { width: line, backgroundColor: theme.fillWeak }]} />
          </View>
        ))}
      </View>
    )
  }

  if (view.kind === 'empty') {
    return (
      <View style={styles.message}>
        <Text accessibilityRole="header" style={[styles.stateTitle, { color: theme.textStrong }]}>
          {strings.search.noMatch}
        </Text>
        <Text style={[styles.body, { color: theme.textSub }]}>
          {strings.search.emptyLine1}
          {'\n'}
          {strings.search.emptyLine2}
        </Text>
      </View>
    )
  }

  // 받지 못한 것을 결과 없음처럼 보이게 하지 않는다.
  if (view.kind === 'failed') {
    return view.reason === 'invalid' ? (
      <View style={styles.message}>
        <Text accessibilityRole="alert" style={[styles.stateTitle, { color: theme.textStrong }]}>
          {strings.search.tooLong}
        </Text>
        <Text style={[styles.body, { color: theme.textSub }]}>
          {strings.search.tooLongDesc(SEARCH_MAX_TERMS)}
        </Text>
      </View>
    ) : (
      <View style={styles.message}>
        <Text accessibilityRole="alert" style={[styles.stateTitle, { color: theme.textStrong }]}>
          {strings.search.failed}
        </Text>
        <Text style={[styles.body, styles.failedText, { color: theme.textSub }]}>
          {strings.search.errLine1}
          {'\n'}
          {strings.search.errLine2}
        </Text>
        <WeakButton label={strings.home.retry} onPress={onRetry} theme={theme} />
      </View>
    )
  }

  return (
    <View style={styles.resultsHead}>
      <Text accessibilityRole="header" style={[styles.count, { color: theme.textStrong }]}>
        {/* 전체 개수는 서버가 주지 않는다. 다 받았을 때만 센다. */}
        {search.hasMore || view.items.length === 0
          ? strings.search.results
          : strings.search.found(view.items.length)}
      </Text>
      {hasPendingSummary(view.items) && (
        <Text style={[styles.small, { color: theme.textMuted }]}>{strings.search.pendingNote}</Text>
      )}
    </View>
  )
}

/** 결과의 끝: 다음 쪽을 받는 중이거나, 받지 못해 다시 누를 수 있다. */
function Foot({ search, onMore, theme }: { search: SearchState; onMore(): void; theme: Theme }) {
  const strings = useStrings()

  if (search.loadingMore) return <ActivityIndicator color={theme.textSub} style={styles.spinner} />
  if (search.moreError === null) return null
  return (
    <View style={styles.moreFailed}>
      <Text accessibilityRole="alert" style={[styles.small, { color: theme.dangerText }]}>
        {search.moreError === 'unreachable' ? strings.unreachable : strings.search.moreFailed}
      </Text>
      <WeakButton label={strings.search.more} onPress={onMore} theme={theme} />
    </View>
  )
}

/** 일치한 부분을 강조한 글. `Text` 안에 넣어 쓴다. */
function Highlighted({
  match,
  theme,
}: {
  match: Pick<SearchMatch, 'text' | 'ranges'>
  theme: Theme
}) {
  return (
    <>
      {segmentsOf(match.text, match.ranges).map((segment, index) =>
        segment.hit ? (
          <Text
            key={index}
            style={[styles.hit, { backgroundColor: theme.mark, color: theme.textStrong }]}
          >
            {segment.text}
          </Text>
        ) : (
          segment.text
        ),
      )}
    </>
  )
}

/**
 * 왜 이 콘텐츠가 나왔는지 (search.md SRCH-4, 디자인의 "인용 문장").
 *
 * 근거는 하나만 보인다. 본문·설명에서 일치했으면 그 글을, 제목에서만 일치했으면 어떤
 * 단어인지를, 주소에서만 일치했으면 주소를 보인다.
 */
function Evidence({
  matches,
  theme,
  strings,
}: {
  matches: SearchMatch[]
  theme: Theme
  strings: Strings
}) {
  const match = pickMatch(matches)
  if (match === null) return null

  const kind = evidenceLabelOf(match)
  const label = {
    similar: strings.search.similar,
    title: strings.search.titleMatch,
    url: strings.search.urlMatch,
    note: strings.search.noteMatch,
    summary: strings.search.summaryMatch,
    related: strings.search.related,
  }[kind]
  const words = kind === 'title' ? matchedWords(match) : []

  return (
    <View style={[styles.evidence, { backgroundColor: theme.fillWeak }]}>
      <Text style={[styles.evidenceLabel, { color: theme.textMuted }]}>{label}</Text>
      {kind === 'title' ? (
        words.length > 0 && (
          <Text style={[styles.small, { color: theme.text }]}>
            {strings.search.titleWords(words)}
          </Text>
        )
      ) : (
        <Text style={[styles.small, { color: theme.text }]}>
          <Highlighted match={match} theme={theme} />
        </Text>
      )}
    </View>
  )
}

function ResultRow({
  result,
  now,
  theme,
  strings,
  onOpen,
  onDelete,
}: {
  result: SearchResult
  now: Date
  theme: Theme
  strings: Strings
  onOpen(): void
  onDelete(): void
}) {
  const { content, matches } = result
  const title = content.title ?? content.url
  const summary = summaryViewOf(content)
  // 한 줄 요약에서 일치했으면 화면의 요약 안에서 강조한다. 같은 글을 근거 상자에 또 싣지 않는다.
  const inSummary = matches.find(
    (match) => match.field === 'summary' && match.text === content.summary,
  )

  return (
    <View style={[styles.row, { borderTopColor: theme.border }]}>
      <Text style={[styles.facts, { color: theme.textMuted }]}>
        {factsOf(content, now, strings).join(' · ')}
      </Text>
      <Text accessibilityRole="header" style={[styles.title, { color: theme.textStrong }]}>
        {title}
      </Text>

      {summary.kind === 'summary' && (
        <Text style={[styles.evidenceLabel, { color: theme.textMuted }]}>
          {strings.summary.aiSummary}
        </Text>
      )}
      {summary.kind === 'summary' && (
        <Text style={[styles.body, { color: theme.textSub }]}>
          {inSummary ? <Highlighted match={inSummary} theme={theme} /> : summary.text}
        </Text>
      )}
      {summary.kind === 'description' && (
        <Text numberOfLines={3} style={[styles.body, { color: theme.textSub }]}>
          {strings.summary.pageDescription} · {summary.text}
        </Text>
      )}
      {summary.kind === 'pending' && (
        <View style={styles.pending}>
          <View style={[styles.dot, { backgroundColor: theme.brand }]} />
          <Text style={[styles.body, { color: theme.textMuted }]}>{strings.summary.pending}</Text>
        </View>
      )}
      {summary.kind !== 'summary' &&
        summary.kind !== 'description' &&
        summary.kind !== 'pending' && (
          <Text style={[styles.body, { color: theme.textMuted }]}>
            {strings.summary[summary.kind]}
          </Text>
        )}

      <Evidence
        matches={matches.filter((match) => match !== inSummary)}
        theme={theme}
        strings={strings}
      />

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={strings.home.openLabel(title)}
          onPress={onOpen}
          style={({ pressed }) => [
            styles.action,
            { backgroundColor: theme.linkWeak, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Text style={[styles.actionLabel, { color: theme.link }]}>{strings.search.open}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={strings.search.deleteLabel(title)}
          onPress={onDelete}
          style={({ pressed }) => [
            styles.action,
            { backgroundColor: pressed ? theme.fillPressed : 'transparent' },
          ]}
        >
          <Text style={[styles.actionLabel, { color: theme.textSub }]}>
            {strings.search.deleteLong}
          </Text>
        </Pressable>
      </View>
    </View>
  )
}

/** 삭제의 결과를 화면 아래에 잠깐 보인다. 휴지통으로 보낸 것은 되돌릴 수 있다. */
function Notice({
  notice,
  onUndo,
  theme,
  strings,
}: {
  notice: SearchNotice
  onUndo(): void
  theme: Theme
  strings: Strings
}) {
  const text =
    notice.kind === 'trashed'
      ? strings.search.trashed
      : notice.kind === 'deleteFailed'
        ? strings.search.deleteFailed
        : strings.search.undoFailed

  return (
    <View style={[styles.notice, { backgroundColor: theme.brand }]}>
      <Text
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[styles.noticeText, { color: theme.onBrand }]}
      >
        {text}
      </Text>
      {/* 되돌리지 못했을 때도 다시 눌러 볼 수 있다. */}
      {notice.kind !== 'deleteFailed' && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={strings.search.undo}
          hitSlop={10}
          onPress={onUndo}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          <Text style={[styles.noticeAction, { color: theme.onBrand }]}>{strings.search.undo}</Text>
        </Pressable>
      )}
    </View>
  )
}

/** 옅게 채운 버튼 (디자인의 TDS Button, weak). */
function WeakButton({ label, onPress, theme }: { label: string; onPress(): void; theme: Theme }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.weakButton,
        { backgroundColor: pressed ? theme.fillPressed : theme.fillWeak },
      ]}
    >
      <Text style={[styles.weakButtonLabel, { color: theme.textStrong }]}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  fieldWrap: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 12 },
  field: {
    height: 48,
    borderRadius: 14,
    paddingLeft: 14,
    paddingRight: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  input: { flex: 1, fontSize: 16, paddingVertical: 0 },
  clear: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: { paddingHorizontal: 24, paddingBottom: 96, flexGrow: 1 },
  message: { paddingTop: 8, gap: 4, alignItems: 'flex-start' },
  idleTitle: { fontSize: 22, fontWeight: '700', lineHeight: 29.7 },
  example: {
    minHeight: 44,
    marginTop: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
    justifyContent: 'center',
  },
  exampleLabel: { fontSize: 15, lineHeight: 22.5, textAlign: 'left' },
  stateTitle: { fontSize: 18, fontWeight: '600', lineHeight: 26 },
  body: { fontSize: 15, lineHeight: 22.5 },
  small: { fontSize: 14, lineHeight: 21 },
  searching: { paddingTop: 4, paddingBottom: 8 },
  failedText: { marginBottom: 12 },
  resultsHead: { paddingTop: 4, paddingBottom: 10, gap: 2 },
  count: { fontSize: 17, fontWeight: '600', lineHeight: 25 },
  skeleton: { paddingVertical: 18, gap: 10, borderTopWidth: StyleSheet.hairlineWidth },
  bone12: { height: 12, borderRadius: 6 },
  bone14: { height: 14, borderRadius: 6 },
  bone18: { height: 18, borderRadius: 6 },
  row: { paddingVertical: 18, gap: 6, borderTopWidth: StyleSheet.hairlineWidth },
  facts: { fontSize: 13, lineHeight: 19.5 },
  title: { fontSize: 17, fontWeight: '600', lineHeight: 24.65 },
  hit: { fontWeight: '600' },
  pending: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  evidence: { marginTop: 4, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12, gap: 2 },
  evidenceLabel: { fontSize: 12, fontWeight: '600', lineHeight: 18 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingTop: 8 },
  action: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionLabel: { fontSize: 15, fontWeight: '600' },
  spinner: { paddingVertical: 20 },
  moreFailed: { paddingTop: 14, gap: 10, alignItems: 'flex-start' },
  weakButton: {
    height: 44,
    paddingHorizontal: 18,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weakButtonLabel: { fontSize: 15, fontWeight: '600' },
  notice: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 16,
    minHeight: 52,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  noticeText: { flex: 1, fontSize: 15, lineHeight: 21 },
  noticeAction: { fontSize: 15, fontWeight: '700' },
})
