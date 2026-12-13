import {
  ERROR_CODES,
  HEALTH_ACCEPTED_STATUSES,
  apiErrorBodySchema,
  accountSchema,
  billingConfigSchema,
  dataExportSchema,
  planStatusSchema,
  importSchema,
  listImportedFoldersResponseSchema,
  contentSchema,
  createContentResponseSchema,
  createInquiryResponseSchema,
  bulkTrashResponseSchema,
  emptyTrashResponseSchema,
  healthResponseSchema,
  listContentsResponseSchema,
  loginResponseSchema,
  refreshResponseSchema,
  resurfacingFeedSchema,
  resurfacingSettingsSchema,
  undoResurfacingCardResponseSchema,
  searchResponseSchema,
  LOGIN_NAME_MAX_LENGTH,
  type AuthProvider,
  type AuthUser,
  type Account,
  type BillingConfig,
  type DataExport,
  type Locale,
  type PlanStatus,
  type Import,
  type ListImportedFoldersResponse,
  type RecordEventRequest,
  type Content,
  type CreateContentRequest,
  type CreateContentResponse,
  type CreateInquiryRequest,
  type CreateInquiryResponse,
  type BulkTrashResponse,
  type EmptyTrashResponse,
  type SaveWaitlistResponseRequest,
  type HealthResponse,
  type ListContentsQuery,
  type ListContentsResponse,
  type PushPlatform,
  type ResurfacingCard,
  type ResurfacingCardAction,
  type ResurfacingFeed,
  type ResurfacingSettings,
  type SearchRequest,
  type SearchResponse,
  type SessionMode,
  type UpdateResurfacingSettingsRequest,
} from '@rebomi/api-contract'
import type { ZodType } from 'zod'
import { ApiError } from './error.js'

/** 응답이 오지 않는 서버에서 화면이 영원히 "확인 중…"에 머물지 않게 한다. */
const DEFAULT_TIMEOUT_MS = 10_000

/**
 * 북마크 파일을 올리는 요청의 제한 시간. 파일이 수 MB이고 서버가 요청 안에서 등록까지
 * 마치므로, 보통 요청의 제한 시간으로는 느린 연결에서 끊긴다.
 */
const IMPORT_TIMEOUT_MS = 120_000

/** 구독 동기화의 제한 시간. 서버가 요청 안에서 결제 서비스에 묻는다(서버 쪽 제한 10초). */
const BILLING_SYNC_TIMEOUT_MS = 20_000

/** 클라이언트가 보관하는 토큰. 쿠키 방식(웹)에서는 갱신 토큰이 쿠키에만 있어 null이다. */
export type AuthTokens = {
  accessToken: string
  refreshToken: string | null
}

/**
 * 토큰을 두는 곳. 플랫폼마다 이것 하나만 구현한다 — 확장은 `chrome.storage`,
 * 모바일은 `SecureStore`.
 *
 * Promise를 돌려줘도 된다. 두 저장소 모두 비동기 전용이라, 동기 시그니처면 확장과
 * 모바일이 이 인터페이스를 구현할 수 없다.
 */
export type TokenStore = {
  /** 로그인하지 않았으면 null. 요청마다 호출된다. */
  get(): AuthTokens | null | Promise<AuthTokens | null>
  /** 로그인·갱신 때 새 토큰으로, 로그아웃·갱신 실패 때 null로 호출된다. */
  set(tokens: AuthTokens | null): void | Promise<void>
}

export type ApiClientOptions = {
  /** API 서버의 오리진. 환경변수로만 받는다 — 기본값을 두지 않는다. */
  baseUrl: string
  /** 생략하면 메모리에만 둔다(새로고침하면 사라진다). 쿠키 방식의 웹은 그것으로 충분하다. */
  tokenStore?: TokenStore
  /**
   * 갱신 토큰을 받는 방식. 기본 `body`.
   *
   * `cookie` 는 웹용이다. 갱신 토큰을 httpOnly 쿠키로만 받고, `/auth/*` 요청에 쿠키를
   * 실어 보낸다. 새로고침 뒤에는 `refresh()` 로 액세스 토큰을 다시 받는다.
   */
  session?: SessionMode
  /** 응답 대기 제한. 기본 10초. */
  timeoutMs?: number
}

export type LoginOptions = {
  /**
   * 제공자가 신원 토큰 밖에서 준 이름 (Apple의 첫 로그인). 계정을 처음 만들 때만 쓰인다.
   * 너무 길면 잘라 보낸다.
   */
  name?: string
}

