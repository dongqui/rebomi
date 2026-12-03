import { describe, expect, it } from 'vitest'
import { appleDisplayName, appleUserName } from './apple-name'

describe('appleDisplayName', () => {
  it.each([
    [{ firstName: 'Rebo', lastName: 'Kim' }, 'Rebo Kim'],
    [{ firstName: '리보', lastName: '김' }, '김리보'],
    [{ firstName: '太郎', lastName: '山田' }, '山田太郎'],
    [{ firstName: ' Rebo ' }, 'Rebo'],
    [{ lastName: 'Kim' }, 'Kim'],
  ])('%j → %s', (name, expected) => {
    expect(appleDisplayName(name)).toBe(expected)
  })

  it.each([
    [null],
    [undefined],
    ['Rebo'],
    [{}],
    [{ firstName: ' ', lastName: '' }],
    [{ firstName: 1 }],
  ])('이름이 없으면 null: %j', (name) => {
    expect(appleDisplayName(name)).toBeNull()
  })
})

describe('appleUserName', () => {
  it('팝업이 주는 객체에서 이름을 꺼낸다', () => {
    expect(appleUserName({ name: { firstName: 'Rebo', lastName: 'Kim' }, email: 'a@b.c' })).toBe(
      'Rebo Kim',
    )
  })

  it('form_post가 주는 JSON 문자열에서 이름을 꺼낸다', () => {
    expect(appleUserName('{"name":{"firstName":"리보","lastName":"김"}}')).toBe('김리보')
  })

  it.each([[undefined], [null], ['not json'], ['"text"'], [{}], [{ name: null }]])(
    '읽을 수 없으면 null: %j',
    (user) => {
      expect(appleUserName(user)).toBeNull()
    },
  )
})
