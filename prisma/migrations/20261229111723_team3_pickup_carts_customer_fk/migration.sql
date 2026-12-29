-- 픽업 회원 장바구니를 회원 표에 잇는다 (F-CRTEDT). customers 표가 생기기 전에 만든 장바구니라 외래키가 없었다.
-- 지금까지의 장바구니는 모두 임시 고객 가드(헤더의 번호)로 만든 시험 자료라 지운다 — 번호가 우연히 실제 회원과 같으면 남의 장바구니가
-- 그 회원에게 붙기 때문이다. 줄 · 옵션은 CASCADE 로 함께 지워진다.
-- 옛 코드가 떠 있어도 지운 뒤 외래키를 걸기 전에 새 장바구니가 들어오지 않게 표를 먼저 잠근다(외래키 추가에 필요한 잠금과 같다).
LOCK TABLE "pickup_carts" IN SHARE ROW EXCLUSIVE MODE;
DELETE FROM "pickup_carts";

-- 탈퇴는 회원 행을 지우지 않고 장바구니를 직접 지운다. 회원 행이 지워지면 장바구니도 함께 지운다.
ALTER TABLE "pickup_carts" ADD CONSTRAINT "pickup_carts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE CASCADE ON UPDATE NO ACTION;
