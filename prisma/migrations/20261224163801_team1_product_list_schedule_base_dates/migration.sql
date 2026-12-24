-- 점포 적용의 기본 줄에 시작일 · 종료일 (1팀 사용자 결정 2026-12-24)
--
-- 판매는 점포 적용 표(product_list_schedules)만 읽는다 — 이력(product_list_schedule_histories)은 변경 기록이다(PL-3).
-- 익일부터 복사하면 지금 기본은 종료일을 오늘로, 새 기본은 시작일을 익일로 넣는다. 그래서 기본 줄도 날짜를 가질 수 있고,
-- 점포마다 기본 줄이 여럿일 수 있다(끝난 기본 · 오늘 기본 · 예정된 기본). 비어 있는 날짜는 그쪽으로 열려 있다.
-- 날마다 기본이 하나만 걸리는 것(앞 줄의 종료일 다음 날에 다음 줄이 시작하고, 마지막 줄은 종료일이 없다)은 앱 검사다
-- (isBaseChain — 저장 · 복사). 데이터베이스는 종료일이 없는 기본 줄을 점포마다 하나로 막는다.
-- 지금 있는 기본 줄은 모두 날짜가 비어 있어 그대로 맞는다.

ALTER TABLE "product_list_schedules" DROP CONSTRAINT "product_list_schedules_list_role_fields";
ALTER TABLE "product_list_schedules" ADD CONSTRAINT "product_list_schedules_list_role_fields" CHECK (("list_role" = 'DEFAULT' AND ("start_date" IS NULL OR "end_date" IS NULL OR "end_date" >= "start_date")) OR ("list_role" = 'PERIOD' AND "start_date" IS NOT NULL AND "end_date" IS NOT NULL AND "end_date" >= "start_date"));

DROP INDEX "product_list_schedules_store_id_default_key";
CREATE UNIQUE INDEX "product_list_schedules_store_id_default_key" ON "product_list_schedules" ("store_id") WHERE "list_role" = 'DEFAULT' AND "end_date" IS NULL;

COMMENT ON COLUMN "product_list_schedules"."list_role" IS '노출 역할 — 기본은 날마다 하나(종료일이 없는 기본은 점포마다 하나), 기간은 여럿';
COMMENT ON COLUMN "product_list_schedules"."start_date" IS '시작일 — 기간은 필수. 기본은 비면 처음부터(익일부터 복사로 생긴 기본은 익일)';
COMMENT ON COLUMN "product_list_schedules"."end_date" IS '종료일 — 기간은 필수, 시작일 이후(같은 날 포함). 기본은 비면 계속(익일부터 복사로 끝난 기본은 오늘)';
COMMENT ON COLUMN "product_list_schedules"."created_at" IS '등록 일시 — 실제 등록 시각. 언제 파는지는 시작일 · 종료일이 정한다';
