import { sql, type SQL } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  vector,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'

/**
 * 재노출 빈도 (resurfacing.md RES-6): 끄기 / 주 1회 / 주 3회 / 매일. 같은 목록이
 * `@rebomi/core` 의 `RESURFACING_FREQUENCIES` 에 있다 — 어긋나면 apps 의 타입체크가 잡는다.
 */
export const RESURFACING_FREQUENCIES = ['off', 'weekly', 'thrice_weekly', 'daily'] as const
/** 화면 언어. 같은 목록이 `@rebomi/core` 의 `LOCALES` 에 있다. */
export const LOCALES = ['ko', 'en'] as const
/** 콘텐츠별로 사용자가 직접 정한 재노출 여부: 포함 / 중단. */
export const RESURFACING_CHOICES = ['included', 'stopped'] as const
/** 재노출 카드를 처리한 액션: 나중에 다시 보기 / 재노출 중단 / 삭제하기. */
export const RESURFACING_CARD_ACTIONS = ['snoozed', 'stopped', 'trashed'] as const
/**
 * 회차의 이메일 발송 상태 (resurfacing.md RES-8).
 * - `none`: 보내지 않는 회차 — 만들 때 수신 동의가 없었다.
 * - `pending`: 보낼 차례를 기다린다. 보내다 실패해 다시 시도할 것도 여기다.
 * - `sending`: 한 실행이 맡아 보내는 중이다. 다른 실행은 건드리지 않는다.
 * - `sent`: 보냈다.
 * - `failed`: 시도 횟수를 다 써서 그만뒀다.
 */
export const RESURFACING_EMAIL_STATUSES = ['none', 'pending', 'sending', 'sent', 'failed'] as const

/**
 * 한 회차를 한 기기에 푸시로 알리는 일의 상태 (resurfacing.md RES-7).
 *
 * - `pending`: 보낼 차례다. 실패해 다시 시도를 기다리는 것도 여기다.
 * - `sending`: 한 실행이 맡아 보내는 중이다. 다른 실행은 건드리지 않는다.
 * - `sent`: Expo가 받았다.
 * - `failed`: 그만뒀다 — 시도 횟수를 다 썼거나, 갔는지 알 수 없어 다시 보내지 않는다.
 * - `skipped`: 보내지 않기로 했다 — 알릴 콘텐츠가 남지 않았거나 기기가 다른 계정으로 옮겨졌다.
 */
export const RESURFACING_PUSH_STATUSES = [
  'pending',
  'sending',
  'sent',
  'failed',
  'skipped',
] as const

/**
 * 계정. 이메일은 제공자가 검증한 것만, 소문자로 넣는다.
 */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull().unique(),
    /** 사용자가 보는 자기 이름 (mypage.md MY-2~3). 없으면 null이다. 다른 사용자에게 보이지 않는다. */
    name: text('name'),
    /**
     * 기기가 알려 준 IANA 시간대 (`Asia/Seoul`). 재노출 회차를 그 시간대의 오전 8시에 만든다.
     * 아직 받지 못했으면 null이고 기본 시간대로 본다.
     */
    timezone: text('timezone'),
    /** 재노출 빈도 (resurfacing.md RES-6). 기본은 주 3회다. */
    resurfacingFrequency: text('resurfacing_frequency', { enum: RESURFACING_FREQUENCIES })
      .notNull()
      .default('thrice_weekly'),
    /**
     * 재노출 회차를 이메일로도 받겠다는 동의 (resurfacing.md RES-8). 기본은 꺼짐이고 사용자가
     * 재노출 설정에서 켠다. 재노출 빈도와는 다른 축이다 — 재노출을 꺼도 이 값은 남는다.
     */
    resurfacingEmailEnabled: boolean('resurfacing_email_enabled').notNull().default(false),
    /**
     * 체험이 시작된 시각 (billing.md BILL-5). 가입할 때 정해지고 14일 뒤에 체험이 끝난다.
     * 체험이 생기기 전에 가입한 계정은 이 컬럼이 생긴 시각부터 센다.
     */
    trialStartedAt: timestamp('trial_started_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * 화면 언어 (`ko` / `en`). 클라이언트가 알려 준다. 요약을 이 언어로 만든다
     * (summary.md SUM-2). 아직 받지 못했으면 null이고 한국어로 본다.
     */
    locale: text('locale', { enum: LOCALES }),
    /** 유료가 된 시각. 유료가 아니면 null이다. 결제가 넣고 구독이 끝나면 비운다. */
    paidSince: timestamp('paid_since', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'users_resurfacing_frequency_check',
      sql`${table.resurfacingFrequency} in ('off', 'weekly', 'thrice_weekly', 'daily')`,
    ),
    check('users_locale_check', sql`${table.locale} is null or ${table.locale} in ('ko', 'en')`),
  ],
)

/**
 * LLM 호출의 기록 — 건당 비용을 재기 위한 것이다 (summary.md §6, billing.md §8). 성공한
 * 호출마다 한 행이다. 본문도 요약도 싣지 않는다: 모델, 토큰 수, 비용뿐이다.
 * 콘텐츠나 계정이 지워져도 비용 기록은 남는다(참조만 비운다).
 */
export const llmCalls = pgTable(
  'llm_calls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    contentId: uuid('content_id').references(() => contents.id, { onDelete: 'set null' }),
    /** 무엇을 위한 호출인가. 지금은 `summary` 하나다. */
    purpose: text('purpose').notNull(),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    /** 비용. 100만분의 1달러 단위의 정수다. */
    costMicroUsd: integer('cost_micro_usd').notNull(),
    /**
     * 배치(Gemini Batch API)로 나간 호출인가 (billing.md BILL-6). 배치는 표준 가격의 절반이고
     * `cost_micro_usd` 는 그 가격으로 셈한 값이다.
     */
    batch: boolean('batch').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('llm_calls_created_at_idx').on(table.createdAt)],
)

/**
 * AI 처리(요약·임베딩) 수의 집계 (billing.md BILL-3). 사용자와 집계 기간마다 한 행이다.
 * 기간은 체험이면 `trial`, 유료면 UTC 기준의 달(`2026-12`)이다 — 달이 바뀌면 새 행이
 * 0부터 시작하므로 초기화하는 잡이 없다.
 */
export const aiUsage = pgTable(
  'ai_usage',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    period: text('period').notNull(),
    count: integer('count').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.period] }),
    check('ai_usage_count_check', sql`${table.count} >= 0`),
  ],
)

/** 로그인 수단 (account.md §4). */
export const AUTH_PROVIDERS = ['google', 'apple'] as const

/*
 * 콘텐츠의 상태 축 (architecture.md §4). 축마다 컬럼이 따로 있고 한 필드에 섞지 않는다.
 *
 * 같은 값 목록이 `@rebomi/api-contract` 의 content 스키마에도 있다. 두 패키지는
 * 서로 의존하지 않으므로(architecture.md §2), 어긋남은 행을 계약 타입으로 옮기는
 * apps/api 의 타입체크가 잡는다.
 */

