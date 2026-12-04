-- 좌표 없는 본사 점포의 출퇴근 위치 적용을 미사용으로 (WHALEERP-749).
--
-- 본사 점포를 만들 때(가입 · 플랫폼 BP 등록 · 20261117150907_team1_hq_stores) 좌표가 없으면 위치 적용 칸을 넣지 않아
-- DB 기본값 true 가 들어갔다. 점포는 미사용으로 시작하고 좌표가 있을 때만 사용으로 바꿀 수 있다 — 화면도 좌표가 없으면
-- 미사용으로 보여 DB 와 달랐다. createHqStore 는 이제 좌표가 없으면 false 를 넣고, 이미 만든 행을 여기서 맞춘다.
-- 사람이 바꾼 값이 아니라 점포 변경 이력은 남기지 않는다. 일반 점포와 칸 기본값(@default(true))은 그대로 둔다.
UPDATE "stores"
SET "is_location_applied" = false
WHERE "is_hq"
  AND ("latitude" IS NULL OR "longitude" IS NULL)
  AND "is_location_applied";
