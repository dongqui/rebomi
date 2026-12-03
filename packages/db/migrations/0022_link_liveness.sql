ALTER TABLE "contents" ADD COLUMN "link_gone_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "contents" ADD COLUMN "link_gone_checks" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "contents" ADD COLUMN "link_next_check_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "contents" ADD COLUMN "link_checked_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "contents_link_next_check_at_idx" ON "contents" USING btree ("link_next_check_at") WHERE "contents"."link_next_check_at" is not null;