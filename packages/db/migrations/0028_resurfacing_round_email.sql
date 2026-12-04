ALTER TABLE "resurfacing_rounds" ADD COLUMN "email_status" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "resurfacing_rounds" ADD COLUMN "email_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "resurfacing_rounds" ADD COLUMN "email_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "resurfacing_rounds" ADD CONSTRAINT "resurfacing_rounds_email_status_check" CHECK ("resurfacing_rounds"."email_status" in ('none', 'pending', 'sending', 'sent', 'failed'));