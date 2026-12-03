-- 요약도 키워드 검색 대상이다 (search.md SRCH-1). 한 줄 요약과 핵심 포인트(JSON 배열을 글로)를
-- 인덱스의 식에 넣어 다시 만든다. 질의의 식이 이 식과 같아야 인덱스를 쓴다
-- (apps/api 의 search/keyword.ts).
DROP INDEX "contents_search_idx";--> statement-breakpoint
CREATE INDEX "contents_search_idx" ON "contents" USING pgroonga ((ARRAY["title", "description", "url", "domain", "note", "summary", ("summary_points")::text]) pgroonga_text_array_full_text_search_ops_v2) WITH (tokenizer = 'TokenNgram("unify_alphabet", false, "unify_digit", false, "unify_symbol", false)', normalizers = 'NormalizerNFKC150');