/** 출처 경로. */
export const CONTENT_SOURCES = ['extension', 'mobile', 'web', 'import'] as const
/** 보관 상태: 보관함 / 휴지통. */
export const ARCHIVE_STATES = ['saved', 'trashed'] as const
/** 링크 상태: 정상 / 링크 소멸. 판정 전·일시 실패 값은 D-04 결정 뒤에 추가한다. */
export const LINK_STATES = ['ok', 'dead'] as const
/** 추출 수준: 본문 / 일부 / 메타데이터만. */
export const EXTRACTION_LEVELS = ['full', 'partial', 'metadata_only'] as const
/** AI 처리 상태(요약): 생성 중 / 완료 / 실패 / 본문 없음. */
export const SUMMARY_STATUSES = [
  'pending',
  'done',
  'failed',
  'no_content',
  /** 읽기 전용 계정이라 AI 처리를 하지 않았다 ("유료 기능"). 유료가 되면 처리한다. */
  'plan_required',
  /** AI 한도를 넘어 기다린다 ("한도 초과로 대기"). 한도가 돌아오면 처리한다. */
  'limit_waiting',
] as const
/**
 * 임베딩 처리 상태 (architecture.md §4). 요약 상태와 다른 축이고 사용자에게 보이지 않는다 —
 * 계약에 싣지 않는다.
 */
export const EMBEDDING_STATUSES = [
  /** 임베딩 잡이 큐에 있거나 곧 들어간다. */
  'pending',
  /** 청크와 벡터가 저장됐다. */
  'done',
  /** 다시 해도 같은 오류이거나 재시도를 다 썼다. */
  'failed',
  /** 임베딩할 글이 없다 (본문·제목·설명이 모두 없음). */
  'no_content',
  /**
   * 지금은 만들지 않는다: 읽기 전용 계정, 한도 초과, 휴지통, 링크 소멸, 이 컬럼이 생기기 전에
   * 저장됨. 큐에 잡이 없다 — `ai-backlog` 잡이 조건이 풀렸을 때 `pending` 으로 돌려 큐에 넣는다.
   */
  'waiting',
] as const
/**
 * 저장하는 벡터의 차원. 같은 값이 `@rebomi/core` 의 `EMBEDDING_DIMENSIONS` 에 있다 — 바꾸려면
 * 컬럼과 인덱스를 다시 만드는 마이그레이션이 필요하다.
 */
export const EMBEDDING_DIMENSIONS = 1024
/** 청크의 출처: 추출한 본문 / 제목·설명. 같은 목록이 `@rebomi/core` 에 있다. */
export const EMBEDDING_CHUNK_SOURCES = ['body', 'metadata'] as const
/** 서버 측 메타데이터 수집의 처리 상태: 처리 중 / 완료 / 실패. */
export const METADATA_STATUSES = ['pending', 'done', 'failed'] as const
/**
 * 본문이 어디서 왔는가 (summary.md §5): 저장한 쪽(확장·앱)이 보냄 `client` / 서버가 로그인 없이
 * 그 URL에서 직접 가져옴 `server`. 사용자 간 재사용(SUM-6)은 `server` 인 본문에서 만든 것만 한다.
 */
export const BODY_ORIGINS = ['client', 'server'] as const

/**
 * 값 목록을 DB의 check 제약으로 옮긴다. pg enum 대신 text + check 를 쓰는 이유는
 * 값 추가(D-04 등)가 제약 교체 한 번으로 끝나기 때문이다.
 */
const oneOf = (column: AnyPgColumn, values: readonly string[]): SQL =>
  sql`${column} in (${sql.raw(values.map((value) => `'${value}'`).join(', '))})`

/**
 * 저장한 콘텐츠. 사용자당 정규화 URL 하나.
 *
 * 본문은 `content_bodies` 에 따로 둔다. 요약·임베딩 컬럼은 각 기능의 Issue에서 추가한다.
 *
 * 키워드 검색 인덱스(`contents_search_idx`, `content_bodies_search_idx`)는 PGroonga
 * 인덱스라 여기 적을 수 없다. 마이그레이션 `0007_search_indexes`, `0012_content_note`(메모를 넣어 다시 만듦),
 * `0021_summary_search`(요약을 넣어 다시 만듦)에 직접 쓴
 * SQL로 있다.
 */
