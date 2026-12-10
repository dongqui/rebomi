import {
  CONTENT_EMBED_RETRY,
  CONTENT_PROCESS_RETRY,
  CONTENT_SUMMARIZE_RETRY,
  QUEUES,
  type ContentEmbedPayload,
  type ContentProcessPayload,
  type ContentSummarizePayload,
} from '@rebomi/core'
// pg-boss 12는 순수 ESM이고 default export가 없다.
import { PgBoss, type JobWithMetadata } from 'pg-boss'
import type { AiBacklogHandler } from './jobs/ai-backlog.js'
import type { AiBatchHandler } from './jobs/ai-batch.js'
import type { BillingReconcileHandler } from './jobs/billing-reconcile.js'
import type { ContentEmbedHandler } from './jobs/content-embed.js'
import type { ContentProcessHandler } from './jobs/content-process.js'
import type { ContentSummarizeHandler } from './jobs/content-summarize.js'
import type { InquiryRetentionHandler } from './jobs/inquiry-retention.js'
import { createNoopHandler, type NoopPayload } from './jobs/noop.js'
import type { ResurfacingRoundsHandler } from './jobs/resurfacing-rounds.js'
import type { LinkCheckHandler } from './jobs/link-check.js'

export { QUEUES, type NoopPayload } from './jobs/noop.js'
export {
  createContentProcessHandler,
  type Attempt,
  type ContentProcessDeps,
  type ContentProcessHandler,
} from './jobs/content-process.js'
export {
  createAiBacklogHandler,
  type AiBacklogDeps,
  type AiBacklogHandler,
  type AiBacklogResult,
} from './jobs/ai-backlog.js'
export {
  AI_BATCH_DEFAULTS,
  createAiBatchHandler,
  type AiBatchConfig,
  type AiBatchDeps,
  type AiBatchHandler,
  type AiBatchResult,
} from './jobs/ai-batch.js'
export {
  BatchClientError,
  type BatchResult,
  type BatchSnapshot,
  type BatchState,
  type GeminiBatchClient,
} from './batch/types.js'
export { createGeminiBatchClient, type GeminiBatchClientOptions } from './batch/gemini-batch.js'
export { createFakeBatchClient, type FakeBatch, type FakeBatchClient } from './batch/fake.js'
export {
  createContentSummarizeHandler,
  type ContentSummarizeDeps,
  type ContentSummarizeHandler,
} from './jobs/content-summarize.js'
export {
  SummarizerError,
  type SummarizeInput,
  type SummarizeResult,
  type Summarizer,
} from './summarizer/types.js'
export { createGeminiSummarizer, DEFAULT_GEMINI_MODEL } from './summarizer/gemini.js'
export {
  createContentEmbedHandler,
  type ContentEmbedDeps,
  type ContentEmbedHandler,
} from './jobs/content-embed.js'
// 임베딩 구현은 `@rebomi/embedding` 에 있다. e2e가 워커와 함께 쓰도록 다시 내보낸다.
export {
  DEFAULT_BGE_M3_MODEL,
  DEFAULT_GEMINI_EMBEDDING_MODEL,
  EMBEDDING_PROVIDERS,
  EmbedderError,
  createBgeM3Embedder,
  createFakeEmbedder,
  createGeminiEmbedder,
  embedderFromEnv,
  fakeVectorOf,
  type EmbedKind,
  type EmbedResult,
  type Embedder,
  type EmbeddingProvider,
  type FakeEmbedder,
} from '@rebomi/embedding'
export { fetchPage, FetchPageError, type FetchedPage } from './fetch-page.js'
export {
  RESURFACING_EMAIL_MAX_ATTEMPTS,
  createResurfacingRoundsHandler,
  type ResurfacingEmailDeps,
  type ResurfacingPushDeps,
  type ResurfacingRoundsDeps,
  type ResurfacingRoundsHandler,
  type ResurfacingRoundsResult,
} from './jobs/resurfacing-rounds.js'
export {
  PUSH_DEVICE_NOT_REGISTERED,
  PUSH_MAX_BATCH,
  PushSendError,
  type PushMessage,
  type PushSender,
  type PushTicket,
} from './push/sender.js'
export { createExpoPushSender, type ExpoPushSenderOptions } from './push/expo.js'
export { createFakePushSender, type FakePushSender } from './push/fake.js'
export { RESURFACING_PUSH_MAX_ATTEMPTS, RESURFACING_PUSH_TYPE } from './resurfacing-push.js'
export {
  createInquiryRetentionHandler,
  type InquiryRetentionDeps,
  type InquiryRetentionHandler,
  type InquiryRetentionResult,
} from './jobs/inquiry-retention.js'
export {
  createBillingReconcileHandler,
  type BillingReconcileDeps,
  type BillingReconcileHandler,
  type BillingReconcileResult,
} from './jobs/billing-reconcile.js'
export { throttleByDomain, type DomainThrottleOptions } from './domain-throttle.js'

