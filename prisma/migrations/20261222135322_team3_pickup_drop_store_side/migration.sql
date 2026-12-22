-- 픽업오더 매장 쪽 기능을 걷어 낸다 — 매장 주문 처리 · 주문받기 자동 ON/OFF · 미접수 자동 취소는 이 저장소의 픽업 범위(장바구니 ~ 결제)가 아니다(2026-12-22).
-- 매장 쪽 담당이 다시 설계한다. 주문 표 · 점포 주문 설정의 주문받기 · 연결 신호 칸은 주문 생성 · 결제가 쓰므로 남긴다.
-- 걷어 내는 것: 20261216172800_team3_pickup_orders 의 매장 요청 표, 20261222095738_team3_pickup_store_devices 전부.

DROP INDEX "pickup_orders_auto_cancel_at_idx";

DROP TABLE "pickup_store_devices";
DROP TABLE "pickup_store_requests";

ALTER TABLE "pickup_store_settings" DROP CONSTRAINT "pickup_store_settings_auto_off_reason_check";
ALTER TABLE "pickup_store_settings" DROP CONSTRAINT "pickup_store_settings_unaccepted_streak_check";
ALTER TABLE "pickup_store_settings" DROP COLUMN "auto_off_reason";
ALTER TABLE "pickup_store_settings" DROP COLUMN "unaccepted_streak";

DROP TYPE "pickup_auto_off_reason";