export type ApiClient = {
  health(): Promise<HealthResponse>
  /** Google·Apple이 발급한 신원 토큰으로 로그인하고 받은 토큰을 저장한다. */
  login(provider: AuthProvider, idToken: string, options?: LoginOptions): Promise<AuthUser>
  /**
   * 액세스 토큰을 새로 받는다. 보통은 직접 부를 필요가 없다 — 요청이
   * `ACCESS_TOKEN_EXPIRED` 를 받으면 알아서 갱신하고 다시 보낸다.
   *
   * 서버가 갱신을 거부하면 저장한 토큰을 지우고 그 오류를 던진다.
   */
  refresh(): Promise<void>
  /**
   * 갱신 토큰을 폐기하고 저장한 토큰을 지운다. 서버 호출이 실패해도 토큰은 지우고,
   * 그 오류를 던진다 — 서버에는 갱신 토큰이 살아 있을 수 있다는 뜻이다.
   */
  logout(): Promise<void>
  /**
   * URL을 저장한다. 새로 저장했으면 `status: 'created'`, 이미 저장한 URL이면
   * `status: 'duplicate'` 와 기존 콘텐츠를 돌려준다 — 중복은 오류가 아니다.
   *
   * 페이지를 직접 볼 수 있는 클라이언트는 제목·설명·본문·대표 이미지를 함께 보낸다.
   * 상한(`CONTENT_SAVE_LIMITS`)을 넘으면 서버가 자르지 않고 거부하므로 잘라서 보낸다.
   *
   * http(s) 주소가 아니면 `VALIDATION_FAILED` 코드의 `ApiError` 를 던진다.
   */
  saveContent(request: CreateContentRequest): Promise<CreateContentResponse>
  /**
   * 내 콘텐츠를 저장일 최근순으로 한 페이지 받는다. 다음 페이지는 응답의 `nextCursor` 를
   * `cursor` 로 넘긴다. `nextCursor` 가 null이면 끝이다.
   *
   * `linkState: 'dead'` 를 주면 링크 소멸로 분류된 콘텐츠만 오고(정리 화면), 응답의 `total` 에
   * 그 전체 개수가 실린다. 소멸인지는 서버가 정한다 — 클라이언트는 다시 판정하지 않는다.
   */
  listContents(query?: ListContentsQuery): Promise<ListContentsResponse>
  /**
   * 가져온 폴더의 목록과 폴더마다의 보관함 콘텐츠 수. `path` 를 `listContents({ folder })` 에
   * 넣으면 그 폴더의 콘텐츠만 온다.
   */
  listImportedFolders(): Promise<ListImportedFoldersResponse>
  /**
   * 내 콘텐츠 하나를 받는다. 처리 상태가 바뀌었는지 다시 확인할 때 쓴다.
   *
   * 없거나 내 것이 아니거나 휴지통에 있으면 `NOT_FOUND` 코드의 `ApiError` 를 던진다.
   */
  getContent(id: string): Promise<Content>
  /**
   * 콘텐츠를 휴지통으로 보낸다. 바뀐 콘텐츠를 돌려준다. 이미 휴지통이면 그대로 돌려준다.
   * 휴지통의 콘텐츠는 `listContents({ archiveState: 'trashed' })` 로만 다시 받는다.
   *
   * 없거나 내 것이 아니면 `NOT_FOUND` 코드의 `ApiError` 를 던진다.
   */
  trashContent(id: string): Promise<Content>
  /**
   * 휴지통의 콘텐츠를 보관함으로 되돌린다. 바뀐 콘텐츠를 돌려준다. 휴지통이 아니면
   * 그대로 돌려준다.
   *
   * 없거나 내 것이 아니면 `NOT_FOUND` 코드의 `ApiError` 를 던진다.
   */
  restoreContent(id: string): Promise<Content>
  /**
   * 링크 소멸(`linkState: 'dead'`)인 콘텐츠의 생존을 다시 확인해 달라고 청한다. 사용자가 그
   * 콘텐츠의 원문을 열었을 때 부른다. 확인은 서버가 나중에 하고(10분 안팎), 살아 있으면
   * 링크 상태가 `ok` 로 돌아온다 — 응답은 요청한 때의 콘텐츠다. 링크 소멸이 아니면 아무
   * 일도 일어나지 않는다.
   *
   * 없거나 내 것이 아니면 `NOT_FOUND` 코드의 `ApiError` 를 던진다.
   */
  requestLinkCheck(id: string): Promise<Content>
  /**
   * 콘텐츠에 한 줄 메모를 달거나 고친다 (1~200자, 줄바꿈 없음). 바뀐 콘텐츠를 돌려준다.
   * 메모는 검색 대상이다. 없거나 내 것이 아니거나 휴지통에 있으면 `NOT_FOUND` 를 던진다.
   */
  saveNote(id: string, note: string): Promise<Content>
  /**
   * Chrome이 내보낸 북마크 HTML 파일의 내용을 올려 URL들을 한 번에 등록한다. 등록은 이
   * 요청 안에서 끝나고, 결과(등록·중복·건너뜀 수)를 돌려준다.
   *
   * 형식이 아닌 파일은 `NOT_BOOKMARKS_FILE`, 가져올 주소가 없으면 `NO_BOOKMARKS_FOUND`
   * 코드의 `ApiError` 를 던진다.
   */
  createImport(html: string): Promise<Import>
  /** 가져오기의 결과와 진행 상태. `processed` 가 `registered` 에 닿으면 처리가 끝난 것이다. */
  getImport(id: string): Promise<Import>
  /**
   * 서버를 거치지 않는 행동을 알린다 (검색 결과에서 원문을 연 것, 정리 화면 진입). 지표를 위한
   * 기록이므로 부르는 쪽은 실패를 사용자에게 보이지 않는다.
   */
  recordEvent(event: RecordEventRequest): Promise<void>
  /**
   * 문의를 보낸다 (내용은 앞뒤 공백을 떼고 1~2000자). 보낸 계정은 로그인한 계정이고, 답은
   * 운영자가 그 계정의 이메일로 보낸다. `client` 는 부르는 앱의 종류, `appVersion` 은 그
   * 버전이다(모르면 생략). 접수된 문의의 ID를 돌려준다.
   *
   * 거부되면 `VALIDATION_FAILED` 코드의 `ApiError` 를 던지고, `details[0].code` 가 빈 문의는
   * `too_small`, 긴 문의는 `too_big` 이다. 짧은 시간에 너무 많이 보내면 `RATE_LIMITED` 다.
   * 실패하면 부르는 쪽은 쓴 내용을 지우지 않는다.
   */
  sendInquiry(inquiry: CreateInquiryRequest): Promise<CreateInquiryResponse>
  /**
   * 이 기기를 로그인한 계정의 푸시 수신 기기로 등록한다 (resurfacing.md RES-7). `token` 은
   * Expo 푸시 토큰이다. 몇 번을 불러도 한 번 등록한 것과 같다 — 토큰은 바뀔 수 있으므로 앱은
   * 켜질 때마다 다시 부른다. 알림 권한을 허용한 기기에서만 부른다.
   */
  registerPushDevice(token: string, platform: PushPlatform): Promise<void>
  /**
   * 이 기기의 푸시 등록을 지운다 (로그아웃, 알림 권한 회수). 등록이 없어도 성공이다.
   * 로그인이 필요하므로 로그아웃할 때는 `logout()` 보다 먼저 부른다.
   */
  removePushDevice(token: string): Promise<void>
  /** 내 계정 정보: 이름(없으면 null), 이메일, 요금제 이름. */
  getAccount(): Promise<Account>
  /**
   * 내 요금제, 체험의 남은 날, AI 처리 수와 한도. `trial` 은 체험 중일 때만, `ai` 는
   * 체험·유료일 때만 있다(읽기 전용 계정은 null). 한도는 서버가 집행하고 이 값은 표시용이다.
   */
  getPlanStatus(): Promise<PlanStatus>
  /**
   * 결제 화면에 필요한 공개 설정: 결제가 열려 있는지, 가격 표시 글자, 웹 결제(Paddle)와 앱 내
   * 결제(RevenueCat SDK)에 넣을 공개 값. 로그인 없이 받는다.
   */
  getBillingConfig(): Promise<BillingConfig>
  /**
   * 결제를 마친 직후에 부른다. 서버가 결제 서비스에서 내 구독을 다시 읽어 요금제를 맞추고
   * `getPlanStatus()` 와 같은 모양으로 답한다.
   *
   * 결제 서비스가 방금 끝난 결제를 아직 모를 수 있다 — `plan` 이 `paid` 가 아니면 몇 초
   * 간격으로 몇 번 더 부른다. 그래도 아니면 서버가 웹훅으로 곧 맞춘다.
   *
   * 서버에 결제가 설정되지 않았으면 `BILLING_NOT_CONFIGURED`, 결제 서비스가 답하지 않으면
   * `BILLING_PROVIDER_FAILED` 코드의 `ApiError` 를 던진다. 너무 자주 부르면 `RATE_LIMITED` 다.
   */
  syncSubscription(): Promise<PlanStatus>
  /**
   * 내 이름을 고친다 (앞뒤 공백을 떼고 1~50자). 바뀐 계정 정보를 돌려준다.
   *
   * 거부되면 `VALIDATION_FAILED` 코드의 `ApiError` 를 던지고, `details[0].code` 가
   * 빈 이름은 `too_small`, 긴 이름은 `too_big` 이다.
   */
  updateAccountName(name: string): Promise<Account>
  /**
   * 지금 보여 주는 화면 언어를 서버에 알린다 (`ko` / `en`). 이후에 만드는 요약부터 이
   * 언어다. 앱을 열 때마다 불러도 된다. 바뀐 계정 정보를 돌려준다.
   */
  updateAccountLocale(locale: Locale): Promise<Account>
  /**
   * 내 데이터를 내보낸다: 보관함의 콘텐츠 전부(링크, 제목, 저장일, 메모, 요약). 휴지통의
   * 콘텐츠는 없다. 돌려받은 값을 그대로 JSON 파일로 저장하면 된다.
   */
  exportData(): Promise<DataExport>
  /**
   * 계정과 데이터를 지운다. `email` 은 확인으로 사용자가 입력한 계정 이메일이다. 바로
   * 지워지고 되돌릴 수 없다. 성공하면 이 기기의 토큰도 지운다 — 로그아웃된 상태가 된다.
   * 쿠키 방식(웹)이면 브라우저의 갱신 토큰 쿠키도 서버의 응답으로 지워진다.
   *
   * 이메일이 계정의 것과 다르면 `ACCOUNT_EMAIL_MISMATCH` 코드의 `ApiError` 를 던지고
   * 아무것도 지워지지 않는다.
   */
  deleteAccount(email: string): Promise<void>
  /** 콘텐츠의 메모를 지운다. 바뀐 콘텐츠를 돌려준다. 메모가 없어도 오류가 아니다. */
  deleteNote(id: string): Promise<Content>
  /**
   * 재노출 설정: 빈도, 재노출에 포함한 가져온 폴더, 시간대. 정한 적이 없으면 빈도는
   * `thrice_weekly`(주 3회), 시간대는 null이다.
   */
  getResurfacingSettings(): Promise<ResurfacingSettings>
  /**
   * 재노출 설정을 바꾼다. 보낸 항목만 바뀌고 바뀐 설정 전체가 돌아온다. 다음 회차부터
   * 반영된다.
   *
   * - `frequency: 'off'` 는 재노출을 끈다.
   * - `includedFolders` 는 통째로 바꾼다 — `listImportedFolders()` 가 준 `path` 들을 넣는다.
   * - `timezone` 은 기기의 시간대다(`Intl.DateTimeFormat().resolvedOptions().timeZone`).
   *   회차가 그 시간대의 오전 8시에 만들어진다. 앱을 열 때 보내 둔다.
   * - `emailEnabled` 는 회차를 이메일로도 받을지다. 기본은 꺼짐이다.
   */
  updateResurfacingSettings(patch: UpdateResurfacingSettingsRequest): Promise<ResurfacingSettings>
  /**
   * 콘텐츠 하나의 재노출을 중단하거나(`false`) 포함시킨다(`true`). 바뀐 콘텐츠를 돌려준다.
   * 폴더 설정보다 이것이 먼저다. 없거나 내 것이 아니거나 휴지통에 있으면 `NOT_FOUND`.
   */
  setContentResurfacing(id: string, included: boolean): Promise<Content>
  /**
   * 홈의 "오늘의 재노출": 가장 최근 회차와 그 가운데 아직 처리하지 않은 카드(최대 5개).
   *
   * `round` 가 null이면 회차가 만들어진 적이 없고(안내를 보인다), `round` 가 있는데 `cards` 가
   * 비었으면 이번 회차를 모두 처리한 것이다(마쳤다는 화면을 보인다).
   */
  getResurfacingFeed(): Promise<ResurfacingFeed>
  /**
   * 재노출 카드에서 한 일을 알린다. 바뀐 콘텐츠를 돌려준다.
   *
   * - `open` 원문을 열었다, `view` 자세히 보기를 열었다 — 카드는 피드에 남는다.
   * - `snooze` 나중에 다시 보기(7일 뒤부터 다시 후보), `stop` 재노출 중단, `trash` 삭제하기 —
   *   카드가 피드에서 빠진다. 같은 요청을 다시 보내도 오류가 아니다.
   *
   * 회차에 들어간 적 없는 콘텐츠면 `NOT_FOUND` 코드의 `ApiError` 를 던진다.
   */
  actOnResurfacingCard(contentId: string, action: ResurfacingCardAction): Promise<Content>
  /**
   * 처리한 재노출 카드(`snooze`·`stop`·`trash`)를 처리하기 전으로 되돌린다. 되돌린 카드를
   * 돌려주고, 그 카드는 피드에 다시 나온다.
   *
   * 처리한 적 없는 카드면 아무것도 바꾸지 않고 그 카드를 준다 — 같은 요청을 다시 보내도 오류가
   * 아니다. 던지는 `ApiError` 의 코드:
   *
   * - `RESURFACING_ROUND_PASSED` 지나간 회차의 카드다. 되돌릴 수 없다.
   * - `RESURFACING_CARD_IN_TRASH` 콘텐츠가 휴지통에 있다. 먼저 복구해야 한다.
   * - `NOT_FOUND` 회차에 들어간 적 없는 콘텐츠다.
   */
  undoResurfacingCard(contentId: string): Promise<ResurfacingCard>
  /**
   * 여러 콘텐츠를 한 번에 휴지통으로 보낸다 (최대 100개). 없거나 내 것이 아닌 ID는
   * `notFound` 로 돌아오고 나머지는 삭제된다. 되돌릴 때는 `restoreContent` 를 하나씩 부른다.
   */
  trashContents(ids: string[]): Promise<BulkTrashResponse>
  /**
   * 휴지통의 콘텐츠를 완전히 지운다. 본문·요약도 함께 지워지고 되돌릴 수 없다.
   *
   * 휴지통에 있지 않으면 `NOT_IN_TRASH`(먼저 `trashContent` 로 삭제한다), 없거나 내 것이
   * 아니면 `NOT_FOUND` 코드의 `ApiError` 를 던진다.
   */
  deleteContent(id: string): Promise<void>
  /** 내 휴지통의 콘텐츠를 모두 완전히 지운다. 지운 개수를 돌려준다. 되돌릴 수 없다. */
  emptyTrash(): Promise<EmptyTrashResponse>
  /**
   * 내 콘텐츠를 키워드로 찾는다. 검색어를 공백으로 나눈 단어가 모두 들어 있는 콘텐츠가
   * 관련도순으로 온다. 대상은 제목, 주소·도메인, 설명, 본문이고 휴지통은 빠진다.
   *
   * 결과마다 일치한 곳(`matches`)이 온다 — `text` 의 `ranges` 구간을 강조해 보여준다.
   * 일치가 없으면 `items` 가 빈 배열이다. 다음 페이지는 같은 검색어에 응답의 `nextCursor` 를
   * `cursor` 로 넘긴다.
   *
   * 검색어가 비었거나 상한(`SEARCH_QUERY_MAX_LENGTH`, `SEARCH_MAX_TERMS`)을 넘으면
   * `VALIDATION_FAILED` 코드의 `ApiError` 를 던진다.
   */
  searchContents(request: SearchRequest): Promise<SearchResponse>
  /**
   * 대기 명단 설문 응답을 저장한다. 로그인이 필요 없고 액세스 토큰을 보내지 않는다.
   *
   * `id` 는 호출하는 쪽이 만든 UUID다. 매번 지금까지의 답 전체를 보낸다 — 서버는 없으면
   * 만들고 있으면 덮어쓴다. 저장된 내용은 돌려받지 않는다.
   *
   * 요청이 너무 잦으면 `RATE_LIMITED` 코드의 `ApiError` 를 던진다.
   */
  saveWaitlistResponse(id: string, request: SaveWaitlistResponseRequest): Promise<void>
}

