-- 글(본문·공유 텍스트)이 있는데 요약 잡 없이 "생성 중"에 멈춘 콘텐츠를 되살린다 (Issue #185).
-- 다시 저장하며 본문이 생긴 콘텐츠와, 공유 텍스트로 저장했는데 페이지를 가져오지 못한 콘텐츠가
-- 잡 없이 `pending` 으로 남았다. "한도 초과로 대기"로 돌리면 워커의 ai-backlog 잡이 요금제와
-- 남은 한도를 보고 요약 큐로 다시 보낸다. 하루가 지나지 않은 것은 잡이 아직 큐에 있을 수 있어
-- 건드리지 않는다.
UPDATE "contents"
SET "summary_status" = 'limit_waiting'
WHERE "summary_status" = 'pending'
  AND "metadata_status" <> 'pending'
  AND "extraction_level" <> 'metadata_only'
  AND "saved_at" < now() - interval '1 day';
