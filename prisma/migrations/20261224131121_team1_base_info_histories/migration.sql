-- 기초정보 변경 이력 — 상품 · 옵션, 가격 리스트, 가격(2026-12-24 사용자 결정)
--
-- 화면 없이 개발자가 DB 로 「언제 누가 무엇을 무엇에서 무엇으로 바꿨는지」를 추적하는 기록이다(조회 API 없음).
-- 세 표 모두 저장 한 번에 생긴 줄을 change_batch_id(UUID, 앱이 저장마다 하나 만든다)로 묶고, 이름은 그 시각 값을 복사한다.
-- 변경자는 관리자 ID 만 둔다. 이관(MIGRATION) 줄만 변경자가 없다. 보존 5년. 한 번도 활성화하지 않은 상품을 지울 때는
-- 그 상품의 상품 이력 · 가격 이력을 함께 지운다(2026-12-16 · PL-14 예외와 같은 방향).
--
-- 끝에서 지금 값을 이관 사건으로 한 번 넣는다 — 없으면 첫 수정 전 값과 수정하지 않은 상품의 값을 이력으로 찾을 수 없다.

-- 1. 사건 종류
CREATE TYPE "product_change_type" AS ENUM ('MIGRATION', 'CREATE', 'UPDATE', 'DELETE', 'ACTIVATE', 'DEACTIVATE', 'OPTION_PRODUCT_PRICE');
COMMENT ON TYPE "product_change_type" IS '이관 · 등록 · 수정 · 삭제 · 사용 · 미사용 · 옵션 상품 가격 반영';
CREATE TYPE "product_change_target" AS ENUM ('PRODUCT', 'OPTION_SET', 'OPTION');
COMMENT ON TYPE "product_change_target" IS '상품 · 옵션 SET · 옵션';
CREATE TYPE "price_list_change_type" AS ENUM ('MIGRATION', 'CREATE', 'UPDATE', 'DELETE');
COMMENT ON TYPE "price_list_change_type" IS '이관 · 등록 · 수정 · 삭제';
CREATE TYPE "price_change_type" AS ENUM ('MIGRATION', 'CREATE', 'UPDATE', 'DELETE');
COMMENT ON TYPE "price_change_type" IS '이관 · 등록 · 수정 · 삭제';

-- 2. 상품 변경 이력 — 바뀐 칸마다 한 줄. 사용 · 미사용 전환과 삭제는 값 칸 없이 사건 한 줄(등록 · 이관의 사용 여부는 is_active 칸 줄).
CREATE TABLE "product_change_histories" (
    "product_change_history_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "change_batch_id" UUID NOT NULL,
    "change_type" "product_change_type" NOT NULL,
    "product_id" INTEGER NOT NULL,
    "product_code" TEXT NOT NULL,
    "product_name" TEXT NOT NULL,
    "target_type" "product_change_target" NOT NULL,
    "product_option_set_id" INTEGER,
    "option_set_name" TEXT,
    "product_option_id" INTEGER,
    "option_product_id" INTEGER,
    "option_product_name" TEXT,
    "field_name" TEXT,
    "before_value" TEXT,
    "after_value" TEXT,
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changed_by" INTEGER,

    CONSTRAINT "product_change_histories_pkey" PRIMARY KEY ("product_change_history_id")
);
ALTER TABLE "product_change_histories" ADD CONSTRAINT "product_change_histories_changed_by_required" CHECK ("change_type" = 'MIGRATION' OR "changed_by" IS NOT NULL);
ALTER TABLE "product_change_histories" ADD CONSTRAINT "product_change_histories_field_name_event" CHECK (("change_type" IN ('DELETE', 'ACTIVATE', 'DEACTIVATE')) = ("field_name" IS NULL));
ALTER TABLE "product_change_histories" ADD CONSTRAINT "product_change_histories_values_with_field" CHECK ("field_name" IS NOT NULL OR ("before_value" IS NULL AND "after_value" IS NULL));
ALTER TABLE "product_change_histories" ADD CONSTRAINT "product_change_histories_target_ids" CHECK (
    ("target_type" = 'PRODUCT' AND "product_option_set_id" IS NULL AND "product_option_id" IS NULL)
    OR ("target_type" = 'OPTION_SET' AND "product_option_set_id" IS NOT NULL AND "product_option_id" IS NULL)
    OR ("target_type" = 'OPTION' AND "product_option_set_id" IS NOT NULL AND "product_option_id" IS NOT NULL AND "option_product_id" IS NOT NULL));
