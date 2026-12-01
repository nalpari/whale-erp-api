-- 알림 템플릿 관리를 플랫폼 메뉴로 넣는다 (WHALEERP-737, 2026-11-20 김지영 결정). 1팀 메뉴 데이터라 1팀 리뷰를 받는다.
--
-- 이 화면은 menus 에 없어 권한 그룹 메뉴설정에 나오지 않았고, front 가 임시로 모든 플랫폼 관리자에게 열었다(api 는 PM · PA
-- 인지만 봤다). 권한 가드가 컨트롤러 경로 첫 단계로 메뉴를 찾으므로(2026-10-21 1팀 결정) url 은 /notification-templates 다.
-- 시스템관리(MN000212) 아래 플랫폼 공통코드 관리(MN000216) 바로 다음에 두고, 뒤 형제의 순서를 하나씩 민다.
-- 메뉴 코드는 플랫폼 메뉴 관리의 자동 채번과 같이 지금 가장 큰 코드 + 1 이다.
--
-- 권한을 줄 메뉴는 「새로 넣은 메뉴」 — 시스템관리 아래 사용 중인 플랫폼 메뉴로 좁힌다. 같은 url 의 사용중지 · 다른 서비스
-- 메뉴가 남아 있어도 그쪽에는 권한이 들어가지 않는다(사용 중 · 지우지 않은 같은 url 은 menus_url_active_key 로 하나뿐).
--
-- 권한: 플랫폼 마스터(PM000001)는 넷 모두. 지우지 않은 플랫폼 관리자(PA) 권한 그룹은 MN000216 행의 네 값을 그대로
-- 복사한다 — 지금 헤더에 이 메뉴가 보이는 계정이 정확히 MN000216 조회 권한이 있는 계정이라, 배포 뒤 막히거나 넓어지는
-- 계정이 없다.

UPDATE "menus" c SET "sort_order" = c."sort_order" + 1, "updated_at" = CURRENT_TIMESTAMP
  FROM "menus" codes
 WHERE codes."menu_code" = 'MN000216'
   AND c."parent_menu_id" = codes."parent_menu_id" AND c."menu_id" <> codes."menu_id"
   AND NOT c."is_deleted" AND c."sort_order" > codes."sort_order";

INSERT INTO "menus" ("menu_code", "service_code", "parent_menu_id", "name", "url", "sort_order", "depth", "status")
SELECT 'MN' || lpad((max(substring(m."menu_code" FROM 3)::int) + 1)::text, 6, '0'),
       'PLATFORM', codes."parent_menu_id", '알림 템플릿 관리', '/notification-templates', codes."sort_order" + 1, 2, 'ACTIVE'
  FROM "menus" m, "menus" codes
 WHERE codes."menu_code" = 'MN000216'
 GROUP BY codes."parent_menu_id", codes."sort_order";

INSERT INTO "role_group_menus" ("role_group_id", "menu_id", "is_readable", "is_creatable", "is_updatable", "is_deletable")
SELECT rg."role_group_id", t."menu_id", true, true, true, true
  FROM "role_groups" rg, "menus" t
 WHERE rg."role_code" = 'PM000001' AND NOT rg."is_deleted"
   AND t."url" = '/notification-templates' AND NOT t."is_deleted" AND t."service_code" = 'PLATFORM' AND t."status" = 'ACTIVE'
       AND t."parent_menu_id" = (SELECT "menu_id" FROM "menus" WHERE "menu_code" = 'MN000212');

INSERT INTO "role_group_menus" ("role_group_id", "menu_id", "is_readable", "is_creatable", "is_updatable", "is_deletable")
SELECT r."role_group_id", t."menu_id", r."is_readable", r."is_creatable", r."is_updatable", r."is_deletable"
  FROM "role_group_menus" r
  JOIN "role_groups" rg ON rg."role_group_id" = r."role_group_id" AND rg."role_type_code" = 'PA' AND NOT rg."is_deleted"
  JOIN "menus" codes ON codes."menu_id" = r."menu_id" AND codes."menu_code" = 'MN000216'
  JOIN "menus" t ON t."url" = '/notification-templates' AND NOT t."is_deleted" AND t."service_code" = 'PLATFORM' AND t."status" = 'ACTIVE'
       AND t."parent_menu_id" = (SELECT "menu_id" FROM "menus" WHERE "menu_code" = 'MN000212')
 WHERE NOT r."is_deleted";

