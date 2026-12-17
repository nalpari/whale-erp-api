-- 픽업오더 주문 표 8개 — 주문 · 상품 · 옵션 · 상태 이력 · 이벤트 · 클레임 · 대상 품목 · 매장 요청(중복 방지 키).
-- 근거: 픽업 명세 S-SYCHNG · S-SYEVNT · S-OCAPPR · S-OCNUMB, 정책 PL-ORDPAY, WHALE ERP 문서 DC-ORDFLH 부록 A.
--
-- 부록 A 와 다른 점
--   · 표 이름에 pickup_ 을 붙인다(DC-PKTECH 4절 — 나중에 픽업 서버를 떼어낼 수 있게).
--   · 접수대기 값은 매장 프로그램 API 초안과 같은 WAITING_ACCEPTANCE 다(부록 A 는 ACCEPT_WAITING).
--   · 잔별 옵션(cup_index)은 1차 범위 밖이라 칸이 없다(2026-12-01 결정). 면세 금액 칸을 더했다(2026-12-10 결정).
--   · 클레임은 만들 때 모두 완료라 상태 · 상태 이력을 두지 않는다.
-- 아직 만들지 않은 것: 결제 · 결제 취소 · 환불(계약 PG 미정), 고객, 장바구니, 점포 주문 설정, 번호 발급 기록.
-- customer_id 는 고객 표가 생기면 그 마이그레이션에서 외래키를 건다.
--
-- 3팀 논리 카탈로그에 아직 없어 물리 생성기를 거치지 않고 손으로 썼다(bulk_exports 와 같다).

CREATE TYPE "pickup_order_status" AS ENUM ('PAYMENT_PENDING', 'PAYMENT_FAILED', 'WAITING_ACCEPTANCE', 'PREPARING', 'READY', 'PICKED_UP', 'STORE_CANCELED', 'CUSTOMER_CANCELED');
COMMENT ON TYPE "pickup_order_status" IS '결제 대기 · 결제 실패 · 접수대기 · 제조중 · 제조완료 · 픽업완료 · 매장취소 · 고객취소';
CREATE TYPE "pickup_order_actor" AS ENUM ('CUSTOMER', 'STORE', 'SYSTEM');
COMMENT ON TYPE "pickup_order_actor" IS '고객 · 매장 · 자동';
CREATE TYPE "pickup_order_event_kind" AS ENUM ('ORDER_CREATED', 'ORDER_UPDATED');
COMMENT ON TYPE "pickup_order_event_kind" IS '새 주문 · 주문 변경';
CREATE TYPE "pickup_claim_type" AS ENUM ('CUSTOMER_CANCEL', 'STORE_REJECT', 'STORE_CANCEL', 'AUTO_CANCEL', 'REMAKE');
COMMENT ON TYPE "pickup_claim_type" IS '고객 취소 · 점포 거부 · 점포 취소 · 미접수 자동 취소 · 재제조';
CREATE TYPE "pickup_remake_fault_type" AS ENUM ('STORE_FAULT', 'CUSTOMER_MISTAKE');
COMMENT ON TYPE "pickup_remake_fault_type" IS '매장 과실 · 고객 실수';

