-- 기초정보관리 — 옵션 상품 관리(/option-products) · 상품 뱃지 관리(/product-badges).
-- 근거(모두 whale-erp-new-front): docs/erd/team1/README.md 의 option_products · option_product_favorites · product_badges,
-- docs/raw/2026-11-26-기초정보-정책서.md PL-1 · PL-2 · PL-12 · PL-44 · PL-45, 데모 master/option-products · product-badges.
--
-- 1. option_products — BP 가 한 번 등록해 여러 단위 상품의 옵션 SET 에 넣는 옵션. 코드 OP+6자리는 BP 마다 따로 센다.
-- 2. option_product_favorites — 단위 상품 등록의 옵션 칸에 먼저 보일 옵션 10개. BP 공통이다(계정마다 둘지는 목업 Q1, 미정).
-- 3. product_badges — 상품에 다는 뱃지. 기본 뱃지 다섯을 지우지 않은 고객 BP 마다 넣는다(2026-12-16 사용자 지정). 새 BP 는
--    가입 · 플랫폼 등록이 같은 값(src/product-badges/default-badges.ts)으로 넣는다. 기본 뱃지도 여느 행과 같아 표시 칸이 없다.
-- 4. 메뉴 둘 — 기초정보관리(MN000016) 아래 끝. 상위가 사용중지면 하위가 화면에 안 나오므로 MN000016 도 사용으로 돌린다(상품 ·
--    가격 · 카테고리 · 자재는 그대로 사용중지). 고정 권한은 플랫폼 마스터 · BP 마스터만 — 가맹 역할에는 주지 않는다(PL-2).
--
-- 이름의 같음은 공백 · 대소문자를 뺀 값으로 본다 — 아래 고유 인덱스의 식과 src/base-info/name-key.ts 의 식이 같아야 한다.
-- 단위 상품 쪽 표(products · product_options · product_badge_mappings)는 아직 없다 — 「쓰이면 삭제 불가」는 그 표와 함께 앱에 넣는다.

CREATE TYPE "product_badge_class" AS ENUM ('MARKETING', 'ATTRIBUTE');
COMMENT ON TYPE "product_badge_class" IS '마케팅 · 속성';

