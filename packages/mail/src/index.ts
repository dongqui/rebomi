/*
 * 메일 발송과 수신 거부 토큰. api(문의 전달, 수신 거부 처리)와 워커(재노출 메일)가 같은 구현을
 * 쓴다 — 앱끼리는 서로 의존하지 않는다. DB는 모른다: 누구에게 무엇을 보낼지는 부르는 앱이 정한다.
 */
export { type MailMessage, type MailSender } from './sender.js'
export { createResendSender, type ResendSenderOptions } from './resend.js'
export { createFakeMailSender, type FakeMailSender } from './fake.js'
export {
  UNSUBSCRIBE_PATH,
  UNSUBSCRIBE_SECRET_MIN_LENGTH,
  signUnsubscribeToken,
  unsubscribeUrl,
  verifyUnsubscribeToken,
} from './unsubscribe.js'
