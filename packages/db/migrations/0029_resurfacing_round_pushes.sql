CREATE TABLE "resurfacing_round_pushes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"round_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resurfacing_round_pushes_round_id_device_id_unique" UNIQUE("round_id","device_id"),
	CONSTRAINT "resurfacing_round_pushes_status_check" CHECK ("resurfacing_round_pushes"."status" in ('pending', 'sending', 'sent', 'failed', 'skipped'))
);
--> statement-breakpoint
ALTER TABLE "resurfacing_round_pushes" ADD CONSTRAINT "resurfacing_round_pushes_round_id_resurfacing_rounds_id_fk" FOREIGN KEY ("round_id") REFERENCES "public"."resurfacing_rounds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resurfacing_round_pushes" ADD CONSTRAINT "resurfacing_round_pushes_device_id_push_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."push_devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "resurfacing_round_pushes_device_id_idx" ON "resurfacing_round_pushes" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "resurfacing_round_pushes_pending_idx" ON "resurfacing_round_pushes" USING btree ("round_id") WHERE "resurfacing_round_pushes"."status" = 'pending';