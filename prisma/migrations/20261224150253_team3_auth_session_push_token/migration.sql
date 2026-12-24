-- 직원 앱 푸시 토큰(WHALEERP-321). 명세 F-WVSHAP, 2026-12-24 재영 확정: 로그인 접속 하나에 잇고, 접속이 끝나면 삭제한다.
-- 기존 행은 두 칸 모두 NULL 이다.

ALTER TABLE "auth_sessions"
    ADD COLUMN "push_token" TEXT,
    ADD COLUMN "push_platform" "staff_app_platform",
    ADD CONSTRAINT "auth_sessions_push_token_platform_pair" CHECK (("push_token" IS NULL) = ("push_platform" IS NULL)),
    -- 끝난 접속에 토큰이 있으면 로그아웃 · 비밀번호 재설정 뒤에도 그 기기로 급여 · 근무 알림이 간다
    ADD CONSTRAINT "auth_sessions_push_token_not_revoked" CHECK ("revoked_at" IS NULL OR "push_token" IS NULL);

COMMENT ON COLUMN "auth_sessions"."push_token" IS '앱 푸시 토큰(Firebase) — 접속이 끝나면 NULL';
COMMENT ON COLUMN "auth_sessions"."push_platform" IS '토큰을 준 앱 — 안드로이드 · 아이폰';

-- 토큰 하나는 접속 하나에만 있다. 둘이면 한 기기에 두 사람의 알림이 간다
CREATE UNIQUE INDEX "auth_sessions_push_token_key" ON "auth_sessions"("push_token") WHERE "push_token" IS NOT NULL;
-- 같은 기기에 다른 사람이 로그인할 때 이전 토큰을 찾는다
CREATE INDEX "auth_sessions_device_identifier_push_idx" ON "auth_sessions"("device_identifier") WHERE "push_token" IS NOT NULL;
