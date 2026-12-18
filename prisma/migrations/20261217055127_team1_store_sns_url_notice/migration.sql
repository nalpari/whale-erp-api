-- 점포 SNS URL · 점포 공지 (spec-store S-STRINF, 2026-12-16 확정)
--
-- 1. stores.sns_url — 점포마다 하나, 선택. 길이(2048자)는 api 가 본다.
-- 2. stores.notice_content · notice_start_date · notice_end_date — 점포마다 공지 1건. 세 칸은 모두 있거나 모두 비어 있다.
--    게시 상태(예정 · 중 · 종료)는 저장하지 않고 날짜로 셈한다.
-- 제약 이름은 1팀 물리 ERD(whale-erp-new-front docs/erd/team1/_build_physical.py)와 같다.

ALTER TABLE "stores"
  ADD COLUMN "sns_url" TEXT,
  ADD COLUMN "notice_content" TEXT,
  ADD COLUMN "notice_start_date" DATE,
  ADD COLUMN "notice_end_date" DATE;

ALTER TABLE "stores" ADD CONSTRAINT "stores_sns_url_format" CHECK ("sns_url" ~* '^https?://[^[:space:]]+$');
ALTER TABLE "stores" ADD CONSTRAINT "stores_notice_content_length" CHECK (char_length("notice_content") BETWEEN 1 AND 200);
ALTER TABLE "stores" ADD CONSTRAINT "stores_notice_dates_with_content" CHECK (num_nulls("notice_content", "notice_start_date", "notice_end_date") IN (0, 3));
ALTER TABLE "stores" ADD CONSTRAINT "stores_notice_end_date_after_start" CHECK ("notice_end_date" >= "notice_start_date");

COMMENT ON COLUMN "stores"."sns_url" IS 'SNS URL — 선택, http:// 또는 https:// 로 시작';
COMMENT ON COLUMN "stores"."notice_content" IS '점포 공지 내용 — 점포마다 1건, 1~200자, 줄바꿈 보존. 시작일 · 종료일과 함께 있거나 함께 비어 있다';
COMMENT ON COLUMN "stores"."notice_start_date" IS '점포 공지 시작일 — 게시 상태는 저장하지 않고 날짜로 셈한다';
COMMENT ON COLUMN "stores"."notice_end_date" IS '점포 공지 종료일 — 시작일과 같은 날 가능';
