-- 점포 상품 관리(정책서 PL-2 · PL-40, 데모 master/store-products) API 와 함께 들어가는 것 — 기초정보관리(MN000016) 아래 끝에
-- 메뉴 「점포 상품 관리」(/store-products)를 넣고 플랫폼 마스터 · BP 마스터에게 모든 권한을 준다. 가맹 그룹에는 주지 않는다.

-- 메뉴 — 코드는 지금 가장 큰 코드의 다음 값(화면에서 만든 메뉴가 있어 번호를 정해 둘 수 없다), 순서는 기초정보관리 아래 끝.
UPDATE "menus" SET "status" = 'ACTIVE', "updated_at" = CURRENT_TIMESTAMP
 WHERE "menu_code" = 'MN000016' AND NOT "is_deleted" AND "status" <> 'ACTIVE';

INSERT INTO "menus" ("menu_code", "service_code", "parent_menu_id", "name", "url", "sort_order", "depth", "status")
SELECT 'MN' || lpad(((SELECT max(substr("menu_code", 3)::int) FROM "menus") + 1)::text, 6, '0'),
       'WHALE_ERP', p."menu_id", '점포 상품 관리', '/store-products',
       COALESCE((SELECT max(c."sort_order") FROM "menus" c WHERE c."parent_menu_id" = p."menu_id" AND NOT c."is_deleted"), 0) + 1,
       p."depth" + 1, 'ACTIVE'
  FROM "menus" p
 WHERE p."menu_code" = 'MN000016' AND NOT p."is_deleted";

INSERT INTO "role_group_menus" ("role_group_id", "menu_id", "is_readable", "is_creatable", "is_updatable", "is_deletable")
SELECT rg."role_group_id", m."menu_id", true, true, true, true
  FROM "role_groups" rg, "menus" m
 WHERE rg."role_code" IN ('PM000001', 'BM000001') AND NOT rg."is_deleted"
   AND m."url" = '/store-products' AND NOT m."is_deleted";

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
  IF (SELECT count(*) FROM "menus" m JOIN "menus" p ON p."menu_id" = m."parent_menu_id"
       WHERE m."url" = '/store-products' AND m."status" = 'ACTIVE' AND NOT m."is_deleted"
         AND m."menu_code" ~ '^MN[0-9]{6}$' AND p."menu_code" = 'MN000016' AND p."status" = 'ACTIVE' AND NOT p."is_deleted") <> 1 THEN
    RAISE EXCEPTION '메뉴 「점포 상품 관리」가 사용 중인 기초정보관리 아래에 들어가지 않았다';
  END IF;
  -- 같거나 한쪽이 다른 쪽 아래인 사용 중 url 이면 관리자 웹의 접두어 판정이 한 메뉴의 권한으로 다른 화면을 연다.
  IF EXISTS (SELECT 1 FROM "menus" a JOIN "menus" b ON a."menu_id" <> b."menu_id"
              WHERE NOT a."is_deleted" AND NOT b."is_deleted" AND a."status" = 'ACTIVE' AND b."status" = 'ACTIVE'
                AND (a."url" = b."url" OR b."url" LIKE a."url" || '/%')
                AND (a."url" = '/store-products' OR b."url" = '/store-products')) THEN
    RAISE EXCEPTION '/store-products 와 겹치는 사용 중 메뉴 url 이 있다';
  END IF;
  IF (SELECT count(*) FROM "role_group_menus" x JOIN "role_groups" rg USING ("role_group_id") JOIN "menus" m USING ("menu_id")
       WHERE rg."role_code" IN ('PM000001', 'BM000001') AND NOT x."is_deleted" AND x."is_readable"
         AND (m."menu_code" = 'MN000016'
              OR (m."url" = '/store-products' AND x."is_creatable" AND x."is_updatable" AND x."is_deletable"))) <> 4 THEN
    RAISE EXCEPTION 'PM000001 · BM000001 의 점포 상품 관리 메뉴 권한이 들어가지 않았다';
  END IF;
END $$;
