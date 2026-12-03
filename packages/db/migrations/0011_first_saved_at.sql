ALTER TABLE "contents" ADD COLUMN "first_saved_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
-- 이미 있던 콘텐츠의 처음 저장한 날은 그때의 저장일이다.
UPDATE "contents" SET "first_saved_at" = "saved_at";