type RequestInitLike = {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  body?: unknown
  /** 액세스 토큰을 붙이고, 만료됐으면 갱신 후 다시 보낸다. */
  authenticated?: boolean
  /** 쿠키를 실어 보낸다. 쿠키 방식의 `/auth/*` 요청만. */
  withCookies?: boolean
  /** 예외로 바꾸지 않고 본문을 파싱할 상태 코드. */
  acceptedStatuses?: readonly number[]
  /** 이 요청만의 제한 시간. 없으면 클라이언트의 것을 쓴다. */
  timeoutMs?: number
}

/** RN에 `AbortSignal.timeout` 이 없을 수 있어 직접 만든다. */
function timeoutSignal(ms: number): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  return { signal: controller.signal, clear: () => clearTimeout(timer) }
}

function memoryTokenStore(): TokenStore {
  let tokens: AuthTokens | null = null
  return {
    get: () => tokens,
    set: (next) => {
      tokens = next
    },
  }
}

/**
 * 네 클라이언트(웹·확장·iOS·Android)가 공유하는 유일한 HTTP 경로.
 *
 * `fetch` 외의 플랫폼 API를 쓰지 않는다 — React Native 번들러가 깨지지 않게
 * 하는 조건이다. 이 함수가 던지는 것은 언제나 `ApiError` 다.
 */
