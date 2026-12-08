-- 급여명세서 지급 항목 이름을 법 용어 「~근로수당」으로 (WHALEERP-811, PL-KMIP89 PAY-02 2026-12-08 사용자 결정).
--   OVERTIME_PAY 연장수당 → 연장근로수당 · NIGHT_WORK_PAY 야간수당 → 야간근로수당
--   HOLIDAY_WORK_PAY 휴일근무수당 → 휴일근로수당 · EXTRA_WORK_PAY 추가근무수당 → 추가근로수당
-- 이름만 바꾼다 — 항목 코드 · 순서 · 구분 · 비과세 · 시스템 계산 여부는 그대로다.
--
-- 규칙(PAY-02): 확정 · 발송한 명세서의 항목 이름은 바꾸지 않고, 작성 중 · 검토 중 명세서와 이후 만드는 명세서부터 새 이름.
-- - 항목 마스터 이름을 바꾼다. 이후 초안(payslip-draft.service.ts)과 항목 추가(payslip-edit.service.ts)는 마스터 이름을
--   가져온다. 지난 명세서 불러오기(previous-values)는 그 명세서에 저장된 이름을 내려 주지만, 값은 현재 명세서의 줄(새 이름)에
--   들어간다.
-- - 이미 만든 줄(payslip_items.item_name)은 명세서가 작성 중(DRAFTING) · 검토 중(REVIEWING)일 때만 바꾼다. 확정(CONFIRMED) ·
--   발송 완료(SENT)는 붙일 때 저장한 이름 그대로 둔다(PAY-21 과 같은 원칙). 줄은 이름 글자가 아니라 마스터(항목 코드)로 고른다.
--   마이그레이션 때 검토 중이던 명세서는 여기서 바꾸고, 배포 뒤 확정 취소하는 명세서는 cancelConfirmation(payslip-edit.service.ts)이
--   같은 규칙으로 바꾼다. 다시 보내면 직원 앱 · PDF 도 새 이름이다(PAY-01 · PAY-19).
-- - 같은 명세서의 「기간 중 계약 변경」 검토 사유 글자도 맞춘다 — 줄 이름만 새 이름이면 한 화면에 두 이름이 섞인다. 바꾼 글자는
--   payslip-attendance-reasons.ts 가 새로 저장하는 글자와 같다. 2026-11-10(WHALEERP-662) 전에 저장된 옛 문구
--   「… 기본급 · 주휴수당 · 연장수당을 계산하지 않았습니다 …」도 같은 조건으로 낱말만 바꾼다. 확정 · 발송 명세서의 사유는 그대로.
-- - 이미 남은 처리 이력(payslip_logs.summary)은 그때의 기록이라 다시 쓰지 않는다.
--
-- 스키마 변경이 아니라 배포 순서 제약은 없다 — 어느 쪽이 먼저 나가도 500 은 나지 않는다. 옛 코드가 남은 동안 새로 저장된
-- 「기간 중 계약 변경」 사유는 옛 글자일 수 있고, 「출퇴근으로 다시 계산」하면 새 글자로 다시 저장된다.
UPDATE "payslip_item_masters"
SET "name" = CASE "item_code"
        WHEN 'OVERTIME_PAY' THEN '연장근로수당'
        WHEN 'NIGHT_WORK_PAY' THEN '야간근로수당'
        WHEN 'HOLIDAY_WORK_PAY' THEN '휴일근로수당'
        WHEN 'EXTRA_WORK_PAY' THEN '추가근로수당'
    END
WHERE "item_code" IN ('OVERTIME_PAY', 'NIGHT_WORK_PAY', 'HOLIDAY_WORK_PAY', 'EXTRA_WORK_PAY');

UPDATE "payslip_items" i
SET "item_name" = m."name"
FROM "payslip_item_masters" m, "payslips" p
WHERE i."payslip_item_master_id" = m."payslip_item_master_id"
  AND m."item_code" IN ('OVERTIME_PAY', 'NIGHT_WORK_PAY', 'HOLIDAY_WORK_PAY', 'EXTRA_WORK_PAY')
  AND p."payslip_id" = i."payslip_id"
  AND p."status" IN ('DRAFTING', 'REVIEWING');

UPDATE "payslip_review_reasons" r
SET "detail" = REPLACE(r."detail", '기본급 · 주휴수당 · 연장수당은', '기본급 · 주휴수당 · 연장근로수당은')
FROM "payslips" p
WHERE p."payslip_id" = r."payslip_id"
  AND r."review_reason" = 'CONTRACT_CHANGED'
  AND p."status" IN ('DRAFTING', 'REVIEWING')
  AND r."detail" LIKE '%기본급 · 주휴수당 · 연장수당은%';

UPDATE "payslip_review_reasons" r
SET "detail" = REPLACE(r."detail", '연장수당을 계산하지', '연장근로수당을 계산하지')
FROM "payslips" p
WHERE p."payslip_id" = r."payslip_id"
  AND r."review_reason" = 'CONTRACT_CHANGED'
  AND p."status" IN ('DRAFTING', 'REVIEWING')
  AND r."detail" LIKE '%연장수당을 계산하지%';

COMMENT ON COLUMN "payslip_item_masters"."is_system_calculated" IS '시스템 계산 여부 — 기본급·주휴수당·연장근로수당';
COMMENT ON COLUMN "payslip_logs"."summary" IS '내용 — 저장할 때 시스템이 만든 한 줄. 예: 연장근로수당 96,000원 → 128,000원';
COMMENT ON COLUMN "payslip_items"."work_minutes" IS '근무시간 — 계산 · 입력에 쓴 시간(분) — 기본급(파트타이머) · 주휴 · 연장은 계산 때, 야간 · 휴일근로수당은 관리자가 넣는다 (WHALEERP-755, 2026-11-24) (물리에서 추가)';

-- 손으로 쓴 기준 데이터 마이그레이션이라 행 수로 확인한다 — 잘리거나 고친 파일이면 배포에서 멈춘다.
DO $$
BEGIN
  IF (SELECT count(*) FROM "payslip_item_masters"
       WHERE ("item_code", "name") IN (('OVERTIME_PAY', '연장근로수당'), ('NIGHT_WORK_PAY', '야간근로수당'),
                                       ('HOLIDAY_WORK_PAY', '휴일근로수당'), ('EXTRA_WORK_PAY', '추가근로수당'))) <> 4 THEN
    RAISE EXCEPTION '지급 항목 넷의 마스터 이름이 「~근로수당」으로 바뀌지 않았다';
  END IF;
END $$;
