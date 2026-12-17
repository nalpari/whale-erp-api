-- 상품 정보 관리 API(단위 상품 · 상품 리스트)와 함께 들어가는 것. 표는 20261216140127 이 만들었다.
-- 근거(whale-erp-new-front): docs/raw/2026-11-26-기초정보-정책서.md(PL-번호), docs/erd/team1/README.md 「기초정보관리 · 상품」.
--
-- 1. 채번 표 — 단위 상품 · 카테고리 리스트 · 분류는 행을 지우므로 「가장 큰 코드 + 1」이면 지운 코드가 다시 나온다.
-- 2. 기존 BP 의 표준 상품 리스트 · 표준 카테고리, 기존 점포의 기본 노출 줄 — 새 BP · 새 점포는 앱이 같은 값으로 넣는다
--    (src/products/standard-lists.ts).
-- 3. 메뉴 「상품 정보 관리」(MN000017, /products)를 켜고 플랫폼 마스터 · BP 마스터에게 모든 권한을 준다.
-- 4. 상품소개(products.description)를 선택 입력으로 바꾸고 200자에서 50자로 좁힌다(2026-12-16 관리자 웹 요청). 상품을 넣는 API 가 이 배포에서 처음
--    나가므로 50자를 넘는 행은 없다 — 있으면 이 마이그레이션이 멈춘다.