export function createApiClient(options: ApiClientOptions): ApiClient {
  const base = options.baseUrl.replace(/\/+$/, '')
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const store = options.tokenStore ?? memoryTokenStore()
  const cookieSession = options.session === 'cookie'

  /** 저장소가 던지는 것도 ApiError로 바꾼다 — "ApiError만 던진다"를 지키기 위해서다. */
  async function saveTokens(tokens: AuthTokens | null): Promise<void> {
    try {
      await store.set(tokens)
    } catch (cause) {
      throw new ApiError({
        code: ERROR_CODES.NETWORK,
        message: '토큰을 저장할 수 없습니다',
        status: null,
        cause,
      })
    }
  }

  /** 요청 한 번. 응답의 상태와 본문 문자열까지만 책임진다. */
  async function send(
    path: string,
    init: RequestInitLike,
  ): Promise<{ status: number; ok: boolean; text: string }> {
    const { signal, clear } = timeoutSignal(init.timeoutMs ?? timeoutMs)

    let response: Response
    try {
      // 헤더 조립도 이 안에 둔다. Headers는 Latin-1 밖 문자를 담은 토큰에
      // TypeError를 던지는데, 그것이 밖으로 새면 "ApiError만 던진다"가 거짓이 된다.
      const headers = new Headers({ accept: 'application/json' })
      if (init.authenticated) {
        const tokens = await store.get()
        if (tokens) headers.set('authorization', `Bearer ${tokens.accessToken}`)
      }
      if (init.body !== undefined) headers.set('content-type', 'application/json')

      response = await fetch(`${base}${path}`, {
        method: init.method ?? 'GET',
        headers,
        signal,
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        ...(init.withCookies ? { credentials: 'include' as const } : {}),
      })
    } catch (cause) {
      throw new ApiError({
        code: ERROR_CODES.NETWORK,
        message: '서버에 연결할 수 없습니다',
        status: null,
        cause,
      })
    } finally {
      clear()
    }

    try {
      return { status: response.status, ok: response.ok, text: await response.text() }
    } catch (cause) {
      throw new ApiError({
        code: ERROR_CODES.MALFORMED_RESPONSE,
        message: '응답 본문을 읽을 수 없습니다',
        status: response.status,
        cause,
      })
    }
  }

  /**
   * 요청·응답·에러 변환이 모두 여기 모인다. 엔드포인트가 늘어도 이 로직은
   * 복제되지 않는다. `schema` 가 null이면 본문 없는 응답(204)이다.
   */
  async function request<T>(
    path: string,
    schema: ZodType<T> | null,
    init: RequestInitLike = {},
  ): Promise<T> {
    let response = await send(path, init)

    // 만료일 때만, 한 번만 갱신하고 다시 보낸다. 다시 보낸 요청이 또 만료라고 하면
    // 그대로 던진다 — 시계가 어긋난 서버를 상대로 끝없이 돌지 않는다.
    if (init.authenticated && isAccessTokenExpired(response)) {
      await refresh()
      response = await send(path, init)
    }

    if (!response.ok && !init.acceptedStatuses?.includes(response.status)) {
      throw toApiError(response.text, response.status)
    }

    if (schema === null) return undefined as T
    return parseBody(response.text, schema, response.status)
  }

  /** 진행 중인 갱신. 동시에 만료를 만난 요청들이 갱신을 한 번만 보내게 한다. */
  let refreshing: Promise<void> | null = null

  function refresh(): Promise<void> {
    refreshing ??= doRefresh().finally(() => {
      refreshing = null
    })
    return refreshing
  }

  async function doRefresh(): Promise<void> {
    let current: AuthTokens | null
    try {
      current = await store.get()
    } catch (cause) {
      throw new ApiError({
        code: ERROR_CODES.NETWORK,
        message: '토큰을 읽을 수 없습니다',
        status: null,
        cause,
      })
    }

    const refreshToken = current?.refreshToken ?? null
    if (!cookieSession && refreshToken === null) {
      // 보낼 갱신 토큰이 없다. 서버에 물어볼 것도 없이 로그인이 필요하다.
      await saveTokens(null)
      throw new ApiError({
        code: ERROR_CODES.REFRESH_TOKEN_INVALID,
        message: '다시 로그인해 주세요',
        status: null,
      })
    }

    let refreshed
    try {
      refreshed = await request('/auth/refresh', refreshResponseSchema, {
        method: 'POST',
        body: refreshToken === null ? {} : { refreshToken },
        withCookies: cookieSession,
      })
    } catch (error) {
      // 서버가 거부했을 때만 토큰을 버린다. 연결 실패는 일시적일 수 있어, 그때
      // 지우면 지하철에서 로그아웃당한다.
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        await saveTokens(null)
      }
      throw error
    }

    await saveTokens({ accessToken: refreshed.accessToken, refreshToken })
  }

  async function login(
    provider: AuthProvider,
    idToken: string,
    options: LoginOptions = {},
  ): Promise<AuthUser> {
    const name = options.name?.slice(0, LOGIN_NAME_MAX_LENGTH)
    const response = await request('/auth/login', loginResponseSchema, {
      method: 'POST',
      body: {
        provider,
        idToken,
        session: cookieSession ? 'cookie' : 'body',
        ...(name ? { name } : {}),
      },
      withCookies: cookieSession,
    })

    await saveTokens({ accessToken: response.accessToken, refreshToken: response.refreshToken })
    return response.user
  }

  async function logout(): Promise<void> {
    let refreshToken: string | null = null
    try {
      refreshToken = (await store.get())?.refreshToken ?? null
    } catch {
      // 읽지 못해도 로그아웃은 끝까지 한다.
    }

    try {
      // 본문 방식인데 갱신 토큰이 없으면 서버에 폐기할 것이 없다.
      if (cookieSession || refreshToken !== null) {
        await request('/auth/logout', null, {
          method: 'POST',
          body: refreshToken === null ? {} : { refreshToken },
          withCookies: cookieSession,
        })
      }
    } finally {
      await saveTokens(null)
    }
  }

  /** 보관 상태를 바꾸는 동작. 본문이 없고 바뀐 콘텐츠가 온다. */
  const contentAction = (
    id: string,
    action: 'trash' | 'restore' | 'link-check',
  ): Promise<Content> =>
    request(`/contents/${encodeURIComponent(id)}/${action}`, contentSchema, {
      method: 'POST',
      authenticated: true,
    })

  return {
    health: () =>
      request('/health', healthResponseSchema, {
        authenticated: true,
        acceptedStatuses: HEALTH_ACCEPTED_STATUSES,
      }),
    login,
    refresh,
    logout,
    saveContent: (body) =>
      request('/contents', createContentResponseSchema, {
        method: 'POST',
        body,
        authenticated: true,
      }),
    listContents: (query = {}) => {
      const params = new URLSearchParams()
      if (query.limit !== undefined) params.set('limit', String(query.limit))
      if (query.cursor !== undefined) params.set('cursor', query.cursor)
      if (query.archiveState !== undefined) params.set('archiveState', query.archiveState)
      if (query.sort !== undefined) params.set('sort', query.sort)
      if (query.folder !== undefined) params.set('folder', query.folder)
      if (query.linkState !== undefined) params.set('linkState', query.linkState)
      const search = params.toString()

      return request(`/contents${search ? `?${search}` : ''}`, listContentsResponseSchema, {
        authenticated: true,
      })
    },
    listImportedFolders: () =>
      request('/contents/folders', listImportedFoldersResponseSchema, { authenticated: true }),
    getContent: (id) =>
      request(`/contents/${encodeURIComponent(id)}`, contentSchema, { authenticated: true }),
    trashContent: (id) => contentAction(id, 'trash'),
    restoreContent: (id) => contentAction(id, 'restore'),
    requestLinkCheck: (id) => contentAction(id, 'link-check'),
    // 검색어는 주소가 아니라 본문으로 보낸다 — 주소는 서버 로그에 남는다.
    searchContents: (body) =>
      request('/search', searchResponseSchema, { method: 'POST', body, authenticated: true }),
    createImport: (html) =>
      request('/imports', importSchema, {
        method: 'POST',
        body: { html },
        authenticated: true,
        timeoutMs: IMPORT_TIMEOUT_MS,
      }),
    getImport: (id) =>
      request(`/imports/${encodeURIComponent(id)}`, importSchema, { authenticated: true }),
    recordEvent: (event) =>
      request('/events', null, { method: 'POST', body: event, authenticated: true }),
    sendInquiry: ({ message, client, appVersion }) =>
      request('/inquiries', createInquiryResponseSchema, {
        method: 'POST',
        body: { message, client, appVersion },
        authenticated: true,
      }),
    registerPushDevice: (token, platform) =>
      request('/push/devices', null, {
        method: 'PUT',
        body: { token, platform },
        authenticated: true,
      }),
    // 토큰은 주소가 아니라 본문으로 보낸다 — 주소는 서버 로그에 남는다.
    removePushDevice: (token) =>
      request('/push/devices/remove', null, {
        method: 'POST',
        body: { token },
        authenticated: true,
      }),
    getAccount: () => request('/me', accountSchema, { authenticated: true }),
    getPlanStatus: () => request('/me/plan', planStatusSchema, { authenticated: true }),
    getBillingConfig: () => request('/billing/config', billingConfigSchema),
    syncSubscription: () =>
      request('/billing/sync', planStatusSchema, {
        method: 'POST',
        authenticated: true,
        timeoutMs: BILLING_SYNC_TIMEOUT_MS,
      }),
    exportData: () => request('/me/export', dataExportSchema, { authenticated: true }),
    deleteAccount: async (email) => {
      await request('/me/delete', null, {
        method: 'POST',
        body: { email },
        authenticated: true,
        // 서버가 갱신 토큰 쿠키를 지우라고 답한다. 쿠키를 싣는 요청이어야 브라우저가 따른다.
        withCookies: cookieSession,
      })
      await saveTokens(null)
    },
    updateAccountName: (name) =>
      request('/me/name', accountSchema, { method: 'PUT', body: { name }, authenticated: true }),
    updateAccountLocale: (locale) =>
      request('/me/locale', accountSchema, {
        method: 'PUT',
        body: { locale },
        authenticated: true,
      }),
    saveNote: (id, note) =>
      request(`/contents/${encodeURIComponent(id)}/note`, contentSchema, {
        method: 'PUT',
        body: { note },
        authenticated: true,
      }),
    getResurfacingSettings: () =>
      request('/resurfacing/settings', resurfacingSettingsSchema, { authenticated: true }),
    updateResurfacingSettings: (patch) =>
      request('/resurfacing/settings', resurfacingSettingsSchema, {
        method: 'PUT',
        body: patch,
        authenticated: true,
      }),
    setContentResurfacing: (id, included) =>
      request(`/contents/${encodeURIComponent(id)}/resurfacing`, contentSchema, {
        method: 'PUT',
        body: { included },
        authenticated: true,
      }),
    getResurfacingFeed: () =>
      request('/resurfacing/feed', resurfacingFeedSchema, { authenticated: true }),
    actOnResurfacingCard: (contentId, action) =>
      request(`/resurfacing/cards/${encodeURIComponent(contentId)}/${action}`, contentSchema, {
        method: 'POST',
        authenticated: true,
      }),
    undoResurfacingCard: (contentId) =>
      request(
        `/resurfacing/cards/${encodeURIComponent(contentId)}/action`,
        undoResurfacingCardResponseSchema,
        { method: 'DELETE', authenticated: true },
      ),
    deleteNote: (id) =>
      request(`/contents/${encodeURIComponent(id)}/note`, contentSchema, {
        method: 'DELETE',
        authenticated: true,
      }),
    trashContents: (ids) =>
      request('/contents/bulk-trash', bulkTrashResponseSchema, {
        method: 'POST',
        body: { ids },
        authenticated: true,
      }),
    deleteContent: (id) =>
      request(`/contents/${encodeURIComponent(id)}`, null, {
        method: 'DELETE',
        authenticated: true,
      }),
    emptyTrash: () =>
      request('/contents/trash', emptyTrashResponseSchema, {
        method: 'DELETE',
        authenticated: true,
      }),
    saveWaitlistResponse: (id, body) =>
      request(`/waitlist/responses/${encodeURIComponent(id)}`, null, { method: 'PUT', body }),
  }
}

