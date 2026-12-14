import { describe, expect, it } from 'vitest'
import { stringsFor } from './strings'

const ko = stringsFor('ko')
const en = stringsFor('en')

/** 디자인의 문구표(COPY)와 글자까지 같아야 하는 문구들. */
describe('디자인의 문구', () => {
  it('날짜는 한국어에서 "년 월 일"로, 영어에서 "Mon D, YYYY"로 적는다', () => {
    const date = new Date(2026, 9, 21)
    expect(ko.saved.date(date)).toBe('2026년 10월 21일')
    expect(en.saved.date(date)).toBe('Oct 21, 2026')
  })

  it('홈: 전체 보기, 보관함 보기, 마친 화면의 말', () => {
    expect([ko.home.seeAll, en.home.seeAll]).toEqual(['전체 보기', 'See all'])
    expect([ko.resurfacing.openLibrary, en.resurfacing.openLibrary]).toEqual([
      '보관함 보기',
      'Open library',
    ])
    expect(ko.resurfacing.nextTime).toBe('다음에 또 골라 둘게요.')
    expect(en.resurfacing.nextTime).toBe('We’ll pick more for next time.')
    expect([ko.resurfacing.more, en.resurfacing.more]).toEqual(['더 보기', 'More'])
  })

  it('홈: 목록으로 보기 (RES-10)', () => {
    expect([ko.resurfacing.listView, en.resurfacing.listView]).toEqual([
      '목록으로 보기',
      'List view',
    ])
    expect([ko.resurfacing.oneView, en.resurfacing.oneView]).toEqual([
      '하나씩 보기',
      'One at a time',
    ])
    expect([ko.resurfacing.sub, en.resurfacing.sub]).toEqual([
      '저장해 두고 잊고 있던 콘텐츠예요.',
      'Things you saved and forgot about.',
    ])
  })

  it('검색: 요약을 기다리는 콘텐츠의 안내와 짧은 열기 버튼', () => {
    expect(ko.search.pendingNote).toBe('요약을 준비 중인 콘텐츠는 제목과 주소로 찾았어요.')
    expect(en.search.pendingNote).toBe(
      'Items still being summarized were matched by title and URL.',
    )
    expect([ko.search.open, en.search.open]).toEqual(['원문 보기', 'Open'])
  })

  it('검색: 입력 전 안내는 요금제에 따라 다르고, 체험·유료에는 예시 검색어가 있다', () => {
    expect([ko.search.idleDescReadOnly, en.search.idleDescReadOnly]).toEqual([
      '제목이나 주소, 본문에 있던 단어로 찾아요.',
      'Search by words from the title, URL, or text.',
    ])
    expect([ko.search.idleDesc, en.search.idleDesc]).toEqual([
      '제목이 기억나지 않아도 괜찮아요. 떠오르는 내용을 문장으로 적어 보세요.',
      'You don’t need the title. Describe what you remember in a sentence.',
    ])
    expect([ko.search.exampleQuery, en.search.exampleQuery]).toEqual([
      'Next.js에서 여러 서비스를 독립적으로 배포하는 방법에 관한 글',
      'that article about deploying several services independently with Next.js',
    ])
  })

  it('문의 폼', () => {
    expect(ko.contact.sub).toBe('불편한 점이나 바라는 점을 알려 주세요. 메일로 답해 드려요.')
    expect(en.contact.sub).toBe(
      'Tell us what went wrong or what you’d like to see. We’ll reply by email.',
    )
    expect([ko.contact.placeholder, en.contact.placeholder]).toEqual([
      '무엇을 도와드릴까요?',
      'What can we help with?',
    ])
  })

  it('마이페이지: 고객센터의 줄과 묶음 이름', () => {
    expect([ko.account.supportTitle, en.account.supportTitle]).toEqual(['고객센터', 'Help'])
    expect([ko.account.contact, ko.account.terms, ko.account.privacy]).toEqual([
      '문의하기',
      '이용약관',
      '개인정보 처리방침',
    ])
    expect([en.account.contact, en.account.terms, en.account.privacy]).toEqual([
      'Contact us',
      'Terms',
      'Privacy Policy',
    ])
  })

  it('읽기 전용 안내: 홈의 카드와 거부된 저장·변경의 이유 (디자인 RebomiMobile·rebomi-kit)', () => {
    expect(ko.readOnly).toEqual({
      title: '체험이나 구독이 끝났어요',
      desc: '저장해 둔 것은 그대로 보고 찾을 수 있어요. 새로 저장하기와 다시 보여주기는 멈춰 있어요.',
      subscribe: '구독하기',
      save: '체험이나 구독이 끝나서 새로 저장할 수 없어요.',
      change: '체험이나 구독이 끝나서 바꿀 수 없어요.',
    })
    expect(en.readOnly).toEqual({
      title: 'Your trial or subscription has ended',
      desc: 'You can still view and search what you saved. Saving new things and bringing them back are paused.',
      subscribe: 'Subscribe',
      save: 'Your trial or subscription has ended, so you can’t save anything new.',
      change: 'Your trial or subscription has ended, so you can’t change this.',
    })
  })

  it('"무료" 요금제를 말하는 문구가 없다 (billing.md BILL-1)', () => {
    /** 문구표의 모든 말. 함수는 예시 값을 넣어 부른다. */
    const texts = (value: unknown): string[] => {
      if (typeof value === 'string') return [value]
      if (typeof value === 'function') {
        const call = value as (...args: unknown[]) => unknown
        // 수·글자·날짜·목록을 받는 문구가 섞여 있다 — 맞지 않는 인자로 던지면 다음 것을 넣는다.
        for (const args of [[3, 'day'], ['3'], [new Date(2026, 11, 11)], [['a']], [null]]) {
          try {
            const made = call(...args)
            if (typeof made === 'string' && !made.includes('undefined')) return [made]
          } catch {
            // 다음 인자로 넘어간다.
          }
        }
        throw new Error(`부를 수 없는 문구: ${String(value)}`)
      }
      if (value !== null && typeof value === 'object') return Object.values(value).flatMap(texts)
      return []
    }

    for (const strings of [ko, en]) {
      const all = texts(strings)
      expect(all.length).toBeGreaterThan(300)
      expect(all.filter((text) => /무료|\bfree\b/i.test(text))).toEqual([])
    }
  })

  it('다시 시도 버튼은 화면마다 같은 말이다', () => {
    expect([ko.retry, ko.home.retry]).toEqual(['다시 시도하기', '다시 시도하기'])
    expect([en.retry, en.home.retry]).toEqual(['Try again', 'Try again'])
  })
})