CREATE TABLE "option_products" (
    "option_product_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "bp_code_id" INTEGER NOT NULL,
    "option_product_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "extra_price_amount" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" INTEGER,

    CONSTRAINT "option_products_pkey" PRIMARY KEY ("option_product_id")
);
ALTER TABLE "option_products" ADD CONSTRAINT "option_products_option_product_code_format" CHECK ("option_product_code" ~ '^OP[0-9]{6}$');
ALTER TABLE "option_products" ADD CONSTRAINT "option_products_name_length" CHECK (char_length("name") BETWEEN 1 AND 30);
ALTER TABLE "option_products" ADD CONSTRAINT "option_products_extra_price_amount_range" CHECK ("extra_price_amount" BETWEEN 0 AND 999999999);
ALTER TABLE "option_products" ADD CONSTRAINT "option_products_bp_code_id_fkey" FOREIGN KEY ("bp_code_id") REFERENCES "bp_codes" ("bp_code_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "option_products" ADD CONSTRAINT "option_products_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "option_products" ADD CONSTRAINT "option_products_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
-- 코드는 지운 행까지 고유(다시 쓰지 않는다), 이름은 지우지 않은 행끼리만.
CREATE UNIQUE INDEX "option_products_bp_code_id_option_product_code_key" ON "option_products" ("bp_code_id", "option_product_code");
CREATE UNIQUE INDEX "option_products_bp_code_id_name_key" ON "option_products" ("bp_code_id", lower(regexp_replace("name", '\s+', '', 'g'))) WHERE NOT "is_deleted";

COMMENT ON TABLE "option_products" IS '옵션 상품';
COMMENT ON COLUMN "option_products"."option_product_id" IS '옵션 상품 ID';
COMMENT ON COLUMN "option_products"."bp_code_id" IS 'BP — bp_codes FK';
COMMENT ON COLUMN "option_products"."option_product_code" IS '옵션 코드 — OP+6자리, 자동 채번, 변경 불가, BP 안 고유';
COMMENT ON COLUMN "option_products"."name" IS '옵션 상품명 — 1~30자. 공백 · 대소문자를 뺀 이름이 BP 안에서 겹치지 않는다(지운 것은 빼고)';
COMMENT ON COLUMN "option_products"."extra_price_amount" IS '기본 추가 가격 — 0 이상 원 단위 정수, 9자리까지. 바꾸면 단위 상품에서 따로 바꾸지 않은 옵션 줄에만 반영(PL-45 잠정)';
COMMENT ON COLUMN "option_products"."is_active" IS '활성 여부 — 비활성이면 새로 고를 수 없고 부가서비스에 보이지 않는다. 즐겨찾기에서도 빠진다';
COMMENT ON COLUMN "option_products"."is_deleted" IS '삭제 여부 — 쓰는 단위 상품이 있으면 삭제할 수 없다(단위 상품 표가 생기면 앱이 검사)';
COMMENT ON COLUMN "option_products"."created_at" IS '등록 일시';
COMMENT ON COLUMN "option_products"."created_by" IS '등록자 — admin_accounts FK';
COMMENT ON COLUMN "option_products"."updated_at" IS '최근 수정 일시';
COMMENT ON COLUMN "option_products"."updated_by" IS '수정자 — admin_accounts FK';

CREATE TABLE "option_product_favorites" (
    "option_product_favorite_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "bp_code_id" INTEGER NOT NULL,
    "option_product_id" INTEGER NOT NULL,
    "display_order" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,

    CONSTRAINT "option_product_favorites_pkey" PRIMARY KEY ("option_product_favorite_id")
);
ALTER TABLE "option_product_favorites" ADD CONSTRAINT "option_product_favorites_display_order_range" CHECK ("display_order" BETWEEN 1 AND 10);
ALTER TABLE "option_product_favorites" ADD CONSTRAINT "option_product_favorites_bp_code_id_fkey" FOREIGN KEY ("bp_code_id") REFERENCES "bp_codes" ("bp_code_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "option_product_favorites" ADD CONSTRAINT "option_product_favorites_option_product_id_fkey" FOREIGN KEY ("option_product_id") REFERENCES "option_products" ("option_product_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "option_product_favorites" ADD CONSTRAINT "option_product_favorites_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
-- 순서는 한 BP 에서 겹치지 않는다 — 1~10 범위와 합쳐 10개 상한이 된다. 번호를 한 줄씩 다시 매기므로 커밋 때 본다(DEFERRED).
ALTER TABLE "option_product_favorites" ADD CONSTRAINT "option_product_favorites_bp_code_id_display_order_excl"
  EXCLUDE USING btree ("bp_code_id" WITH =, "display_order" WITH =) DEFERRABLE INITIALLY DEFERRED;
CREATE UNIQUE INDEX "option_product_favorites_bp_code_id_option_product_id_key" ON "option_product_favorites" ("bp_code_id", "option_product_id");

COMMENT ON TABLE "option_product_favorites" IS '즐겨찾기 옵션';
COMMENT ON COLUMN "option_product_favorites"."option_product_favorite_id" IS '즐겨찾기 ID';
COMMENT ON COLUMN "option_product_favorites"."bp_code_id" IS 'BP — bp_codes FK. BP 공통 목록이다(계정마다 둘지는 목업 Q1, 미정)';
COMMENT ON COLUMN "option_product_favorites"."option_product_id" IS '옵션 상품 — option_products FK. 활성만 넣는다';
COMMENT ON COLUMN "option_product_favorites"."display_order" IS '표시 순서 — 1~10, 빈 번호 없이. 빼면 행을 지우고 뒤 번호를 당긴다';
COMMENT ON COLUMN "option_product_favorites"."created_at" IS '등록 일시';
COMMENT ON COLUMN "option_product_favorites"."created_by" IS '넣은 관리자 — admin_accounts FK';

CREATE TABLE "product_badges" (
    "product_badge_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "bp_code_id" INTEGER NOT NULL,
    "badge_class" "product_badge_class" NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" INTEGER,

    CONSTRAINT "product_badges_pkey" PRIMARY KEY ("product_badge_id")
);
ALTER TABLE "product_badges" ADD CONSTRAINT "product_badges_name_length" CHECK (char_length("name") BETWEEN 1 AND 10);
ALTER TABLE "product_badges" ADD CONSTRAINT "product_badges_color_format" CHECK ("color" ~ '^#[0-9a-f]{6}$');
ALTER TABLE "product_badges" ADD CONSTRAINT "product_badges_bp_code_id_fkey" FOREIGN KEY ("bp_code_id") REFERENCES "bp_codes" ("bp_code_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_badges" ADD CONSTRAINT "product_badges_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_badges" ADD CONSTRAINT "product_badges_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
CREATE UNIQUE INDEX "product_badges_bp_code_id_name_key" ON "product_badges" ("bp_code_id", lower(regexp_replace("name", '\s+', '', 'g'))) WHERE NOT "is_deleted";

COMMENT ON TABLE "product_badges" IS '상품 뱃지';
COMMENT ON COLUMN "product_badges"."product_badge_id" IS '상품 뱃지 ID';
COMMENT ON COLUMN "product_badges"."bp_code_id" IS 'BP — bp_codes FK';
COMMENT ON COLUMN "product_badges"."badge_class" IS '뱃지 분류 — 마케팅(NEW · BEST 처럼 파는 쪽이 붙이는 표시) · 속성(HOT · ICED 처럼 상품의 성질)';
COMMENT ON COLUMN "product_badges"."name" IS '명칭 — 1~10자. 공백 · 대소문자를 뺀 이름이 분류와 상관없이 BP 안에서 겹치지 않는다(지운 것은 빼고)';
COMMENT ON COLUMN "product_badges"."color" IS '색상 — #rrggbb 소문자. 화면의 256색(xterm) 판에서 고른 값';
COMMENT ON COLUMN "product_badges"."is_active" IS '활성 여부 — 비활성이면 상품에서 새로 고를 수 없고, 이미 단 상품에는 남는다';
COMMENT ON COLUMN "product_badges"."is_deleted" IS '삭제 여부 — 단 상품이 있으면 삭제할 수 없다(뱃지 매핑 표가 생기면 앱이 검사)';
COMMENT ON COLUMN "product_badges"."created_at" IS '등록 일시';
COMMENT ON COLUMN "product_badges"."created_by" IS '등록자 — admin_accounts FK. BP 가 생길 때 넣은 기본 뱃지는 NULL';
COMMENT ON COLUMN "product_badges"."updated_at" IS '최근 수정 일시';
COMMENT ON COLUMN "product_badges"."updated_by" IS '수정자 — admin_accounts FK';

-- 기본 뱃지 다섯 — 지우지 않은 고객 BP 마다.
INSERT INTO "product_badges" ("bp_code_id", "badge_class", "name", "color")
SELECT b."bp_code_id", v."badge_class"::"product_badge_class", v."name", v."color"
  FROM "bp_codes" b
 CROSS JOIN (VALUES
    (1, 'MARKETING', 'NEW', '#00875f'),
    (2, 'MARKETING', 'BEST', '#d78700'),
    (3, 'MARKETING', 'EVENT', '#af5fd7'),
    (4, 'ATTRIBUTE', 'HOT', '#d70000'),
    (5, 'ATTRIBUTE', 'ICED', '#0087d7')
  ) AS v("n", "badge_class", "name", "color")
 WHERE NOT b."is_platform" AND NOT b."is_deleted"
 ORDER BY b."bp_code_id", v."n";

-- 메뉴 — 코드는 지금 가장 큰 코드의 다음 값(화면에서 만든 메뉴가 있어 번호를 정해 둘 수 없다), 순서는 기초정보관리 아래 끝.
UPDATE "menus" SET "status" = 'ACTIVE', "updated_at" = CURRENT_TIMESTAMP
 WHERE "menu_code" = 'MN000016' AND NOT "is_deleted" AND "status" <> 'ACTIVE';

INSERT INTO "menus" ("menu_code", "service_code", "parent_menu_id", "name", "url", "sort_order", "depth", "status")
SELECT 'MN' || lpad(((SELECT max(substr("menu_code", 3)::int) FROM "menus") + v."n")::text, 6, '0'),
       'WHALE_ERP', p."menu_id", v."name", v."url",
       COALESCE((SELECT max(c."sort_order") FROM "menus" c WHERE c."parent_menu_id" = p."menu_id" AND NOT c."is_deleted"), 0) + v."n",
       p."depth" + 1, 'ACTIVE'
  FROM "menus" p
 CROSS JOIN (VALUES (1, '옵션 상품 관리', '/option-products'), (2, '상품 뱃지 관리', '/product-badges')) AS v("n", "name", "url")
 WHERE p."menu_code" = 'MN000016' AND NOT p."is_deleted";

INSERT INTO "role_group_menus" ("role_group_id", "menu_id", "is_readable", "is_creatable", "is_updatable", "is_deletable")
SELECT rg."role_group_id", m."menu_id", true, true, true, true
  FROM "role_groups" rg, "menus" m
 WHERE rg."role_code" IN ('PM000001', 'BM000001') AND NOT rg."is_deleted"
   AND m."url" IN ('/option-products', '/product-badges') AND NOT m."is_deleted";

-- 묶음 메뉴는 조회만.
INSERT INTO "role_group_menus" ("role_group_id", "menu_id", "is_readable", "is_creatable", "is_updatable", "is_deletable")
SELECT rg."role_group_id", m."menu_id", true, false, false, false
  FROM "role_groups" rg, "menus" m
 WHERE rg."role_code" IN ('PM000001', 'BM000001') AND NOT rg."is_deleted"
   AND m."menu_code" = 'MN000016' AND NOT m."is_deleted"
ON CONFLICT ("role_group_id", "menu_id") DO UPDATE
   SET "is_readable" = true, "is_deleted" = false, "updated_at" = CURRENT_TIMESTAMP;

DO $$
BEGIN
  IF (SELECT count(*) FROM "product_badges") <>
     5 * (SELECT count(*) FROM "bp_codes" WHERE NOT "is_platform" AND NOT "is_deleted") THEN
    RAISE EXCEPTION '기본 뱃지가 BP 마다 다섯이 아니다';
  END IF;
  IF (SELECT count(*) FROM "menus" m JOIN "menus" p ON p."menu_id" = m."parent_menu_id"
       WHERE m."url" IN ('/option-products', '/product-badges') AND m."status" = 'ACTIVE' AND NOT m."is_deleted"
         AND m."menu_code" ~ '^MN[0-9]{6}$' AND p."menu_code" = 'MN000016' AND p."status" = 'ACTIVE' AND NOT p."is_deleted") <> 2 THEN
    RAISE EXCEPTION '메뉴 「옵션 상품 관리」 · 「상품 뱃지 관리」가 사용 중인 기초정보관리 아래에 들어가지 않았다';
  END IF;
  -- 같거나 한쪽이 다른 쪽 아래인 사용 중 url 이면 관리자 웹의 접두어 판정이 한 메뉴의 권한으로 다른 화면을 연다.
  IF EXISTS (SELECT 1 FROM "menus" a JOIN "menus" b ON a."menu_id" <> b."menu_id"
              WHERE NOT a."is_deleted" AND NOT b."is_deleted" AND a."status" = 'ACTIVE' AND b."status" = 'ACTIVE'
                AND (a."url" = b."url" OR b."url" LIKE a."url" || '/%')
                AND (a."url" IN ('/option-products', '/product-badges') OR b."url" IN ('/option-products', '/product-badges'))) THEN
    RAISE EXCEPTION '새 메뉴와 겹치는 사용 중 메뉴 url 이 있다';
  END IF;
  IF (SELECT count(*) FROM "role_group_menus" x JOIN "role_groups" rg USING ("role_group_id") JOIN "menus" m USING ("menu_id")
       WHERE rg."role_code" IN ('PM000001', 'BM000001') AND NOT x."is_deleted" AND x."is_readable"
         AND (m."menu_code" = 'MN000016'
              OR (m."url" IN ('/option-products', '/product-badges')
                  AND x."is_creatable" AND x."is_updatable" AND x."is_deletable"))) <> 6 THEN
    RAISE EXCEPTION 'PM000001 · BM000001 의 새 메뉴 권한이 들어가지 않았다';
  END IF;
END $$;