export const contents = pgTable(
  'contents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 사용자가 저장한 그대로의 URL. */
    url: text('url').notNull(),
    /** `core.normalizeUrl` 의 결과. 중복 판정의 기준이다. */
    normalizedUrl: text('normalized_url').notNull(),
    title: text('title'),
    /** 페이지가 스스로 밝힌 설명(og:description 등). 요약이 아니다. */
    description: text('description'),
    domain: text('domain').notNull(),
    imageUrl: text('image_url'),
    /** 사용자가 단 한 줄 메모 (library.md LIB-5). 없으면 null. 검색 대상이다. */
    note: text('note'),
    source: text('source', { enum: CONTENT_SOURCES }).notNull(),
    archiveState: text('archive_state', { enum: ARCHIVE_STATES }).notNull().default('saved'),
    /** 휴지통으로 보낸 시각. 휴지통에 있을 때만 값이 있다. 시간이 지나도 저절로 지워지지 않는다 (library.md §2). */
    trashedAt: timestamp('trashed_at', { withTimezone: true }),
    linkState: text('link_state', { enum: LINK_STATES }).notNull().default('ok'),
    /**
     * 링크 생존 확인 (import.md IMP-5). 처음 사라진 것(404·410·도메인 없음)을 본 시각. 소멸
     * 후보가 아니면 null이다. 판정은 `core.nextLinkWatch` 가 한다.
     */
    linkGoneSince: timestamp('link_gone_since', { withTimezone: true }),
    /** 그 뒤로 사라져 있음을 확인한 횟수 (0~3). 세 번째에 링크 소멸이 된다. */
    linkGoneChecks: integer('link_gone_checks').notNull().default(0),
    /** 다음에 생존을 확인할 시각. 확인할 것이 없으면 null. 워커의 주기 실행이 이 값으로 고른다. */
    linkNextCheckAt: timestamp('link_next_check_at', { withTimezone: true }),
    /** 마지막으로 생존을 확인한 시각. */
    linkCheckedAt: timestamp('link_checked_at', { withTimezone: true }),
    extractionLevel: text('extraction_level', { enum: EXTRACTION_LEVELS })
      .notNull()
      .default('metadata_only'),
    summaryStatus: text('summary_status', { enum: SUMMARY_STATUSES }).notNull().default('pending'),
    /** 요약의 첫 단계 "한눈에 보기": 1~3문장 (summary.md SUM-1). 요약이 끝나야 값이 있다. */
    summary: text('summary'),
    /**
     * 요약의 둘째 단계 "좀 더 보기": 핵심 포인트 3~5개 (summary.md SUM-7). 본문이 짧아 만들지
     * 않았으면 빈 배열이고, 요약이 없으면 null이다.
     */
    summaryPoints: jsonb('summary_points').$type<string[]>(),
    /** 요약을 만든 언어. 화면 언어를 바꿔도 이미 만든 요약은 다시 만들지 않는다. */
    summaryLanguage: text('summary_language', { enum: LOCALES }),
    metadataStatus: text('metadata_status', { enum: METADATA_STATUSES })
      .notNull()
      .default('pending'),
    /** 임베딩 처리 상태. 요약 상태와 섞지 않는다 (architecture.md §4). */
    embeddingStatus: text('embedding_status', { enum: EMBEDDING_STATUSES })
      .notNull()
      .default('pending'),
    /** 기본값이 출처에 따라 달라(resurfacing.md §5) DB 기본값을 두지 않는다. 넣는 쪽이 정한다. */
    resurfacingIncluded: boolean('resurfacing_included').notNull(),
    /**
     * 콘텐츠별로 사용자가 직접 정한 것 (resurfacing.md RES-3): 포함 / 중단. 정한 적이 없으면
     * null이고 폴더 포함 설정과 출처 기본값을 따른다. `resurfacing_included` 는 이 값과 폴더
     * 설정을 반영한 결과이고, 둘을 바꾸는 쪽(api)이 함께 맞춘다.
     */
    resurfacingChoice: text('resurfacing_choice', { enum: RESURFACING_CHOICES }),
    /** 마지막으로 재노출 회차에 들어간 시각. 한 번도 없으면 null. 회차를 저장할 때 함께 적는다. */
    lastResurfacedAt: timestamp('last_resurfaced_at', { withTimezone: true }),
    /**
     * 사용자가 재노출 카드에서 마지막으로 확인한 시각: 원문이나 자세히 보기를 열었거나 액션을
     * 했다. 확인한 뒤 7일은 다시 고르지 않는다 (resurfacing.md §5).
     */
    resurfacingConfirmedAt: timestamp('resurfacing_confirmed_at', { withTimezone: true }),
    /** 마지막으로 "나중에 다시 보기"를 누른 시각. 7일 뒤부터 다시 후보다. */
    resurfacingSnoozedAt: timestamp('resurfacing_snoozed_at', { withTimezone: true }),
    /** 저장일. 같은 URL을 다시 저장하면 지금으로 바뀐다 (capture.md §5). 목록의 정렬 기준이다. */
    savedAt: timestamp('saved_at', { withTimezone: true }).notNull().defaultNow(),
    /** 처음 저장한 날. 다시 저장해도 바뀌지 않는다. */
    firstSavedAt: timestamp('first_saved_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * 이 콘텐츠를 등록한 가져오기 (import.md). 직접 저장한 콘텐츠는 null. 가져오기 기록이
     * 지워져도 콘텐츠는 남는다.
     */
    importId: uuid('import_id').references((): AnyPgColumn => imports.id, { onDelete: 'set null' }),
    /**
     * 가져온 폴더 (import.md IMP-2). 북마크 파일의 폴더 경로를 바깥부터 ` / ` 로 이은 것.
     * 폴더 밖의 북마크와 직접 저장한 콘텐츠는 null.
     */
    importedFolder: text('imported_folder'),
  },
  (table) => [
    unique('contents_user_id_normalized_url_unique').on(table.userId, table.normalizedUrl),
    index('contents_user_id_saved_at_idx').on(table.userId, table.savedAt.desc()),
    // 가져오기의 진행 상태(처리 끝난 수)를 센다.
    index('contents_import_id_idx').on(table.importId),
    // 확인할 때가 된 링크를 고른다. 대부분의 행은 null이라 그 행들은 인덱스에 넣지 않는다.
    index('contents_link_next_check_at_idx')
      .on(table.linkNextCheckAt)
      .where(sql`${table.linkNextCheckAt} is not null`),
    check('contents_source_check', oneOf(table.source, CONTENT_SOURCES)),
    check('contents_archive_state_check', oneOf(table.archiveState, ARCHIVE_STATES)),
    // 삭제 시각은 휴지통에 있을 때만, 그리고 그때는 반드시 있다.
    check(
      'contents_trashed_fields_check',
      sql`(${table.archiveState} = 'trashed') = (${table.trashedAt} is not null)`,
    ),
    check('contents_link_state_check', oneOf(table.linkState, LINK_STATES)),
    check('contents_extraction_level_check', oneOf(table.extractionLevel, EXTRACTION_LEVELS)),
    check('contents_summary_status_check', oneOf(table.summaryStatus, SUMMARY_STATUSES)),
    check('contents_metadata_status_check', oneOf(table.metadataStatus, METADATA_STATUSES)),
    check('contents_embedding_status_check', oneOf(table.embeddingStatus, EMBEDDING_STATUSES)),
    check(
      'contents_resurfacing_choice_check',
      sql`${table.resurfacingChoice} is null or ${oneOf(table.resurfacingChoice, RESURFACING_CHOICES)}`,
    ),
  ],
)

/**
 * 콘텐츠에서 추출한 본문 텍스트. 콘텐츠당 하나.
 *
 * `contents` 와 가른 이유는 크기다 — 목록 질의가 수만 자짜리 본문을 함께 읽지 않게 한다.
 * 원본 HTML은 저장하지 않는다. 추출한 텍스트만 둔다 (architecture.md §8).
 */
