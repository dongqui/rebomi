import { render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorBody, fakeApi, refreshed, type FakeResponse } from '@/test/fake-api'
import { AccountLocaleSync } from './account-locale-sync'
import { SessionProvider } from './session'

afterEach(() => {
  vi.unstubAllGlobals()
})

function setup(refresh: FakeResponse) {
  const fake = fakeApi((request) => {
    if (request.path === '/auth/refresh') return refresh
    // 응답이 계약과 달라도(실패해도) 화면은 그대로여야 한다.
    return { status: 500, body: errorBody('INTERNAL') }
  })
  render(
    <SessionProvider client={fake.api} tokens={fake.tokens}>
      <AccountLocaleSync client={fake.api} locale="en" />
    </SessionProvider>,
  )
  return fake
}

const localeCalls = (fake: ReturnType<typeof setup>) =>
  fake.requests.filter((request) => request.path === '/me/locale')

describe('화면 언어를 계정에 알린다', () => {
  it('로그인돼 있으면 지금의 화면 언어를 한 번 보낸다', async () => {
    const fake = setup(refreshed)

    await waitFor(() => expect(localeCalls(fake)).toHaveLength(1))
    expect(localeCalls(fake)[0]).toMatchObject({ method: 'PUT', body: { locale: 'en' } })
  })

  it('로그인돼 있지 않으면 보내지 않는다', async () => {
    const fake = setup({ status: 401, body: errorBody('UNAUTHORIZED') })

    await waitFor(() => expect(fake.requests.length).toBeGreaterThan(0))
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(localeCalls(fake)).toHaveLength(0)
  })
})