export type JobLogger = (message: string, context?: unknown) => void

/** 재시도 정책. 기본은 `CONTENT_PROCESS_RETRY`. */
export type RetryOptions = {
  retryLimit?: number
  retryDelay?: number
  retryBackoff?: boolean
}

export type StartWorkerOptions = {
  connectionString: string
  /** 기본은 `QUEUES.NOOP`. 테스트가 큐를 갈라 서로 간섭하지 않게 한다. */
  queue?: string
  /** 기본은 noop 핸들러. 테스트가 갈아끼운다. */
  handler?: (payload: NoopPayload) => Promise<void>
  /** 1분 주기 스케줄 등록 여부. 기본 true. */
  schedule?: boolean
  /**
   * 큐에 새 잡이 있는지 보는 간격(초). 기본 1. 테스트가 줄여 쓴다 — 테스트마다 잡을 넣고
   * 집어 가기를 기다리므로 이 간격이 곧 테스트 시간이다. pg-boss의 하한은 0.5다.
   */
  pollingIntervalSeconds?: number
  /**
   * 콘텐츠 처리 큐의 컨슈머. 넘기지 않으면 그 큐를 소비하지 않는다 — DB 없이 큐
   * 경로만 보는 테스트를 위한 것이고, 운영(`main.ts`)은 항상 넘긴다.
   */
  contentProcess?: {
    handler: ContentProcessHandler
    /** 기본은 `QUEUES.CONTENT_PROCESS`. */
    queue?: string
  }
  /**
   * 요약 큐. `handler` 가 없으면 큐만 만들고 소비하지 않는다 — LLM 키가 없는 환경에서
   * 요약 잡이 쌓여 있다가 키가 생기면 처리된다. 통째로 넘기지 않으면 큐도 만들지 않는다.
   */
  contentSummarize?: {
    handler?: ContentSummarizeHandler
    /** 기본은 `QUEUES.CONTENT_SUMMARIZE`. */
    queue?: string
  }
  /**
   * 임베딩 큐. `handler` 가 없으면 큐만 만들고 소비하지 않는다 — 임베딩 제공자를 정하지 않은
   * 환경에서 잡이 쌓여 있다가 설정이 생기면 처리된다. 통째로 넘기지 않으면 큐도 만들지 않는다.
   */
  contentEmbed?: {
    handler?: ContentEmbedHandler
    /** 기본은 `QUEUES.CONTENT_EMBED`. */
    queue?: string
  }
  /**
   * AI 처리를 기다리는 콘텐츠를 다시 보는 주기 실행 (billing.md §5). 넘기지 않으면 돌지 않는다.
   */
  aiBacklog?: {
    handler: AiBacklogHandler
    /** 기본은 `QUEUES.AI_BACKLOG`. */
    queue?: string
    /** 1시간 주기 스케줄 등록 여부. 기본 true. 테스트는 끄고 `sendAiBacklog` 로 직접 부른다. */
    schedule?: boolean
  }
  /**
   * 가져온 콘텐츠의 요약·임베딩을 배치로 보내고 결과를 반영하는 주기 실행 (billing.md BILL-6).
   * 넘기지 않으면 돌지 않는다 — Gemini 키가 없는 환경이다.
   */
  aiBatch?: {
    handler: AiBatchHandler
    /** 기본은 `QUEUES.AI_BATCH`. */
    queue?: string
    /** 5분 주기 스케줄 등록 여부. 기본 true. 테스트는 끄고 `sendAiBatch` 로 직접 부른다. */
    schedule?: boolean
  }
  /**
   * 재노출 회차를 만드는 주기 실행. 넘기지 않으면 돌지 않는다 — 운영(`main.ts`)은 항상 넘긴다.
   */
  resurfacingRounds?: {
    handler: ResurfacingRoundsHandler
    /** 기본은 `QUEUES.RESURFACING_ROUNDS`. */
    queue?: string
    /** 15분 주기 스케줄 등록 여부. 기본 true. 테스트는 끄고 `sendResurfacingRounds` 로 직접 부른다. */
    schedule?: boolean
  }
  /**
   * 확인할 때가 된 링크의 생존을 확인하는 주기 실행 (import.md IMP-5). 넘기지 않으면 돌지 않는다.
   */
  linkCheck?: {
    handler: LinkCheckHandler
    /** 기본은 `QUEUES.LINK_CHECK`. */
    queue?: string
    /** 10분 주기 스케줄 등록 여부. 기본 true. 테스트는 끄고 핸들러를 직접 부른다. */
    schedule?: boolean
  }
  /**
   * 받은 지 1년이 지난 문의를 지우는 주기 실행 (mypage.md §5, D-21). 넘기지 않으면 돌지 않는다.
   */
  inquiryRetention?: {
    handler: InquiryRetentionHandler
    /** 기본은 `QUEUES.INQUIRY_RETENTION`. */
    queue?: string
    /** 하루 주기 스케줄 등록 여부. 기본 true. 테스트는 끄고 `sendInquiryRetention` 로 직접 부른다. */
    schedule?: boolean
  }
  /**
   * 끝날 시각이 지난 구독을 결제 서비스에서 다시 읽는 주기 실행 (billing.md BILL-4). 넘기지
   * 않으면 돌지 않는다 — 결제 서비스의 키가 없는 환경이다.
   */
  billingReconcile?: {
    handler: BillingReconcileHandler
    /** 기본은 `QUEUES.BILLING_RECONCILE`. */
    queue?: string
    /** 1시간 주기 스케줄 등록 여부. 기본 true. 테스트는 끄고 `sendBillingReconcile` 로 직접 부른다. */
    schedule?: boolean
  }
  log?: JobLogger
}

