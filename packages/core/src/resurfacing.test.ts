import { describe, expect, it } from 'vitest'
import {
  RESURFACING_ROUND_SIZE,
  isDueForResurfacing,
  isInResurfacingPool,
  selectResurfacingRound,
  type ResurfacingCandidate,
} from './index.js'

const NOW = new Date('2026-12-03T08:00:00Z')
const DAY_MS = 24 * 60 * 60 * 1000
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS)

let seq = 0
/** 모든 기준을 만족하는 후보. 테스트는 한 가지만 어긴다. */
function candidate(overrides: Partial<ResurfacingCandidate> = {}): ResurfacingCandidate {
  seq += 1
  return {
    id: `c-${String(seq).padStart(4, '0')}`,
    domain: `site-${seq}.example.com`,
    imported: false,
    folder: null,
    choice: null,
    trashed: false,
    linkDead: false,
    savedAt: daysAgo(30),
    lastResurfacedAt: null,
    lastConfirmedAt: null,
    snoozedAt: null,
    ...overrides,
  }
}

const select = (
  candidates: ResurfacingCandidate[],
  settings: { includedFolders?: Set<string>; size?: number } = {},
) => selectResurfacingRound(candidates, { now: NOW, ...settings })
const ids = (round: ResurfacingCandidate[]) => round.map((c) => c.id)

describe('선정 기준 — 하나라도 어기면 선정되지 않는다 (RES-2)', () => {
  it('모든 기준을 만족하면 선정된다', () => {
    const ok = candidate()
    expect(ids(select([ok]))).toEqual([ok.id])
  })

  it('저장한 지 7일이 안 됐으면 선정되지 않고, 꼭 7일이면 선정된다', () => {
    const fresh = candidate({ savedAt: new Date(daysAgo(7).getTime() + 1) })
    const week = candidate({ savedAt: daysAgo(7) })
    expect(ids(select([fresh, week]))).toEqual([week.id])
  })

  it('이전 재노출 이후 14일이 안 됐으면 선정되지 않고, 꼭 14일이면 선정된다', () => {
    const recent = candidate({ lastResurfacedAt: new Date(daysAgo(14).getTime() + 1) })
    const due = candidate({ lastResurfacedAt: daysAgo(14) })
    expect(ids(select([recent, due]))).toEqual([due.id])
  })

  it('최근 7일 안에 확인했으면 선정되지 않고, 꼭 7일이면 선정된다', () => {
    const seen = candidate({
      lastResurfacedAt: daysAgo(20),
      lastConfirmedAt: new Date(daysAgo(7).getTime() + 1),
    })
    const quiet = candidate({ lastResurfacedAt: daysAgo(20), lastConfirmedAt: daysAgo(7) })
    expect(ids(select([seen, quiet]))).toEqual([quiet.id])
  })

  it('삭제·재노출 중단·링크 소멸이면 선정되지 않는다', () => {
    const round = select([
      candidate({ trashed: true }),
      candidate({ choice: 'stopped' }),
      candidate({ linkDead: true }),
    ])
    expect(round).toEqual([])
  })

  it('한 회차에 같은 도메인은 2개까지다', () => {
    const same = [1, 2, 3, 4].map(() => candidate({ domain: 'blog.example.com' }))
    const other = candidate()

    const round = select([...same, other])

    expect(round.filter((c) => c.domain === 'blog.example.com')).toHaveLength(2)
    expect(ids(round)).toContain(other.id)
    expect(round).toHaveLength(3)
  })

  it('도메인은 대소문자를 가리지 않고 센다', () => {
    const round = select([
      candidate({ domain: 'Blog.example.com' }),
      candidate({ domain: 'blog.example.com' }),
      candidate({ domain: 'BLOG.EXAMPLE.COM' }),
    ])
    expect(round).toHaveLength(2)
  })

  it('도메인 한도로 건너뛴 자리는 다음 후보가 채운다', () => {
    const same = [1, 2, 3, 4].map(() => candidate({ domain: 'blog.example.com' }))
    const others = [1, 2, 3, 4].map(() => candidate())

    const round = select([...same, ...others])

    expect(round).toHaveLength(RESURFACING_ROUND_SIZE)
    expect(round.filter((c) => c.domain === 'blog.example.com')).toHaveLength(2)
  })
})

