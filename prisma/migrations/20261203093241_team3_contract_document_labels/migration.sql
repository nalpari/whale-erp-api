-- 근로계약서 파일 이름을 화면 말로 맞춘다(2026-12-02 사용자 지정).
--
-- enum 타입 설명 — GET /enums 한글의 유일한 출처(CLAUDE.md 「Migration rules」 6). 값과 순서는 그대로, 전체 목록을 다시 쓴다.
--   - contract_document_kind: SENT_ORIGINAL 「발송 원본」 → 「서명 요청본」. 직원에게 서명을 요청하며 보낸 계약서라 서명 완료본과 짝이 되는 이름.
-- 칸 설명(contract_documents.kind)도 같은 이름으로. enum 값 · 테이블 구조는 바꾸지 않는다.

COMMENT ON TYPE "contract_document_kind" IS '서명 요청본 · 서명 완료본 · 종이 계약 근로계약서 · 임금계약서 · 서명 이미지';
COMMENT ON COLUMN "contract_documents"."kind" IS '파일 구분 — 서명 요청본·서명 완료본·종이 계약 근로계약서·임금계약서·서명 이미지 — 서명 이미지는 날인 때 그린 필기 서명 PNG, 계약서와 같은 저장소·보존 기간 (WHALEERP-145)';