export const contentBodies = pgTable(
  'content_bodies',
  {
    contentId: uuid('content_id')
      .primaryKey()
      .references(() => contents.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    /**
     * 본문의 출처. 기본은 `client` 다 — 넣는 쪽이 밝히지 않으면 재사용하지 않는 쪽으로 둔다.
     * `server` 는 콘텐츠 처리 잡이 직접 가져온 본문을 넣을 때만 쓴다. 이 컬럼이 생기기 전의
     * 본문은 어디서 왔는지 알 수 없어 `client` 다.
     */
    origin: text('origin', { enum: BODY_ORIGINS }).notNull().default('client'),
    extractedAt: timestamp('extracted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check('content_bodies_origin_check', oneOf(table.origin, BODY_ORIGINS))],
)

/**
 * 의미 검색용 청크와 그 임베딩 (search.md SRCH-2). 콘텐츠 하나에 여러 행이다.
 *
 * 다시 임베딩하면 그 콘텐츠의 행을 한 트랜잭션에서 전부 지우고 새로 넣는다 — 옛 청크와 새
 * 청크가 섞이지 않는다. 콘텐츠나 계정이 지워지면 함께 지워진다.
 */
export const contentChunks = pgTable(
  'content_chunks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    contentId: uuid('content_id')
      .notNull()
      .references(() => contents.id, { onDelete: 'cascade' }),
    /** 검색이 사용자로 먼저 거른다. 콘텐츠의 주인과 같다. */
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 콘텐츠 안에서의 순서. 0부터. */
    chunkIndex: integer('chunk_index').notNull(),
    source: text('source', { enum: EMBEDDING_CHUNK_SOURCES }).notNull(),
    /** 청크의 글. 검색이 일치한 구절로 보여 준다. 임베딩 입력에 붙인 제목은 들어 있지 않다. */
    text: text('text').notNull(),
    /** 본문에서의 위치 (JS 문자열의 `slice(start, end)` 기준). 제목·설명 청크는 그 글에서의 위치다. */
    startOffset: integer('start_offset').notNull(),
    endOffset: integer('end_offset').notNull(),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    /**
     * 벡터를 만든 모델 (`gemini-embedding-2`, `BAAI/bge-m3`). 모델이 다르면 벡터 공간이 달라
     * 서로 비교할 수 없다 — 검색은 검색어를 임베딩한 모델과 같은 행만 본다.
     */
    model: text('model').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('content_chunks_content_id_chunk_index_unique').on(table.contentId, table.chunkIndex),
    index('content_chunks_user_id_idx').on(table.userId),
    // 코사인 거리의 근사 최근접 이웃. 벡터는 길이 1로 맞춰 넣는다.
    index('content_chunks_embedding_idx').using('hnsw', table.embedding.op('vector_cosine_ops')),
    check('content_chunks_source_check', oneOf(table.source, EMBEDDING_CHUNK_SOURCES)),
  ],
)

/*
 * 사용자 간에 재사용하는 요약·임베딩 (summary.md SUM-6, §5 — 2026-11-30 결정).
 *
 * 서버가 로그인 없이 그 URL에서 직접 가져온 본문(`content_bodies.origin = 'server'`)으로 만든
 * 결과만 담는다. 저장한 쪽이 보낸 본문에서 나온 것은 넣지도 읽지도 않는다 — 워커의 요약·임베딩
 * 잡이 지킨다.
 *
 * **계정과 무관한 테이블이다.** `users` 도 `contents` 도 가리키지 않고, 사용자·콘텐츠 ID,
 * 주소, 본문을 싣지 않는다. 주소와 입력(제목·본문)은 SHA-256 해시로만 있다. 그래서 계정을
 * 지워도 남고(architecture.md §8), 만든 사용자가 떠난 뒤에도 다른 사용자가 쓴다.
 */

/**
 * 재사용하는 요약. 같은 주소·같은 언어·같은 입력에 한 행이다.
 *
 * 입력 해시가 열쇠에 있어서 페이지가 바뀌면(서버가 가져온 본문이 달라지면) 옛 요약이 나가지
 * 않는다 — 그 콘텐츠의 본문으로 만든 것과 같은 요약만 받는다.
 */
export const sharedSummaries = pgTable(
  'shared_summaries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** 정규화 URL의 SHA-256 (hex). 주소 자체는 두지 않는다 — 쿼리에 토큰이 있을 수 있다. */
    urlHash: text('url_hash').notNull(),
    /** 요약을 쓴 언어. 언어마다 따로 재사용한다. */
    language: text('language', { enum: LOCALES }).notNull(),
    /** 모델에 넣은 제목과 본문의 SHA-256 (hex). */
    inputHash: text('input_hash').notNull(),
    /** 요약 입력 규칙의 판 (`core.SUMMARY_CACHE_VERSION`). 규칙이 바뀌면 옛 행은 맞지 않는다. */
    version: integer('version').notNull(),
    summary: text('summary').notNull(),
    summaryPoints: jsonb('summary_points').$type<string[]>().notNull(),
    /** 요약을 만든 모델. 기록용이고 열쇠가 아니다. */
    model: text('model').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('shared_summaries_key_unique').on(
      table.urlHash,
      table.language,
      table.inputHash,
      table.version,
    ),
    check('shared_summaries_language_check', oneOf(table.language, LOCALES)),
  ],
)

/**
 * 재사용하는 임베딩 한 벌. 같은 주소·같은 입력·같은 모델·같은 청크 규칙에 한 행이고, 벡터는
 * `shared_embedding_chunks` 에 있다.
 */
export const sharedEmbeddings = pgTable(
  'shared_embeddings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    urlHash: text('url_hash').notNull(),
    inputHash: text('input_hash').notNull(),
    /** 벡터를 만든 모델. 모델이 다르면 벡터 공간이 달라 재사용할 수 없다. */
    model: text('model').notNull(),
    /** 청크 규칙의 판 (`core.EMBEDDING_CHUNKING_VERSION`). */
    chunkingVersion: integer('chunking_version').notNull(),
    /** 벡터의 수. 받는 쪽이 자기 본문을 나눈 청크 수와 같아야 쓴다. */
    chunkCount: integer('chunk_count').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('shared_embeddings_key_unique').on(
      table.urlHash,
      table.inputHash,
      table.model,
      table.chunkingVersion,
    ),
  ],
)

/**
 * 재사용하는 임베딩의 벡터. 청크의 글은 두지 않는다 — 받는 쪽이 자기 본문을 같은 규칙으로
 * 나누면 같은 청크가 나온다(입력 해시가 같다). 검색하지 않는 표라 벡터 인덱스가 없다.
 */
export const sharedEmbeddingChunks = pgTable(
  'shared_embedding_chunks',
  {
    sharedEmbeddingId: uuid('shared_embedding_id')
      .notNull()
      .references(() => sharedEmbeddings.id, { onDelete: 'cascade' }),
    chunkIndex: integer('chunk_index').notNull(),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.sharedEmbeddingId, table.chunkIndex] })],
)

/**
 * 제공자 신원. 한 계정에 Google·Apple 신원이 각각 붙을 수 있다 — 검증된 이메일이
 * 같으면 같은 계정이다 (account.md ACC-7).
 */
export const authIdentities = pgTable(
  'auth_identities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider', { enum: AUTH_PROVIDERS }).notNull(),
    /** 제공자가 준 사용자 식별자(`sub`). 이메일이 바뀌어도 변하지 않는다. */
    subject: text('subject').notNull(),
    /** 제공자가 알려 온 이메일. 계정의 이메일과 다를 수 있어 기록만 한다. */
    email: text('email'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('auth_identities_provider_subject_unique').on(table.provider, table.subject),
    index('auth_identities_user_id_idx').on(table.userId),
    check('auth_identities_provider_check', oneOf(table.provider, AUTH_PROVIDERS)),
  ],
)

/**
 * 지운 계정의 제공자 신원이 남긴 흔적 (billing.md BILL-8). 계정을 지우고 같은 제공자 계정으로
 * 다시 가입해 체험을 되풀이하는 것을 막는 데만 쓴다.
 *
 * 신원마다 한 행이고, 남는 것은 해시와 지운 계정의 체험 시작 시각뿐이다. 사용자 ID, 이메일,
 * 제공자 이름, 제공자가 준 식별자는 싣지 않는다 — 어느 계정도 가리키지 않으므로 `users` 를
 * 참조하지 않고, 계정 삭제에 딸려 지워지지도 않는다. 보관 기한이 없다(개인정보 처리방침에 적혀 있다).
 */
