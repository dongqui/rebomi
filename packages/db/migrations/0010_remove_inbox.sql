ALTER TABLE "contents" DROP CONSTRAINT "contents_trashed_from_check";--> statement-breakpoint
ALTER TABLE "contents" DROP CONSTRAINT "contents_archive_state_check";--> statement-breakpoint
ALTER TABLE "contents" DROP CONSTRAINT "contents_trashed_fields_check";--> statement-breakpoint
-- Inbox와 "보관됨"의 구분을 없앤다 (library.md LIB-2 폐기). 둘 다 보관함이 된다.
-- 휴지통의 콘텐츠는 그대로 두고, 복구하면 보관함으로 간다.
UPDATE "contents" SET "archive_state" = 'saved' WHERE "archive_state" in ('inbox', 'archived');--> statement-breakpoint
ALTER TABLE "contents" ALTER COLUMN "archive_state" SET DEFAULT 'saved';--> statement-breakpoint
ALTER TABLE "contents" DROP COLUMN "trashed_from";--> statement-breakpoint
ALTER TABLE "contents" ADD CONSTRAINT "contents_archive_state_check" CHECK ("contents"."archive_state" in ('saved', 'trashed'));--> statement-breakpoint
ALTER TABLE "contents" ADD CONSTRAINT "contents_trashed_fields_check" CHECK (("contents"."archive_state" = 'trashed') = ("contents"."trashed_at" is not null));