describe('대상 풀 (RES-1)', () => {
  it('직접 저장한 콘텐츠는 기본으로 후보다', () => {
    expect(isInResurfacingPool(candidate())).toBe(true)
  })

  it('가져온 콘텐츠는 폴더를 포함시키기 전까지 후보가 아니다', () => {
    const imported = candidate({ imported: true, folder: 'dev' })

    expect(ids(select([imported]))).toEqual([])
    expect(ids(select([imported], { includedFolders: new Set(['design']) }))).toEqual([])
    expect(ids(select([imported], { includedFolders: new Set(['dev']) }))).toEqual([imported.id])
  })

  it('폴더가 없는 가져온 콘텐츠는 하나씩 포함시켜야 후보다', () => {
    const loose = candidate({ imported: true, folder: null })
    const picked = candidate({ imported: true, folder: null, choice: 'included' })

    expect(ids(select([loose, picked], { includedFolders: new Set(['dev']) }))).toEqual([picked.id])
  })

  it('링크 소멸·휴지통·재노출 중단은 어떤 설정으로도 선정되지 않는다', () => {
    const folders = new Set(['dev'])
    const blocked = [
      candidate({ linkDead: true, choice: 'included' }),
      candidate({ trashed: true, choice: 'included' }),
      candidate({ linkDead: true, imported: true, folder: 'dev' }),
      candidate({ trashed: true, imported: true, folder: 'dev' }),
      candidate({ choice: 'stopped' }),
      candidate({ choice: 'stopped', imported: true, folder: 'dev' }),
    ]

    for (const c of blocked) expect(isInResurfacingPool(c, folders)).toBe(false)
    expect(select(blocked, { includedFolders: folders })).toEqual([])
  })

  describe('겹칠 때의 우선순위: 링크 소멸·휴지통 → 콘텐츠별 설정 → 폴더 포함 → 출처 기본값', () => {
    const folders = new Set(['dev'])

    it('① 링크 소멸·휴지통은 콘텐츠별 포함보다 앞선다', () => {
      expect(isInResurfacingPool(candidate({ linkDead: true, choice: 'included' }))).toBe(false)
      expect(isInResurfacingPool(candidate({ trashed: true, choice: 'included' }))).toBe(false)
    })

    it('② 콘텐츠별 중단은 폴더 포함보다 앞선다', () => {
      const stopped = candidate({ imported: true, folder: 'dev', choice: 'stopped' })
      expect(isInResurfacingPool(stopped, folders)).toBe(false)
    })

    it('② 콘텐츠별 포함은 폴더가 포함되지 않았어도 후보로 만든다', () => {
      const included = candidate({ imported: true, folder: 'design', choice: 'included' })
      expect(isInResurfacingPool(included, folders)).toBe(true)
    })

    it('③ 폴더 포함은 가져온 콘텐츠의 출처 기본값(제외)보다 앞선다', () => {
      expect(isInResurfacingPool(candidate({ imported: true, folder: 'dev' }), folders)).toBe(true)
    })

    it('④ 정한 것이 없으면 출처 기본값이다', () => {
      expect(isInResurfacingPool(candidate(), folders)).toBe(true)
      expect(isInResurfacingPool(candidate({ imported: true, folder: 'etc' }), folders)).toBe(false)
    })
  })
})

describe('회차의 크기', () => {
  it('후보가 많아도 5개까지만 고른다', () => {
    const many = Array.from({ length: 12 }, () => candidate())
    expect(select(many)).toHaveLength(5)
  })

  it('후보가 회당 개수보다 적으면 있는 만큼만 돌려준다', () => {
    const few = [candidate(), candidate(), candidate({ trashed: true })]
    expect(select(few)).toHaveLength(2)
  })

  it('후보가 하나도 없으면 빈 결과를 돌려준다', () => {
    expect(select([])).toEqual([])
    expect(select([candidate({ savedAt: daysAgo(1) })])).toEqual([])
  })

  it('크기를 5보다 작게 줄 수 있고, 크게 줘도 5개다', () => {
    const many = Array.from({ length: 12 }, () => candidate())
    expect(select(many, { size: 3 })).toHaveLength(3)
    expect(select(many, { size: 50 })).toHaveLength(5)
    expect(select(many, { size: 0 })).toEqual([])
  })
})

describe('"나중에 다시 보기"', () => {
  it('누른 지 7일이 지나기 전에는 선정되지 않는다', () => {
    const snoozed = candidate({
      lastResurfacedAt: daysAgo(6),
      lastConfirmedAt: daysAgo(6),
      snoozedAt: new Date(daysAgo(7).getTime() + 1),
    })
    expect(isDueForResurfacing(snoozed, NOW)).toBe(false)
    expect(select([snoozed])).toEqual([])
  })

  it('7일이 지나면 이전 재노출 이후 14일이 안 됐어도 후보가 된다', () => {
    const snoozed = candidate({
      lastResurfacedAt: daysAgo(8),
      lastConfirmedAt: daysAgo(7),
      snoozedAt: daysAgo(7),
    })
    expect(ids(select([snoozed]))).toEqual([snoozed.id])
  })

  it('누른 뒤 다시 재노출됐으면 14일 기준으로 돌아간다', () => {
    const shownAgain = candidate({
      snoozedAt: daysAgo(20),
      lastResurfacedAt: daysAgo(10),
      lastConfirmedAt: null,
    })
    expect(select([shownAgain])).toEqual([])
  })

  it('누른 뒤 7일이 지났어도 그 사이 확인했으면 확인 기준이 남는다', () => {
    const seenLater = candidate({
      lastResurfacedAt: daysAgo(9),
      snoozedAt: daysAgo(8),
      lastConfirmedAt: daysAgo(2),
    })
    expect(select([seenLater])).toEqual([])
  })
})

describe('고르는 순서', () => {
  it('재노출된 적 없는 것, 오래전에 재노출된 것, 오래전에 저장한 것 순이다', () => {
    const shownRecently = candidate({ lastResurfacedAt: daysAgo(15) })
    const shownLongAgo = candidate({ lastResurfacedAt: daysAgo(60), savedAt: daysAgo(90) })
    const neverNewer = candidate({ savedAt: daysAgo(10) })
    const neverOlder = candidate({ savedAt: daysAgo(40) })

    const round = select([shownRecently, neverNewer, shownLongAgo, neverOlder])

    expect(ids(round)).toEqual([neverOlder.id, neverNewer.id, shownLongAgo.id, shownRecently.id])
  })

  it('입력의 순서가 달라도 같은 회차가 나오고, 입력을 바꾸지 않는다', () => {
    const list = Array.from({ length: 8 }, () => candidate({ savedAt: daysAgo(30) }))
    const reversed = [...list].reverse()
    const snapshot = ids(reversed)

    expect(ids(select(reversed))).toEqual(ids(select(list)))
    expect(ids(reversed)).toEqual(snapshot)
  })
})
