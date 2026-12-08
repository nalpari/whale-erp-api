-- 퇴직한 직원 레코드의 서명 완료 계약을 종료로 닫는다 — 한 번의 데이터 보정 (WHALEERP-820, 2026-12-08 김민식 방안 ①).
--
-- 퇴직 확정(퇴직일 다음 날 배치 · 지난 날짜 처리)은 대기 계약만 닫고 서명 완료는 두었다(CTR-24, 「근로계약과 퇴직은 따로 본다」).
-- 그래서 기간 정함 없는 계약(종료일 없음)은 퇴사한 뒤에도 하루 배치에 닫히지 않고 관리자 웹 · 직원 앱에 「서명 완료」로 남았다.
-- 이번 코드부터 퇴직 확정이 그 레코드의 서명 완료 계약을 종료로 닫는다(RetirementService.finalize). 이 파일은 이미 퇴직
-- (employment_status = 'RETIRED')한 레코드에 남은 서명 완료를 같은 모양으로 닫는다.
--
-- 같은 모양: 상태 이력 SIGNED → ENDED, 처리 주체 SYSTEM, 종료 이유 없음(NULL). SYSTEM 이어야 「체결을 거친 계약」(SIGNED_ONCE)에
-- 그대로 들어 재직 수 · 급여명세서 효력 계약 · 근무스케줄 기간이 이 계약을 지금처럼 본다 — 관리자가 대체로 닫은 서명 완료(ADMIN ·
-- REPLACED)와 갈린다. 이력 시각은 지금(배포 시각)이다 — 효력 끝은 종료일과 종료 처리한 날 가운데 이른 쪽이라 퇴직일보다 앞서지
-- 않는다. 계약 종료일 · 계약서 원본은 바꾸지 않는다. updated_at 은 코드(Prisma @updatedAt)와 같게 올린다.
--
-- 두 번 돌아도 같다 — 이미 닫힌 계약은 서명 완료가 아니라 고르지 않는다.

WITH "ended" AS (
  UPDATE "contracts" c
     SET "status" = 'ENDED', "updated_at" = CURRENT_TIMESTAMP
    FROM "staff_members" s
   WHERE s."staff_member_id" = c."staff_member_id"
     AND s."employment_status" = 'RETIRED'
     AND c."status" = 'SIGNED'
  RETURNING c."contract_id"
)
INSERT INTO "contract_status_histories" ("contract_id", "from_status", "to_status", "actor")
SELECT "contract_id", 'SIGNED', 'ENDED', 'SYSTEM' FROM "ended";