/** 401이고 코드가 `ACCESS_TOKEN_EXPIRED` 인가. 다른 401은 갱신으로 풀리지 않는다. */
function isAccessTokenExpired(response: { status: number; text: string }): boolean {
  if (response.status !== 401) return false
  const body = safeJsonParse(response.text)
  const parsed = body === undefined ? null : apiErrorBodySchema.safeParse(body)
  return parsed?.success === true && parsed.data.error.code === ERROR_CODES.ACCESS_TOKEN_EXPIRED
}

/** 에러 응답 본문을 ApiError로 바꾼다. 본문이 계약을 안 지키면 MALFORMED_RESPONSE. */
function toApiError(text: string, status: number): ApiError {
  const body = safeJsonParse(text)
  const parsed = body === undefined ? null : apiErrorBodySchema.safeParse(body)

  if (!parsed?.success) {
    return new ApiError({
      code: ERROR_CODES.MALFORMED_RESPONSE,
      message: `서버가 예상 밖의 응답을 보냈습니다 (HTTP ${status})`,
      status,
    })
  }

  return new ApiError({
    code: parsed.data.error.code,
    message: parsed.data.error.message,
    status,
    details: parsed.data.error.details,
  })
}

/** 성공 응답 본문을 계약에 맞춰 파싱한다. Zod·구문 오류는 밖으로 새지 않는다. */
function parseBody<T>(text: string, schema: ZodType<T>, status: number): T {
  const body = safeJsonParse(text)
  const parsed = body === undefined ? null : schema.safeParse(body)

  if (!parsed?.success) {
    throw new ApiError({
      code: ERROR_CODES.MALFORMED_RESPONSE,
      message: `서버 응답이 계약과 맞지 않습니다 (HTTP ${status})`,
      status,
      details: parsed?.error.issues,
    })
  }

  return parsed.data
}

/** 파싱에 실패하면 undefined. JSON 본문이 `undefined` 일 수는 없으므로 안전한 신호다. */
function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}