export const deletedIdentities = pgTable('deleted_identities', {
  /**
   * 제공자 이름과 제공자가 준 식별자의 HMAC-SHA256 (hex). 키는 서버 비밀 값에서 끌어낸다
   * (apps/api 의 `auth/deleted-identities.ts`) — DB만으로는 신원을 되찾거나 맞춰 볼 수 없다.
   */
  identityHash: text('identity_hash').primaryKey(),
  /** 지운 계정의 체험 시작 시각. 같은 신원으로 다시 가입한 계정이 이 값을 이어받는다. */
  trialStartedAt: timestamp('trial_started_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

/**
 * 갱신 토큰. 토큰 자체가 아니라 SHA-256 해시만 둔다 — DB가 새어도 토큰으로 쓸 수 없다.
 * 회전하지 않는다: 로그아웃(`revoked_at`)이나 만료 전까지 같은 토큰을 쓴다.
 */
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    /** 갱신에 쓸 때마다 뒤로 밀린다. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('refresh_tokens_user_id_idx').on(table.userId)],
)

/*
 * 대기 명단 랜딩의 설문 응답 (waitlist.md). 답은 화면 문구가 아니라 고정 키다.
 * 같은 값 목록이 `@rebomi/api-contract` 의 waitlist 스키마에도 있다 — 어긋남은
 * 요청을 행으로 옮기는 apps/api 의 타입체크가 잡는다.
 */

/** 지금 주로 하는 일. */
export const WAITLIST_OCCUPATIONS = [
  'studying',
  'employed',
  'freelance',
  'own_business',
  'creator',
  'other',
] as const
/** 저장할 때 그걸로 하고 싶은 것. */
export const WAITLIST_SAVE_INTENTS = [
  'learn',
  'work',
  'try',
  'enjoy',
  'reference',
  'other',
] as const
/** 저장한 것과 관련해 가장 답답한 점. */
export const WAITLIST_FRUSTRATIONS = [
  'forget',
  'cant_find',
  'too_many',
  'no_time',
  'never_use',
  'none',
  'other',
] as const
/** Rebomi가 한 가지를 도와준다면. */
export const WAITLIST_WANTED_HELPS = [
  'rediscover',
  'find',
  'pick',
  'use',
  'one_place',
  'other',
] as const
/** 방문자가 본 언어. */
export const WAITLIST_LOCALES = ['ko', 'en'] as const
/** 방문자가 본 헤드라인 (광고 소재). */
export const WAITLIST_HEADLINES = ['progress', 'forgot', 'scattered', 'find'] as const
/** 방문자가 본 첫 화면 그림 (광고 소재). `none` 은 글만이다. */
export const WAITLIST_HEROES = ['none', 'card', 'notice', 'phone'] as const

/**
 * 설문 응답 하나. 방문자가 답을 고를 때마다 같은 행을 갱신한다.
 *
 * - `id` 는 브라우저가 만든다. DB 기본값을 두지 않는다.
 * - 답하지 않은 질문과 내지 않은 이메일은 비어 있다. 어디까지 답했는지가 여기서 보인다.
 * - 이메일은 유일하지 않다. 같은 이메일로 여러 번 등록할 수 있다.
 * - 계정(`users`)과 무관하다. 이 이메일로 가입해도 연결하지 않는다.
 */
export const waitlistResponses = pgTable(
  'waitlist_responses',
  {
    id: uuid('id').primaryKey(),
    locale: text('locale', { enum: WAITLIST_LOCALES }).notNull(),
    headline: text('headline', { enum: WAITLIST_HEADLINES }).notNull(),
    hero: text('hero', { enum: WAITLIST_HEROES }).notNull(),
    occupation: text('occupation', { enum: WAITLIST_OCCUPATIONS }),
    /** `…Other` 는 그 질문의 답이 `other` 일 때 방문자가 직접 적은 글이다. */
    occupationOther: text('occupation_other'),
    saveIntent: text('save_intent', { enum: WAITLIST_SAVE_INTENTS }),
    saveIntentOther: text('save_intent_other'),
    frustration: text('frustration', { enum: WAITLIST_FRUSTRATIONS }),
    frustrationOther: text('frustration_other'),
    wantedHelp: text('wanted_help', { enum: WAITLIST_WANTED_HELPS }),
    wantedHelpOther: text('wanted_help_other'),
    /** 방문자가 타고 온 주소의 유입 파라미터 (waitlist.md WAIT-13). 없으면 null. */
    utmSource: text('utm_source'),
    utmMedium: text('utm_medium'),
    utmCampaign: text('utm_campaign'),
    /** 앞뒤 공백을 떼고 소문자로 넣는다. */
    email: text('email'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('waitlist_responses_locale_check', oneOf(table.locale, WAITLIST_LOCALES)),
    check('waitlist_responses_headline_check', oneOf(table.headline, WAITLIST_HEADLINES)),
    check('waitlist_responses_hero_check', oneOf(table.hero, WAITLIST_HEROES)),
    check('waitlist_responses_occupation_check', oneOf(table.occupation, WAITLIST_OCCUPATIONS)),
    check('waitlist_responses_save_intent_check', oneOf(table.saveIntent, WAITLIST_SAVE_INTENTS)),
    check('waitlist_responses_frustration_check', oneOf(table.frustration, WAITLIST_FRUSTRATIONS)),
    check('waitlist_responses_wanted_help_check', oneOf(table.wantedHelp, WAITLIST_WANTED_HELPS)),
  ],
)

/**
 * 사용자 행동 이벤트 (product.md §8, architecture.md §6). 지표는 이 표에서 집계한다.
 *
 * - `type` 은 `@rebomi/core` 의 `EVENT_TYPES` 다. 기능마다 종류가 늘어나므로 check 제약을
 *   두지 않는다.
 * - `content_id` 에는 참조 제약이 없다. 콘텐츠를 완전히 지워도 그 콘텐츠에 한 행동의
 *   기록은 남아야 한다.
 * - 본문, 검색어 원문, 제목, 주소는 `properties` 에 넣지 않는다 — 개수·순위·상태만 넣는다.
 * - 계정을 지우면 함께 지워진다. 1년이 지난 것은 지운다.
 */
export const events = pgTable(
  'events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    contentId: uuid('content_id'),
    properties: jsonb('properties')
      .$type<Record<string, string | number | boolean | null>>()
      .notNull()
      .default({}),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('events_user_id_occurred_at_idx').on(table.userId, table.occurredAt),
    index('events_type_occurred_at_idx').on(table.type, table.occurredAt),
  ],
)

/**
 * 북마크 가져오기 한 번 (import.md IMP-1, IMP-4).
 *
 * 등록은 요청 안에서 끝나므로 개수는 만들 때 정해진다:
 * `total = registered + duplicates + skipped`. 처리(메타데이터 수집)가 얼마나 끝났는지는
 * 저장하지 않고 `contents.import_id` 로 그때그때 센다.
 */
export const imports = pgTable(
  'imports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 파일에 있던 북마크 수. */
    total: integer('total').notNull(),
    /** 새로 등록한 수. */
    registered: integer('registered').notNull(),
    /** 파일 안에서 겹쳤거나 이미 저장돼 있어 등록하지 않은 수. */
    duplicates: integer('duplicates').notNull(),
    /** http(s) 주소가 아니어서 등록하지 않은 수. */
    skipped: integer('skipped').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('imports_user_id_created_at_idx').on(table.userId, table.createdAt)],
)

/**
 * 사용자가 재노출에 포함시킨 가져온 폴더 (resurfacing.md RES-3). `folder` 는
 * `contents.imported_folder` 와 같은 경로 문자열이다. 그 경로의 콘텐츠가 지금 없어도 둔다.
 */
export const resurfacingFolders = pgTable(
  'resurfacing_folders',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    folder: text('folder').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.folder] })],
)

