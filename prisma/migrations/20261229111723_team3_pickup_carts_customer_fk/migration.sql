-- 픽업 회원 장바구니를 회원 표에 잇는다 (F-CRTEDT). customers 표가 생기기 전에 만든 장바구니라 외래키가 없었다.
-- 회원 표에 없는 번호의 장바구니(임시 고객 가드로 만든 시험 자료)는 주인이 없어 지운다 — 줄 · 옵션은 CASCADE 로 함께 지워진다.
DELETE FROM "pickup_carts" c
WHERE NOT EXISTS (SELECT 1 FROM "customers" WHERE "customer_id" = c."customer_id");

-- 탈퇴는 회원 행을 지우지 않고 장바구니를 직접 지운다. 회원 행이 지워지면 장바구니도 함께 지운다.
ALTER TABLE "pickup_carts" ADD CONSTRAINT "pickup_carts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE CASCADE ON UPDATE NO ACTION;
