-- 기본 상품 리스트 이력(PL-3, 2026-12-23 1팀 결정) — 기본을 바꿔도 지난 날의 기본이 바뀌지 않게 바뀌기 전 값과 마지막 날을 저장한다.
-- 지금 쓰는 product_list_schedules 는 그대로 두고 표를 하나 더한다.
CREATE TABLE "product_list_schedule_histories" (
    "product_list_schedule_history_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "store_id" INTEGER NOT NULL,
    "product_list_id" INTEGER NOT NULL,
    "general_price_list_id" INTEGER,
    "promotion_price_list_id" INTEGER,
    "start_date" DATE,
    "end_date" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,

    CONSTRAINT "product_list_schedule_histories_pkey" PRIMARY KEY ("product_list_schedule_history_id")
);
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_dates_order" CHECK ("start_date" IS NULL OR "end_date" >= "start_date");
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_price_lists_not_same" CHECK ("general_price_list_id" <> "promotion_price_list_id");
CREATE INDEX "product_list_schedule_histories_store_id_end_date_idx" ON "product_list_schedule_histories" ("store_id", "end_date");
CREATE INDEX "product_list_schedule_histories_product_list_id_idx" ON "product_list_schedule_histories" ("product_list_id");
CREATE INDEX "product_list_schedule_histories_general_price_list_id_idx" ON "product_list_schedule_histories" ("general_price_list_id");
CREATE INDEX "product_list_schedule_histories_promotion_price_list_id_idx" ON "product_list_schedule_histories" ("promotion_price_list_id");
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores" ("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_product_list_id_fkey" FOREIGN KEY ("product_list_id") REFERENCES "product_lists" ("product_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_general_price_list_id_fkey" FOREIGN KEY ("general_price_list_id") REFERENCES "price_lists" ("price_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_promotion_price_list_id_fkey" FOREIGN KEY ("promotion_price_list_id") REFERENCES "price_lists" ("price_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
COMMENT ON TABLE "product_list_schedule_histories" IS '기본 상품 리스트 이력 — 점포의 기본 상품 리스트 · 가격 리스트가 바뀌기 전 값과 그 값을 쓴 마지막 날(PL-3). 그 날을 품은 이력이 있으면 지난 날의 기본은 이력이고, 없으면 지금 기본 줄이다. 다른 점포에 복사하지 않는다.';
COMMENT ON COLUMN "product_list_schedule_histories"."product_list_schedule_history_id" IS '기본 이력 ID';
COMMENT ON COLUMN "product_list_schedule_histories"."store_id" IS '점포 — stores FK';
COMMENT ON COLUMN "product_list_schedule_histories"."product_list_id" IS '상품 리스트 — product_lists FK. 그때의 기본 상품 리스트';
COMMENT ON COLUMN "product_list_schedule_histories"."general_price_list_id" IS '일반 가격 리스트 — price_lists FK. 비면 표준가격';
COMMENT ON COLUMN "product_list_schedule_histories"."promotion_price_list_id" IS '프로모션 가격 리스트 — price_lists FK. 비면 일반 가격';
COMMENT ON COLUMN "product_list_schedule_histories"."start_date" IS '시작일 — 비면 처음부터';
COMMENT ON COLUMN "product_list_schedule_histories"."end_date" IS '종료일 — 이 날까지 이 기본을 썼다';
COMMENT ON COLUMN "product_list_schedule_histories"."created_at" IS '등록 일시';
COMMENT ON COLUMN "product_list_schedule_histories"."created_by" IS '등록자 — admin_accounts FK. 기본을 바꾼 사람';
