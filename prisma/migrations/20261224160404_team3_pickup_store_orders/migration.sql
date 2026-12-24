-- 픽업오더 매장 쪽 주문 처리를 다시 들인다 — 2026-12-23 담당 정정으로 주문 처리(처리할 주문 · 상태 변경 · 재제조 · 미접수 자동 취소)는
-- 주문 담당이 맡는다. 20261222135322_team3_pickup_drop_store_side 에서 걷어 낸 것 가운데 주문 처리가 쓰는 것만 되돌린다.
-- 매장 PC 표(pickup_store_devices)와 연결 끊김 이유는 되돌리지 않는다 — 연결 신호 · 주문받기는 매장 프로그램(POS) 담당이 만든다.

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

CREATE UNIQUE INDEX "pickup_store_requests_store_id_idempotency_key_key" ON "pickup_store_requests" ("store_id", "idempotency_key");

ALTER TABLE "pickup_store_requests" ADD CONSTRAINT "pickup_store_requests_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- 자동 취소가 1분마다 찾는 줄만
CREATE INDEX "pickup_orders_auto_cancel_at_idx" ON "pickup_orders" ("auto_cancel_at") WHERE "status" = 'WAITING_ACCEPTANCE';

-- 미접수 자동 취소가 이어지면 주문받기를 끈다(ORD-06). 다른 이유(연결 끊김 등)는 매장 프로그램 담당이 값을 더한다.
CREATE TYPE "pickup_auto_off_reason" AS ENUM ('UNACCEPTED_STREAK');
COMMENT ON TYPE "pickup_auto_off_reason" IS '미접수 연속';

ALTER TABLE "pickup_store_settings" ADD COLUMN "auto_off_reason" "pickup_auto_off_reason";
ALTER TABLE "pickup_store_settings" ADD COLUMN "unaccepted_streak" INTEGER NOT NULL DEFAULT 0;
-- 주문받기를 다시 켜면 이유를 비운다 — 켜진 채 이유가 남지 않게
ALTER TABLE "pickup_store_settings" ADD CONSTRAINT "pickup_store_settings_auto_off_reason_check" CHECK ("auto_off_reason" IS NULL OR NOT "is_accepting_orders");
ALTER TABLE "pickup_store_settings" ADD CONSTRAINT "pickup_store_settings_unaccepted_streak_check" CHECK ("unaccepted_streak" >= 0);