/**
 * 링크 생존 확인의 주기. 확인은 하루 단위로 잡히지만, 사용자가 되살리기를 청한 링크 소멸
 * 콘텐츠가 오래 기다리지 않게 10분마다 본다.
 */
const LINK_CHECK_CRON = '*/10 * * * *'

/**
 * 1년 지난 문의를 지우는 주기: 매일 03:20(UTC). 보관 기간이 1년이라 하루에 한 번이면 충분하다.
 * 시각에는 뜻이 없다 — 다른 주기 잡이 도는 분(0·5·10·15…)을 피했다.
 */
export const INQUIRY_RETENTION_CRON = '20 3 * * *'

/**
 * 재노출 회차 잡의 주기. 회차는 사용자 시간대의 오전 8시에 만드는데, 시간대의 차이는 15분
 * 단위까지 있다(네팔 +5:45 등).
 */
const RESURFACING_ROUNDS_CRON = '*/15 * * * *'

/**
 * AI 대기 콘텐츠를 다시 보는 주기: 매시 5분. 유료의 월 한도는 매달 1일 0시(UTC)에 돌아오므로
 * 달이 바뀌고 5분 뒤에 밀린 것이 처리되기 시작한다.
 */
const AI_BACKLOG_CRON = '5 * * * *'

/**
 * 가져온 콘텐츠의 배치를 보는 주기: 5분마다(2·7·12…분). 배치는 몇 분에서 몇 시간 뒤에 끝나므로
 * 더 자주 볼 까닭이 없다. 다른 주기 잡이 도는 분(0·5·10·15…)을 피했다.
 */
export const AI_BATCH_CRON = '2-59/5 * * * *'

/**
 * 끝난 구독을 다시 읽는 주기: 매시 50분. 여기서 읽기 전용이 된 계정은 15분 뒤(매시 5분)의
 * AI 대기 실행이 "유료 기능"으로 다시 표시한다. 다른 주기 잡이 도는 분을 피했다.
 */
export const BILLING_RECONCILE_CRON = '50 * * * *'

