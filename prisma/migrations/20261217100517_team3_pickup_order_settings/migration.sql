-- 픽업오더 점포 주문 설정 · 번호 발급 기록 — 주문 생성과 접수대기 전환이 읽고 쓰는 표 2개.
-- 근거: 픽업 명세 S-OCNUMB · S-OCAPPR · S-PYCHCK, 정책 PL-ORDPAY(ORD-06 · 07 · 15 · 16 · 17), DC-ORDFLH 부록 A.
--
-- 부록 A 와 다른 점
--   · 픽업시간 선택지 목록(pickup_time_options) 대신 도착 최소 시간을 둔다(2026-12-01 결정, ORD-17).
--   · 픽업번호 번호대를 두고, 바꾼 번호대는 적용 시작일과 함께 따로 둔다(2026-12-10 결정, ORD-16).
--   · 자동으로 꺼진 이유 · 끊기기 전 상태 · 미접수 연속 횟수 · 매장 PC 표는 주문받기 작업에서 더한다.

-- 행이 없는 점포는 주문받기 OFF 다.
CREATE TABLE "pickup_store_settings" (
    "store_id" INTEGER NOT NULL,
    "is_accepting_orders" BOOLEAN NOT NULL DEFAULT false,
    "last_heartbeat_at" TIMESTAMPTZ(3),
    "auto_cancel_minutes" INTEGER NOT NULL DEFAULT 15,
    "min_pickup_minutes" INTEGER NOT NULL DEFAULT 5,
    "pickup_number_start" INTEGER NOT NULL DEFAULT 900,
    "pickup_number_end" INTEGER NOT NULL DEFAULT 999,
    "next_pickup_number_start" INTEGER,
    "next_pickup_number_end" INTEGER,
    "next_pickup_number_date" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "pickup_store_settings_pkey" PRIMARY KEY ("store_id")
);

-- 점포 · 영업일마다 한 줄. 이 줄을 고치는 동안의 행 잠금으로 번호를 차례로 매긴다.
CREATE TABLE "pickup_number_counters" (
    "store_id" INTEGER NOT NULL,
    "business_date" DATE NOT NULL,
    "last_order_sequence" INTEGER NOT NULL,
    "last_pickup_number" INTEGER NOT NULL,

    CONSTRAINT "pickup_number_counters_pkey" PRIMARY KEY ("store_id", "business_date")
);

ALTER TABLE "pickup_store_settings" ADD CONSTRAINT "pickup_store_settings_auto_cancel_minutes_check" CHECK ("auto_cancel_minutes" BETWEEN 5 AND 30 AND "auto_cancel_minutes" % 5 = 0);
ALTER TABLE "pickup_store_settings" ADD CONSTRAINT "pickup_store_settings_min_pickup_minutes_check" CHECK ("min_pickup_minutes" BETWEEN 5 AND 30 AND "min_pickup_minutes" % 5 = 0);
-- 번호대는 1 ~ 9999 안의 100개 이상(S-OCNUMB)
ALTER TABLE "pickup_store_settings" ADD CONSTRAINT "pickup_store_settings_pickup_number_check" CHECK ("pickup_number_start" >= 1 AND "pickup_number_end" <= 9999 AND "pickup_number_end" - "pickup_number_start" >= 99);
ALTER TABLE "pickup_store_settings" ADD CONSTRAINT "pickup_store_settings_next_pickup_number_check" CHECK (num_nonnulls("next_pickup_number_start", "next_pickup_number_end", "next_pickup_number_date") IN (0, 3) AND "next_pickup_number_start" >= 1 AND "next_pickup_number_end" <= 9999 AND "next_pickup_number_end" - "next_pickup_number_start" >= 99);
ALTER TABLE "pickup_number_counters" ADD CONSTRAINT "pickup_number_counters_values_check" CHECK ("last_order_sequence" BETWEEN 1 AND 9999 AND "last_pickup_number" BETWEEN 1 AND 9999);

ALTER TABLE "pickup_store_settings" ADD CONSTRAINT "pickup_store_settings_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "pickup_number_counters" ADD CONSTRAINT "pickup_number_counters_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- 옵션이 메뉴 1개에 실제로 더한 금액. 기본 수량 때문에 추가 가격 × 수량이 아니고(MNU-05), 기본 수량은 나중에 바뀔 수 있어
-- 주문할 때 남기지 않으면 주문 상세 · 영수증에서 옵션 금액을 다시 셈할 수 없다.
ALTER TABLE "pickup_order_item_options" ADD COLUMN "added_amount" INTEGER NOT NULL;
ALTER TABLE "pickup_order_item_options" ADD CONSTRAINT "pickup_order_item_options_added_amount_check" CHECK ("added_amount" >= 0);

-- 회원마다 결제 대기 주문은 하나다(S-PYCHCK, ORD-02)
CREATE UNIQUE INDEX "pickup_orders_customer_id_pending_key" ON "pickup_orders" ("customer_id") WHERE "status" = 'PAYMENT_PENDING';
