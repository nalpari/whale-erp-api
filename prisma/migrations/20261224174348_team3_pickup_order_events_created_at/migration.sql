-- 주문 이벤트 SSE 가 1초마다 최근 10초 안에 만든 이벤트를 읽고, 하루 한 번 30일이 지난 이벤트를 지운다(S-SYEVNT) — 둘 다 만든 시각으로 찾는다.

CREATE INDEX "pickup_order_events_created_at_idx" ON "pickup_order_events"("created_at");
