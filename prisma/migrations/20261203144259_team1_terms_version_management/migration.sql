-- 이용약관 관리(`/terms-versions`, 플랫폼) — 관리자 웹 목업 docs/mockup/system/terms.html(1팀 새 화면 제안, 2026-12-01 사용자 지정)의
-- 결정 Q1 · Q2 · Q3 · Q5 · Q6 을 받는다(Q4 불리한 변경 메일은 빠짐). 이 마이그레이션은 세 가지를 한다.
-- 1. terms_versions.is_reagreement_required — 「재동의 여부」(Q6). 켠 버전은 전환 배치(매시)가 간주 동의를 남기지 않고, 시행 뒤
--    다시 동의받는다 — 관리자는 다음 login-info 의 재동의 팝업, 직원 앱 흐름은 아직 없다(위치정보는 버전 글자로 이미 다시 묻는다).
--    기존 행은 false.
-- 2. CHECK 둘 — 버전 모양(v1.1)과 제목 길이(1~100). 앱이 먼저 400 으로 거르고, 손으로 넣는 SQL 의 마지막 선이다.
-- 3. 메뉴 「이용약관 관리」 — 플랫폼 시스템관리(MN000212) 아래, url /terms-versions, 플랫폼 마스터 고정 권한(PM000001)에 조회 ·
--    등록 · 수정 · 삭제. 메뉴 코드는 플랫폼 메뉴 관리와 같이 지금 가장 큰 코드의 다음 값이다 — 운영 중 화면에서 만든 메뉴가
--    있어 번호를 정해 둘 수 없다. 순서는 시스템관리 아래 마지막.

-- 1. 재동의 여부
ALTER TABLE "terms_versions" ADD COLUMN "is_reagreement_required" BOOLEAN NOT NULL DEFAULT false;
COMMENT ON COLUMN "terms_versions"."is_reagreement_required" IS '재동의 여부 — 켜면 시행 뒤 다시 동의받고(관리자 웹은 다음 login-info, 직원 앱은 아직 없음), 끄면 시행일에 전환 배치가 이전 버전에 동의해 있던 계정(관리자는 사용 계정, 직원은 탈퇴 제외)을 동의로 본다(간주 동의). 위치정보 약관은 켜야 한다';

-- 2. CHECK
ALTER TABLE "terms_versions" ADD CONSTRAINT "terms_versions_version_format" CHECK ("version" ~ '^v[0-9]{1,4}\.[0-9]{1,4}$');
ALTER TABLE "terms_versions" ADD CONSTRAINT "terms_versions_title_length" CHECK (char_length("title") BETWEEN 1 AND 100);

-- 3. 메뉴
INSERT INTO "menus" ("menu_code", "service_code", "parent_menu_id", "name", "url", "sort_order", "depth", "status")
SELECT 'MN' || lpad((max(substr(m."menu_code", 3)::int) + 1)::text, 6, '0'),
       'PLATFORM', p."menu_id", '이용약관 관리', '/terms-versions',
       COALESCE((SELECT max(c."sort_order") FROM "menus" c WHERE c."parent_menu_id" = p."menu_id" AND NOT c."is_deleted"), 0) + 1,
       2, 'ACTIVE'
  FROM "menus" m, (SELECT "menu_id" FROM "menus" WHERE "menu_code" = 'MN000212' AND NOT "is_deleted") p
 GROUP BY p."menu_id";

INSERT INTO "role_group_menus" ("role_group_id", "menu_id", "is_readable", "is_creatable", "is_updatable", "is_deletable")
SELECT rg."role_group_id", m."menu_id", true, true, true, true
  FROM "role_groups" rg, "menus" m
 WHERE rg."role_code" = 'PM000001' AND NOT rg."is_deleted"
   AND m."url" = '/terms-versions' AND m."service_code" = 'PLATFORM' AND NOT m."is_deleted";

DO $$
BEGIN
  IF (SELECT count(*) FROM "menus" m JOIN "menus" p ON p."menu_id" = m."parent_menu_id"
       WHERE m."url" = '/terms-versions' AND m."status" = 'ACTIVE' AND NOT m."is_deleted"
         AND m."menu_code" ~ '^MN[0-9]{6}$' AND p."menu_code" = 'MN000212') <> 1 THEN
    RAISE EXCEPTION '메뉴 「이용약관 관리」(/terms-versions)가 시스템관리 아래에 하나 들어가지 않았다';
  END IF;
  -- 같거나 한쪽이 다른 쪽 아래인 사용 중 url 이면 관리자 웹의 접두어 판정이 한 메뉴의 권한으로 다른 화면을 연다.
  IF EXISTS (SELECT 1 FROM "menus" a JOIN "menus" b ON a."menu_id" <> b."menu_id"
              WHERE NOT a."is_deleted" AND NOT b."is_deleted" AND a."status" = 'ACTIVE' AND b."status" = 'ACTIVE'
                AND (a."url" = b."url" OR b."url" LIKE a."url" || '/%')
                AND (a."url" = '/terms-versions' OR b."url" = '/terms-versions')) THEN
    RAISE EXCEPTION '/terms-versions 와 겹치는 사용 중 메뉴 url 이 있다';
  END IF;
  IF (SELECT count(*) FROM "role_group_menus" x JOIN "role_groups" rg USING ("role_group_id") JOIN "menus" m USING ("menu_id")
       WHERE m."url" = '/terms-versions' AND rg."role_code" = 'PM000001'
         AND NOT x."is_deleted" AND x."is_readable" AND x."is_creatable" AND x."is_updatable" AND x."is_deletable") <> 1 THEN
    RAISE EXCEPTION 'PM000001 의 이용약관 관리 메뉴 권한이 들어가지 않았다';
  END IF;
END $$;