CREATE TABLE "pickup_orders" (
    "pickup_order_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "bp_code_id" INTEGER NOT NULL,
    "store_id" INTEGER NOT NULL,
    "customer_id" INTEGER NOT NULL,
    "status" "pickup_order_status" NOT NULL DEFAULT 'PAYMENT_PENDING',
    "order_number" TEXT,
    "pickup_number" INTEGER,
    "pickup_minutes" INTEGER NOT NULL,
    "arrival_at" TIMESTAMPTZ(3),
    "request_note" TEXT,
    "customer_name" TEXT NOT NULL,
    "customer_phone" TEXT NOT NULL,
    "store_name" TEXT NOT NULL,
    "store_phone" TEXT,
    "store_address" TEXT,
    "biz_registration_number" TEXT,
    "biz_ceo_name" TEXT,
    "items_amount" INTEGER NOT NULL,
    "discount_amount" INTEGER NOT NULL DEFAULT 0,
    "payment_amount" INTEGER NOT NULL,
    "taxable_amount" INTEGER NOT NULL,
    "vat_amount" INTEGER NOT NULL,
    "tax_free_amount" INTEGER NOT NULL DEFAULT 0,
    "consented_at" TIMESTAMPTZ(3) NOT NULL,
    "paid_at" TIMESTAMPTZ(3),
    "auto_cancel_at" TIMESTAMPTZ(3),
    "accepted_at" TIMESTAMPTZ(3),
    "ready_at" TIMESTAMPTZ(3),
    "picked_up_at" TIMESTAMPTZ(3),
    "canceled_at" TIMESTAMPTZ(3),
    "cancel_actor" "pickup_order_actor",
    "cancel_reason" TEXT,
    "is_deleted_by_customer" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "pickup_orders_pkey" PRIMARY KEY ("pickup_order_id")
);

CREATE TABLE "pickup_order_items" (
    "pickup_order_item_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "pickup_order_id" INTEGER NOT NULL,
    "product_id" INTEGER NOT NULL,
    "product_name" TEXT NOT NULL,
    "unit_price_amount" INTEGER NOT NULL,
    "options_amount" INTEGER NOT NULL DEFAULT 0,
    "quantity" INTEGER NOT NULL,
    "line_amount" INTEGER NOT NULL,
    "is_tax_free" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "pickup_order_items_pkey" PRIMARY KEY ("pickup_order_item_id")
);

CREATE TABLE "pickup_order_item_options" (
    "pickup_order_item_option_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "pickup_order_item_id" INTEGER NOT NULL,
    "product_option_id" INTEGER NOT NULL,
    "option_set_name" TEXT NOT NULL,
    "option_name" TEXT NOT NULL,
    "extra_price_amount" INTEGER NOT NULL DEFAULT 0,
    "quantity" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "pickup_order_item_options_pkey" PRIMARY KEY ("pickup_order_item_option_id")
);

CREATE TABLE "pickup_order_status_histories" (
    "pickup_order_status_history_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "pickup_order_id" INTEGER NOT NULL,
    "from_status" "pickup_order_status",
    "to_status" "pickup_order_status" NOT NULL,
    "actor" "pickup_order_actor" NOT NULL,
    "reason" TEXT,
    "idempotency_key" UUID,
    "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "pickup_order_status_histories_pkey" PRIMARY KEY ("pickup_order_status_history_id")
);

CREATE TABLE "pickup_order_events" (
    "pickup_order_event_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "event_uid" UUID NOT NULL DEFAULT gen_random_uuid(),
    "pickup_order_id" INTEGER NOT NULL,
    "store_id" INTEGER NOT NULL,
    "kind" "pickup_order_event_kind" NOT NULL,
    "status" "pickup_order_status" NOT NULL,
    "acknowledged_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "pickup_order_events_pkey" PRIMARY KEY ("pickup_order_event_id")
);

CREATE TABLE "pickup_claims" (
    "pickup_claim_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "pickup_order_id" INTEGER NOT NULL,
    "claim_type" "pickup_claim_type" NOT NULL,
    "actor" "pickup_order_actor" NOT NULL,
    "reason" TEXT NOT NULL,
    "fault_type" "pickup_remake_fault_type",
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "pickup_claims_pkey" PRIMARY KEY ("pickup_claim_id")
);

CREATE TABLE "pickup_claim_items" (
    "pickup_claim_item_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "pickup_claim_id" INTEGER NOT NULL,
    "pickup_order_item_id" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "pickup_claim_items_pkey" PRIMARY KEY ("pickup_claim_item_id")
);

-- 매장 요청의 처음 결과. 같은 중복 방지 키로 다시 오면 이 값을 그대로 돌려준다(ORD-11). 주문 변경과 한 거래로 저장한다.
CREATE TABLE "pickup_store_requests" (
    "pickup_store_request_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "store_id" INTEGER NOT NULL,
    "idempotency_key" UUID NOT NULL,
    "request_hash" TEXT NOT NULL,
    "response_status" INTEGER NOT NULL,
    "response_body" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "pickup_store_requests_pkey" PRIMARY KEY ("pickup_store_request_id")
);

