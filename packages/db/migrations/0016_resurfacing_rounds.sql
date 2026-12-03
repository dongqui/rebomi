CREATE TABLE "resurfacing_folders" (
	"user_id" uuid NOT NULL,
	"folder" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resurfacing_folders_user_id_folder_pk" PRIMARY KEY("user_id","folder")
);
--> statement-breakpoint
CREATE TABLE "resurfacing_round_items" (
	"round_id" uuid NOT NULL,
	"content_id" uuid NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "resurfacing_round_items_round_id_content_id_pk" PRIMARY KEY("round_id","content_id")
);
--> statement-breakpoint
CREATE TABLE "resurfacing_rounds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"round_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resurfacing_rounds_user_id_round_date_unique" UNIQUE("user_id","round_date")
);
--> statement-breakpoint
ALTER TABLE "contents" ADD COLUMN "resurfacing_choice" text;--> statement-breakpoint
ALTER TABLE "contents" ADD COLUMN "last_resurfaced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "timezone" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "resurfacing_frequency" text DEFAULT 'thrice_weekly' NOT NULL;--> statement-breakpoint
ALTER TABLE "resurfacing_folders" ADD CONSTRAINT "resurfacing_folders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resurfacing_round_items" ADD CONSTRAINT "resurfacing_round_items_round_id_resurfacing_rounds_id_fk" FOREIGN KEY ("round_id") REFERENCES "public"."resurfacing_rounds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resurfacing_round_items" ADD CONSTRAINT "resurfacing_round_items_content_id_contents_id_fk" FOREIGN KEY ("content_id") REFERENCES "public"."contents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resurfacing_rounds" ADD CONSTRAINT "resurfacing_rounds_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "resurfacing_round_items_content_id_idx" ON "resurfacing_round_items" USING btree ("content_id");--> statement-breakpoint
ALTER TABLE "contents" ADD CONSTRAINT "contents_resurfacing_choice_check" CHECK ("contents"."resurfacing_choice" is null or "contents"."resurfacing_choice" in ('included', 'stopped'));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_resurfacing_frequency_check" CHECK ("users"."resurfacing_frequency" in ('off', 'weekly', 'thrice_weekly', 'daily'));