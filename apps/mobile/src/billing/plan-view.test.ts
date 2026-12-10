import type { PlanStatus, Subscription } from '@rebomi/api-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stringsFor } from '../strings'
import { errorBody, fakeApp, loggedIn, type FakeResponse } from '../test/fake-api'
import { freePlan, paidPlan, trialPlan } from '../test/fake-purchases'
import {
  comparisonRows,
  createPlanSummaryStore,
  endingText,
  manageTarget,
  noticeText,
  overText,
  planSide,
  planSummary,
  subscriptionView,
  trialNote,
  usageOf,
} from './plan-view'

afterEach(() => {
  vi.unstubAllGlobals()
})

const ko = stringsFor('ko')
const en = stringsFor('en')

const subscription = (patch: Partial<Subscription> = {}): Subscription => ({
  store: 'play_store',
  status: 'active',
  expiresAt: '2027-01-04T12:00:00.000Z',
  willRenew: true,
  billingIssue: false,
  managementUrl: null,
  ...patch,
})

const paid = (patch: Partial<Subscription> | null = {}): PlanStatus => ({
  ...paidPlan,
  subscription: patch === null ? null : subscription(patch),
})

describe('요금제 이름 옆의 말', () => {
  it('체험은 남은 날이다', () => {
    expect(planSide(trialPlan, ko)).toBe('9일 남음')
    expect(planSide(trialPlan, en)).toBe('9 days left')
    expect(planSide({ ...trialPlan, trial: { ...trialPlan.trial!, daysLeft: 1 } }, en)).toBe(
      '1 day left',
    )
  })

  it('무료는 없다', () => {
    expect(planSide(freePlan, ko)).toBeNull()
  })

  it('유료는 다음 갱신일이다', () => {
    expect(planSide(paid(), ko)).toBe('1월 4일에 갱신')
    expect(planSide(paid(), en)).toBe('Renews Jan 4')
  })

  it('해지를 예약한 유료는 끝나는 날이다', () => {
    expect(planSide(paid({ willRenew: false }), ko)).toBe('1월 4일에 끝남')
    expect(planSide(paid({ willRenew: false }), en)).toBe('Ends Jan 4')
  })

  it('끝이 없는 권한과 구독 없는 유료는 날짜가 없다', () => {
    expect(planSide(paid({ expiresAt: null }), ko)).toBeNull()
    expect(planSide(paid(null), ko)).toBeNull()
  })
})

describe('AI 처리 수와 한도', () => {
  it('체험은 체험 기간의 수다', () => {
    expect(usageOf(trialPlan, ko)).toEqual({
      label: '체험 기간 AI 요약',
      text: '42 / 300',
      percent: 14,
      over: false,
    })
  })

  it('유료는 이번 달의 수이고 세 자리마다 쉼표를 넣는다', () => {
    expect(usageOf(paidPlan, ko)).toEqual({
      label: '이번 달 AI 요약',
      text: '1,240 / 3,000',
      percent: 41,
      over: false,
    })
  })

  it('무료는 한도가 없다', () => {
    expect(usageOf(freePlan, ko)).toBeNull()
    expect(overText(freePlan, ko)).toBeNull()
  })

  it('한도를 다 쓰면 막대가 꽉 차고 안내가 붙는다', () => {
    const over: PlanStatus = { ...paidPlan, ai: { ...paidPlan.ai!, used: 3000 } }
    expect(usageOf(over, ko)).toMatchObject({ percent: 100, over: true })
    expect(overText(over, ko)).toBe(ko.plan.over)
    expect(overText(paidPlan, ko)).toBeNull()
  })

  it('체험의 한도를 다 썼을 때는 다음 달을 약속하지 않는다', () => {
    const over: PlanStatus = { ...trialPlan, ai: { used: 300, limit: 300, resetsAt: null } }
    expect(overText(over, ko)).toBe(ko.plan.overTrial)
  })

  it('한도보다 많이 쓴 것으로 와도 막대는 넘치지 않는다', () => {
    const over: PlanStatus = { ...paidPlan, ai: { ...paidPlan.ai!, used: 3100 } }
    expect(usageOf(over, ko)?.percent).toBe(100)
  })
})

