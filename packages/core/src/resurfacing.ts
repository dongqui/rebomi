/**
 * 재노출 선정 규칙 (resurfacing.md §5, RES-1·RES-2).
 *
 * 후보와 설정을 받아 한 회차를 돌려주는 순수 함수다. DB도 시계도 모른다 — 지금 시각은
 * 설정으로 받는다. 주기 실행과 회차 저장은 워커가 한다 (architecture.md §6).
 */

/** 한 회차에 고르는 최대 개수. 빈도와 무관하다. */
export const RESURFACING_ROUND_SIZE = 5
/** 저장한 지 이만큼 지나야 후보다. */
export const RESURFACING_MIN_AGE_DAYS = 7
/** 이전 재노출 뒤 이만큼 지나야 다시 후보다. */
export const RESURFACING_REPEAT_GAP_DAYS = 14
/** 사용자가 확인한 뒤 이만큼은 후보가 아니다. */
export const RESURFACING_CONFIRM_QUIET_DAYS = 7
/** "나중에 다시 보기"한 콘텐츠가 다시 후보가 되기까지. 그때는 14일 기준 대신 이것을 쓴다. */
export const RESURFACING_SNOOZE_DAYS = 7
/** 한 회차에 같은 도메인이 들어갈 수 있는 최대 개수. */
export const RESURFACING_MAX_PER_DOMAIN = 2

const DAY_MS = 24 * 60 * 60 * 1000

/** 선정에 필요한 콘텐츠의 사실들. 값의 출처(어느 테이블인지)는 부르는 쪽이 안다. */
export type ResurfacingCandidate = {
  id: string
  domain: string
  /** 북마크 가져오기로 들어왔는가. 아니면 확장·모바일·웹에서 직접 저장한 것이다. */
  imported: boolean
  /** 가져온 폴더의 식별자. 폴더가 없거나 직접 저장한 콘텐츠면 null. */
  folder: string | null
  /**
   * 콘텐츠별로 사용자가 직접 정한 것. `stopped` 는 "재노출 중단", `included` 는 가져온
   * 콘텐츠를 하나씩 포함시킨 것, 정한 적이 없으면 null.
   */
  choice: 'included' | 'stopped' | null
  trashed: boolean
  linkDead: boolean
  savedAt: Date
  /** 마지막으로 회차에 들어간 시각. 한 번도 없으면 null. */
  lastResurfacedAt: Date | null
  /**
   * 사용자가 마지막으로 확인한 시각: 재노출 카드에서 원문·자세히 보기를 열었거나 액션을
   * 했다. 없으면 null.
   */
  lastConfirmedAt: Date | null
  /** 마지막으로 "나중에 다시 보기"를 누른 시각. 없으면 null. */
  snoozedAt: Date | null
}

export type ResurfacingSettings = {
  now: Date
  /** 사용자가 재노출에 포함시킨 가져온 폴더들. */
  includedFolders?: ReadonlySet<string>
  /** 회차의 크기. 생략하면 `RESURFACING_ROUND_SIZE`. 그보다 크게는 받지 않는다. */
  size?: number
}

const daysSince = (from: Date, now: Date) => (now.getTime() - from.getTime()) / DAY_MS

/**
 * 대상 풀에 드는가. 겹칠 때의 우선순위 (2026-11-30 결정):
 * ① 링크 소멸·휴지통이면 제외 ② 콘텐츠별로 직접 정한 것 ③ 가져온 콘텐츠는 폴더 포함 설정
 * ④ 그 밖에는 출처 기본값(직접 저장은 포함, 가져온 것은 제외).
 */
export function isInResurfacingPool(
  candidate: ResurfacingCandidate,
  includedFolders: ReadonlySet<string> = new Set(),
): boolean {
  if (candidate.linkDead || candidate.trashed) return false
  if (candidate.choice !== null) return candidate.choice === 'included'
  if (candidate.imported) {
    return candidate.folder !== null && includedFolders.has(candidate.folder)
  }
  return true
}

/**
 * 지금 재노출해도 되는 때인가 (도메인 기준은 회차를 짤 때 본다).
 *
 * - 저장한 지 7일 이상
 * - 이전 재노출 이후 14일 이상. 다만 그 재노출에서 "나중에 다시 보기"를 눌렀으면 14일
 *   대신 누른 때부터 7일을 쓴다
 * - 최근 7일 안에 확인하지 않았다
 */
export function isDueForResurfacing(candidate: ResurfacingCandidate, now: Date): boolean {
  if (daysSince(candidate.savedAt, now) < RESURFACING_MIN_AGE_DAYS) return false

  const { lastResurfacedAt, lastConfirmedAt, snoozedAt } = candidate

  // 마지막 재노출 뒤에 누른 것만 유효하다. 그 뒤 다시 재노출됐으면 14일 기준으로 돌아간다.
  const snoozed = snoozedAt !== null && (lastResurfacedAt === null || snoozedAt >= lastResurfacedAt)
  if (snoozed) {
    if (daysSince(snoozedAt, now) < RESURFACING_SNOOZE_DAYS) return false
  } else if (
    lastResurfacedAt !== null &&
    daysSince(lastResurfacedAt, now) < RESURFACING_REPEAT_GAP_DAYS
  ) {
    return false
  }

  if (
    lastConfirmedAt !== null &&
    daysSince(lastConfirmedAt, now) < RESURFACING_CONFIRM_QUIET_DAYS
  ) {
    return false
  }
  return true
}

/** 앞선 것이 먼저 뽑힌다: 재노출된 적 없는 것, 오래전에 재노출된 것, 오래전에 저장한 것. */
function byPriority(a: ResurfacingCandidate, b: ResurfacingCandidate): number {
  const shownA = a.lastResurfacedAt?.getTime() ?? Number.NEGATIVE_INFINITY
  const shownB = b.lastResurfacedAt?.getTime() ?? Number.NEGATIVE_INFINITY
  if (shownA !== shownB) return shownA < shownB ? -1 : 1
  const saved = a.savedAt.getTime() - b.savedAt.getTime()
  if (saved !== 0) return saved
  // 같은 입력이면 늘 같은 회차가 나오게 한다.
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/**
 * 한 회차를 고른다. 돌려주는 것은 보여줄 순서대로의 후보다.
 *
 * 후보가 회당 개수보다 적으면 있는 만큼만, 하나도 없으면 빈 배열을 돌려준다. 같은
 * 도메인은 한 회차에 2개까지다 — 넘치는 것은 건너뛰고 다음 후보를 본다.
 */
export function selectResurfacingRound(
  candidates: readonly ResurfacingCandidate[],
  settings: ResurfacingSettings,
): ResurfacingCandidate[] {
  const { now, includedFolders = new Set<string>() } = settings
  const size = Math.max(
    0,
    Math.min(Math.floor(settings.size ?? RESURFACING_ROUND_SIZE), RESURFACING_ROUND_SIZE),
  )

  const eligible = candidates
    .filter((c) => isInResurfacingPool(c, includedFolders) && isDueForResurfacing(c, now))
    .sort(byPriority)

  const round: ResurfacingCandidate[] = []
  const perDomain = new Map<string, number>()
  for (const candidate of eligible) {
    if (round.length >= size) break
    const domain = candidate.domain.toLowerCase()
    const count = perDomain.get(domain) ?? 0
    if (count >= RESURFACING_MAX_PER_DOMAIN) continue
    perDomain.set(domain, count + 1)
    round.push(candidate)
  }
  return round
}
