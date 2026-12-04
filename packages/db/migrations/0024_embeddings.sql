CREATE TABLE "content_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"content_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"chunk_index" integer NOT NULL,
	"source" text NOT NULL,
	"text" text NOT NULL,
	"start_offset" integer NOT NULL,
	"end_offset" integer NOT NULL,
	"embedding" vector(1024) NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_chunks_content_id_chunk_index_unique" UNIQUE("content_id","chunk_index"),
	CONSTRAINT "content_chunks_source_check" CHECK ("content_chunks"."source" in ('body', 'metadata'))
);
--> statement-breakpoint
ALTER TABLE "contents" ADD COLUMN "embedding_status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
-- 이 컬럼이 생기기 전에 저장된 콘텐츠에는 임베딩 잡이 없다. "대기"로 두면 ai-backlog 잡이
-- 요금제와 한도 안에서 최근 것부터 임베딩 큐로 보낸다. 새로 저장하는 콘텐츠는 기본값 'pending'이다.
UPDATE "contents" SET "embedding_status" = 'waiting';--> statement-breakpoint
ALTER TABLE "content_chunks" ADD CONSTRAINT "content_chunks_content_id_contents_id_fk" FOREIGN KEY ("content_id") REFERENCES "public"."contents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_chunks" ADD CONSTRAINT "content_chunks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_chunks_user_id_idx" ON "content_chunks" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "content_chunks_embedding_idx" ON "content_chunks" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
ALTER TABLE "contents" ADD CONSTRAINT "contents_embedding_status_check" CHECK ("contents"."embedding_status" in ('pending', 'done', 'failed', 'no_content', 'waiting'));