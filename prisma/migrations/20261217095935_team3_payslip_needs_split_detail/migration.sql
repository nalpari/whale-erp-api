-- 고용 형태가 섞였는데 아직 나누지 않은 급여명세서의 「기간 중 계약 변경」 사유 문구 (WHALEERP-821, PL-KMIP89 PAY-25).
-- 고용 형태가 바뀐 달은 이제 구간마다 명세서를 나눠 만든다. 그 전에 만든 섞인 명세서(작성 중 · 검토 중)는 「출퇴근으로 다시 계산」을
-- 누르면 나뉘므로, 「금액을 직접 입력해 주세요」 대신 그 길을 알린다. 바꾼 글자는 payslip-attendance-reasons.ts 의
-- MIXED_EMPLOYMENT_DETAIL 과 같다.
--
-- 규칙(PAY-25): 확정 · 발송한 명세서는 건드리지 않는다 — 작성 중(DRAFTING) · 검토 중(REVIEWING)만. 글자가 옛 MIXED_EMPLOYMENT_DETAIL
-- (WHALEERP-811 마이그레이션 뒤 글자)과 똑같은 사유만 바꾼다. 처리 이력은 그때의 기록이라 다시 쓰지 않는다.
--
-- 스키마 변경이 아니라 배포 순서 제약은 없다. 옛 코드가 남은 동안 새로 저장된 사유는 옛 글자일 수 있고, 「출퇴근으로 다시 계산」하면
-- 나뉘면서 새 글자로 다시 저장된다. 되돌릴 필요가 없는 문구 변경이라 되돌림 SQL 은 두지 않는다.
UPDATE "payslip_review_reasons" r
SET "detail" = '급여 기간 중 정직원 계약과 파트타이머 계약이 함께 있습니다. 「출퇴근으로 다시 계산」을 누르면 고용 형태별로 명세서를 나눕니다.'
FROM "payslips" p
WHERE p."payslip_id" = r."payslip_id"
  AND r."review_reason" = 'CONTRACT_CHANGED'
  AND p."status" IN ('DRAFTING', 'REVIEWING')
  AND r."detail" = '급여 기간 중 정직원 계약과 파트타이머 계약이 함께 있어 기본급 · 주휴수당 · 연장근로수당은 자동 계산되지 않았습니다. 금액을 직접 입력해 주세요.';

-- 손으로 쓴 데이터 마이그레이션이라 남은 옛 글자로 확인한다 — 잘리거나 고친 파일이면 배포에서 멈춘다.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "payslip_review_reasons" r JOIN "payslips" p ON p."payslip_id" = r."payslip_id"
     WHERE r."review_reason" = 'CONTRACT_CHANGED'
       AND p."status" IN ('DRAFTING', 'REVIEWING')
       AND r."detail" = '급여 기간 중 정직원 계약과 파트타이머 계약이 함께 있어 기본급 · 주휴수당 · 연장근로수당은 자동 계산되지 않았습니다. 금액을 직접 입력해 주세요.'
  ) THEN
    RAISE EXCEPTION '작성 중 · 검토 중 명세서에 옛 섞인 고용 형태 사유 글자가 남았다';
  END IF;
END $$;
