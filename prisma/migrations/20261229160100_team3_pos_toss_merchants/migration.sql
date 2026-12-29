-- 토스 POS 가맹점 ↔ 웨일ERP 점포 연결. 토스 POS 플러그인(「웨일ERP 메뉴」 탭)이 웨일ERP 계정으로 로그인할 때 만든다.
-- 3팀 논리 카탈로그에 아직 없어 생성기 밖에서 손으로 썼다. 1팀 표(stores · admin_accounts)를 가리키는 외래키는 SQL 에만 있다.
-- 가맹점 하나는 점포 하나에만 연결된다(기본키). 점포 하나에는 가맹점이 여럿일 수 있다(POS 교체 · 여러 대).
-- 점포 변경은 플러그인 로그인에서 다른 점포코드를 보내면 된다 — 첫 매출(first_sale_at)이 기록되기 전까지만이다(2026-12-29 사용자).
-- 연결은 플랫폼 관리자가 DELETE /pickup/pos/toss-merchants/:tossMerchantId 로 해제한다 — 그 가맹점 접속을 먼저 끝내고 이 행을 삭제한다.

CREATE TABLE "pos_toss_merchants" (
    "toss_merchant_id" TEXT NOT NULL,
    "store_id" INTEGER NOT NULL,
    "business_number" TEXT NOT NULL,
    "merchant_name" TEXT NOT NULL DEFAULT '',
    "linked_by" INTEGER NOT NULL,
    "linked_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
    "first_sale_at" TIMESTAMPTZ(3),

    CONSTRAINT "pos_toss_merchants_pkey" PRIMARY KEY ("toss_merchant_id"),
    CONSTRAINT "pos_toss_merchants_toss_merchant_id_format" CHECK ("toss_merchant_id" ~ '^[0-9]{1,20}$'),
    CONSTRAINT "pos_toss_merchants_business_number_format" CHECK ("business_number" ~ '^[0-9]{10}$'),
    CONSTRAINT "pos_toss_merchants_merchant_name_length" CHECK (char_length("merchant_name") <= 100)
);
CREATE INDEX "pos_toss_merchants_store_id_idx" ON "pos_toss_merchants"("store_id");
ALTER TABLE "pos_toss_merchants" ADD CONSTRAINT "pos_toss_merchants_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "pos_toss_merchants" ADD CONSTRAINT "pos_toss_merchants_linked_by_fkey" FOREIGN KEY ("linked_by") REFERENCES "admin_accounts"("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

COMMENT ON TABLE "pos_toss_merchants" IS '토스 POS 가맹점 연결 — 토스 가맹점 하나가 어느 점포의 메뉴를 받는지';
COMMENT ON COLUMN "pos_toss_merchants"."toss_merchant_id" IS '토스 가맹점 ID — 토스 POS 플러그인 SDK merchant.getMerchant() 의 id(숫자)를 글자로';
COMMENT ON COLUMN "pos_toss_merchants"."store_id" IS '연결한 점포';
COMMENT ON COLUMN "pos_toss_merchants"."business_number" IS '연결할 때 토스가 준 사업자등록번호(숫자 10자리) — 점포의 사업자등록번호와 같았다';
COMMENT ON COLUMN "pos_toss_merchants"."merchant_name" IS '연결 · 점포 변경 때 토스가 준 상호명 — 점포 변경 때 보내지 않으면 그대로';
COMMENT ON COLUMN "pos_toss_merchants"."linked_by" IS '연결한 관리자 — 그 로그인의 웨일ERP 계정';
COMMENT ON COLUMN "pos_toss_merchants"."linked_at" IS '연결 시각 — 점포를 변경하면 그때로 바뀐다';
COMMENT ON COLUMN "pos_toss_merchants"."first_sale_at" IS '첫 매출 시각 — 웨일ERP 상품이 포함된 첫 결제를 플러그인이 알린 때. 기록되면 다른 점포로 옮길 수 없다';

-- 토스 POS 플러그인 접속의 가맹점. 웨일ERP 계정 접속은 마지막 사용 + 1시간이지만 플러그인 접속은 30일이다(2026-12-29 사용자).
-- 매출 보고가 이 값으로 가맹점을 찾고, 점포 변경이 이 가맹점의 옛 접속을 끝낸다. 지금 있는 접속은 모두 매장 프로그램 것이라 NULL 이다.
ALTER TABLE "pos_sessions" ADD COLUMN "toss_merchant_id" TEXT;
ALTER TABLE "pos_sessions" ADD CONSTRAINT "pos_sessions_toss_merchant_id_fkey" FOREIGN KEY ("toss_merchant_id") REFERENCES "pos_toss_merchants" ("toss_merchant_id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "pos_sessions_toss_merchant_id_idx" ON "pos_sessions" ("toss_merchant_id");
COMMENT ON COLUMN "pos_sessions"."toss_merchant_id" IS '토스 POS 플러그인 접속이면 그 가맹점 — 웨일ERP 계정이라도 재발급 토큰이 마지막 사용 + 30일';

ALTER TYPE "pos_session_revoke_reason" ADD VALUE 'TOSS_MERCHANT_RELINKED';
ALTER TYPE "pos_session_revoke_reason" ADD VALUE 'TOSS_MERCHANT_UNLINKED';
COMMENT ON TYPE "pos_session_revoke_reason" IS '로그아웃 · 비밀번호 변경 · 구독 종료 · 점포 폐점 · 계정 사용 불가 · 관리 점포 제외 · 토스 가맹점 점포 변경 · 토스 가맹점 연결 해제';

DO $$
BEGIN
  -- 기본키 1 · CHECK 3 · 외래키 2. PostgreSQL 18 은 NOT NULL 도 pg_constraint 에 넣어 종류로 센다
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'pos_toss_merchants'::regclass AND contype IN ('p', 'c', 'f')) <> 6 THEN
    RAISE EXCEPTION 'pos_toss_merchants 제약 수가 맞지 않습니다';
  END IF;
END $$;