/**
 * 재노출 회차 (resurfacing.md RES-1). 사용자·날짜마다 많아야 하나다 — 날짜는 그 사용자의
 * 시간대로 본 날이다. 후보가 없던 날은 행이 없다.
 */
export const resurfacingRounds = pgTable(
  'resurfacing_rounds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 회차의 날짜 (`YYYY-MM-DD`, 사용자의 시간대). */
    roundDate: date('round_date').notNull(),
    /**
     * 이 회차의 이메일 발송 상태. 한 회차의 메일이 두 번 가지 않게 하는 장치다 — 보내기 전에
     * `pending` → `sending` 으로 바꾼 실행만 보낸다 (architecture.md §6 "재노출 이메일").
     */
    emailStatus: text('email_status', { enum: RESURFACING_EMAIL_STATUSES })
      .notNull()
      .default('none'),
    /** 발송을 시도한 횟수. 상한을 넘으면 그만둔다. */
    emailAttempts: integer('email_attempts').notNull().default(0),
    /** 메일을 보낸 시각. 보내지 않았으면 null이다. */
    emailSentAt: timestamp('email_sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // 같은 회차가 두 번 만들어지지 않게 하는 장치다. 가장 최근 회차를 찾는 데도 쓴다.
    unique('resurfacing_rounds_user_id_round_date_unique').on(table.userId, table.roundDate),
    check(
      'resurfacing_rounds_email_status_check',
      sql`${table.emailStatus} in ('none', 'pending', 'sending', 'sent', 'failed')`,
    ),
  ],
)

/**
 * 회차에 들어간 콘텐츠 — 노출 기록이다. 콘텐츠를 완전히 지우면 함께 지워진다.
 */
export const resurfacingRoundItems = pgTable(
  'resurfacing_round_items',
  {
    roundId: uuid('round_id')
      .notNull()
      .references(() => resurfacingRounds.id, { onDelete: 'cascade' }),
    contentId: uuid('content_id')
      .notNull()
      .references(() => contents.id, { onDelete: 'cascade' }),
    /** 회차 안의 순서. 0부터. */
    position: integer('position').notNull(),
    /** 이 카드에서 원문을 처음 연 시각. 열어도 카드는 처리된 것이 아니다. */
    openedAt: timestamp('opened_at', { withTimezone: true }),
    /** 카드를 처리한 시각. 처리한 카드는 홈 피드에서 빠진다. */
    handledAt: timestamp('handled_at', { withTimezone: true }),
    /** 무엇으로 처리했는가. 처리하지 않았으면 null. */
    handledAction: text('handled_action', { enum: RESURFACING_CARD_ACTIONS }),
    /**
     * 처리하기 전의 값. 처리를 되돌릴 때(`DELETE /resurfacing/cards/:contentId/action`) 이 값으로
     * 돌린다. 처리하지 않은 카드와 이 열이 생기기 전에 처리한 카드는 셋 다 null이다.
     *
     * - `prev_snoozed_at`: "나중에 다시 보기" 전의 `contents.resurfacing_snoozed_at`.
     * - `prev_choice`·`prev_included`: "재노출 중단" 전의 `contents.resurfacing_choice`·
     *   `resurfacing_included`. `prev_included` 가 null이면 남겨 둔 값이 없다는 뜻이다.
     */
    prevSnoozedAt: timestamp('prev_snoozed_at', { withTimezone: true }),
    prevChoice: text('prev_choice', { enum: RESURFACING_CHOICES }),
    prevIncluded: boolean('prev_included'),
  },
  (table) => [
    primaryKey({ columns: [table.roundId, table.contentId] }),
    // 처리 시각과 액션은 함께 있거나 함께 없다.
    check(
      'resurfacing_round_items_handled_check',
      sql`(${table.handledAt} is null) = (${table.handledAction} is null)`,
    ),
    check(
      'resurfacing_round_items_handled_action_check',
      sql`${table.handledAction} is null or ${oneOf(table.handledAction, RESURFACING_CARD_ACTIONS)}`,
    ),
    index('resurfacing_round_items_content_id_idx').on(table.contentId),
  ],
)

/** 문의를 보낸 클라이언트. 같은 목록이 `@rebomi/api-contract` 의 `inquiryClientSchema` 에 있다. */
export const INQUIRY_CLIENTS = ['web', 'ios', 'android'] as const

/**
 * 사용자가 보낸 문의 (mypage.md MY-6). 접수할 때 한 행이고 고치지 않는다. 운영자에게는
 * 메일로도 가지만, 메일이 실패해도 여기에는 남는다.
 *
 * 계정을 삭제하면 함께 지워진다(cascade). 받은 지 1년이 지난 행은 지운다 (mypage.md §5,
 * D-21) — `created_at` 인덱스는 그 정리를 위한 것이다.
 */
export const inquiries = pgTable(
  'inquiries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 문의 내용. 앞뒤 공백을 뗀 1~2000자다. */
    message: text('message').notNull(),
    client: text('client', { enum: INQUIRY_CLIENTS }).notNull(),
    /** 클라이언트가 알려 준 앱 버전. 보내지 않았으면 null이다. */
    appVersion: text('app_version'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('inquiries_created_at_idx').on(table.createdAt),
    check('inquiries_client_check', oneOf(table.client, INQUIRY_CLIENTS)),
  ],
)

/** 푸시를 받는 기기의 종류. 같은 목록이 `@rebomi/api-contract` 의 `pushPlatformSchema` 에 있다. */
export const PUSH_PLATFORMS = ['ios', 'android'] as const

