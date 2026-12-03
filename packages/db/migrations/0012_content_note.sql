ALTER TABLE "contents" ADD COLUMN "note" text;--> statement-breakpoint
-- 메모도 키워드 검색 대상이다 (search.md SRCH-1). 인덱스의 식에 메모를 넣어 다시 만든다.
-- 질의의 식이 이 인덱스의 식과 같아야 인덱스를 쓴다 (apps/api 의 search/keyword.ts).
DROP INDEX "contents_search_idx";--> statement-breakpoint
CREATE INDEX "contents_search_idx" ON "contents" USING pgroonga ((ARRAY["title", "description", "url", "domain", "note"]) pgroonga_text_array_full_text_search_ops_v2) WITH (tokenizer = 'TokenNgram("unify_alphabet", false, "unify_digit", false, "unify_symbol", false)', normalizers = 'NormalizerNFKC150');