DO $$
BEGIN
  IF (SELECT count(*) FROM "menus" t JOIN "menus" p ON p."menu_id" = t."parent_menu_id" AND p."menu_code" = 'MN000212'
       WHERE t."url" = '/notification-templates' AND t."service_code" = 'PLATFORM' AND t."depth" = 2
         AND t."status" = 'ACTIVE' AND NOT t."is_deleted") <> 1 THEN
    RAISE EXCEPTION '알림 템플릿 관리 메뉴가 시스템관리 아래에 하나 들어가지 않았다';
  END IF;
  -- 같거나 한쪽이 다른 쪽 아래인 사용 중 url 이면 관리자 웹의 접두어 판정이 한 메뉴의 권한으로 다른 화면을 연다.
  IF EXISTS (SELECT 1 FROM "menus" a JOIN "menus" b ON a."menu_id" <> b."menu_id"
              WHERE NOT a."is_deleted" AND NOT b."is_deleted" AND a."status" = 'ACTIVE' AND b."status" = 'ACTIVE'
                AND (a."url" = b."url" OR b."url" LIKE a."url" || '/%')
                AND (a."url" = '/notification-templates' OR b."url" = '/notification-templates')) THEN
    RAISE EXCEPTION '/notification-templates 와 겹치는 사용 중 메뉴 url 이 있다';
  END IF;
  IF (SELECT count(*) FROM "menus" c JOIN "menus" p ON p."menu_id" = c."parent_menu_id" AND p."menu_code" = 'MN000212'
       WHERE NOT c."is_deleted") <> (SELECT count(DISTINCT c."sort_order") FROM "menus" c
       JOIN "menus" p ON p."menu_id" = c."parent_menu_id" AND p."menu_code" = 'MN000212' WHERE NOT c."is_deleted") THEN
    RAISE EXCEPTION '시스템관리 아래 메뉴 순서가 겹친다';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "role_group_menus" x JOIN "role_groups" rg USING ("role_group_id") JOIN "menus" t USING ("menu_id")
                  WHERE t."url" = '/notification-templates' AND NOT t."is_deleted" AND t."service_code" = 'PLATFORM' AND t."status" = 'ACTIVE'
       AND t."parent_menu_id" = (SELECT "menu_id" FROM "menus" WHERE "menu_code" = 'MN000212') AND rg."role_code" = 'PM000001'
                    AND NOT x."is_deleted" AND x."is_readable" AND x."is_creatable" AND x."is_updatable" AND x."is_deletable") THEN
    RAISE EXCEPTION 'PM000001 의 알림 템플릿 관리 권한이 들어가지 않았다';
  END IF;
  -- PA 권한 그룹마다 MN000216 과 네 값이 같은 행이 있어야 한다(없는 것 · 다른 것 모두 잡는다).
  IF EXISTS (SELECT 1 FROM "role_group_menus" r
               JOIN "role_groups" rg ON rg."role_group_id" = r."role_group_id" AND rg."role_type_code" = 'PA' AND NOT rg."is_deleted"
               JOIN "menus" codes ON codes."menu_id" = r."menu_id" AND codes."menu_code" = 'MN000216'
              WHERE NOT r."is_deleted"
                AND NOT EXISTS (SELECT 1 FROM "role_group_menus" n JOIN "menus" t ON t."menu_id" = n."menu_id"
                                 WHERE t."url" = '/notification-templates' AND NOT t."is_deleted" AND t."service_code" = 'PLATFORM' AND t."status" = 'ACTIVE'
       AND t."parent_menu_id" = (SELECT "menu_id" FROM "menus" WHERE "menu_code" = 'MN000212') AND NOT n."is_deleted"
                                   AND n."role_group_id" = r."role_group_id"
                                   AND (n."is_readable", n."is_creatable", n."is_updatable", n."is_deletable")
                                     = (r."is_readable", r."is_creatable", r."is_updatable", r."is_deletable"))) THEN
    RAISE EXCEPTION 'PA 권한 그룹의 알림 템플릿 관리 권한이 공통코드 관리와 다르다';
  END IF;
END $$;