export type Worker = {
  readonly queue: string
  /** 콘텐츠 처리 큐 이름. 소비하지 않으면 null. */
  readonly contentProcessQueue: string | null
  send(payload: NoopPayload): Promise<string | null>
  /**
   * 콘텐츠 처리 잡을 넣는다. 운영에서는 api가 저장과 같은 트랜잭션으로 넣는다 —
   * 이것은 테스트와 수동 재처리를 위한 것이다.
   */
  sendContentProcess(payload: ContentProcessPayload, retry?: RetryOptions): Promise<string | null>
  /** 요약 잡을 넣는다. 콘텐츠 처리 잡이 끝날 때 이것으로 넣는다. */
  sendContentSummarize(
    payload: ContentSummarizePayload,
    retry?: RetryOptions,
  ): Promise<string | null>
  /** 임베딩 잡을 넣는다. 콘텐츠 처리 잡이 끝날 때와 `ai-backlog` 잡이 이것으로 넣는다. */
  sendContentEmbed(payload: ContentEmbedPayload, retry?: RetryOptions): Promise<string | null>
  /** AI 대기 콘텐츠를 다시 보는 잡을 지금 한 번 넣는다. 테스트와 수동 실행을 위한 것이다. */
  sendAiBacklog(): Promise<string | null>
  /** 가져온 콘텐츠의 배치를 보는 잡을 지금 한 번 넣는다. 테스트와 수동 실행을 위한 것이다. */
  sendAiBatch(): Promise<string | null>
  /** 재노출 회차 잡을 지금 한 번 넣는다. 테스트와 수동 실행을 위한 것이다. */
  sendResurfacingRounds(): Promise<string | null>
  /** 1년 지난 문의를 지우는 잡을 지금 한 번 넣는다. 테스트와 수동 실행을 위한 것이다. */
  sendInquiryRetention(): Promise<string | null>
  /** 끝난 구독을 다시 읽는 잡을 지금 한 번 넣는다. 테스트와 수동 실행을 위한 것이다. */
  sendBillingReconcile(): Promise<string | null>
  stop(): Promise<void>
  /** 큐까지 지우고 멈춘다. 테스트가 쓴다 — 큐를 남기면 pg-boss 유지보수가 계속 훑는다. */
  destroy(): Promise<void>
}

/**
 * pg-boss 컨슈머와 스케줄러를 띄운다.
 *
 * API와 분리한 이유는 생애주기가 다르기 때문이다 — API는 요청 기반, 워커는
 * 상주하며 장시간 작업을 돈다 (스펙 3장).
 */
