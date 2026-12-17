-- 픽업오더 결제 표 — 결제 시도마다 한 줄이고 실패도 남긴다(PL ORD-08). 계약 PG 는 KG이니시스(2026-12-17 결정).
-- 근거: 픽업 명세 S-PYAPPR · S-OCAPPR · S-OCRECN, DC-ORDFLH 부록 A payments.
--
-- 부록 A 와 다른 점
--   · 승인을 요청하기 전에 APPROVING 을 남긴다 — 서버가 도중에 꺼져도 결과를 모르는 결제를 찾을 수 있다.
--   · 이니시스는 인증 거래번호(auth_tid)와 승인 거래번호(tid)가 다르다. 망취소는 앞의 것, 취소 · 조회는 뒤의 것을 쓴다.
--   · 점포를 남긴다 — 점포별 매출대로 나눠 주려고(ORD-21).
--   · 취소된 금액 · 전액 취소 상태는 환불 표와 함께 더한다.

CREATE TYPE "pickup_payment_method" AS ENUM ('CARD', 'KAKAO_PAY', 'NAVER_PAY', 'TOSS_PAY');
COMMENT ON TYPE "pickup_payment_method" IS '신용/체크카드 · 카카오페이 · 네이버페이 · 토스페이';
CREATE TYPE "pickup_payment_status" AS ENUM ('READY', 'APPROVING', 'APPROVED', 'FAILED', 'NET_CANCELING', 'NET_CANCELED');
COMMENT ON TYPE "pickup_payment_status" IS '결제창 · 승인 중 · 승인 · 실패 · 망취소 중 · 망취소';

CREATE TABLE "pickup_payments" (
    "pickup_payment_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "pickup_order_id" INTEGER NOT NULL,
    "store_id" INTEGER NOT NULL,
    "method" "pickup_payment_method" NOT NULL,
    "status" "pickup_payment_status" NOT NULL DEFAULT 'READY',
    "pg_order_id" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "auth_tid" TEXT,
    "tid" TEXT,
    "approval_number" TEXT,
    "card_name" TEXT,
    "card_number" TEXT,
    "installment_months" INTEGER,
    "acquirer_name" TEXT,
    "easy_pay_code" TEXT,
    "failure_code" TEXT,
    "failure_message" TEXT,
    "inquiry_failure_count" INTEGER NOT NULL DEFAULT 0,
    "authenticated_at" TIMESTAMPTZ(3),
    "approved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "pickup_payments_pkey" PRIMARY KEY ("pickup_payment_id")
);

ALTER TABLE "pickup_payments" ADD CONSTRAINT "pickup_payments_amount_check" CHECK ("amount" > 0);
ALTER TABLE "pickup_payments" ADD CONSTRAINT "pickup_payments_approving_check" CHECK ("status" NOT IN ('APPROVING', 'APPROVED', 'NET_CANCELING') OR num_nonnulls("auth_tid", "authenticated_at") = 2);
ALTER TABLE "pickup_payments" ADD CONSTRAINT "pickup_payments_approved_check" CHECK (("status" = 'APPROVED') = ("approved_at" IS NOT NULL) AND ("status" <> 'APPROVED' OR "tid" IS NOT NULL));
ALTER TABLE "pickup_payments" ADD CONSTRAINT "pickup_payments_failure_check" CHECK (num_nonnulls("failure_code", "failure_message") = CASE WHEN "status" IN ('FAILED', 'NET_CANCELED') THEN 2 ELSE 0 END);

CREATE UNIQUE INDEX "pickup_payments_pg_order_id_key" ON "pickup_payments" ("pg_order_id");
-- 인증 거래번호를 다른 주문에 다시 쓰지 못한다 — 그 번호로 승인 · 망취소를 보내면 앞 결제가 바뀔 수 있다
CREATE UNIQUE INDEX "pickup_payments_auth_tid_key" ON "pickup_payments" ("auth_tid");
CREATE UNIQUE INDEX "pickup_payments_tid_key" ON "pickup_payments" ("tid");
CREATE INDEX "pickup_payments_pickup_order_id_idx" ON "pickup_payments" ("pickup_order_id");
-- 주문 하나에 승인된 결제는 하나다
CREATE UNIQUE INDEX "pickup_payments_pickup_order_id_approved_key" ON "pickup_payments" ("pickup_order_id") WHERE "status" = 'APPROVED';
-- 대사가 찾는 줄만
CREATE INDEX "pickup_payments_unconfirmed_idx" ON "pickup_payments" ("updated_at") WHERE "status" IN ('APPROVING', 'NET_CANCELING');

ALTER TABLE "pickup_payments" ADD CONSTRAINT "pickup_payments_pickup_order_id_fkey" FOREIGN KEY ("pickup_order_id") REFERENCES "pickup_orders"("pickup_order_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "pickup_payments" ADD CONSTRAINT "pickup_payments_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