CREATE TABLE "base_info_code_counters" (
    "bp_code_id" INTEGER NOT NULL,
    "code_prefix" TEXT NOT NULL,
    "last_number" INTEGER NOT NULL,

    CONSTRAINT "base_info_code_counters_pkey" PRIMARY KEY ("bp_code_id", "code_prefix")
);
ALTER TABLE "base_info_code_counters" ADD CONSTRAINT "base_info_code_counters_code_prefix_values" CHECK ("code_prefix" IN ('PD', 'CT', 'SC', 'CL'));
ALTER TABLE "base_info_code_counters" ADD CONSTRAINT "base_info_code_counters_last_number_positive" CHECK ("last_number" >= 1);
ALTER TABLE "base_info_code_counters" ADD CONSTRAINT "base_info_code_counters_bp_code_id_fkey" FOREIGN KEY ("bp_code_id") REFERENCES "bp_codes" ("bp_code_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
COMMENT ON TABLE "base_info_code_counters" IS '기초정보 채번 — BP 와 접두마다 마지막으로 쓴 번호. 지운 코드를 다시 쓰지 않으려고 행이 아니라 여기서 센다.';
COMMENT ON COLUMN "base_info_code_counters"."bp_code_id" IS 'BP — bp_codes FK';
COMMENT ON COLUMN "base_info_code_counters"."code_prefix" IS '코드 접두 — PD 단위 상품 · CT 카테고리 리스트 · SC 표준 카테고리의 분류 · CL 카테고리 리스트의 분류';
COMMENT ON COLUMN "base_info_code_counters"."last_number" IS '마지막으로 쓴 번호 — 1부터';

INSERT INTO "product_lists" ("bp_code_id", "is_standard", "name", "is_active")
SELECT "bp_code_id", true, '표준 상품 리스트', true FROM "bp_codes" WHERE NOT "is_platform" AND NOT "is_deleted" ORDER BY "bp_code_id";

INSERT INTO "category_lists" ("bp_code_id", "is_standard", "category_list_code", "name")
SELECT "bp_code_id", true, 'CT000001', '표준 카테고리' FROM "bp_codes" WHERE NOT "is_platform" AND NOT "is_deleted" ORDER BY "bp_code_id";

INSERT INTO "base_info_code_counters" ("bp_code_id", "code_prefix", "last_number")
SELECT "bp_code_id", 'CT', 1 FROM "category_lists" WHERE "is_standard";

-- 본사 점포는 상품을 팔지 않고, 폐점 점포에는 새로 적용하지 않는다(PL-3).
INSERT INTO "product_list_schedules" ("store_id", "product_list_id", "list_role")
SELECT s."store_id", l."product_list_id", 'DEFAULT'
  FROM "stores" s JOIN "product_lists" l ON l."bp_code_id" = s."bp_code_id" AND l."is_standard"
 WHERE NOT s."is_hq" AND NOT s."is_deleted" AND s."store_status_code" <> 'CLOSED'
 ORDER BY s."store_id";

UPDATE "menus" SET "status" = 'ACTIVE', "updated_at" = CURRENT_TIMESTAMP
 WHERE "menu_code" = 'MN000017' AND NOT "is_deleted" AND "status" <> 'ACTIVE';

INSERT INTO "role_group_menus" ("role_group_id", "menu_id", "is_readable", "is_creatable", "is_updatable", "is_deletable")
SELECT rg."role_group_id", m."menu_id", true, true, true, true
  FROM "role_groups" rg, "menus" m
 WHERE rg."role_code" IN ('PM000001', 'BM000001') AND NOT rg."is_deleted"
   AND m."menu_code" = 'MN000017' AND NOT m."is_deleted"
ON CONFLICT ("role_group_id", "menu_id") DO UPDATE
   SET "is_readable" = true, "is_creatable" = true, "is_updatable" = true, "is_deletable" = true,
       "is_deleted" = false, "updated_at" = CURRENT_TIMESTAMP;

ALTER TABLE "products" ALTER COLUMN "description" DROP NOT NULL;
ALTER TABLE "products" DROP CONSTRAINT "products_description_length";
ALTER TABLE "products" ADD CONSTRAINT "products_description_length" CHECK (char_length("description") BETWEEN 1 AND 50);
COMMENT ON COLUMN "products"."description" IS '상품소개 — 선택, 50자까지';

COMMENT ON COLUMN "option_products"."is_deleted" IS '삭제 여부 — 쓰는 단위 상품(product_options)이 있으면 삭제할 수 없다(앱 검사)';
COMMENT ON COLUMN "product_badges"."is_deleted" IS '삭제 여부 — 단 상품(product_badge_mappings)이 있으면 삭제할 수 없다(앱 검사)';

DO $$
DECLARE
  bps INTEGER := (SELECT count(*) FROM "bp_codes" WHERE NOT "is_platform" AND NOT "is_deleted");
BEGIN
  -- 표만 있고 쓰는 API 가 없었다 — 이미 행이 있으면 위 INSERT 의 전제(빈 표)가 틀린 것이다.
  IF EXISTS (SELECT 1 FROM "products") OR (SELECT count(*) FROM "product_lists") <> bps OR (SELECT count(*) FROM "category_lists") <> bps THEN
    RAISE EXCEPTION '표준 상품 리스트 · 표준 카테고리가 BP 마다 하나가 아니거나 이미 상품이 있다';
  END IF;
  IF (SELECT count(*) FROM "product_list_schedules") <>
     (SELECT count(*) FROM "stores" s JOIN "bp_codes" b USING ("bp_code_id")
       WHERE NOT s."is_hq" AND NOT s."is_deleted" AND s."store_status_code" <> 'CLOSED' AND NOT b."is_platform" AND NOT b."is_deleted") THEN
    RAISE EXCEPTION '기본 노출 줄이 점포마다 하나가 아니다';
  END IF;
  IF (SELECT count(*) FROM "menus" WHERE "menu_code" = 'MN000017' AND "url" = '/products' AND "status" = 'ACTIVE' AND NOT "is_deleted") <> 1 THEN
    RAISE EXCEPTION '메뉴 「상품 정보 관리」(/products)를 켜지 못했다';
  END IF;
  -- 같거나 한쪽이 다른 쪽 아래인 사용 중 url 이면 관리자 웹의 접두어 판정이 한 메뉴의 권한으로 다른 화면을 연다.
  IF EXISTS (SELECT 1 FROM "menus" WHERE "menu_code" <> 'MN000017' AND NOT "is_deleted" AND "status" = 'ACTIVE'
              AND ("url" = '/products' OR "url" LIKE '/products/%')) THEN
    RAISE EXCEPTION '/products 와 겹치는 사용 중 메뉴 url 이 있다';
  END IF;
  IF (SELECT count(*) FROM "role_group_menus" x JOIN "role_groups" rg USING ("role_group_id") JOIN "menus" m USING ("menu_id")
       WHERE rg."role_code" IN ('PM000001', 'BM000001') AND m."menu_code" = 'MN000017' AND NOT x."is_deleted"
         AND x."is_readable" AND x."is_creatable" AND x."is_updatable" AND x."is_deletable") <> 2 THEN
    RAISE EXCEPTION 'PM000001 · BM000001 의 상품 정보 관리 권한이 들어가지 않았다';
  END IF;
END $$;
