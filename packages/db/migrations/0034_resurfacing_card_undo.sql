ALTER TABLE "resurfacing_round_items" ADD COLUMN "prev_snoozed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "resurfacing_round_items" ADD COLUMN "prev_choice" text;--> statement-breakpoint
ALTER TABLE "resurfacing_round_items" ADD COLUMN "prev_included" boolean;