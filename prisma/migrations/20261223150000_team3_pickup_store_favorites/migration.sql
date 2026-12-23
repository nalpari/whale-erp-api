-- 픽업오더 점포 찜(즐겨찾기) 표. 점포 메인 · 매장정보가 찜 수를 읽어 표를 먼저 만든다 — 넣고 빼는 API 는 고객 인증과 함께 붙인다.
-- 근거: 픽업 명세 F-FAVSTR, 정책 PL-FAVSTR(FAV-03 · 04 · 05).
-- customer_id 는 외래키가 없다 — 고객 표(customers)가 아직 없다(pickup_orders.customer_id 와 같다).

CREATE TABLE "pickup_store_favorites" (
    "customer_id" INTEGER NOT NULL,
    "store_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "pickup_store_favorites_pkey" PRIMARY KEY ("customer_id", "store_id")
);

-- 점포의 찜 수를 센다
CREATE INDEX "pickup_store_favorites_store_id_idx" ON "pickup_store_favorites"("store_id");

ALTER TABLE "pickup_store_favorites" ADD CONSTRAINT "pickup_store_favorites_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