export async function startWorker(options: StartWorkerOptions): Promise<Worker> {
  const queue = options.queue ?? QUEUES.NOOP
  const contentProcessQueue = options.contentProcess
    ? (options.contentProcess.queue ?? QUEUES.CONTENT_PROCESS)
    : null
  const log: JobLogger = options.log ?? ((message, context) => console.log(message, context ?? ''))
  const handle = options.handler ?? createNoopHandler(log)

  const pollingIntervalSeconds = options.pollingIntervalSeconds ?? 1
  const boss = new PgBoss(options.connectionString)

  // 반드시 붙인다. error 이벤트에 리스너가 없으면 Node가 프로세스를 죽인다.
  boss.on('error', (error) => {
    log('worker: pg-boss error', error)
  })

  await boss.start()
  await boss.createQueue(queue)

  // 핸들러가 던지면 pg-boss가 그 잡만 실패 처리하고 워커는 계속 돈다.
  // 다만 pg-boss의 error 이벤트는 내부 오류만 받으므로, 잡 실패는 여기서 직접
  // 적는다 — 적지 않으면 1분마다 도는 스케줄러가 조용히 전부 실패해도 보이지 않는다.
  await boss.work<NoopPayload>(queue, { pollingIntervalSeconds, batchSize: 1 }, async (jobs) => {
    for (const job of jobs) {
      try {
        await handle(job.data)
      } catch (error) {
        log('worker: job failed', { queue, jobId: job.id, error })
        throw error
      }
    }
  })

  if (options.contentProcess && contentProcessQueue) {
    const handleContent = options.contentProcess.handler

    // api가 먼저 만들었을 수 있다. 이미 있으면 아무 일도 없다.
    await boss.createQueue(contentProcessQueue)
    await boss.work(
      contentProcessQueue,
      // 재시도 횟수를 알아야 마지막 시도에서 실패를 기록할 수 있다.
      { pollingIntervalSeconds, batchSize: 1, includeMetadata: true },
      async (jobs: JobWithMetadata<ContentProcessPayload>[]) => {
        for (const job of jobs) {
          try {
            await handleContent(job.data, {
              retryCount: job.retryCount,
              isLast: job.retryCount >= job.retryLimit,
            })
          } catch (error) {
            log('worker: job failed', {
              queue: contentProcessQueue,
              jobId: job.id,
              // 오류 객체를 통째로 적지 않는다 — 가져오던 주소가 딸려 나올 수 있다.
              error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
            })
            throw error
          }
        }
      },
    )
  }

  const contentSummarizeQueue = options.contentSummarize
    ? (options.contentSummarize.queue ?? QUEUES.CONTENT_SUMMARIZE)
    : null
  if (options.contentSummarize && contentSummarizeQueue) {
    await boss.createQueue(contentSummarizeQueue)

    const handleSummary = options.contentSummarize.handler
    if (handleSummary) {
      await boss.work(
        contentSummarizeQueue,
        { pollingIntervalSeconds, batchSize: 1, includeMetadata: true },
        async (jobs: JobWithMetadata<ContentSummarizePayload>[]) => {
          for (const job of jobs) {
            try {
              await handleSummary(job.data, {
                retryCount: job.retryCount,
                isLast: job.retryCount >= job.retryLimit,
              })
            } catch (error) {
              log('worker: job failed', {
                queue: contentSummarizeQueue,
                jobId: job.id,
                // 오류 객체를 통째로 적지 않는다 — 요청(키, 글)이 딸려 나올 수 있다.
                error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
              })
              throw error
            }
          }
        },
      )
    }
  }

  const contentEmbedQueue = options.contentEmbed
    ? (options.contentEmbed.queue ?? QUEUES.CONTENT_EMBED)
    : null
  if (options.contentEmbed && contentEmbedQueue) {
    await boss.createQueue(contentEmbedQueue)

    const handleEmbed = options.contentEmbed.handler
    if (handleEmbed) {
      await boss.work(
        contentEmbedQueue,
        { pollingIntervalSeconds, batchSize: 1, includeMetadata: true },
        async (jobs: JobWithMetadata<ContentEmbedPayload>[]) => {
          for (const job of jobs) {
            try {
              await handleEmbed(job.data, {
                retryCount: job.retryCount,
                isLast: job.retryCount >= job.retryLimit,
              })
            } catch (error) {
              log('worker: job failed', {
                queue: contentEmbedQueue,
                jobId: job.id,
                // 오류 객체를 통째로 적지 않는다 — 요청(키, 글)이 딸려 나올 수 있다.
                error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
              })
              throw error
            }
          }
        },
      )
    }
  }

  const aiBacklogQueue = options.aiBacklog ? (options.aiBacklog.queue ?? QUEUES.AI_BACKLOG) : null
  if (options.aiBacklog && aiBacklogQueue) {
    const handleBacklog = options.aiBacklog.handler

    await boss.createQueue(aiBacklogQueue)
    await boss.work(aiBacklogQueue, { pollingIntervalSeconds, batchSize: 1 }, async (jobs) => {
      // 밀린 잡이 여럿이어도 한 번만 돈다 — 핸들러는 "지금" 할 일을 전부 한다.
      if (jobs.length === 0) return
      try {
        await handleBacklog()
      } catch (error) {
        log('worker: job failed', {
          queue: aiBacklogQueue,
          error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        })
        throw error
      }
    })

    if (options.aiBacklog.schedule ?? true) {
      await boss.schedule(aiBacklogQueue, AI_BACKLOG_CRON, {})
    }
  }

  const aiBatchQueue = options.aiBatch ? (options.aiBatch.queue ?? QUEUES.AI_BATCH) : null
  if (options.aiBatch && aiBatchQueue) {
    const handleBatch = options.aiBatch.handler

    await boss.createQueue(aiBatchQueue)
    await boss.work(aiBatchQueue, { pollingIntervalSeconds, batchSize: 1 }, async (jobs) => {
      // 밀린 잡이 여럿이어도 한 번만 돈다 — 핸들러는 "지금" 할 일을 전부 한다. 컨슈머가 하나라
      // 두 실행이 겹치지 않는다(같은 배치를 두 번 보내거나 반영하지 않는다).
      if (jobs.length === 0) return
      try {
        await handleBatch()
      } catch (error) {
        log('worker: job failed', {
          queue: aiBatchQueue,
          error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        })
        throw error
      }
    })

    if (options.aiBatch.schedule ?? true) {
      await boss.schedule(aiBatchQueue, AI_BATCH_CRON, {})
    }
  }

  const resurfacingRoundsQueue = options.resurfacingRounds
    ? (options.resurfacingRounds.queue ?? QUEUES.RESURFACING_ROUNDS)
    : null
  if (options.resurfacingRounds && resurfacingRoundsQueue) {
    const handleRounds = options.resurfacingRounds.handler

    await boss.createQueue(resurfacingRoundsQueue)
    await boss.work(
      resurfacingRoundsQueue,
      { pollingIntervalSeconds, batchSize: 1 },
      async (jobs) => {
        // 밀린 잡이 여럿이어도 한 번만 돈다 — 핸들러는 "지금" 할 일을 전부 한다.
        if (jobs.length === 0) return
        try {
          await handleRounds()
        } catch (error) {
          log('worker: job failed', {
            queue: resurfacingRoundsQueue,
            error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
          })
          throw error
        }
      },
    )

    if (options.resurfacingRounds.schedule ?? true) {
      await boss.schedule(resurfacingRoundsQueue, RESURFACING_ROUNDS_CRON, {})
    }
  }

  const linkCheckQueue = options.linkCheck ? (options.linkCheck.queue ?? QUEUES.LINK_CHECK) : null
  if (options.linkCheck && linkCheckQueue) {
    const handleLinkCheck = options.linkCheck.handler

    await boss.createQueue(linkCheckQueue)
    await boss.work(linkCheckQueue, { pollingIntervalSeconds, batchSize: 1 }, async (jobs) => {
      // 밀린 잡이 여럿이어도 한 번만 돈다 — 핸들러는 "지금" 할 일을 전부 한다.
      if (jobs.length === 0) return
      try {
        await handleLinkCheck()
      } catch (error) {
        log('worker: job failed', {
          queue: linkCheckQueue,
          error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        })
        throw error
      }
    })

    if (options.linkCheck.schedule ?? true) {
      await boss.schedule(linkCheckQueue, LINK_CHECK_CRON, {})
    }
  }

  const inquiryRetentionQueue = options.inquiryRetention
    ? (options.inquiryRetention.queue ?? QUEUES.INQUIRY_RETENTION)
    : null
  if (options.inquiryRetention && inquiryRetentionQueue) {
    const handleInquiryRetention = options.inquiryRetention.handler

    await boss.createQueue(inquiryRetentionQueue)
    await boss.work(
      inquiryRetentionQueue,
      { pollingIntervalSeconds, batchSize: 1 },
      async (jobs) => {
        // 밀린 잡이 여럿이어도 한 번만 돈다 — 핸들러는 "지금" 할 일을 전부 한다.
        if (jobs.length === 0) return
        try {
          await handleInquiryRetention()
        } catch (error) {
          log('worker: job failed', {
            queue: inquiryRetentionQueue,
            error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
          })
          throw error
        }
      },
    )

    if (options.inquiryRetention.schedule ?? true) {
      await boss.schedule(inquiryRetentionQueue, INQUIRY_RETENTION_CRON, {})
    }
  }

  const billingReconcileQueue = options.billingReconcile
    ? (options.billingReconcile.queue ?? QUEUES.BILLING_RECONCILE)
    : null
  if (options.billingReconcile && billingReconcileQueue) {
    const handleBillingReconcile = options.billingReconcile.handler

    await boss.createQueue(billingReconcileQueue)
    await boss.work(
      billingReconcileQueue,
      { pollingIntervalSeconds, batchSize: 1 },
      async (jobs) => {
        // 밀린 잡이 여럿이어도 한 번만 돈다 — 핸들러는 "지금" 할 일을 전부 한다.
        if (jobs.length === 0) return
        try {
          await handleBillingReconcile()
        } catch (error) {
          log('worker: job failed', {
            queue: billingReconcileQueue,
            error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
          })
          throw error
        }
      },
    )

    if (options.billingReconcile.schedule ?? true) {
      await boss.schedule(billingReconcileQueue, BILLING_RECONCILE_CRON, {})
    }
  }

  if (options.schedule ?? true) {
    // 데이터를 함께 보낸다. 스케줄된 잡에 data가 없으면 job.data가 undefined로
    // 도착해 핸들러의 payload 타입이 거짓이 된다.
    await boss.schedule(queue, '* * * * *', { n: 0 })
  }

  log('worker: started', { queue, contentProcessQueue })

  return {
    queue,
    contentProcessQueue,
    // 재시도는 pg-boss의 큐 정책에 맡긴다 (스펙 6장). 소진된 실패는 위
    // work 핸들러의 로그에 남는다.
    send: (payload) => boss.send(queue, payload),
    sendContentProcess: (payload, retry) => {
      if (!contentProcessQueue) throw new Error('콘텐츠 처리 큐를 소비하지 않는 워커입니다')
      return boss.send(contentProcessQueue, payload, { ...CONTENT_PROCESS_RETRY, ...retry })
    },
    sendContentSummarize: (payload, retry) => {
      if (!contentSummarizeQueue) throw new Error('요약 큐가 없는 워커입니다')
      return boss.send(contentSummarizeQueue, payload, { ...CONTENT_SUMMARIZE_RETRY, ...retry })
    },
    sendContentEmbed: (payload, retry) => {
      if (!contentEmbedQueue) throw new Error('임베딩 큐가 없는 워커입니다')
      return boss.send(contentEmbedQueue, payload, { ...CONTENT_EMBED_RETRY, ...retry })
    },
    sendAiBacklog: () => {
      if (!aiBacklogQueue) throw new Error('AI 대기 큐를 소비하지 않는 워커입니다')
      return boss.send(aiBacklogQueue, {})
    },
    sendAiBatch: () => {
      if (!aiBatchQueue) throw new Error('AI 배치 큐를 소비하지 않는 워커입니다')
      return boss.send(aiBatchQueue, {})
    },
    sendResurfacingRounds: () => {
      if (!resurfacingRoundsQueue) throw new Error('재노출 회차 큐를 소비하지 않는 워커입니다')
      return boss.send(resurfacingRoundsQueue, {})
    },
    sendInquiryRetention: () => {
      if (!inquiryRetentionQueue) throw new Error('문의 정리 큐를 소비하지 않는 워커입니다')
      return boss.send(inquiryRetentionQueue, {})
    },
    sendBillingReconcile: () => {
      if (!billingReconcileQueue) throw new Error('구독 확인 큐를 소비하지 않는 워커입니다')
      return boss.send(billingReconcileQueue, {})
    },
    stop: () => boss.stop({ graceful: true }),
    destroy: async () => {
      // 큐를 먼저 지운다 — stop() 이후에는 DB 연결이 닫혀 deleteQueue가 실패한다.
      await boss.deleteQueue(queue)
      if (contentProcessQueue) await boss.deleteQueue(contentProcessQueue)
      if (contentSummarizeQueue) await boss.deleteQueue(contentSummarizeQueue)
      if (contentEmbedQueue) await boss.deleteQueue(contentEmbedQueue)
      if (aiBacklogQueue) {
        await boss.unschedule(aiBacklogQueue).catch(() => {})
        await boss.deleteQueue(aiBacklogQueue)
      }
      if (aiBatchQueue) {
        await boss.unschedule(aiBatchQueue).catch(() => {})
        await boss.deleteQueue(aiBatchQueue)
      }
      if (resurfacingRoundsQueue) {
        await boss.unschedule(resurfacingRoundsQueue).catch(() => {})
        await boss.deleteQueue(resurfacingRoundsQueue)
      }
      if (linkCheckQueue) {
        await boss.unschedule(linkCheckQueue).catch(() => {})
        await boss.deleteQueue(linkCheckQueue)
      }
      if (inquiryRetentionQueue) {
        await boss.unschedule(inquiryRetentionQueue).catch(() => {})
        await boss.deleteQueue(inquiryRetentionQueue)
      }
      if (billingReconcileQueue) {
        await boss.unschedule(billingReconcileQueue).catch(() => {})
        await boss.deleteQueue(billingReconcileQueue)
      }
      await boss.stop({ graceful: true })
    },
  }
}
