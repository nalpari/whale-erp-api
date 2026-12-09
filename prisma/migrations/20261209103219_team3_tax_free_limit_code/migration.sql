-- 3팀 비과세 상한 공통코드(WHALEERP-817) — 그룹 TAX_FREE_LIMIT 1개 · 상세 MEAL_ALLOWANCE · CAR_ALLOWANCE 2개.
--
-- 근거: 2026-12-09 김민식 결정 — 식대 · 자가운전보조금은 항목마다 월 200,000원까지만 입력받는다(소득세법 시행령 제12조 —
-- 식대 월 20만원, 자가운전보조금 월 20만원 비과세). 최저임금(MINIMUM_WAGE)처럼 별도 테이블 없이 공통코드 값 하나로 두고,
-- 시행일마다 행을 늘리지 않는다. 근로계약 저장(POST · PUT /contracts) · 근로계약서 템플릿 저장 · 급여명세서 저장
-- (PUT /payslips/:id)이 이 값을 넘는 금액을 400 으로 막고, 관리자 웹 작성 · 검토 화면도 같은 값을 받아 입력 상한으로 쓴다.
-- 육아수당은 자녀 1명당 한도라 상한을 두지 않는다. 이미 저장된 초과 값은 고치지 않는다(급여명세서는 그 값을 바꿀 때만 본다).
--
-- 값 형식(src/contracts/tax-free-limit.ts 가 읽는다): 상세 코드명 = 월 상한(원, 숫자만 — '200000'). 상세 코드는 급여 항목
-- 코드와 같다. 한도가 바뀌면 공통코드 관리 화면에서 코드명을 고친다. 코드가 없거나 · 사용 중지됐거나 · 코드명이 숫자가
-- 아니면 식대 · 자가운전보조금을 넣은 저장이 그 까닭으로 400 이다(근로계약 임시저장 · 템플릿은 저장한다).
--
-- 그룹은 MINIMUM_WAGE 처럼 플랫폼고정 · BP 미적용이다 — 원본 하나(BP000000)를 모든 BP 가 쓴다. 표시 순서는 지금 마지막 다음.
-- 적용한 뒤에는 고치지 않는다 — 값은 공통코드 관리 화면에서 고친다.

INSERT INTO "code_groups" ("group_code", "group_name", "manage_owner_code", "is_bp_applied", "description", "status", "sort_order")
SELECT 'TAX_FREE_LIMIT', '비과세 상한', 'PLATFORM_FIXED', false,
       '상세 코드명이 월 비과세 상한(원, 숫자만). 근로계약 · 급여명세서의 식대 · 자가운전보조금 입력 상한에 쓴다', 'ACTIVE',
       COALESCE(MAX("sort_order"), 0) + 1
  FROM "code_groups";

INSERT INTO "code_items" ("group_code", "item_code", "bp_code", "label", "manage_owner_code", "status", "sort_order") VALUES
  ('TAX_FREE_LIMIT', 'MEAL_ALLOWANCE', 'BP000000', '200000', 'PLATFORM_FIXED', 'ACTIVE', 1),
  ('TAX_FREE_LIMIT', 'CAR_ALLOWANCE', 'BP000000', '200000', 'PLATFORM_FIXED', 'ACTIVE', 2);

-- ── 건수 검사 ──
DO $$
BEGIN
  IF (SELECT count(*) FROM "code_groups" WHERE "group_code" = 'TAX_FREE_LIMIT') <> 1
     OR (SELECT string_agg("item_code" || '=' || "label", ',' ORDER BY "item_code") FROM "code_items"
          WHERE "group_code" = 'TAX_FREE_LIMIT' AND "bp_code" = 'BP000000')
        IS DISTINCT FROM 'CAR_ALLOWANCE=200000,MEAL_ALLOWANCE=200000' THEN
    RAISE EXCEPTION '비과세 상한 공통코드가 들어가지 않았다';
  END IF;
END $$;
