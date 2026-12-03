ALTER TABLE "contents" ADD COLUMN "resurfacing_confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "contents" ADD COLUMN "resurfacing_snoozed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "resurfacing_round_items" ADD COLUMN "opened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "resurfacing_round_items" ADD COLUMN "handled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "resurfacing_round_items" ADD COLUMN "handled_action" text;--> statement-breakpoint
ALTER TABLE "resurfacing_round_items" ADD CONSTRAINT "resurfacing_round_items_handled_check" CHECK (("resurfacing_round_items"."handled_at" is null) = ("resurfacing_round_items"."handled_action" is null));--> statement-breakpoint
ALTER TABLE "resurfacing_round_items" ADD CONSTRAINT "resurfacing_round_items_handled_action_check" CHECK ("resurfacing_round_items"."handled_action" is null or "resurfacing_round_items"."handled_action" in ('snoozed', 'stopped', 'trashed'));