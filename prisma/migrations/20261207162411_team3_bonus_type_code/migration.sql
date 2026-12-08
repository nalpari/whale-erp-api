-- 3팀 상여 종류 공통코드(WHALEERP-795) — 그룹 BONUS_TYPE 1개 · 상세 3개(만근상여 · 매니저수당 · 인센티브).
--
-- 근거: 2026-12-04 사용자 결정, spec-store 제안 P-20261204-161725-d0b0(PL-KMIP89 PAY-21) ·
-- P-20261204-161550-6dd9(S-LXEEFW) — 급여명세서 지급 항목의 상여 종류를 공통코드로 두고, BP 가 BP 공통코드에서
-- 추가 · 이름 변경 · 사용 중지한다.
--
-- 그룹은 플랫폼제공 · BP 적용이다. 그래서 [BP에 적용](code-groups.service.ts applyToBps)과 같은 일을 여기서 한다 —
-- 사용 중인 고객 BP(is_platform = false · is_deleted = false · account_status_code = 'ACTIVE')마다 원본 3행을
-- 플랫폼제공 행으로 지금 복사한다(copyProvidedItems 와 같이 원본의 코드명 · 상태 · 표시 순서, 이미 있는 키는 건너뜀).
-- 처리자가 없어 created_by · updated_by 는 비운다. 고객 BP 가 없는 새 DB 에서는 복사가 0행이다.
-- 지금 사용 중이 아닌 BP 는 빠진다 — 나중에 사용으로 돌아와도 자동으로 받지 않으므로 [BP에 적용]을 다시 눌러 받는다.
-- 앞으로 가입하는 BP 는 회원가입 · 플랫폼 BP 등록의 copyProvidedItems 가 복사한다.
--
-- 영문 코드는 바꿀 수 없다 — 이름은 공통코드 화면에서 고친다. 그룹의 표시 순서는 지금 있는 그룹의 마지막 다음,
-- 상세 코드는 1 · 2 · 3.
-- 적용한 뒤에는 고치지 않는다 — 바꿀 것은 새 마이그레이션이나 공통코드 관리 화면으로.

INSERT INTO "code_groups" ("group_code", "group_name", "manage_owner_code", "is_bp_applied", "description", "status", "sort_order")
SELECT 'BONUS_TYPE', '상여 종류', 'PLATFORM_PROVIDED', true,
       '급여명세서 지급 항목의 상여 종류. BP 가 BP 공통코드에서 추가 · 이름 변경 · 사용 중지한다', 'ACTIVE',
       COALESCE(MAX("sort_order"), 0) + 1
  FROM "code_groups";

INSERT INTO "code_items" ("group_code", "item_code", "bp_code", "label", "manage_owner_code", "status", "sort_order") VALUES
  ('BONUS_TYPE', 'PERFECT_ATTENDANCE', 'BP000000', '만근상여',   'PLATFORM_PROVIDED', 'ACTIVE', 1),
  ('BONUS_TYPE', 'MANAGER_ALLOWANCE',  'BP000000', '매니저수당', 'PLATFORM_PROVIDED', 'ACTIVE', 2),
  ('BONUS_TYPE', 'INCENTIVE',          'BP000000', '인센티브',   'PLATFORM_PROVIDED', 'ACTIVE', 3);

-- ── BP 적용: 사용 중인 고객 BP 마다 복사 ──
INSERT INTO "code_items" ("group_code", "item_code", "bp_code", "label", "manage_owner_code", "status", "sort_order", "created_by", "updated_by")
SELECT o."group_code", o."item_code", b."bp_code", o."label", 'PLATFORM_PROVIDED', o."status", o."sort_order", NULL, NULL
  FROM "code_items" o
 CROSS JOIN "bp_codes" b
 WHERE o."group_code" = 'BONUS_TYPE'
   AND o."bp_code" = 'BP000000'
   AND o."is_deleted" = false
   AND o."manage_owner_code" <> 'BP_ONLY'
   AND b."is_platform" = false
   AND b."is_deleted" = false
   AND b."account_status_code" = 'ACTIVE'
ON CONFLICT ("group_code", "item_code", "bp_code") DO NOTHING;

-- ── 건수 검사 ──
DO $$
BEGIN
  IF (SELECT count(*) FROM "code_groups" WHERE "group_code" = 'BONUS_TYPE'
        AND "manage_owner_code" = 'PLATFORM_PROVIDED' AND "is_bp_applied" AND "status" = 'ACTIVE' AND NOT "is_deleted") <> 1
     OR (SELECT string_agg("item_code" || '=' || "label", ',' ORDER BY "item_code") FROM "code_items"
          WHERE "group_code" = 'BONUS_TYPE' AND "bp_code" = 'BP000000'
            AND "manage_owner_code" = 'PLATFORM_PROVIDED' AND "status" = 'ACTIVE' AND NOT "is_deleted")
        IS DISTINCT FROM 'INCENTIVE=인센티브,MANAGER_ALLOWANCE=매니저수당,PERFECT_ATTENDANCE=만근상여' THEN
    RAISE EXCEPTION '상여 종류 공통코드가 들어가지 않았다';
  END IF;
  IF (SELECT count(*) * 3 FROM "bp_codes"
       WHERE "is_platform" = false AND "is_deleted" = false AND "account_status_code" = 'ACTIVE')
     <> (SELECT count(*) FROM "code_items" i JOIN "bp_codes" b ON b."bp_code" = i."bp_code"
          WHERE i."group_code" = 'BONUS_TYPE'
            AND b."is_platform" = false AND b."is_deleted" = false AND b."account_status_code" = 'ACTIVE') THEN
    RAISE EXCEPTION '상여 종류 공통코드가 사용 중인 BP 에 모두 복사되지 않았다';
  END IF;
END $$;
