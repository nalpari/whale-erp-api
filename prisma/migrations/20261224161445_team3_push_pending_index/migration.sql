-- 앱 푸시 발송(WHALEERP-261)이 10초마다 결과가 없는 줄을 찾는다. 끝난 줄이 쌓여도 전체를 훑지 않게 한다.
-- 조건을 result 만으로 둔 것은 발송 이력의 메일 줄은 늘 결과와 함께 만들어지기 때문이다.
CREATE INDEX "notification_deliveries_pending_idx" ON "notification_deliveries"("notification_delivery_id") WHERE "result" IS NULL;
