CREATE TABLE "ai_batch_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"content_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"batch_id" uuid,
	"position" integer,
	"request_count" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"language" text,
	"with_points" boolean DEFAULT false NOT NULL,
	"input_hash" text NOT NULL,
	"estimated_tokens" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_batch_items_kind_check" CHECK ("ai_batch_items"."kind" in ('summary', 'embedding')),
	CONSTRAINT "ai_batch_items_status_check" CHECK ("ai_batch_items"."status" in ('queued', 'submitted', 'done', 'failed', 'dropped')),
	CONSTRAINT "ai_batch_items_language_check" CHECK ("ai_batch_items"."language" is null or "ai_batch_items"."language" in ('ko', 'en'))
);
--> statement-breakpoint
CREATE TABLE "ai_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"model" text NOT NULL,
	"provider_name" text,
	"state" text NOT NULL,
	"provider_state" text,
	"request_count" integer NOT NULL,
	"estimated_tokens" integer NOT NULL,
	"submitted_at" timestamp with time zone,
	"deadline_at" timestamp with time zone,
	"last_polled_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_batches_kind_check" CHECK ("ai_batches"."kind" in ('summary', 'embedding')),
	CONSTRAINT "ai_batches_state_check" CHECK ("ai_batches"."state" in ('submitting', 'submitted', 'applied', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "llm_calls" ADD COLUMN "batch" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_batch_items" ADD CONSTRAINT "ai_batch_items_content_id_contents_id_fk" FOREIGN KEY ("content_id") REFERENCES "public"."contents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_batch_items" ADD CONSTRAINT "ai_batch_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_batch_items" ADD CONSTRAINT "ai_batch_items_batch_id_ai_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."ai_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_batch_items_live_unique" ON "ai_batch_items" USING btree ("content_id","kind") WHERE "ai_batch_items"."status" in ('queued', 'submitted');--> statement-breakpoint
CREATE INDEX "ai_batch_items_kind_status_created_at_idx" ON "ai_batch_items" USING btree ("kind","status","created_at");--> statement-breakpoint
CREATE INDEX "ai_batch_items_batch_id_idx" ON "ai_batch_items" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "ai_batches_state_idx" ON "ai_batches" USING btree ("state");