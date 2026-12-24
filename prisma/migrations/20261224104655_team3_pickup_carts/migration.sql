-- 픽업오더 회원 장바구니 표. 회원마다 장바구니 하나, 한 점포 메뉴만 담는다. 비회원 장바구니는 기기에 있어 여기 없다.
-- 근거: 픽업 명세 F-CRTEDT(저장 위치 · 7일 보관 · 승인 때 비우기), S-MDCART(한 줄 20개 · 20줄 · 같은 옵션 합치기).
-- customer_id 는 외래키가 없다 — 고객 표(customers)가 아직 없다(pickup_orders.customer_id 와 같다).
-- 상품 · 옵션도 외래키를 걸지 않는다 — 메뉴관리에서 지워진 것은 장바구니를 열 때 빼고 알린다(주문 표와 같다).

CREATE TABLE "pickup_carts" (
    "customer_id" INTEGER NOT NULL,
    "store_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "pickup_carts_pkey" PRIMARY KEY ("customer_id")
);

-- 마지막으로 바꾼 때부터 7일이 지난 장바구니를 찾는다
CREATE INDEX "pickup_carts_updated_at_idx" ON "pickup_carts"("updated_at");

ALTER TABLE "pickup_carts" ADD CONSTRAINT "pickup_carts_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE TABLE "pickup_cart_items" (
    "pickup_cart_item_id" SERIAL NOT NULL,
    "customer_id" INTEGER NOT NULL,
    "product_id" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "pickup_cart_items_pkey" PRIMARY KEY ("pickup_cart_item_id"),
    CONSTRAINT "pickup_cart_items_quantity_check" CHECK ("quantity" BETWEEN 1 AND 20)
);

CREATE INDEX "pickup_cart_items_customer_id_idx" ON "pickup_cart_items"("customer_id");

-- 장바구니를 지우면(승인 · 7일 · 점포 바꾸기) 줄도 함께 지운다
ALTER TABLE "pickup_cart_items" ADD CONSTRAINT "pickup_cart_items_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "pickup_carts"("customer_id") ON DELETE CASCADE ON UPDATE NO ACTION;

CREATE TABLE "pickup_cart_item_options" (
    "pickup_cart_item_id" INTEGER NOT NULL,
    "product_option_id" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "pickup_cart_item_options_pkey" PRIMARY KEY ("pickup_cart_item_id", "product_option_id"),
    CONSTRAINT "pickup_cart_item_options_quantity_check" CHECK ("quantity" >= 1)
);

ALTER TABLE "pickup_cart_item_options" ADD CONSTRAINT "pickup_cart_item_options_pickup_cart_item_id_fkey" FOREIGN KEY ("pickup_cart_item_id") REFERENCES "pickup_cart_items"("pickup_cart_item_id") ON DELETE CASCADE ON UPDATE NO ACTION;