/**
 * 푸시를 받겠다고 한 기기 (resurfacing.md RES-7). 행이 있다는 것이 동의다 — 권한을 허용한
 * 기기만 등록하고, 로그아웃하거나 권한을 거두면 지운다. 한 사용자가 여러 기기를 가질 수 있다.
 *
 * `token` 은 Expo 푸시 토큰이고 기기(앱 설치)마다 하나다. 다른 계정으로 로그인해 다시
 * 등록하면 같은 행의 `user_id` 가 바뀐다 — 한 기기는 마지막으로 등록한 계정의 푸시만 받는다.
 * Expo가 더 쓸 수 없다고 답한 토큰(`DeviceNotRegistered`)은 발송하는 쪽이 지운다.
 *
 * 계정을 삭제하면 함께 지워진다(cascade). 토큰은 로그에 남기지 않는다.
 */
export const pushDevices = pgTable(
  'push_devices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    platform: text('platform', { enum: PUSH_PLATFORMS }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** 마지막으로 등록한 때. 앱은 켜질 때마다 다시 등록한다 — 오래됐으면 쓰지 않는 기기다. */
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('push_devices_user_id_idx').on(table.userId),
    check('push_devices_platform_check', oneOf(table.platform, PUSH_PLATFORMS)),
  ],
)

/**
 * 한 회차를 한 기기에 푸시로 알리는 일 (resurfacing.md RES-7). 회차를 만드는 순간에 등록돼
 * 있던 기기마다 한 행이다 — 그 뒤에 등록한 기기는 다음 회차부터 받는다.
 *
 * **한 회차의 푸시가 같은 기기에 두 번 가지 않게 하는 장치다.** `(round_id, device_id)` 가
 * 유일하고, 보내기 전에 `pending` → `sending` 으로 바꾼 실행만 보낸다
 * (architecture.md §6 "재노출 푸시").
 *
 * 회차가 지워지면(계정 삭제) 함께 지워지고, 기기 등록이 지워지면(로그아웃, 권한 거둠, 죽은
 * 토큰 정리) 함께 지워진다. 토큰은 여기에 두지 않는다.
 */
export const resurfacingRoundPushes = pgTable(
  'resurfacing_round_pushes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roundId: uuid('round_id')
      .notNull()
      .references(() => resurfacingRounds.id, { onDelete: 'cascade' }),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => pushDevices.id, { onDelete: 'cascade' }),
    status: text('status', { enum: RESURFACING_PUSH_STATUSES }).notNull().default('pending'),
    /** 발송을 시도한 횟수. 상한을 넘으면 그만둔다. */
    attempts: integer('attempts').notNull().default(0),
    /** Expo가 받은 시각. 보내지 않았으면 null이다. */
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('resurfacing_round_pushes_round_id_device_id_unique').on(table.roundId, table.deviceId),
    // 기기 등록이 지워질 때 딸린 행을 찾는다.
    index('resurfacing_round_pushes_device_id_idx').on(table.deviceId),
    // 보낼 차례인 것만 훑는다. 대부분의 행은 `sent` 다.
    index('resurfacing_round_pushes_pending_idx')
      .on(table.roundId)
      .where(sql`${table.status} = 'pending'`),
    check('resurfacing_round_pushes_status_check', oneOf(table.status, RESURFACING_PUSH_STATUSES)),
  ],
)

/**
 * 구독을 결제한 곳. RevenueCat이 알려 주는 스토어 가운데 우리가 파는 세 곳과 그 밖(`other`:
 * 프로모션으로 준 권한 등)이다. 같은 목록이 `@rebomi/core` 의 `SUBSCRIPTION_STORES` 에 있다.
 */
export const SUBSCRIPTION_STORES = ['app_store', 'play_store', 'paddle', 'other'] as const

/**
 * 구독 상태 (billing.md BILL-4). 사용자마다 한 행이고, RevenueCat에서 마지막으로 읽은 유료
 * 권한의 모습이다 — 결제 직후의 동기화, 웹훅, 워커의 주기 확인이 다시 읽어 덮어쓴다
 * (architecture.md §7 "구독 상태").
 *
 * **요금제와는 다른 축이다.** 요금제는 `users.paid_since` 로 정하고(`core.planAt`), 이 표는
 * 화면이 보여 줄 것(어디서 결제했나, 언제 갱신되거나 끝나나, 해지를 예약했나)과 "끝났는데
 * 아직 유료로 남은 계정"을 찾는 데 쓴다. 구독이 끝나도 행은 남고 `expires_at` 이 과거가 된다.
 *
 * 결제 수단, 영수증, 금액은 두지 않는다 — 결제는 스토어와 Paddle이 한다.
 * 계정을 삭제하면 함께 지워진다(cascade). 스토어의 구독 자체는 사용자가 스토어에서 끊는다.
 */
export const subscriptions = pgTable(
  'subscriptions',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    store: text('store', { enum: SUBSCRIPTION_STORES }).notNull(),
    /** 스토어의 상품 식별자. 화면에 보이지 않는다. */
    productId: text('product_id').notNull(),
    /**
     * 유료 권한이 끝나는 시각. 자동 갱신 중이면 다음 갱신 시각이고, 해지를 예약했으면 이때
     * 끝난다. 끝이 없는 권한이면 null이다. RevenueCat이 준 값을 그대로 둔다.
     */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    /** 자동으로 갱신되는가. 사용자가 해지를 예약했으면 false다. */
    willRenew: boolean('will_renew').notNull(),
    /** 결제에 실패한 것을 스토어가 알린 시각. 문제가 없으면 null이다. */
    billingIssueAt: timestamp('billing_issue_at', { withTimezone: true }),
    /** 사용자가 구독을 관리(해지, 결제 수단 변경)하는 주소. RevenueCat이 주지 않으면 null이다. */
    managementUrl: text('management_url'),
    /**
     * 이 상태를 RevenueCat이 답한 시각. 늦게 도착한 옛 답이 새 상태를 덮어쓰지 않게 하는 데
     * 쓴다.
     */
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('subscriptions_store_check', oneOf(table.store, SUBSCRIPTION_STORES)),
    // 워커가 "끝난 구독"을 찾는다.
    index('subscriptions_expires_at_idx').on(table.expiresAt),
  ],
)

/**
 * 처리한 결제 웹훅 (architecture.md §7 "구독 상태"). RevenueCat은 같은 이벤트를 두 번 보낼 수
 * 있고 재시도는 같은 `id` 를 쓴다 — 처리를 마친 `id` 를 적어 두고 다시 오면 건너뛴다.
 *
 * 이벤트의 내용(사용자, 상품, 금액)은 싣지 않는다. 계정에 딸린 테이블이 아니다.
 * 90일이 지난 행은 워커가 지운다.
 */
