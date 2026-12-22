-- 픽업오더 주문받기 자동 ON/OFF — 매장 PC 표 1개와 점포 주문 설정의 칸 2개.
-- 근거: 픽업 명세 S-SYACPT · S-AUSTRK, 정책 PL-ORDPAY(ORD-07).
--
-- 「끊기기 전 상태」 칸은 두지 않는다 — 켜져 있던 점포만 끊김으로 끄므로, 이유가 DISCONNECTED 면 끊기기 전은 늘 ON 이다.

CREATE TYPE "pickup_auto_off_reason" AS ENUM ('DISCONNECTED', 'UNACCEPTED_STREAK');
COMMENT ON TYPE "pickup_auto_off_reason" IS '연결 끊김 · 미접수 연속';

ALTER TABLE "pickup_store_settings" ADD COLUMN "auto_off_reason" "pickup_auto_off_reason";
ALTER TABLE "pickup_store_settings" ADD COLUMN "unaccepted_streak" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "pickup_store_settings" ADD CONSTRAINT "pickup_store_settings_auto_off_reason_check" CHECK ("auto_off_reason" IS NULL OR NOT "is_accepting_orders");
ALTER TABLE "pickup_store_settings" ADD CONSTRAINT "pickup_store_settings_unaccepted_streak_check" CHECK ("unaccepted_streak" >= 0);

CREATE TABLE "pickup_store_devices" (
    "store_id" INTEGER NOT NULL,
    "device_uid" UUID NOT NULL,
    "last_run_uid" UUID NOT NULL,
    "ended_run_uids" UUID[] NOT NULL DEFAULT '{}',
    "last_heartbeat_at" TIMESTAMPTZ(3) NOT NULL,
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "pickup_store_devices_pkey" PRIMARY KEY ("store_id", "device_uid")
);
ALTER TABLE "pickup_store_devices" ADD CONSTRAINT "pickup_store_devices_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- 자동 취소가 1분마다 찾는 줄만
CREATE INDEX "pickup_orders_auto_cancel_at_idx" ON "pickup_orders" ("auto_cancel_at") WHERE "status" = 'WAITING_ACCEPTANCE';
