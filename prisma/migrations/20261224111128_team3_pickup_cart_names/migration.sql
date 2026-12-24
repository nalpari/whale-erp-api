-- 장바구니에 담을 때의 메뉴명 · 옵션명. 옵션 줄은 상품 수정에서 지워질 수 있어, 장바구니를 열 때 「{메뉴명} - {옵션명}은(는)
-- 옵션으로 제공되지 않아 삭제했습니다.」를 알리려면 이름을 함께 저장해야 한다 (F-CRTEDT 예외). 보일 이름 · 가격은 지금 값을 다시 읽는다.
-- 20261224104655_team3_pickup_carts 의 표에는 아직 쓰는 코드가 없어 행이 없다 — 기본값 없이 NOT NULL 로 더한다.

ALTER TABLE "pickup_cart_items" ADD COLUMN "product_name" TEXT NOT NULL;

ALTER TABLE "pickup_cart_item_options" ADD COLUMN "option_name" TEXT NOT NULL;
