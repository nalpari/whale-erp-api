-- 급여명세서 상여를 상여 종류마다 한 줄로 (WHALEERP-796, PL-KMIP89 PAY-06 · PAY-21, S-LXEEFW · S-DOVWAR 2026-12-08 사용자 결정).
-- 상여 종류는 BP 공통코드 BONUS_TYPE(WHALEERP-795, 20261207162411) 의 상세 코드다.
--
-- 1. payslip_items.bonus_type_code — 상여(BONUS) 줄의 종류 코드. 이름은 item_name 에 붙일 때의 코드명을 박는다(이름 칸을 따로
--    두지 않는다). code_items 는 키가 (group, item, bp) 이고 BP 가 지울 수 있어 외래키를 걸지 않는다. 옛 상여 줄은 NULL.
-- 2. 고유 인덱스 — (명세서, 항목) 에서 (명세서, 항목, 종류 코드) NULLS NOT DISTINCT 로. 상여 아닌 줄(코드 NULL)은 지금처럼 항목마다
--    한 줄, 종류 없는 옛 상여 줄도 한 줄, 종류 있는 상여는 종류마다 한 줄. Prisma 로 표현할 수 없어 SQL 에만 있다(schema.prisma 에는
--    @@unique 가 없다 — post_audiences 와 같다). 기본 규칙 이름(`{table}_{cols}_key`)
--    payslip_items_payslip_id_payslip_item_master_id_bonus_type_code_key 는 67바이트라 PostgreSQL 이 63바이트에서 조용히 잘라
--    마이그레이션 SQL 의 이름과 DB 의 이름이 달라진다 — 그래서 줄인 이름을 쓴다.
-- 3. 작성 중 · 검토 중 명세서의 종류 없는 옛 「상여」 줄 가운데 미입력만 지운다(2026-12-08 사용자 결정). 이 변경 뒤에는 빈 상여 줄이
--    확정을 막으므로(금액 미입력) 새 초안마다 서던 빈 「상여」 줄을 치운다. 금액이 있는 옛 줄 · 확정 · 발송 명세서는 그대로 둔다.
--    미입력 줄은 합계에서 0 으로 세어 왔으므로 합계는 다시 셈하지 않는다. 처리 이력도 남기지 않는다(20261208140607 과 같다).
-- 4. 검토 대기 사유 DEDUCTION_MISSING 의 표시 이름을 「공제 미입력」에서 「금액 미입력」으로 — 판정이 붙인 상여 줄까지 넓어졌다.
--    값 이름은 그대로다(관리자 웹이 글자로 비교한다). GET /enums 의 한글은 이 COMMENT ON TYPE 에서 온다(pnpm enums:generate).
--
-- 배포 순서: api(이 마이그레이션 포함) → 관리자 웹. 옛 관리자 웹이 남은 동안 지워진 빈 옛 줄을 보내면 400 「붙일 수 없는 급여 항목이
-- 있습니다. 화면을 새로 고친 뒤 …」이고 새로 고치면 풀린다.
-- 검증이 실패하면 앞의 변경도 되돌리도록 한 트랜잭션으로 묶는다(Prisma 는 마이그레이션을 감싸지 않는다).

BEGIN;

ALTER TABLE "payslip_items" ADD COLUMN "bonus_type_code" VARCHAR(20);
COMMENT ON COLUMN "payslip_items"."bonus_type_code" IS '상여 종류 코드 — BONUS_TYPE 상세 코드, 상여 줄만. 이름은 item_name 에 붙일 때 이름. 옛 상여 줄은 NULL. (명세서, 항목, 이 칸)은 SQL 전용 NULLS NOT DISTINCT 고유 인덱스 (WHALEERP-796, 2026-12-08) (물리에서 추가)';

DROP INDEX "payslip_items_payslip_id_payslip_item_master_id_key";
CREATE UNIQUE INDEX "payslip_items_payslip_id_master_id_bonus_type_code_key" ON "payslip_items" ("payslip_id", "payslip_item_master_id", "bonus_type_code") NULLS NOT DISTINCT;  -- 명세서 한 장에 같은 항목 한 줄, 상여만 종류마다 한 줄 — 종류 없는 줄(NULL)끼리도 겹치지 않게 NULLS NOT DISTINCT (WHALEERP-796)

DELETE FROM "payslip_items" i
USING "payslip_item_masters" m, "payslips" p
WHERE m."payslip_item_master_id" = i."payslip_item_master_id" AND m."item_code" = 'BONUS'
  AND p."payslip_id" = i."payslip_id" AND p."status" IN ('DRAFTING', 'REVIEWING')
  AND i."bonus_type_code" IS NULL AND i."is_entered" = false;

COMMENT ON TYPE "payslip_review_reason" IS '출퇴근 누락 · 계약 만료 후 기록 · 기간 중 계약 변경 · 금액 미입력 · 확인 필요 기록 포함';
COMMENT ON COLUMN "payslip_review_reasons"."review_reason" IS '사유 — 출퇴근 누락·계약 만료 후 기록·기간 중 계약 변경·금액 미입력·확인 필요 기록 포함 (논리 reason)';

-- 손으로 쓴 마이그레이션이라 결과로 확인한다 — 잘리거나 고친 파일이면 배포에서 멈춘다.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "payslip_items" i
               JOIN "payslip_item_masters" m ON m."payslip_item_master_id" = i."payslip_item_master_id"
               JOIN "payslips" p ON p."payslip_id" = i."payslip_id"
              WHERE m."item_code" = 'BONUS' AND p."status" IN ('DRAFTING', 'REVIEWING')
                AND i."bonus_type_code" IS NULL AND i."is_entered" = false) THEN
    RAISE EXCEPTION '작성 중 · 검토 중 명세서의 빈 옛 상여 줄이 남았다';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes
                  WHERE schemaname = current_schema() AND tablename = 'payslip_items'
                    AND indexname = 'payslip_items_payslip_id_master_id_bonus_type_code_key'
                    AND indexdef LIKE 'CREATE UNIQUE INDEX %'
                    AND indexdef LIKE '% (payslip_id, payslip_item_master_id, bonus_type_code) NULLS NOT DISTINCT') THEN
    RAISE EXCEPTION '명세서 · 항목 · 상여 종류 고유 인덱스(UNIQUE, NULLS NOT DISTINCT)가 없거나 정의가 다르다';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_indexes
              WHERE schemaname = current_schema() AND tablename = 'payslip_items'
                AND indexname = 'payslip_items_payslip_id_payslip_item_master_id_key') THEN
    RAISE EXCEPTION '옛 명세서 · 항목 고유 인덱스가 남았다';
  END IF;
END $$;

COMMIT;
