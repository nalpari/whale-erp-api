-- 근로계약 종료 이유 — 새 계약으로 대체 (WHALEERP-786).
--
-- 같은 점포 · 같은 휴대전화번호로 진행 중인 계약이 있을 때 새 근로계약서를 저장하면(대체, WHALEERP-129) 기존 계약이 종료된다.
-- 상태 이력에는 변경 전 · 후 상태 · 처리 주체 · 시각만 있어 퇴직 · 관리자 종료 · 재계약 시작으로 끝난 계약과 구분할 수 없었다.
-- 대체로 종료할 때 그 종료 이력에 이유(REPLACED)와 대체한 새 계약을 남긴다. 이번 범위는 대체 하나다 — 그 밖의 종료와 옛 종료
-- 이력은 이유가 비어 있다(NULL). 잘못 올린 계약 바로잡기도 같은 대체로 체결 완료를 닫아 REPLACED 다(2026-12-03 김민식 — 새 계약이
-- 그 계약을 갈아 끼운다). 새 계약을 만들기 전에 기존 계약을 닫는 경로(작성)는 이유를 먼저 남기고 새 계약을 만든 뒤 ID 를 채운다.
--
-- 대체한 새 계약을 가리키는 외래키는 ON DELETE SET NULL 이다 — 새 계약은 임시저장 삭제 · 다른 대체(임시저장은 행째 지움) · 퇴직
-- 3년 뒤 파기로 지워질 수 있고, 그 계약은 종료된 계약과 다른 직원 레코드일 수 있다. 지워지면 이유(REPLACED)는 남고 링크만 비워진다
-- (mail_send_logs.staff_member_id 와 같은 방식, 20261113151224).

-- CreateEnum
CREATE TYPE "contract_end_reason" AS ENUM ('REPLACED');  -- 새 계약으로 대체
COMMENT ON TYPE "contract_end_reason" IS '새 계약으로 대체';

-- AlterTable
ALTER TABLE "contract_status_histories" ADD COLUMN "end_reason" "contract_end_reason";
ALTER TABLE "contract_status_histories" ADD COLUMN "replaced_by_contract_id" INTEGER;

-- AddForeignKey
ALTER TABLE "contract_status_histories" ADD CONSTRAINT "contract_status_histories_replaced_by_contract_id_fkey" FOREIGN KEY ("replaced_by_contract_id") REFERENCES "contracts" ("contract_id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- CreateIndex
CREATE INDEX "contract_status_histories_replaced_by_contract_id_idx" ON "contract_status_histories" ("replaced_by_contract_id");

-- 대체한 새 계약은 대체 이유가 있을 때만 남는다 — 이유가 NULL 이면 "= 'REPLACED'" 는 UNKNOWN 이라 CHECK 가 통과시키므로
-- IS NOT DISTINCT FROM 으로 본다(PR-Agent)
ALTER TABLE "contract_status_histories" ADD CONSTRAINT "contract_status_histories_replaced_by_requires_reason" CHECK ("replaced_by_contract_id" IS NULL OR "end_reason" IS NOT DISTINCT FROM 'REPLACED');
-- 종료 이유는 종료(ENDED)로 바꾼 줄에만 있다
ALTER TABLE "contract_status_histories" ADD CONSTRAINT "contract_status_histories_end_reason_only_ended" CHECK ("end_reason" IS NULL OR "to_status" = 'ENDED');
-- 이력이 속한 계약이 자기 자신으로 대체됐다고 남지 않게(front #353 PR-Agent)
ALTER TABLE "contract_status_histories" ADD CONSTRAINT "contract_status_histories_replaced_by_not_self" CHECK ("replaced_by_contract_id" IS NULL OR "replaced_by_contract_id" <> "contract_id");

COMMENT ON COLUMN "contract_status_histories"."end_reason" IS '종료 이유 — 종료(ENDED)로 바꾼 줄에만. 새 계약으로 대체(REPLACED). 그 밖의 종료와 옛 이력은 NULL (WHALEERP-786) (물리에서 추가)';
COMMENT ON COLUMN "contract_status_histories"."replaced_by_contract_id" IS '대체한 새 계약 — contracts FK. 종료 이유가 대체일 때만. 작성 경로는 새 계약을 만든 뒤 채운다. 새 계약이 지워지면 NULL(ON DELETE SET NULL) (WHALEERP-786) (물리에서 추가)';