describe('해지 예약', () => {
  it('끝나는 날까지 유료라고 알린다', () => {
    expect(endingText(paid({ willRenew: false }), ko)).toBe(
      '해지했어요. 1월 4일까지는 유료 기능을 쓰고, 그 뒤로 무료가 돼요. 저장한 것은 지워지지 않아요.',
    )
  })

  it('자동 갱신 중이거나 유료가 아니면 없다', () => {
    expect(endingText(paid(), ko)).toBeNull()
    expect(endingText(paid(null), ko)).toBeNull()
    expect(endingText(trialPlan, ko)).toBeNull()
    expect(endingText({ ...freePlan, subscription: subscription({ willRenew: false }) }, ko)).toBe(
      null,
    )
  })
})

describe('구독을 어디서 관리하는가', () => {
  it('이 기기의 스토어에서 결제했으면 서버가 준 관리 주소를 연다', () => {
    const url =
      'https://play.google.com/store/account/subscriptions?sku=rebomi_paid&package=app.rebomi'
    expect(manageTarget(subscription({ managementUrl: url }), 'android', ko)).toEqual({
      kind: 'open',
      url,
    })
  })

  it('관리 주소가 없으면 스토어의 구독 관리 화면을 연다', () => {
    expect(manageTarget(subscription({ store: 'play_store' }), 'android', ko)).toEqual({
      kind: 'open',
      url: 'https://play.google.com/store/account/subscriptions',
    })
    expect(manageTarget(subscription({ store: 'app_store' }), 'ios', ko)).toEqual({
      kind: 'open',
      url: 'https://apps.apple.com/account/subscriptions',
    })
  })

  it('https가 아닌 관리 주소는 열지 않고 스토어의 화면으로 간다', () => {
    const target = manageTarget(
      subscription({ store: 'app_store', managementUrl: 'javascript:alert(1)' }),
      'ios',
      ko,
    )
    expect(target).toEqual({ kind: 'open', url: 'https://apps.apple.com/account/subscriptions' })
  })

  it('웹에서 결제한 구독은 앱에서 열지 않고 웹에서 관리한다고 알린다', () => {
    const target = manageTarget(
      subscription({ store: 'paddle', managementUrl: 'https://customer-portal.paddle.com/x' }),
      'ios',
      ko,
    )
    expect(target).toEqual({ kind: 'elsewhere', text: ko.plan.manageElsewhere.paddle })
    expect(ko.plan.manageElsewhere.paddle).toContain('웹')
  })

  it('다른 스토어에서 결제한 구독도 어디서 관리하는지만 알린다', () => {
    expect(manageTarget(subscription({ store: 'app_store' }), 'android', ko)).toEqual({
      kind: 'elsewhere',
      text: ko.plan.manageElsewhere.app_store,
    })
    expect(manageTarget(subscription({ store: 'play_store' }), 'ios', ko)).toEqual({
      kind: 'elsewhere',
      text: ko.plan.manageElsewhere.play_store,
    })
    expect(manageTarget(subscription({ store: 'other' }), 'ios', ko)).toEqual({
      kind: 'elsewhere',
      text: ko.plan.manageElsewhere.other,
    })
  })
})

describe('유료일 때의 구독 정보', () => {
  it('어디서 결제했는지와 결제 문제를 보인다', () => {
    expect(subscriptionView(paid({ billingIssue: true }), 'android', ko)).toEqual({
      paidAt: 'Google Play에서 결제한 구독이에요.',
      billingIssue: true,
      manage: { kind: 'open', url: 'https://play.google.com/store/account/subscriptions' },
    })
    expect(subscriptionView(paid({ store: 'paddle' }), 'android', ko)).toMatchObject({
      paidAt: '웹에서 결제한 구독이에요.',
      billingIssue: false,
      manage: { kind: 'elsewhere' },
    })
  })

  it('어디서 결제했는지 모르면 그 줄이 없다', () => {
    expect(subscriptionView(paid({ store: 'other' }), 'ios', ko)?.paidAt).toBeNull()
  })

  it('구독 없는 유료와 유료가 아닌 요금제에는 없다', () => {
    expect(subscriptionView(paid(null), 'ios', ko)).toBeNull()
    expect(subscriptionView(trialPlan, 'ios', ko)).toBeNull()
    // 끝난 구독의 기록이 남아 있어도 무료에게는 보이지 않는다.
    expect(
      subscriptionView(
        { ...freePlan, subscription: subscription({ status: 'expired' }) },
        'ios',
        ko,
      ),
    ).toBeNull()
  })
})

