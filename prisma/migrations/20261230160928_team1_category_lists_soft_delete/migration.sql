-- 카테고리 리스트 삭제를 지움 표시로 (2026-12-30 사용자 결정)
--
-- 상품 리스트 · 카테고리 리스트를 지워도 점포 상품 관리의 지난 일자(끝난 기간 줄 · 익일부터 복사로 끝난 기본 줄)에는 그 리스트의
-- 상품 · 가격 · 프로모션 · 카테고리가 보여야 한다. 상품 리스트 · 가격 리스트는 이미 지움 표시지만 카테고리 리스트는 분류 · 배정까지
-- 실제로 지웠다(PL-27). 이제 행 · 분류 · 배정 · 점포 분류 사용 설정을 그대로 유지하고 지움 표시만 한다.
--
-- 지운 카테고리 리스트는 상품 리스트와의 연결(product_list_id, 고유 1:1)을 풀고 그 상품 리스트를 deleted_product_list_id 에
-- 기록한다 — 남아 있는 상품 리스트는 새 카테고리 리스트를 다시 만들 수 있고(고유는 살아 있는 리스트끼리), 점포 상품 관리는
-- 살아 있는 카테고리 리스트가 없을 때 이 칸으로 지운 리스트를 찾는다. 리스트명도 살아 있는 리스트끼리만 겹치지 않는다.

ALTER TABLE "category_lists" ADD COLUMN "is_deleted" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "category_lists" ADD COLUMN "deleted_product_list_id" INTEGER;

ALTER TABLE "category_lists" DROP CONSTRAINT "category_lists_is_standard_product_list_id";
ALTER TABLE "category_lists" ADD CONSTRAINT "category_lists_is_standard_product_list_id" CHECK (
  CASE
    WHEN "is_standard" THEN "product_list_id" IS NULL AND "deleted_product_list_id" IS NULL AND NOT "is_deleted"
    WHEN "is_deleted" THEN "product_list_id" IS NULL AND "deleted_product_list_id" IS NOT NULL
    ELSE "product_list_id" IS NOT NULL AND "deleted_product_list_id" IS NULL
  END
);

DROP INDEX "category_lists_bp_code_id_name_key";
CREATE UNIQUE INDEX "category_lists_bp_code_id_name_key" ON "category_lists" ("bp_code_id", "name") WHERE NOT "is_deleted";

ALTER TABLE "category_lists" ADD CONSTRAINT "category_lists_deleted_product_list_id_fkey" FOREIGN KEY ("deleted_product_list_id") REFERENCES "product_lists" ("product_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
CREATE INDEX "category_lists_deleted_product_list_id_idx" ON "category_lists" ("deleted_product_list_id");

COMMENT ON COLUMN "category_lists"."is_deleted" IS '삭제 여부 — 지워도 분류 · 배정 · 점포 분류 사용 설정을 유지한다(점포 상품 관리의 지난 일자). 표준 카테고리는 지우지 않는다';
COMMENT ON COLUMN "category_lists"."deleted_product_list_id" IS '지울 때 연결돼 있던 상품 리스트 — product_lists FK. 지운 리스트만 채우고, 그때 product_list_id 는 비운다';
COMMENT ON COLUMN "category_lists"."product_list_id" IS '상품 리스트 — product_lists FK, 고유(1:1). 표준 카테고리 · 지운 리스트는 비움, 아니면 필수. 표준 상품 리스트는 넣지 않는다 — 표준 카테고리를 쓴다(앱 검사)';
COMMENT ON COLUMN "category_lists"."name" IS '리스트명 — 1~30자, BP 안 살아 있는 리스트끼리 고유(글자 그대로 비교). 표준은 「표준 카테고리」';

DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM "category_lists" WHERE "is_deleted" OR "deleted_product_list_id" IS NOT NULL;
  IF n <> 0 THEN
    RAISE EXCEPTION '지움 표시 칸이 비어 있지 않은 카테고리 리스트 %건', n;
  END IF;
  SELECT count(*) INTO n FROM pg_constraint
    WHERE conrelid = '"category_lists"'::regclass
      AND conname IN ('category_lists_is_standard_product_list_id', 'category_lists_deleted_product_list_id_fkey');
  IF n <> 2 THEN
    RAISE EXCEPTION '카테고리 리스트 제약 %개 (2개여야 한다)', n;
  END IF;
  SELECT count(*) INTO n FROM pg_indexes
    WHERE tablename = 'category_lists'
      AND indexname = 'category_lists_bp_code_id_name_key'
      AND indexdef LIKE '%WHERE (NOT is_deleted)%';
  IF n <> 1 THEN
    RAISE EXCEPTION '리스트명 부분 고유 인덱스가 없다';
  END IF;
END $$;
