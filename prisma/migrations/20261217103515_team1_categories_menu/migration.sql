-- 카테고리 정보 관리 API(표준 카테고리 · 카테고리 리스트)와 함께 들어가는 것 — 메뉴 「카테고리 정보 관리」(MN000019, /categories)를 켜고
-- 플랫폼 마스터 · BP 마스터에게 모든 권한을 준다. 표는 20261216140127 이, 채번 표는 20261217091151 이 만들었다.

UPDATE "menus" SET "status" = 'ACTIVE', "updated_at" = CURRENT_TIMESTAMP
 WHERE "menu_code" = 'MN000019' AND NOT "is_deleted" AND "status" <> 'ACTIVE';

INSERT INTO "role_group_menus" ("role_group_id", "menu_id", "is_readable", "is_creatable", "is_updatable", "is_deletable")
SELECT rg."role_group_id", m."menu_id", true, true, true, true
  FROM "role_groups" rg, "menus" m
 WHERE rg."role_code" IN ('PM000001', 'BM000001') AND NOT rg."is_deleted"
   AND m."menu_code" = 'MN000019' AND NOT m."is_deleted"
ON CONFLICT ("role_group_id", "menu_id") DO UPDATE
   SET "is_readable" = true, "is_creatable" = true, "is_updatable" = true, "is_deletable" = true,
       "is_deleted" = false, "updated_at" = CURRENT_TIMESTAMP;

DO $$
BEGIN
  IF (SELECT count(*) FROM "menus" WHERE "menu_code" = 'MN000019' AND "url" = '/categories' AND "status" = 'ACTIVE' AND NOT "is_deleted") <> 1 THEN
    RAISE EXCEPTION '메뉴 「카테고리 정보 관리」(/categories)를 켜지 못했다';
  END IF;
  -- 같거나 한쪽이 다른 쪽 아래인 사용 중 url 이면 관리자 웹의 접두어 판정이 한 메뉴의 권한으로 다른 화면을 연다.
  IF EXISTS (SELECT 1 FROM "menus" WHERE "menu_code" <> 'MN000019' AND NOT "is_deleted" AND "status" = 'ACTIVE'
              AND ("url" = '/categories' OR "url" LIKE '/categories/%')) THEN
    RAISE EXCEPTION '/categories 와 겹치는 사용 중 메뉴 url 이 있다';
  END IF;
  IF (SELECT count(*) FROM "role_group_menus" x JOIN "role_groups" rg USING ("role_group_id") JOIN "menus" m USING ("menu_id")
       WHERE rg."role_code" IN ('PM000001', 'BM000001') AND m."menu_code" = 'MN000019' AND NOT x."is_deleted"
         AND x."is_readable" AND x."is_creatable" AND x."is_updatable" AND x."is_deletable") <> 2 THEN
    RAISE EXCEPTION 'PM000001 · BM000001 의 카테고리 정보 관리 권한이 들어가지 않았다';
  END IF;
END $$;
