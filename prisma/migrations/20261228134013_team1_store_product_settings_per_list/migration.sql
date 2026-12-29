-- 점포 상품 설정(품절 · 판매 채널)을 상품 리스트별로 (1팀 사용자 결정 2026-12-24)
--
-- 같은 상품이 두 상품 리스트에 들어 있으면 점포는 리스트마다 따로 품절 · 판매 채널을 정한다. 옵션 줄도 리스트별이다.
-- 부가서비스별 판매 상태(store_product_service_settings)는 칸 그대로 — 설정 한 줄에 붙는다.
--
-- 지금 동작(모든 리스트에 같은 값)을 유지하도록 옮긴다: 기존 행 하나를 그 점포에서 그 상품이 든 리스트마다 한 줄씩
-- 복제한다 — 표준 상품 리스트(원래 행) + 그 점포에 매핑된(store_product_lists) 리스트 중 상품이 든 것(복제 행, 채널 행도
-- 새 설정 ID 로 복제). 매핑이 지워진 리스트 · 삭제된 리스트의 설정은 만들지 않는다. 적용 점포에서 리스트를 빼도 그 점포 · 리스트의 설정은
-- 삭제하지 않는다(앱) — 다시 매핑하면 그 값이 살아난다.

ALTER TABLE "store_product_settings" ADD COLUMN "product_list_id" INTEGER;
DROP INDEX "store_product_settings_store_product_option_key";

DO $$
DECLARE
  r RECORD;
  new_id INTEGER;
  expected_settings INTEGER;
  expected_services INTEGER;
BEGIN
  -- 복제할 (설정, 리스트) 쌍 — 삭제된 리스트는 아무도 읽지 않고 다시 선택할 수도 없어 만들지 않는다
  CREATE TEMP TABLE "settings_per_list_plan" ON COMMIT DROP AS
    SELECT s."store_product_setting_id", m."product_list_id"
    FROM "store_product_settings" s
    JOIN "store_product_lists" m ON m."store_id" = s."store_id"
    JOIN "product_lists" l ON l."product_list_id" = m."product_list_id" AND NOT l."is_standard" AND NOT l."is_deleted"
    JOIN "product_list_items" i ON i."product_list_id" = m."product_list_id" AND i."product_id" = s."product_id";
  SELECT count(*) INTO expected_settings FROM "settings_per_list_plan";
  SELECT count(*) INTO expected_services
  FROM "settings_per_list_plan" p
  JOIN "store_product_service_settings" c ON c."store_product_setting_id" = p."store_product_setting_id";

  FOR r IN
    SELECT * FROM "settings_per_list_plan" ORDER BY "store_product_setting_id", "product_list_id"
  LOOP
    INSERT INTO "store_product_settings"
      ("store_id", "product_list_id", "product_id", "product_option_id", "is_sold_out", "updated_at", "updated_by")
    SELECT "store_id", r."product_list_id", "product_id", "product_option_id", "is_sold_out", "updated_at", "updated_by"
    FROM "store_product_settings" WHERE "store_product_setting_id" = r."store_product_setting_id"
    RETURNING "store_product_setting_id" INTO new_id;
    INSERT INTO "store_product_service_settings"
      ("store_product_setting_id", "service_code", "is_on_sale", "updated_at", "updated_by")
    SELECT new_id, "service_code", "is_on_sale", "updated_at", "updated_by"
    FROM "store_product_service_settings" WHERE "store_product_setting_id" = r."store_product_setting_id";
  END LOOP;

  -- 복제가 누락되면 배포 직후 그 리스트로 파는 날 품절 · 판매 중지가 풀린다 — 건수가 다르면 배포를 실패시킨다
  IF (SELECT count(*) FROM "store_product_settings" WHERE "product_list_id" IS NOT NULL) <> expected_settings THEN
    RAISE EXCEPTION '리스트별 점포 상품 설정 복제 건수가 맞지 않습니다';
  END IF;
  IF (SELECT count(*) FROM "store_product_service_settings" c
      JOIN "store_product_settings" s ON s."store_product_setting_id" = c."store_product_setting_id"
      WHERE s."product_list_id" IS NOT NULL) <> expected_services THEN
    RAISE EXCEPTION '리스트별 판매 채널 설정 복제 건수가 맞지 않습니다';
  END IF;
END $$;

-- 원래 행은 그 점포 BP 의 표준 상품 리스트 줄로
UPDATE "store_product_settings" s
SET "product_list_id" = l."product_list_id"
FROM "stores" st
JOIN "product_lists" l ON l."bp_code_id" = st."bp_code_id" AND l."is_standard" AND NOT l."is_deleted"
WHERE st."store_id" = s."store_id" AND s."product_list_id" IS NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "store_product_settings" WHERE "product_list_id" IS NULL) THEN
    RAISE EXCEPTION '표준 상품 리스트를 찾지 못한 점포 상품 설정이 있습니다';
  END IF;
END $$;

ALTER TABLE "store_product_settings" ALTER COLUMN "product_list_id" SET NOT NULL;
ALTER TABLE "store_product_settings" ADD CONSTRAINT "store_product_settings_product_list_id_fkey" FOREIGN KEY ("product_list_id") REFERENCES "product_lists" ("product_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
CREATE UNIQUE INDEX "store_product_settings_store_list_product_option_key" ON "store_product_settings" ("store_id", "product_list_id", "product_id", "product_option_id") NULLS NOT DISTINCT;
CREATE INDEX "store_product_settings_product_list_id_idx" ON "store_product_settings" ("product_list_id");
COMMENT ON TABLE "store_product_settings" IS '점포 상품 설정 — 점포가 상품 리스트 · 상품 · 옵션마다 정하는 품절(PL-41). 행이 없으면 판매 중 · 품절 아님이다.';
COMMENT ON COLUMN "store_product_settings"."product_list_id" IS '상품 리스트 — product_lists FK(표준 상품 리스트 포함). 같은 상품도 리스트마다 따로 정한다';
