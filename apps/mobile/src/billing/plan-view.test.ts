import type { PlanStatus, Subscription } from '@rebomi/api-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stringsFor } from '../strings'
import { errorBody, fakeApp, loggedIn, type FakeResponse } from '../test/fake-api'
import { readOnlyPlan, paidPlan, trialPlan } from '../test/fake-purchases'
import {
  afterTrialNote,
  comparisonRows,
  createPlanSummaryStore,
  deleteSubscriptionNotice,
  endingText,
  manageTarget,
  noticeText,
  overText,
  planSide,
  planSummary,
  subscriptionView,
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

  it('읽기 전용은 없다', () => {
    expect(planSide(readOnlyPlan, ko)).toBeNull()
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
  it('체험에는 한도가 없어 사용량을 보이지 않는다 — 처리 수를 세고 있어도', () => {
    expect(trialPlan.ai).toEqual({ used: 42, limit: null, resetsAt: null })
    expect(usageOf(trialPlan, ko)).toBeNull()
    expect(overText(trialPlan, ko)).toBeNull()
  })

  it('체험에 한도가 붙어 와도(옛 서버) 사용량은 유료에만 보인다', () => {
    const old: PlanStatus = { ...trialPlan, ai: { used: 300, limit: 300, resetsAt: null } }
    expect(usageOf(old, ko)).toBeNull()
    expect(overText(old, ko)).toBeNull()
  })

  it('유료는 이번 달의 수이고 세 자리마다 쉼표를 넣는다', () => {
    expect(usageOf(paidPlan, ko)).toEqual({
      label: '이번 달 AI 요약',
      text: '412 / 1,000',
      percent: 41,
      over: false,
    })
  })

  it('읽기 전용에는 AI 처리가 없어 사용량도 없다', () => {
    expect(usageOf(readOnlyPlan, ko)).toBeNull()
    expect(overText(readOnlyPlan, ko)).toBeNull()
  })

  it('한도를 다 쓰면 막대가 꽉 차고 안내가 붙는다', () => {
    const over: PlanStatus = { ...paidPlan, ai: { ...paidPlan.ai!, used: 1000 } }
    expect(usageOf(over, ko)).toMatchObject({ percent: 100, over: true })
    expect(overText(over, ko)).toBe(ko.plan.over)
    expect(overText(paidPlan, ko)).toBeNull()
  })

  it('한도보다 많이 쓴 것으로 와도 막대는 넘치지 않는다', () => {
    const over: PlanStatus = { ...paidPlan, ai: { ...paidPlan.ai!, used: 1100 } }
    expect(usageOf(over, ko)?.percent).toBe(100)
  })
})

describe('해지 예약', () => {
  it('끝나는 날까지 모든 기능을 쓰고 그 뒤로 읽기 전용이 된다고 알린다', () => {
    expect(endingText(paid({ willRenew: false }), ko)).toBe(
      '해지했어요. 1월 4일까지는 모든 기능을 쓰고, 그 뒤로 읽기 전용이 돼요. 저장한 것은 그대로 보고 찾을 수 있지만, 새로 저장할 수는 없어요.',
    )
    expect(endingText(paid({ willRenew: false }), en)).toBe(
      'You cancelled. You keep every feature until Jan 4, then your account becomes read-only. You can still view and search what you saved, but you can’t save anything new.',
    )
  })

  it('자동 갱신 중이거나 유료가 아니면 없다', () => {
    expect(endingText(paid(), ko)).toBeNull()
    expect(endingText(paid(null), ko)).toBeNull()
    expect(endingText(trialPlan, ko)).toBeNull()
    expect(
      endingText({ ...readOnlyPlan, subscription: subscription({ willRenew: false }) }, ko),
    ).toBe(null)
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
    // 끝난 구독의 기록이 남아 있어도 읽기 전용 계정에게는 보이지 않는다.
    expect(
      subscriptionView(
        { ...readOnlyPlan, subscription: subscription({ status: 'expired' }) },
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
  it('열은 체험과 유료 둘이다 — 무료 열은 없다', () => {
    for (const row of comparisonRows(null, ko)) {
      expect(Object.keys(row).sort()).toEqual(['key', 'label', 'paid', 'trial'])
    }
    expect([ko.plan.trial, ko.plan.paid]).toEqual(['체험', '유료'])
    expect([en.plan.trial, en.plan.paid]).toEqual(['Trial', 'Paid'])
  })

  it('다른 것은 AI 한도뿐이다: 체험은 한도가 없고 유료는 월 한도가 있다 (디자인 RebomiPlan)', () => {
    const rows = (status: PlanStatus | null, strings = ko) =>
      comparisonRows(status, strings).map(({ label, trial, paid }) => [label, trial, paid])

    expect(rows(trialPlan)).toEqual([
      ['저장', '제한 없음', '제한 없음'],
      ['키워드 검색', '가능', '가능'],
      ['다시 보여주기', '가능', '가능'],
      ['AI 요약 · 의미 검색', '한도 없음', '월 1,000개'],
      ['북마크 가져오기', '제한 없음', '제한 없음'],
    ])
    expect(rows(trialPlan, en)).toEqual([
      ['Saving', 'Unlimited', 'Unlimited'],
      ['Keyword search', 'Yes', 'Yes'],
      ['Bringing things back', 'Yes', 'Yes'],
      ['AI summaries · search by meaning', 'No limit', '1,000 a month'],
      ['Bookmark import', 'Unlimited', 'Unlimited'],
    ])
    // 요금제를 아직 받지 못했거나 읽기 전용이어도 같은 표다.
    expect(rows(null)).toEqual(rows(trialPlan))
    expect(rows(readOnlyPlan)).toEqual(rows(trialPlan))
  })

  it('유료의 월 한도는 유료면 서버가 준 수다', () => {
    const raised: PlanStatus = { ...paidPlan, ai: { ...paidPlan.ai!, limit: 2500 } }
    const ai = comparisonRows(raised, ko).find((row) => row.key === 'ai')

    expect(ai?.paid).toBe('월 2,500개')
    expect(afterTrialNote(raised, ko)).toContain('월 2,500개에 세지 않아요.')
  })

  it('표 아래에 체험이 끝난 뒤와 가져온 북마크의 셈을 적는다', () => {
    expect(afterTrialNote(trialPlan, ko)).toBe(
      '14일 체험이 끝나고 구독하지 않으면 읽기 전용이 돼요. 저장한 것은 그대로 보고 찾을 수 있지만, 새 저장과 다시 보여주기는 멈춰요. 가져온 북마크는 월 1,000개에 세지 않아요.',
    )
    expect(afterTrialNote(null, en)).toBe(
      'When the 14-day trial ends without a subscription, your account becomes read-only: you can still view and search what you saved, but saving and bringing things back are paused. Imported bookmarks don’t count toward the 1,000 a month.',
    )
  })
})

describe('요금제 화면의 문구 (디자인 RebomiPlan)', () => {
  it('화면의 설명과 요금제마다의 한 줄', () => {
    expect([ko.plan.sub, en.plan.sub]).toEqual([
      '가입하면 14일 동안 모든 기능을 써 볼 수 있어요. 그 뒤에는 구독하면 계속 쓸 수 있어요.',
      'You get every feature for 14 days after signing up. After that, a subscription keeps everything going.',
    ])
    expect(ko.plan.lines).toEqual({
      read_only:
        '체험이나 구독이 끝났어요. 저장한 것은 그대로 보고 찾을 수 있지만, 새로 저장할 수는 없어요.',
      trial:
        '가입하고 14일 동안 모든 기능을 한도 없이 쓸 수 있어요. 끝나고 구독하지 않으면 읽기 전용이 돼요.',
      paid: 'AI 요약과 의미 검색, 북마크 가져오기를 쓰고 있어요.',
    })
    expect(en.plan.lines).toEqual({
      read_only:
        'Your trial or subscription has ended. You can still view and search what you saved, but you can’t save anything new.',
      trial:
        'You have every feature, with no limits, for 14 days after signing up. After that, without a subscription, your account becomes read-only.',
      paid: 'AI summaries, search by meaning and bookmark import are on.',
    })
  })

  it('구독하기', () => {
    expect([ko.plan.buyTitle, ko.plan.subscribe]).toEqual(['구독하기', '구독하기'])
    expect([en.plan.buyTitle, en.plan.subscribe]).toEqual(['Subscribe', 'Subscribe'])
  })
})

describe('마이페이지의 구독 카드', () => {
  it('읽기 전용은 이유를 보이고 구독하기를 강조한다', () => {
    expect(planSummary('read_only', readOnlyPlan, ko)).toEqual({
      name: '읽기 전용',
      line: '체험이나 구독이 끝났어요. 저장한 것은 그대로 보고 찾을 수 있어요.',
      usage: null,
      button: '구독하기',
      emphasized: true,
    })
    expect(planSummary('read_only', readOnlyPlan, en)).toEqual({
      name: 'Read-only',
      line: 'Your trial or subscription has ended. You can still view and search what you saved.',
      usage: null,
      button: 'Subscribe',
      emphasized: true,
    })
    // 요금제 상태를 받지 못해도 계정 정보만으로 같은 카드다.
    expect(planSummary('read_only', null, ko)).toEqual(planSummary('read_only', readOnlyPlan, ko))
  })

  it('체험은 남은 날만 보인다 — 사용량은 없다', () => {
    expect(planSummary('trial', trialPlan, ko)).toEqual({
      name: '체험',
      line: '체험이 9일 남았어요.',
      usage: null,
      button: '플랜 보기',
      emphasized: true,
    })
    expect(planSummary('trial', trialPlan, en)).toMatchObject({
      name: 'Trial',
      line: '9 days left in your trial.',
      button: 'See plans',
    })
  })

  it('유료는 해까지 적은 다음 갱신일과 조용한 구독 관리 버튼이다', () => {
    expect(planSummary('paid', paid(), ko)).toEqual({
      name: '유료',
      line: '2027년 1월 4일에 갱신돼요.',
      usage: '이번 달 AI 요약 412 / 1,000',
      button: '구독 관리',
      emphasized: false,
    })
    expect(planSummary('paid', paid(), en).line).toBe('Renews on Jan 4, 2027.')
  })

  it('결제에 문제가 있으면 갱신일 대신 그것을 알리고 구독 관리로 보낸다', () => {
    expect(planSummary('paid', paid({ billingIssue: true }), ko)).toEqual({
      name: '유료',
      line: '결제에 문제가 있어요. 결제 수단을 확인해 주세요.',
      usage: '이번 달 AI 요약 412 / 1,000',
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

  it('해지를 예약한 유료는 끝나는 날과 구독 관리다 (디자인 RebomiAccount)', () => {
    expect(planSummary('paid', paid({ willRenew: false }), ko)).toEqual({
      name: '유료',
      line: '2027년 1월 4일에 끝나요. 더 결제되지 않아요.',
      usage: '이번 달 AI 요약 412 / 1,000',
      button: '구독 관리',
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
    // 마이페이지를 연 뒤에 결제했다 — 계정 정보는 아직 읽기 전용이다.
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
      { status: 200, body: readOnlyPlan },
      { status: 200, body: paidPlan },
    ])
    await app.session.signIn('google', 'provider-id-token')
    const heard = vi.fn()
    store.subscribe(heard)
    expect(store.getState()).toBeNull()

    await store.refresh()
    expect(store.getState()).toEqual(readOnlyPlan)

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

describe('deleteSubscriptionNotice (billing BILL-11)', () => {
  const withSubscription = (patch: Partial<Subscription> = {}): PlanStatus => ({
    ...paidPlan,
    subscription: subscription(patch),
  })

  it('자동 갱신 중인 구독이 있으면 결제한 곳에서 먼저 해지하라고 알린다', () => {
    expect(deleteSubscriptionNotice(withSubscription({ store: 'play_store' }), ko)).toBe(
      '구독이 아직 갱신되고 있어요. 계정을 삭제해도 구독은 해지되지 않고 계속 결제돼요. 삭제하기 전에 Google Play에서 해지해 주세요.',
    )
    expect(deleteSubscriptionNotice(withSubscription({ store: 'app_store' }), ko)).toContain(
      'App Store에서 해지해 주세요',
    )
    expect(deleteSubscriptionNotice(withSubscription({ store: 'paddle' }), ko)).toContain(
      '웹의 구독 관리에서 해지해 주세요',
    )
    expect(deleteSubscriptionNotice(withSubscription({ store: 'other' }), ko)).toContain(
      '결제한 곳에서 해지해 주세요',
    )
  })

  it('영어로도 알린다', () => {
    expect(deleteSubscriptionNotice(withSubscription({ store: 'app_store' }), en)).toBe(
      'Your subscription is still renewing. Deleting your account doesn’t cancel it, and you’ll keep being charged. Cancel it in the App Store first.',
    )
  })

  it('해지를 예약했거나 끝난 구독에는 없다', () => {
    expect(deleteSubscriptionNotice(withSubscription({ willRenew: false }), ko)).toBeNull()
    expect(deleteSubscriptionNotice(withSubscription({ status: 'expired' }), ko)).toBeNull()
  })

  it('구독이 없거나 요금제 정보를 받지 못했으면 없다', () => {
    expect(deleteSubscriptionNotice(trialPlan, ko)).toBeNull()
    expect(deleteSubscriptionNotice(readOnlyPlan, ko)).toBeNull()
    expect(deleteSubscriptionNotice(null, ko)).toBeNull()
  })
})