CREATE INDEX "product_change_histories_product_id_changed_at_idx" ON "product_change_histories" ("product_id", "changed_at");
CREATE INDEX "product_change_histories_change_batch_id_idx" ON "product_change_histories" ("change_batch_id");
COMMENT ON TABLE "product_change_histories" IS '상품 변경 이력 — 상품 기본 칸 · 옵션 SET · 옵션 줄이 바뀔 때 칸마다 한 행. 표준가격은 price_change_histories. 지우지 않는다 — 한 번도 활성화하지 않은 상품을 지울 때만 그 상품 것을 함께 지운다. 보존 5년';
COMMENT ON COLUMN "product_change_histories"."product_change_history_id" IS '상품 변경 이력 ID';
COMMENT ON COLUMN "product_change_histories"."change_batch_id" IS '저장 묶음 — 저장 한 번에 생긴 줄(세 이력 표 공통)이 같은 값';
COMMENT ON COLUMN "product_change_histories"."change_type" IS '사건 — 사용 · 미사용 전환과 삭제는 칸 이름 없이 한 줄. 등록 · 이관의 사용 여부는 칸(is_active) 한 줄';
COMMENT ON COLUMN "product_change_histories"."product_id" IS '상품 — products FK';
COMMENT ON COLUMN "product_change_histories"."product_code" IS '상품코드 — 그 시각 값';
COMMENT ON COLUMN "product_change_histories"."product_name" IS '상품명 — 그 시각 값';
COMMENT ON COLUMN "product_change_histories"."target_type" IS '바뀐 대상 — 상품 · 옵션 SET · 옵션 줄';
COMMENT ON COLUMN "product_change_histories"."product_option_set_id" IS '옵션 SET ID — 외래키 없음(SET 은 지워진다)';
COMMENT ON COLUMN "product_change_histories"."option_set_name" IS '옵션 SET 이름 — 그 시각 값';
COMMENT ON COLUMN "product_change_histories"."product_option_id" IS '옵션 줄 ID — 외래키 없음(줄은 지워진다)';
COMMENT ON COLUMN "product_change_histories"."option_product_id" IS '옵션 상품 ID — 외래키 없음';
COMMENT ON COLUMN "product_change_histories"."option_product_name" IS '옵션 상품명 — 그 시각 값';
COMMENT ON COLUMN "product_change_histories"."field_name" IS '바뀐 칸 — DB 칸 이름(name · tax_type · extra_price_amount 등). 사건 줄은 비움';
COMMENT ON COLUMN "product_change_histories"."before_value" IS '이전 값(글자) — 비면 빈 칸이었거나 새로 생김';
COMMENT ON COLUMN "product_change_histories"."after_value" IS '새 값(글자) — 비면 빈 칸으로 바꿈';
COMMENT ON COLUMN "product_change_histories"."changed_at" IS '변경 일시';
COMMENT ON COLUMN "product_change_histories"."changed_by" IS '변경자 — admin_accounts FK. 이관 줄만 비움';
ALTER TABLE "product_change_histories" ADD CONSTRAINT "product_change_histories_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products" ("product_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_change_histories" ADD CONSTRAINT "product_change_histories_changed_by_fkey" FOREIGN KEY ("changed_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- 3. 가격 리스트 이력 — 등록 · 기간 변경 · 기준 가격 리스트 변경은 칸마다 한 줄, 삭제는 사건 한 줄.
CREATE TABLE "price_list_histories" (
    "price_list_history_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "change_batch_id" UUID NOT NULL,
    "change_type" "price_list_change_type" NOT NULL,
    "price_list_id" INTEGER NOT NULL,
    "price_list_name" TEXT NOT NULL,
    "field_name" TEXT,
    "before_value" TEXT,
    "after_value" TEXT,
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changed_by" INTEGER,

    CONSTRAINT "price_list_histories_pkey" PRIMARY KEY ("price_list_history_id")
);
ALTER TABLE "price_list_histories" ADD CONSTRAINT "price_list_histories_changed_by_required" CHECK ("change_type" = 'MIGRATION' OR "changed_by" IS NOT NULL);
ALTER TABLE "price_list_histories" ADD CONSTRAINT "price_list_histories_field_name_event" CHECK (("change_type" = 'DELETE') = ("field_name" IS NULL));
ALTER TABLE "price_list_histories" ADD CONSTRAINT "price_list_histories_values_with_field" CHECK ("field_name" IS NOT NULL OR ("before_value" IS NULL AND "after_value" IS NULL));
CREATE INDEX "price_list_histories_price_list_id_changed_at_idx" ON "price_list_histories" ("price_list_id", "changed_at");
CREATE INDEX "price_list_histories_change_batch_id_idx" ON "price_list_histories" ("change_batch_id");
COMMENT ON TABLE "price_list_histories" IS '가격 리스트 이력 — 등록 · 적용 기간 · 기준 가격 리스트 변경은 칸마다 한 행, 삭제는 사건 한 행. 가격 금액은 price_change_histories. 이름은 등록 뒤 바꾸는 경로가 없다 — 생겨도 이름만 바꾼 것은 기록하지 않는다. 보존 5년';
COMMENT ON COLUMN "price_list_histories"."price_list_history_id" IS '가격 리스트 이력 ID';
COMMENT ON COLUMN "price_list_histories"."change_batch_id" IS '저장 묶음 — 저장 한 번에 생긴 줄(세 이력 표 공통)이 같은 값';
COMMENT ON COLUMN "price_list_histories"."change_type" IS '사건 — 삭제는 칸 이름 없이 한 줄';
COMMENT ON COLUMN "price_list_histories"."price_list_id" IS '가격 리스트 — price_lists FK';
COMMENT ON COLUMN "price_list_histories"."price_list_name" IS '가격 리스트명 — 그 시각 값';
COMMENT ON COLUMN "price_list_histories"."field_name" IS '바뀐 칸 — DB 칸 이름(start_date · end_date · reference_price_list_id 등). 사건 줄은 비움';
COMMENT ON COLUMN "price_list_histories"."before_value" IS '이전 값(글자) — 비면 빈 칸이었거나 새로 생김';
COMMENT ON COLUMN "price_list_histories"."after_value" IS '새 값(글자) — 비면 빈 칸으로 바꿈';
COMMENT ON COLUMN "price_list_histories"."changed_at" IS '변경 일시';
COMMENT ON COLUMN "price_list_histories"."changed_by" IS '변경자 — admin_accounts FK. 이관 줄만 비움';
ALTER TABLE "price_list_histories" ADD CONSTRAINT "price_list_histories_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_lists" ("price_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "price_list_histories" ADD CONSTRAINT "price_list_histories_changed_by_fkey" FOREIGN KEY ("changed_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- 4. 가격 변경 이력 확장 — 사건 · 묶음 · 그 시각의 상품명 · 가격 리스트명. 이관 줄은 변경자가 없다.
ALTER TABLE "price_change_histories" ADD COLUMN "change_type" "price_change_type";
ALTER TABLE "price_change_histories" ADD COLUMN "change_batch_id" UUID;
ALTER TABLE "price_change_histories" ADD COLUMN "product_name" TEXT;
ALTER TABLE "price_change_histories" ADD COLUMN "price_list_name" TEXT;
-- 이미 있는 줄은 모두 수정으로 본다(가격 줄 삭제와 빈 칸으로 바꾼 것을 구분할 칸이 없었다). 같은 시각 · 같은 변경자는 한 저장으로 추정한다 —
-- 그때는 묶음을 기록하지 않아서, 같은 밀리초에 같은 관리자가 한 두 저장은 하나로 묶인다.
-- 이름은 지금 값이다 — 그 시각 값은 남아 있지 않다.
UPDATE "price_change_histories" h
   SET "change_type" = 'UPDATE', "change_batch_id" = b."batch_id"
  FROM (SELECT "changed_at", "changed_by", gen_random_uuid() AS "batch_id"
          FROM "price_change_histories" GROUP BY "changed_at", "changed_by") b
 WHERE h."changed_at" = b."changed_at" AND h."changed_by" = b."changed_by";
UPDATE "price_change_histories" h SET "product_name" = p."name" FROM "products" p WHERE p."product_id" = h."product_id";
UPDATE "price_change_histories" h SET "price_list_name" = l."name" FROM "price_lists" l WHERE l."price_list_id" = h."price_list_id";
ALTER TABLE "price_change_histories" ALTER COLUMN "change_type" SET NOT NULL;
ALTER TABLE "price_change_histories" ALTER COLUMN "change_batch_id" SET NOT NULL;
ALTER TABLE "price_change_histories" ALTER COLUMN "product_name" SET NOT NULL;
ALTER TABLE "price_change_histories" ALTER COLUMN "changed_by" DROP NOT NULL;
ALTER TABLE "price_change_histories" ADD CONSTRAINT "price_change_histories_changed_by_required" CHECK ("change_type" = 'MIGRATION' OR "changed_by" IS NOT NULL);
ALTER TABLE "price_change_histories" ADD CONSTRAINT "price_change_histories_price_list_name_with_list" CHECK (("price_list_id" IS NULL) = ("price_list_name" IS NULL));
CREATE INDEX "price_change_histories_change_batch_id_idx" ON "price_change_histories" ("change_batch_id");
COMMENT ON TABLE "price_change_histories" IS '가격 변경 이력 — 표준가격 · 가격 리스트 가격이 정해지거나 바뀔 때마다 칸마다 한 행(PL-37). 지우지 않는다 — 한 번도 활성화하지 않은 상품을 지울 때만 그 상품 것을 함께 지운다. 보존 5년';
COMMENT ON COLUMN "price_change_histories"."change_type" IS '사건 — 등록은 상품 등록의 첫 표준가격 · 가격 리스트 등록의 첫 가격, 삭제는 상품 리스트에서 상품을 빼 가격 줄을 지운 것. 2026-12-24 전 줄은 모두 수정';
COMMENT ON COLUMN "price_change_histories"."change_batch_id" IS '저장 묶음 — 저장 한 번에 생긴 줄(세 이력 표 공통)이 같은 값';
COMMENT ON COLUMN "price_change_histories"."product_name" IS '상품명 — 그 시각 값(2026-12-24 전 줄은 그날의 값)';
COMMENT ON COLUMN "price_change_histories"."price_list_name" IS '가격 리스트명 — 그 시각 값, 표준가격이면 비움(2026-12-24 전 줄은 그날의 값)';
COMMENT ON COLUMN "price_change_histories"."changed_by" IS '변경자 — admin_accounts FK. 이관 줄만 비움';

-- 5. 지금 값을 이관 사건으로 — 한 묶음, 변경자 없음
CREATE TEMP TABLE "_base_info_migration_batch" AS SELECT gen_random_uuid() AS "batch_id";

-- 5-1. 상품 기본 칸(빈 칸은 넣지 않는다). 이관은 그 시각 상태를 찍는 것이라 사용 여부도 칸(is_active) 한 줄이다 —
--      사용 · 미사용 사건 줄은 누군가 바꾼 때만 쓴다(변경자 필수).
INSERT INTO "product_change_histories" ("change_batch_id", "change_type", "product_id", "product_code", "product_name", "target_type", "field_name", "after_value")
SELECT b."batch_id", 'MIGRATION', p."product_id", p."product_code", p."name", 'PRODUCT', f."field_name", f."value"
  FROM "products" p CROSS JOIN "_base_info_migration_batch" b
 CROSS JOIN LATERAL (VALUES
        ('product_type', p."product_type"::text), ('name', p."name"), ('name_en', p."name_en"),
        ('name_ja', p."name_ja"), ('name_zh_hans', p."name_zh_hans"), ('name_zh_hant', p."name_zh_hant"),
        ('description', p."description"), ('tax_type', p."tax_type"::text), ('is_all_stores', p."is_all_stores"::text),
        ('is_active', p."is_active"::text)
      ) AS f("field_name", "value")
 WHERE f."value" IS NOT NULL;

-- 5-2. 옵션 SET
INSERT INTO "product_change_histories" ("change_batch_id", "change_type", "product_id", "product_code", "product_name", "target_type", "product_option_set_id", "option_set_name", "field_name", "after_value")
SELECT b."batch_id", 'MIGRATION', p."product_id", p."product_code", p."name", 'OPTION_SET', s."product_option_set_id", s."name", f."field_name", f."value"
  FROM "product_option_sets" s JOIN "products" p ON p."product_id" = s."product_id" CROSS JOIN "_base_info_migration_batch" b
 CROSS JOIN LATERAL (VALUES
        ('name', s."name"), ('is_required', s."is_required"::text), ('is_multiple', s."is_multiple"::text),
        ('is_active', s."is_active"::text)
      ) AS f("field_name", "value");

-- 5-3. 옵션 줄
INSERT INTO "product_change_histories" ("change_batch_id", "change_type", "product_id", "product_code", "product_name", "target_type", "product_option_set_id", "option_set_name", "product_option_id", "option_product_id", "option_product_name", "field_name", "after_value")
SELECT b."batch_id", 'MIGRATION', p."product_id", p."product_code", p."name", 'OPTION', s."product_option_set_id", s."name", o."product_option_id", o."option_product_id", op."name", f."field_name", f."value"
  FROM "product_options" o
  JOIN "product_option_sets" s ON s."product_option_set_id" = o."product_option_set_id"
  JOIN "products" p ON p."product_id" = s."product_id"
  JOIN "option_products" op ON op."option_product_id" = o."option_product_id"
 CROSS JOIN "_base_info_migration_batch" b
 CROSS JOIN LATERAL (VALUES
        ('extra_price_amount', o."extra_price_amount"::text), ('is_price_overridden', o."is_price_overridden"::text),
        ('max_quantity', o."max_quantity"::text), ('default_quantity', o."default_quantity"::text), ('is_default', o."is_default"::text),
        ('is_active', o."is_active"::text)
      ) AS f("field_name", "value")
 WHERE f."value" IS NOT NULL;

-- 5-4. 지우지 않은 가격 리스트
INSERT INTO "price_list_histories" ("change_batch_id", "change_type", "price_list_id", "price_list_name", "field_name", "after_value")
SELECT b."batch_id", 'MIGRATION', l."price_list_id", l."name", f."field_name", f."value"
  FROM "price_lists" l CROSS JOIN "_base_info_migration_batch" b
 CROSS JOIN LATERAL (VALUES
        ('name', l."name"), ('price_list_type', l."price_list_type"::text), ('product_list_id', l."product_list_id"::text),
        ('start_date', l."start_date"::text), ('end_date', l."end_date"::text), ('reference_price_list_id', l."reference_price_list_id"::text)
      ) AS f("field_name", "value")
 WHERE NOT l."is_deleted" AND f."value" IS NOT NULL;

-- 5-5. 표준가격과, 지우지 않은 가격 리스트의 가격 칸
INSERT INTO "price_change_histories" ("change_batch_id", "change_type", "product_id", "product_name", "after_amount")
SELECT b."batch_id", 'MIGRATION', p."product_id", p."name", p."standard_price_amount"
  FROM "products" p CROSS JOIN "_base_info_migration_batch" b;
INSERT INTO "price_change_histories" ("change_batch_id", "change_type", "product_id", "product_name", "price_list_id", "price_list_name", "after_amount")
SELECT b."batch_id", 'MIGRATION', p."product_id", p."name", l."price_list_id", l."name", i."base_price_amount"
  FROM "price_list_items" i
  JOIN "price_lists" l ON l."price_list_id" = i."price_list_id"
  JOIN "products" p ON p."product_id" = i."product_id"
 CROSS JOIN "_base_info_migration_batch" b
 WHERE NOT l."is_deleted" AND i."base_price_amount" IS NOT NULL;
INSERT INTO "price_change_histories" ("change_batch_id", "change_type", "product_id", "product_name", "price_list_id", "price_list_name", "service_code", "after_amount")
SELECT b."batch_id", 'MIGRATION', p."product_id", p."name", l."price_list_id", l."name", sp."service_code", sp."price_amount"
  FROM "price_list_item_service_prices" sp
  JOIN "price_list_items" i ON i."price_list_item_id" = sp."price_list_item_id"
  JOIN "price_lists" l ON l."price_list_id" = i."price_list_id"
  JOIN "products" p ON p."product_id" = i."product_id"
 CROSS JOIN "_base_info_migration_batch" b
 WHERE NOT l."is_deleted";

DROP TABLE "_base_info_migration_batch";

-- 6. 확인 — 이관이 누락된 상품 · 옵션 SET · 옵션 줄 · 가격 리스트 · 표준가격 · 가격 리스트 가격 · 부가서비스 가격이 있으면 멈춘다
DO $$
DECLARE
  missing INTEGER;
BEGIN
  SELECT count(*) INTO missing FROM "products" p
   WHERE NOT EXISTS (SELECT 1 FROM "product_change_histories" h WHERE h."product_id" = p."product_id" AND h."target_type" = 'PRODUCT' AND h."change_type" = 'MIGRATION' AND h."field_name" = 'is_active')
      OR NOT EXISTS (SELECT 1 FROM "price_change_histories" h WHERE h."product_id" = p."product_id" AND h."change_type" = 'MIGRATION' AND h."price_list_id" IS NULL);
  IF missing > 0 THEN RAISE EXCEPTION '이관이 누락된 상품 %건', missing; END IF;

  SELECT count(*) INTO missing FROM "product_options" o
   WHERE NOT EXISTS (SELECT 1 FROM "product_change_histories" h WHERE h."product_option_id" = o."product_option_id" AND h."change_type" = 'MIGRATION' AND h."field_name" = 'extra_price_amount');
  IF missing > 0 THEN RAISE EXCEPTION '이관이 누락된 옵션 줄 %건', missing; END IF;

  SELECT count(*) INTO missing FROM "product_option_sets" s
   WHERE NOT EXISTS (SELECT 1 FROM "product_change_histories" h WHERE h."product_option_set_id" = s."product_option_set_id" AND h."target_type" = 'OPTION_SET' AND h."change_type" = 'MIGRATION' AND h."field_name" = 'is_active');
  IF missing > 0 THEN RAISE EXCEPTION '이관이 누락된 옵션 SET %건', missing; END IF;

  SELECT count(*) INTO missing FROM "price_lists" l
   WHERE NOT l."is_deleted" AND NOT EXISTS (SELECT 1 FROM "price_list_histories" h WHERE h."price_list_id" = l."price_list_id" AND h."change_type" = 'MIGRATION' AND h."field_name" = 'name');
  IF missing > 0 THEN RAISE EXCEPTION '이관이 누락된 가격 리스트 %건', missing; END IF;

  SELECT count(*) INTO missing FROM "price_list_items" i
    JOIN "price_lists" l ON l."price_list_id" = i."price_list_id"
   WHERE NOT l."is_deleted" AND i."base_price_amount" IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM "price_change_histories" h
          WHERE h."change_type" = 'MIGRATION' AND h."price_list_id" = i."price_list_id" AND h."product_id" = i."product_id" AND h."service_code" IS NULL);
  IF missing > 0 THEN RAISE EXCEPTION '이관이 누락된 가격 리스트 가격 %건', missing; END IF;

  SELECT count(*) INTO missing FROM "price_list_item_service_prices" sp
    JOIN "price_list_items" i ON i."price_list_item_id" = sp."price_list_item_id"
    JOIN "price_lists" l ON l."price_list_id" = i."price_list_id"
   WHERE NOT l."is_deleted" AND NOT EXISTS (
         SELECT 1 FROM "price_change_histories" h
          WHERE h."change_type" = 'MIGRATION' AND h."price_list_id" = i."price_list_id" AND h."product_id" = i."product_id" AND h."service_code" = sp."service_code");
  IF missing > 0 THEN RAISE EXCEPTION '이관이 누락된 부가서비스 가격 %건', missing; END IF;

  SELECT count(*) INTO missing FROM "price_change_histories" WHERE "change_batch_id" IS NULL OR "product_name" IS NULL;
  IF missing > 0 THEN RAISE EXCEPTION '묶음 · 상품명이 빈 가격 이력 %건', missing; END IF;
END $$;
