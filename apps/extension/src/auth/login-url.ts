/** 웹 로그인 페이지의 주소. 웹 오리진 끝의 `/` 는 있어도 없어도 된다. */
export function loginUrl(webBaseUrl: string): string {
  return `${webBaseUrl.replace(/\/+$/, '')}/login`
}

/** 웹 앱(홈)의 주소. 팝업의 "Rebomi 열기"가 연다. */
export function appUrl(webBaseUrl: string): string {
  return `${webBaseUrl.replace(/\/+$/, '')}/app`
}

/** 웹 요금제 화면의 주소. 읽기 전용 안내의 "구독하기"가 연다 (billing BILL-7). */
export function planUrl(webBaseUrl: string): string {
  return `${appUrl(webBaseUrl)}/plan`
}
