/**
 * Apple이 첫 로그인에만 주는 이름을 한 줄로 만든다 (mypage.md MY-2).
 *
 * Apple은 성과 이름을 따로 준다. 한글·한자·가나 이름은 성을 앞에 붙여 쓰고, 그 밖에는
 * "이름 성" 순서로 띄어 쓴다. 둘 다 없으면 null이다.
 */
export function appleDisplayName(name: unknown): string | null {
  if (typeof name !== 'object' || name === null) return null
  const part = (key: string): string => {
    const value = (name as Record<string, unknown>)[key]
    return typeof value === 'string' ? value.trim() : ''
  }
  const first = part('firstName')
  const last = part('lastName')
  if (first === '' && last === '') return null

  const eastAsian = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(first + last)
  return eastAsian ? `${last}${first}` : [first, last].filter(Boolean).join(' ')
}

/**
 * Apple이 로그인 결과와 함께 보내는 `user` 값에서 이름을 꺼낸다. 팝업은 객체로, form_post는
 * JSON 문자열로 준다. 처음 로그인이 아니면 `user` 가 없다.
 */
export function appleUserName(user: unknown): string | null {
  let value = user
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown
    } catch {
      return null
    }
  }
  if (typeof value !== 'object' || value === null) return null
  return appleDisplayName((value as Record<string, unknown>).name)
}