ALTER TABLE "pickup_orders" ADD CONSTRAINT "pickup_orders_order_number_check" CHECK ("order_number" ~ '^[0-9]{16}$');
ALTER TABLE "pickup_orders" ADD CONSTRAINT "pickup_orders_pickup_number_check" CHECK ("pickup_number" BETWEEN 1 AND 9999);
ALTER TABLE "pickup_orders" ADD CONSTRAINT "pickup_orders_pickup_minutes_check" CHECK ("pickup_minutes" BETWEEN 0 AND 60);
ALTER TABLE "pickup_orders" ADD CONSTRAINT "pickup_orders_request_note_check" CHECK (char_length("request_note") BETWEEN 1 AND 80);
ALTER TABLE "pickup_orders" ADD CONSTRAINT "pickup_orders_customer_name_check" CHECK ("customer_name" <> '');
ALTER TABLE "pickup_orders" ADD CONSTRAINT "pickup_orders_amounts_check" CHECK ("items_amount" >= 0 AND "discount_amount" >= 0 AND "taxable_amount" >= 0 AND "vat_amount" >= 0 AND "tax_free_amount" >= 0);
ALTER TABLE "pickup_orders" ADD CONSTRAINT "pickup_orders_payment_amount_check" CHECK ("payment_amount" = "items_amount" - "discount_amount" AND "payment_amount" = "taxable_amount" + "vat_amount" + "tax_free_amount");
-- 번호 · 결제 시각은 승인 때 함께 생긴다(S-OCAPPR)
ALTER TABLE "pickup_orders" ADD CONSTRAINT "pickup_orders_paid_check" CHECK (CASE WHEN "status" IN ('PAYMENT_PENDING', 'PAYMENT_FAILED') THEN num_nonnulls("paid_at", "arrival_at", "order_number", "pickup_number") = 0 ELSE num_nonnulls("paid_at", "arrival_at", "order_number", "pickup_number") = 4 END);
ALTER TABLE "pickup_orders" ADD CONSTRAINT "pickup_orders_canceled_check" CHECK (num_nonnulls("canceled_at", "cancel_actor", "cancel_reason") = CASE WHEN "status" IN ('STORE_CANCELED', 'CUSTOMER_CANCELED') THEN 3 ELSE 0 END);
ALTER TABLE "pickup_orders" ADD CONSTRAINT "pickup_orders_cancel_actor_check" CHECK (("status" = 'CUSTOMER_CANCELED') = ("cancel_actor" IS NOT DISTINCT FROM 'CUSTOMER'));
ALTER TABLE "pickup_orders" ADD CONSTRAINT "pickup_orders_auto_cancel_check" CHECK ("status" <> 'WAITING_ACCEPTANCE' OR "auto_cancel_at" IS NOT NULL);
ALTER TABLE "pickup_orders" ADD CONSTRAINT "pickup_orders_cancel_reason_check" CHECK (char_length("cancel_reason") BETWEEN 1 AND 50);
ALTER TABLE "pickup_orders" ADD CONSTRAINT "pickup_orders_picked_up_check" CHECK ("status" <> 'PICKED_UP' OR "picked_up_at" IS NOT NULL);
ALTER TABLE "pickup_order_items" ADD CONSTRAINT "pickup_order_items_quantity_check" CHECK ("quantity" BETWEEN 1 AND 20);
ALTER TABLE "pickup_order_items" ADD CONSTRAINT "pickup_order_items_amounts_check" CHECK ("unit_price_amount" >= 0 AND "options_amount" >= 0 AND "line_amount" = ("unit_price_amount" + "options_amount") * "quantity");
ALTER TABLE "pickup_order_item_options" ADD CONSTRAINT "pickup_order_item_options_values_check" CHECK ("quantity" >= 1 AND "extra_price_amount" >= 0);
ALTER TABLE "pickup_claims" ADD CONSTRAINT "pickup_claims_reason_check" CHECK (char_length("reason") BETWEEN 1 AND 50);
ALTER TABLE "pickup_claims" ADD CONSTRAINT "pickup_claims_fault_type_check" CHECK (("claim_type" = 'REMAKE') = ("fault_type" IS NOT NULL));
ALTER TABLE "pickup_claim_items" ADD CONSTRAINT "pickup_claim_items_quantity_check" CHECK ("quantity" >= 1);