export const billingWebhookEvents = pgTable(
  'billing_webhook_events',
  {
    /** RevenueCat 이벤트의 `id`. */
    id: text('id').primaryKey(),
    /** 이벤트 종류 (`RENEWAL`, `EXPIRATION` …). 운영자가 무엇이 왔는지 보는 데만 쓴다. */
    type: text('type').notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('billing_webhook_events_processed_at_idx').on(table.processedAt)],
)

/** 배치로 보내는 일의 종류: 요약 / 임베딩. 종류마다 배치가 따로다 (엔드포인트가 다르다). */
export const AI_BATCH_KINDS = ['summary', 'embedding'] as const

/**
 * 배치 한 건의 상태.
 * - `submitting`: 행을 만들었고 제공자에 보내는 중이다. 보낸 뒤 죽었으면 이 상태로 남는다 —
 *   다음 실행이 표시 이름으로 제공자에서 찾아본다(배치 생성은 멱등이 아니다).
 * - `submitted`: 제공자가 받았다. 결과를 기다린다.
 * - `applied`: 결과를 받아 항목마다 반영했다.
 * - `failed`: 통째로 실패·만료·취소됐거나 보내지 못했다. 항목은 다시 시도로 돌아갔다.
 */
export const AI_BATCH_STATES = ['submitting', 'submitted', 'applied', 'failed'] as const

/**
 * 배치 항목의 상태.
 * - `queued`: 다음 배치를 기다린다.
 * - `submitted`: 배치에 실려 나갔다.
 * - `done`: 결과를 반영했다 (재사용으로 끝난 것도 여기다).
 * - `failed`: 그만뒀다 — 다시 해도 같은 오류이거나, 두 번 실패해 바로 처리로 넘겼다.
 * - `dropped`: 할 필요가 없어졌다 — 콘텐츠가 더는 기다리지 않거나, 배치가 꺼져 바로 처리로 넘겼다.
 */
export const AI_BATCH_ITEM_STATUSES = ['queued', 'submitted', 'done', 'failed', 'dropped'] as const

/**
 * Gemini Batch API로 보낸 배치 (billing.md BILL-6, architecture.md §7). 가져온 콘텐츠의
 * 요약·임베딩을 묶어 표준 가격의 절반으로 처리한다. 본문도 결과도 싣지 않는다.
 *
 * 계정에 딸린 테이블이 아니다 — 여러 사용자의 항목이 한 배치에 실린다.
 */
export const aiBatches = pgTable(
  'ai_batches',
  {
    /** 제공자에 표시 이름(display name)으로도 보낸다 — 보낸 뒤 죽은 배치를 이것으로 찾는다. */
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind', { enum: AI_BATCH_KINDS }).notNull(),
    model: text('model').notNull(),
    /** 제공자가 준 이름 (`batches/…`). 제공자가 받기 전에는 null이다. */
    providerName: text('provider_name'),
    state: text('state', { enum: AI_BATCH_STATES }).notNull(),
    /** 마지막으로 본 제공자의 상태 글자 그대로 (`BATCH_STATE_RUNNING` …). 운영자가 보는 값이다. */
    providerState: text('provider_state'),
    /** 실은 요청 수. 요약은 항목마다 하나, 임베딩은 청크마다 하나다. */
    requestCount: integer('request_count').notNull(),
    /** 실은 입력 토큰의 어림값. 제공자의 대기 토큰 한도를 넘지 않게 제출을 조절하는 데 쓴다. */
    estimatedTokens: integer('estimated_tokens').notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    /** 이때까지 끝나지 않으면 취소하고 항목을 다시 시도한다. */
    deadlineAt: timestamp('deadline_at', { withTimezone: true }),
    lastPolledAt: timestamp('last_polled_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('ai_batches_kind_check', oneOf(table.kind, AI_BATCH_KINDS)),
    check('ai_batches_state_check', oneOf(table.state, AI_BATCH_STATES)),
    // 주기 실행이 끝나지 않은 배치를 고른다.
    index('ai_batches_state_idx').on(table.state),
  ],
)

/**
 * 배치로 처리할 콘텐츠 한 건의 한 가지 일(요약 또는 임베딩). 콘텐츠의 상태는 그동안
 * `pending`("생성 중") 그대로다 — 새 상태 값을 만들지 않았다.
 *
 * 콘텐츠나 계정이 지워지면 함께 지워진다. 그 뒤에 온 결과는 받을 항목이 없어 버려진다.
 */
export const aiBatchItems = pgTable(
  'ai_batch_items',
  {
    /** 요청의 열쇠로도 쓴다: 요약은 `{id}`, 임베딩은 `{id}:{청크 순번}`. */
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind', { enum: AI_BATCH_KINDS }).notNull(),
    contentId: uuid('content_id')
      .notNull()
      .references(() => contents.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 실려 나간 배치. 기다리는 동안과 배치 기록이 지워진 뒤에는 null이다. */
    batchId: uuid('batch_id').references(() => aiBatches.id, { onDelete: 'set null' }),
    /** 배치 안에서 이 항목의 첫 요청이 놓인 자리 (0부터). 결과는 자리로 맞춘다. */
    position: integer('position'),
    /** 이 항목의 요청 수. 요약은 1, 임베딩은 청크 수다. */
    requestCount: integer('request_count').notNull().default(1),
    status: text('status', { enum: AI_BATCH_ITEM_STATUSES }).notNull().default('queued'),
    /** 배치에서 실패한 횟수. 두 번이면 바로 처리로 넘긴다. */
    attempts: integer('attempts').notNull().default(0),
    /** 요약을 쓸 언어. 임베딩은 null이다. */
    language: text('language', { enum: LOCALES }),
    /** 핵심 포인트까지 청했는가. 임베딩은 false다. */
    withPoints: boolean('with_points').notNull().default(false),
    /** 보낸 요청의 SHA-256 (hex). 결과가 왔을 때 콘텐츠가 그대로인지 본다. */
    inputHash: text('input_hash').notNull(),
    /** 입력 토큰의 어림값. */
    estimatedTokens: integer('estimated_tokens').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('ai_batch_items_kind_check', oneOf(table.kind, AI_BATCH_KINDS)),
    check('ai_batch_items_status_check', oneOf(table.status, AI_BATCH_ITEM_STATUSES)),
    check(
      'ai_batch_items_language_check',
      sql`${table.language} is null or ${oneOf(table.language, LOCALES)}`,
    ),
    // 한 콘텐츠의 한 가지 일은 살아 있는 항목이 하나뿐이다. 같은 잡이 두 번 와도 겹치지 않는다.
    uniqueIndex('ai_batch_items_live_unique')
      .on(table.contentId, table.kind)
      .where(sql`${table.status} in ('queued', 'submitted')`),
    // 주기 실행이 기다리는 항목을 오래된 것부터 고른다.
    index('ai_batch_items_kind_status_created_at_idx').on(
      table.kind,
      table.status,
      table.createdAt,
    ),
    index('ai_batch_items_batch_id_idx').on(table.batchId),
  ],
)
