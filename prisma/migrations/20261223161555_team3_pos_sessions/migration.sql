-- 매장 프로그램(POS) 접속 · PC · PC 잠금 표. 설계: docs/plans/2026-12-23-pos-api-design.md 0 · 3번 항목.
-- 3팀 논리 카탈로그에 아직 없어 생성기 밖에서 손으로 썼다. 1팀 표(stores · admin_accounts)를 가리키는 외래키는 SQL 에만 있다.

CREATE TYPE "pos_account_kind" AS ENUM ('STORE', 'ERP');
COMMENT ON TYPE "pos_account_kind" IS '점포번호 계정 · 웨일ERP 계정';

CREATE TYPE "pos_session_revoke_reason" AS ENUM ('LOGOUT', 'PASSWORD_CHANGED', 'SUBSCRIPTION_ENDED', 'STORE_CLOSED', 'ACCOUNT_UNAVAILABLE', 'STORE_NOT_MANAGED');
COMMENT ON TYPE "pos_session_revoke_reason" IS '로그아웃 · 비밀번호 변경 · 구독 종료 · 점포 폐점 · 계정 사용 불가 · 관리 점포 제외';

-- 접속. 행을 삭제하지 않는다
CREATE TABLE "pos_sessions" (
    "pos_session_id" INTEGER GENERATED ALWAYS AS IDENTITY,
    "store_id" INTEGER NOT NULL,
    "device_uid" UUID NOT NULL,
    "account_kind" "pos_account_kind" NOT NULL,
    "admin_account_id" INTEGER,
    "refresh_token_hash" TEXT NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
    "last_used_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "revoke_reason" "pos_session_revoke_reason",

    CONSTRAINT "pos_sessions_pkey" PRIMARY KEY ("pos_session_id"),
    CONSTRAINT "pos_sessions_admin_account_id_kind" CHECK (("account_kind" = 'ERP') = ("admin_account_id" IS NOT NULL))
);
CREATE UNIQUE INDEX "pos_sessions_refresh_token_hash_key" ON "pos_sessions"("refresh_token_hash");
CREATE INDEX "pos_sessions_store_id_idx" ON "pos_sessions"("store_id");
CREATE INDEX "pos_sessions_admin_account_id_idx" ON "pos_sessions"("admin_account_id");
ALTER TABLE "pos_sessions" ADD CONSTRAINT "pos_sessions_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "pos_sessions" ADD CONSTRAINT "pos_sessions_admin_account_id_fkey" FOREIGN KEY ("admin_account_id") REFERENCES "admin_accounts"("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- PC. 로그인이 행을 만들고, 연결 신호 · 종료 알림이 나머지 칸을 쓴다
CREATE TABLE "pos_devices" (
    "store_id" INTEGER NOT NULL,
    "device_uid" UUID NOT NULL,
    "device_name" TEXT NOT NULL DEFAULT '',
    "last_run_uid" UUID,
    "ended_run_uids" UUID[] NOT NULL DEFAULT '{}',
    "last_heartbeat_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "pos_devices_pkey" PRIMARY KEY ("store_id", "device_uid"),
    CONSTRAINT "pos_devices_device_name_length" CHECK (char_length("device_name") <= 64),
    CONSTRAINT "pos_devices_ended_run_uids_count" CHECK (cardinality("ended_run_uids") <= 20)
);
ALTER TABLE "pos_devices" ADD CONSTRAINT "pos_devices_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- 점포번호 로그인의 PC 잠금. 계정 행이 없어 이 행을 잠그고 센다
CREATE TABLE "pos_login_attempts" (
    "store_id" INTEGER NOT NULL,
    "device_uid" UUID NOT NULL,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "lock_expires_at" TIMESTAMPTZ(3),

    CONSTRAINT "pos_login_attempts_pkey" PRIMARY KEY ("store_id", "device_uid"),
    CONSTRAINT "pos_login_attempts_failed_count_range" CHECK ("failed_count" BETWEEN 0 AND 5)
);
ALTER TABLE "pos_login_attempts" ADD CONSTRAINT "pos_login_attempts_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
