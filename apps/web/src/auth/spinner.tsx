/** 버튼 안의 진행 표시. 색은 놓인 자리의 글자색을 따른다. */
export function Spinner() {
  return (
    <span
      aria-hidden="true"
      data-testid="login-progress"
      className="block size-5 animate-spin rounded-full border-2 border-current border-t-transparent"
    />
  )
}
