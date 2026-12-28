-- 상품 리스트 일정 변경 이력(PL-3 · PL-5, 2026-12-23 · 24 1팀 결정) — 점포 적용(product_list_schedules)의 기본 · 기간 줄을 등록 · 수정 ·
-- 삭제할 때마다 한 줄을 저장한다. 등록 · 수정은 바뀐 뒤 값, 삭제는 삭제된 줄의 값이다(work_schedule_histories · store_change_histories 와
-- 같은 방식, 2026-12-24 사용자 결정). 일정 줄마다 created_at <= T 인 가장 최근 줄이 시각 T 의 값이고, 그 줄이 DELETE 면 그때 없던 줄이다.
-- 판매는 이 표를 읽지 않는다 — 지금 파는 줄은 일정 표가 날짜로 정한다. 이 표는 지난 일정 · 이력 화면용이다.
-- 지금 있는 일정 줄마다 CREATE 줄을 넣는다(값 = 지금 값, 등록 일시 · 등록자 = 그 줄의 것).
CREATE TYPE "product_list_schedule_change_type" AS ENUM ('CREATE', 'UPDATE', 'DELETE');
COMMENT ON TYPE "product_list_schedule_change_type" IS '등록 · 수정 · 삭제';

CREATE TABLE "product_list_schedule_histories" (
    "product_list_schedule_history_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "product_list_schedule_id" INTEGER NOT NULL,
    "change_type" "product_list_schedule_change_type" NOT NULL,
    "store_id" INTEGER NOT NULL,
    "list_role" "product_list_role" NOT NULL,
    "product_list_id" INTEGER NOT NULL,
    "general_price_list_id" INTEGER,
    "promotion_price_list_id" INTEGER,
    "start_date" DATE,
    "end_date" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER,

    CONSTRAINT "product_list_schedule_histories_pkey" PRIMARY KEY ("product_list_schedule_history_id")
);
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_list_role_fields" CHECK (("list_role" = 'DEFAULT' AND ("start_date" IS NULL OR "end_date" IS NULL OR "end_date" >= "start_date")) OR ("list_role" = 'PERIOD' AND "start_date" IS NOT NULL AND "end_date" IS NOT NULL AND "end_date" >= "start_date"));
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_price_lists_not_same" CHECK ("general_price_list_id" <> "promotion_price_list_id");
-- 등록자가 없는 줄은 코드가 만든 표준 기본 줄의 등록뿐이다(일정 표의 created_by 와 같다)
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_created_by_required" CHECK ("created_by" IS NOT NULL OR ("change_type" = 'CREATE' AND "list_role" = 'DEFAULT'));
CREATE INDEX "product_list_schedule_histories_store_id_created_at_idx" ON "product_list_schedule_histories" ("store_id", "created_at");
CREATE INDEX "product_list_schedule_histories_schedule_id_created_at_idx" ON "product_list_schedule_histories" ("product_list_schedule_id", "created_at");
CREATE INDEX "product_list_schedule_histories_product_list_id_idx" ON "product_list_schedule_histories" ("product_list_id");
CREATE INDEX "product_list_schedule_histories_general_price_list_id_idx" ON "product_list_schedule_histories" ("general_price_list_id");
CREATE INDEX "product_list_schedule_histories_promotion_price_list_id_idx" ON "product_list_schedule_histories" ("promotion_price_list_id");
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores" ("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_product_list_id_fkey" FOREIGN KEY ("product_list_id") REFERENCES "product_lists" ("product_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_general_price_list_id_fkey" FOREIGN KEY ("general_price_list_id") REFERENCES "price_lists" ("price_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_promotion_price_list_id_fkey" FOREIGN KEY ("promotion_price_list_id") REFERENCES "price_lists" ("price_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
COMMENT ON TABLE "product_list_schedule_histories" IS '상품 리스트 일정 변경 이력 — 점포 적용(product_list_schedules)의 기본 · 기간 줄을 등록 · 수정 · 삭제할 때마다 한 줄(PL-3 · PL-5). 등록 · 수정은 바뀐 뒤 값, 삭제는 삭제된 줄의 값. 일정 줄마다 created_at <= T 인 가장 최근 줄이 시각 T 의 값이다(DELETE 면 없음). 판매는 읽지 않는다. 다른 점포에 복사하지 않는다.';
COMMENT ON COLUMN "product_list_schedule_histories"."product_list_schedule_history_id" IS '일정 변경 이력 ID';
COMMENT ON COLUMN "product_list_schedule_histories"."product_list_schedule_id" IS '노출 ID — 삭제된 줄도 가리키므로 외래키가 없다';
COMMENT ON COLUMN "product_list_schedule_histories"."change_type" IS '구분 — 등록 · 수정 · 삭제';
COMMENT ON COLUMN "product_list_schedule_histories"."store_id" IS '점포 — stores FK';
COMMENT ON COLUMN "product_list_schedule_histories"."list_role" IS '노출 역할 — 기본 · 기간';
COMMENT ON COLUMN "product_list_schedule_histories"."product_list_id" IS '상품 리스트 — product_lists FK';
COMMENT ON COLUMN "product_list_schedule_histories"."general_price_list_id" IS '일반 가격 리스트 — price_lists FK. 비면 표준가격';
COMMENT ON COLUMN "product_list_schedule_histories"."promotion_price_list_id" IS '프로모션 가격 리스트 — price_lists FK. 비면 일반 가격';
COMMENT ON COLUMN "product_list_schedule_histories"."start_date" IS '시작일 — 기간은 필수, 기본은 익일부터 복사로 생긴 줄만';
COMMENT ON COLUMN "product_list_schedule_histories"."end_date" IS '종료일 — 기간은 필수, 기본은 익일부터 복사로 끝난 줄만';
COMMENT ON COLUMN "product_list_schedule_histories"."created_at" IS '변경 일시 — 이 값으로 저장된 때(삭제면 삭제된 때). 언제 파는지는 시작일 · 종료일이 정한다';
COMMENT ON COLUMN "product_list_schedule_histories"."created_by" IS '변경자 — admin_accounts FK. 코드가 만든 표준 기본 줄의 등록은 비어 있다';

-- 지금 있는 일정 줄의 등록
INSERT INTO "product_list_schedule_histories" ("product_list_schedule_id", "change_type", "store_id", "list_role", "product_list_id", "general_price_list_id", "promotion_price_list_id", "start_date", "end_date", "created_at", "created_by")
SELECT "product_list_schedule_id", 'CREATE', "store_id", "list_role", "product_list_id", "general_price_list_id", "promotion_price_list_id", "start_date", "end_date", "created_at", "created_by"
FROM "product_list_schedules";

DO $$
DECLARE
  schedules INTEGER;
  creates INTEGER;
BEGIN
  SELECT count(*) INTO schedules FROM "product_list_schedules";
  SELECT count(*) INTO creates FROM "product_list_schedule_histories" WHERE "change_type" = 'CREATE';
  IF schedules <> creates THEN
    RAISE EXCEPTION '일정 줄 %건 중 등록 이력 %건', schedules, creates;
  END IF;
END $$;