describe('한 일의 결과로 보이는 말', () => {
  it('실패만 나쁜 소식이다', () => {
    expect(noticeText(null, ko)).toBeNull()
    expect(noticeText('purchased', ko)).toEqual({ text: ko.plan.purchased, bad: false })
    expect(noticeText('restored', ko)).toEqual({ text: ko.plan.restored, bad: false })
    expect(noticeText('pending', ko)).toEqual({ text: ko.plan.pending, bad: false })
    expect(noticeText('nothing_to_restore', ko)).toEqual({
      text: ko.plan.nothingToRestore,
      bad: false,
    })
    expect(noticeText('failed', ko)).toEqual({
      text: '결제하지 못했어요. 요금제는 그대로예요.',
      bad: true,
    })
    expect(noticeText('restore_failed', ko)).toEqual({ text: ko.plan.restoreFailed, bad: true })
  })
})

describe('요금제 비교', () => {
  it('유료의 한도는 서버가 알려 준 때만 숫자로 보인다', () => {
    const ai = (status: PlanStatus | null) =>
      comparisonRows(status, ko).find((row) => row.key === 'ai')

    expect(ai(paidPlan)).toEqual({
      key: 'ai',
      label: 'AI 요약 · 의미 검색',
      free: '없음',
      paid: '월 3,000개',
    })
    expect(ai(freePlan)?.paid).toBe('월 한도까지')
    expect(ai(trialPlan)?.paid).toBe('월 한도까지')
    expect(ai(null)?.paid).toBe('월 한도까지')
  })

  it('저장·키워드 검색·재노출은 무료에도 있고, 가져오기는 유료에만 있다', () => {
    expect(comparisonRows(null, ko).map(({ key, free, paid }) => [key, free, paid])).toEqual([
      ['saving', '제한 없음', '제한 없음'],
      ['keyword', '가능', '가능'],
      ['resurfacing', '가능', '가능'],
      ['ai', '없음', '월 한도까지'],
      ['import', '없음', '제한 없음'],
    ])
  })

  it('체험의 한도는 체험 중일 때만 숫자로 보인다', () => {
    expect(trialNote(trialPlan, ko)).toContain('300개까지')
    expect(trialNote(freePlan, ko)).not.toMatch(/\d+개/)
    expect(trialNote(paidPlan, ko)).not.toMatch(/\d+개/)
  })
})

