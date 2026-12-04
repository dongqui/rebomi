CREATE TABLE "shared_embedding_chunks" (
	"shared_embedding_id" uuid NOT NULL,
	"chunk_index" integer NOT NULL,
	"embedding" vector(1024) NOT NULL,
	CONSTRAINT "shared_embedding_chunks_shared_embedding_id_chunk_index_pk" PRIMARY KEY("shared_embedding_id","chunk_index")
);
--> statement-breakpoint
CREATE TABLE "shared_embeddings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"url_hash" text NOT NULL,
	"input_hash" text NOT NULL,
	"model" text NOT NULL,
	"chunking_version" integer NOT NULL,
	"chunk_count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shared_embeddings_key_unique" UNIQUE("url_hash","input_hash","model","chunking_version")
);
--> statement-breakpoint
CREATE TABLE "shared_summaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"url_hash" text NOT NULL,
	"language" text NOT NULL,
	"input_hash" text NOT NULL,
	"version" integer NOT NULL,
	"summary" text NOT NULL,
	"summary_points" jsonb NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shared_summaries_key_unique" UNIQUE("url_hash","language","input_hash","version"),
	CONSTRAINT "shared_summaries_language_check" CHECK ("shared_summaries"."language" in ('ko', 'en'))
);
--> statement-breakpoint
-- 이미 있는 본문은 어디서 왔는지 알 수 없다. 'client' 로 둔다 — 사용자 간 재사용의 대상이 아니다.
ALTER TABLE "content_bodies" ADD COLUMN "origin" text DEFAULT 'client' NOT NULL;--> statement-breakpoint
ALTER TABLE "shared_embedding_chunks" ADD CONSTRAINT "shared_embedding_chunks_shared_embedding_id_shared_embeddings_id_fk" FOREIGN KEY ("shared_embedding_id") REFERENCES "public"."shared_embeddings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_bodies" ADD CONSTRAINT "content_bodies_origin_check" CHECK ("content_bodies"."origin" in ('client', 'server'));