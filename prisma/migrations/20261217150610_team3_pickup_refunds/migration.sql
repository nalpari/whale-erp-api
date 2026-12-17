-- 픽업오더 환불 표 — 취소된 주문의 전액 결제 취소. 근거: 픽업 명세 S-RFREQS · S-RFRTRY, 정책 PL-ORDPAY(ORD-10 · 19), DC-ORDFLH 부록 A.
--
-- 부록 A 와 다른 점
--   · 환불(refunds)과 결제 취소(payment_cancels)를 한 표로 둔다 — 모든 환불이 전액 결제 취소 한 건이라 늘 1:1 이다.
--   · 중복 방지 키가 없다 — 이니시스 취소 API 가 받지 않는다. 다시 보내기 전에 거래조회로 확인한다.
--   · 결제 상태를 「전액 취소」로 바꾸지 않는다 — 환불이 끝났는지는 이 표의 상태로 본다.

CREATE TYPE "pickup_refund_status" AS ENUM ('REQUESTED', 'COMPLETED', 'FAILED');
COMMENT ON TYPE "pickup_refund_status" IS '처리 중 · 완료 · 끝내 실패';

CREATE TABLE "pickup_refunds" (
    "pickup_refund_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "pickup_order_id" INTEGER NOT NULL,
    "pickup_claim_id" INTEGER NOT NULL,
    "pickup_payment_id" INTEGER NOT NULL,
    "store_id" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" "pickup_refund_status" NOT NULL DEFAULT 'REQUESTED',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3),
    "first_failed_at" TIMESTAMPTZ(3),
    "failure_code" TEXT,
    "failure_message" TEXT,
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "pickup_refunds_pkey" PRIMARY KEY ("pickup_refund_id")
);

ALTER TABLE "pickup_refunds" ADD CONSTRAINT "pickup_refunds_amount_check" CHECK ("amount" > 0);
-- 처리 중이면 다음 시도 시각이 늘 있어야 한다 — 없으면 아무도 다시 하지 않는다
ALTER TABLE "pickup_refunds" ADD CONSTRAINT "pickup_refunds_next_attempt_check" CHECK (("status" = 'REQUESTED') = ("next_attempt_at" IS NOT NULL));
ALTER TABLE "pickup_refunds" ADD CONSTRAINT "pickup_refunds_completed_check" CHECK (("status" = 'COMPLETED') = ("completed_at" IS NOT NULL));
ALTER TABLE "pickup_refunds" ADD CONSTRAINT "pickup_refunds_failure_check" CHECK (num_nonnulls("first_failed_at", "failure_code", "failure_message") IN (0, 3) AND ("status" <> 'FAILED' OR "first_failed_at" IS NOT NULL));

-- 주문 · 결제마다 환불은 하나다(ORD-10)
CREATE UNIQUE INDEX "pickup_refunds_pickup_order_id_key" ON "pickup_refunds" ("pickup_order_id");
CREATE UNIQUE INDEX "pickup_refunds_pickup_claim_id_key" ON "pickup_refunds" ("pickup_claim_id");
CREATE UNIQUE INDEX "pickup_refunds_pickup_payment_id_key" ON "pickup_refunds" ("pickup_payment_id");
CREATE INDEX "pickup_refunds_status_next_attempt_at_idx" ON "pickup_refunds" ("status", "next_attempt_at");

ALTER TABLE "pickup_refunds" ADD CONSTRAINT "pickup_refunds_pickup_order_id_fkey" FOREIGN KEY ("pickup_order_id") REFERENCES "pickup_orders"("pickup_order_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "pickup_refunds" ADD CONSTRAINT "pickup_refunds_pickup_claim_id_fkey" FOREIGN KEY ("pickup_claim_id") REFERENCES "pickup_claims"("pickup_claim_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "pickup_refunds" ADD CONSTRAINT "pickup_refunds_pickup_payment_id_fkey" FOREIGN KEY ("pickup_payment_id") REFERENCES "pickup_payments"("pickup_payment_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "pickup_refunds" ADD CONSTRAINT "pickup_refunds_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