describe('마이페이지의 구독 카드', () => {
  it('무료는 플랜 보기를 강조한다', () => {
    expect(planSummary('read_only', freePlan, ko)).toEqual({
      name: '무료',
      line: '무료 플랜을 쓰고 있어요.',
      usage: null,
      button: '플랜 보기',
      emphasized: true,
    })
  })

  it('체험은 남은 날을 보인다', () => {
    expect(planSummary('trial', trialPlan, ko)).toEqual({
      name: '체험',
      line: '체험이 9일 남았어요.',
      usage: '체험 기간 AI 요약 42 / 300',
      button: '플랜 보기',
      emphasized: true,
    })
  })

  it('유료는 해까지 적은 다음 갱신일과 조용한 구독 관리 버튼이다', () => {
    expect(planSummary('paid', paid(), ko)).toEqual({
      name: '유료',
      line: '2027년 1월 4일에 갱신돼요.',
      usage: '이번 달 AI 요약 1,240 / 3,000',
      button: '구독 관리',
      emphasized: false,
    })
    expect(planSummary('paid', paid(), en).line).toBe('Renews on Jan 4, 2027.')
  })

  it('결제에 문제가 있으면 갱신일 대신 그것을 알리고 구독 관리로 보낸다', () => {
    expect(planSummary('paid', paid({ billingIssue: true }), ko)).toEqual({
      name: '유료',
      line: '결제에 문제가 있어요. 결제 수단을 확인해 주세요.',
      usage: '이번 달 AI 요약 1,240 / 3,000',
      button: '구독 관리',
      emphasized: false,
    })
    expect(planSummary('paid', paid({ billingIssue: true }), en)).toMatchObject({
      line: 'There’s a problem with your payment. Please check your payment method.',
      button: 'Manage subscription',
    })
    // 끝나는 날을 모르는 구독이어도 문제는 알린다.
    expect(planSummary('paid', paid({ billingIssue: true, expiresAt: null }), ko).line).toBe(
      '결제에 문제가 있어요. 결제 수단을 확인해 주세요.',
    )
  })

  it('해지를 예약한 유료는 끝나는 날과 구독 계속하기다', () => {
    expect(planSummary('paid', paid({ willRenew: false }), ko)).toEqual({
      name: '유료',
      line: '2027년 1월 4일에 끝나요. 더 결제되지 않아요.',
      usage: '이번 달 AI 요약 1,240 / 3,000',
      button: '구독 계속하기',
      emphasized: false,
    })
    expect(planSummary('paid', paid({ willRenew: false }), en).line).toBe(
      'Ends on Jan 4, 2027. You won’t be charged again.',
    )
  })

  it('구독 없는 유료는 날짜 없이 보인다', () => {
    expect(planSummary('paid', paid(null), ko)).toMatchObject({
      name: '유료',
      line: '유료 플랜을 쓰고 있어요.',
      button: '구독 관리',
    })
  })

  it('요금제 상태를 받기 전에는 계정 정보의 요금제 이름으로 그린다', () => {
    expect(planSummary('trial', null, ko)).toEqual({
      name: '체험',
      line: '',
      usage: null,
      button: '플랜 보기',
      emphasized: true,
    })
    expect(planSummary('paid', null, ko)).toMatchObject({ name: '유료', button: '구독 관리' })
  })

  it('요금제 상태를 받으면 계정 정보보다 그것을 따른다', () => {
    // 마이페이지를 연 뒤에 결제했다 — 계정 정보는 아직 무료다.
    expect(planSummary('read_only', paid(), ko)).toMatchObject({
      name: '유료',
      button: '구독 관리',
    })
  })
})

describe('마이페이지가 쓰는 요금제 상태', () => {
  function setup(responses: FakeResponse[]) {
    const app = fakeApp((request) => {
      if (request.path === '/auth/login') return loggedIn
      if (request.path === '/me/plan') return responses.shift() ?? { status: 500 }
      return { status: 404, body: errorBody('NOT_FOUND') }
    })
    return { app, store: createPlanSummaryStore({ client: app.api }) }
  }

  it('다시 받으면 바뀐 요금제가 들어오고 듣는 쪽에 알린다', async () => {
    const { app, store } = setup([
      { status: 200, body: freePlan },
      { status: 200, body: paidPlan },
    ])
    await app.session.signIn('google', 'provider-id-token')
    const heard = vi.fn()
    store.subscribe(heard)
    expect(store.getState()).toBeNull()

    await store.refresh()
    expect(store.getState()).toEqual(freePlan)

    // 요금제 화면에서 결제하고 돌아왔다.
    await store.refresh()
    expect(store.getState()).toEqual(paidPlan)
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('받지 못하면 전에 받은 것을 그대로 둔다', async () => {
    const { app, store } = setup([{ status: 200, body: trialPlan }, 'offline'])
    await app.session.signIn('google', 'provider-id-token')
    await store.refresh()

    await expect(store.refresh()).resolves.toBeUndefined()

    expect(store.getState()).toEqual(trialPlan)
  })
})
