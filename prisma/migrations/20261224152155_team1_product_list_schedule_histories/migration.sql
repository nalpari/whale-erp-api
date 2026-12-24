-- 상품 리스트 일정 변경 이력(PL-3, 2026-12-23 · 2026-12-24 1팀 결정) — 점포 적용의 기본 · 기간 줄이 바뀌거나 없어지면 바뀌기 전 줄을
-- 적용 시각과 함께 저장한다. 하루 안에서 바뀌어도 「시각 T 에 적용 중이던 줄」을 찾게 한다.
-- product_list_schedules 는 그대로 두고(칸 추가 없음) 표를 하나 더한다. 점포 적용 저장은 바뀐 줄만 지우고 새로 넣으므로 지금 줄의
-- created_at 이 적용 시작이다.
CREATE TABLE "product_list_schedule_histories" (
    "product_list_schedule_history_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "product_list_schedule_id" INTEGER NOT NULL,
    "store_id" INTEGER NOT NULL,
    "list_role" "product_list_role" NOT NULL,
    "product_list_id" INTEGER NOT NULL,
    "general_price_list_id" INTEGER,
    "promotion_price_list_id" INTEGER,
    "start_date" DATE,
    "end_date" DATE,
    "applied_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,

    CONSTRAINT "product_list_schedule_histories_pkey" PRIMARY KEY ("product_list_schedule_history_id")
);
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_list_role_fields" CHECK (("list_role" = 'DEFAULT' AND ("start_date" IS NULL OR "end_date" IS NULL OR "end_date" >= "start_date")) OR ("list_role" = 'PERIOD' AND "start_date" IS NOT NULL AND "end_date" IS NOT NULL AND "end_date" >= "start_date"));
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_applied_before_created" CHECK ("applied_at" <= "created_at");
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_price_lists_not_same" CHECK ("general_price_list_id" <> "promotion_price_list_id");
CREATE INDEX "product_list_schedule_histories_store_id_created_at_idx" ON "product_list_schedule_histories" ("store_id", "created_at");
CREATE INDEX "product_list_schedule_histories_store_id_applied_at_idx" ON "product_list_schedule_histories" ("store_id", "applied_at");
CREATE INDEX "product_list_schedule_histories_product_list_id_idx" ON "product_list_schedule_histories" ("product_list_id");
CREATE INDEX "product_list_schedule_histories_general_price_list_id_idx" ON "product_list_schedule_histories" ("general_price_list_id");
CREATE INDEX "product_list_schedule_histories_promotion_price_list_id_idx" ON "product_list_schedule_histories" ("promotion_price_list_id");
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores" ("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_product_list_id_fkey" FOREIGN KEY ("product_list_id") REFERENCES "product_lists" ("product_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_general_price_list_id_fkey" FOREIGN KEY ("general_price_list_id") REFERENCES "price_lists" ("price_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_promotion_price_list_id_fkey" FOREIGN KEY ("promotion_price_list_id") REFERENCES "price_lists" ("price_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedule_histories" ADD CONSTRAINT "product_list_schedule_histories_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
COMMENT ON TABLE "product_list_schedule_histories" IS '상품 리스트 일정 변경 이력 — 점포 적용(product_list_schedules)의 기본 · 기간 줄이 바뀌거나 없어지기 전 값과 적용한 때(PL-3). 시각 T 에 적용 중이던 줄은 지금 줄 중 created_at <= T 와 이 표의 applied_at <= T < created_at 이다. 다른 점포에 복사하지 않는다.';
COMMENT ON COLUMN "product_list_schedule_histories"."product_list_schedule_history_id" IS '일정 변경 이력 ID';
COMMENT ON COLUMN "product_list_schedule_histories"."product_list_schedule_id" IS '원래 노출 ID — 그 줄은 삭제되므로 외래키가 없다';
COMMENT ON COLUMN "product_list_schedule_histories"."store_id" IS '점포 — stores FK';
COMMENT ON COLUMN "product_list_schedule_histories"."list_role" IS '노출 역할 — 원래 줄의 기본 · 기간';
COMMENT ON COLUMN "product_list_schedule_histories"."product_list_id" IS '상품 리스트 — product_lists FK';
COMMENT ON COLUMN "product_list_schedule_histories"."general_price_list_id" IS '일반 가격 리스트 — price_lists FK. 비면 표준가격';
COMMENT ON COLUMN "product_list_schedule_histories"."promotion_price_list_id" IS '프로모션 가격 리스트 — price_lists FK. 비면 일반 가격';
COMMENT ON COLUMN "product_list_schedule_histories"."start_date" IS '시작일 — 기간은 필수, 기본은 익일부터 복사로 생긴 줄만';
COMMENT ON COLUMN "product_list_schedule_histories"."end_date" IS '종료일 — 기간은 필수, 기본은 익일부터 복사로 끝난 줄만';
COMMENT ON COLUMN "product_list_schedule_histories"."applied_at" IS '적용 시작 일시 — 원래 줄의 등록 일시';
COMMENT ON COLUMN "product_list_schedule_histories"."created_at" IS '등록 일시 — 일정이 바뀐 실제 시각 = 적용 끝';
COMMENT ON COLUMN "product_list_schedule_histories"."created_by" IS '등록자 — admin_accounts FK. 일정을 바꾼 사람';