CREATE UNIQUE INDEX "pickup_orders_order_number_key" ON "pickup_orders" ("order_number");
CREATE INDEX "pickup_orders_store_id_status_paid_at_idx" ON "pickup_orders" ("store_id", "status", "paid_at");
CREATE INDEX "pickup_orders_customer_id_paid_at_idx" ON "pickup_orders" ("customer_id", "paid_at");
CREATE INDEX "pickup_order_items_pickup_order_id_idx" ON "pickup_order_items" ("pickup_order_id");
CREATE INDEX "pickup_order_item_options_pickup_order_item_id_idx" ON "pickup_order_item_options" ("pickup_order_item_id");
CREATE INDEX "pickup_order_status_histories_pickup_order_id_idx" ON "pickup_order_status_histories" ("pickup_order_id");
CREATE UNIQUE INDEX "pickup_order_events_event_uid_key" ON "pickup_order_events" ("event_uid");
CREATE INDEX "pickup_order_events_pickup_order_id_idx" ON "pickup_order_events" ("pickup_order_id");
CREATE INDEX "pickup_claims_pickup_order_id_idx" ON "pickup_claims" ("pickup_order_id");
CREATE UNIQUE INDEX "pickup_claim_items_claim_id_order_item_id_key" ON "pickup_claim_items" ("pickup_claim_id", "pickup_order_item_id");
CREATE UNIQUE INDEX "pickup_store_requests_store_id_idempotency_key_key" ON "pickup_store_requests" ("store_id", "idempotency_key");

ALTER TABLE "pickup_orders" ADD CONSTRAINT "pickup_orders_bp_code_id_fkey" FOREIGN KEY ("bp_code_id") REFERENCES "bp_codes"("bp_code_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "pickup_orders" ADD CONSTRAINT "pickup_orders_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "pickup_order_items" ADD CONSTRAINT "pickup_order_items_pickup_order_id_fkey" FOREIGN KEY ("pickup_order_id") REFERENCES "pickup_orders"("pickup_order_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "pickup_order_item_options" ADD CONSTRAINT "pickup_order_item_options_pickup_order_item_id_fkey" FOREIGN KEY ("pickup_order_item_id") REFERENCES "pickup_order_items"("pickup_order_item_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "pickup_order_status_histories" ADD CONSTRAINT "pickup_order_status_histories_pickup_order_id_fkey" FOREIGN KEY ("pickup_order_id") REFERENCES "pickup_orders"("pickup_order_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "pickup_order_events" ADD CONSTRAINT "pickup_order_events_pickup_order_id_fkey" FOREIGN KEY ("pickup_order_id") REFERENCES "pickup_orders"("pickup_order_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "pickup_order_events" ADD CONSTRAINT "pickup_order_events_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "pickup_claims" ADD CONSTRAINT "pickup_claims_pickup_order_id_fkey" FOREIGN KEY ("pickup_order_id") REFERENCES "pickup_orders"("pickup_order_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "pickup_claim_items" ADD CONSTRAINT "pickup_claim_items_pickup_claim_id_fkey" FOREIGN KEY ("pickup_claim_id") REFERENCES "pickup_claims"("pickup_claim_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "pickup_claim_items" ADD CONSTRAINT "pickup_claim_items_pickup_order_item_id_fkey" FOREIGN KEY ("pickup_order_item_id") REFERENCES "pickup_order_items"("pickup_order_item_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "pickup_store_requests" ADD CONSTRAINT "pickup_store_requests_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
