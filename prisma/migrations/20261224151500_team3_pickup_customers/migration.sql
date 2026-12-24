-- 픽업오더 고객 회원 — 회원 · 로그인한 기기 · 인증번호 · 아이디 찾기 실패 · 로그인 기록 · 약관 동의 · 탈퇴 의견.
-- 근거: 픽업 명세 PL-MEMBER(MBR), DC-PKTECH 5절, Plane ERPPICKUP-24 · 25 · 26 · 31 · 32 · 33 · 34.
-- 계획: docs/plans/2026-12-24-pickup-customer-auth.md
--
-- 탈퇴하면 이메일 · 비밀번호 · 이름 · 휴대폰 · CI · 동의 값을 null 로 바꾸고 회원코드 · 가입 · 탈퇴 일시 · 사유만 유지한다(MBR-37).
-- 휴대폰번호와 이메일을 세는 표에는 원문 대신 HMAC 값만 넣는다.
-- pickup_orders · pickup_store_favorites · pickup_carts 의 customer_id 외래키는 걸지 않는다 — 가짜 고객 번호로 만든 개발 데이터를 정리한 뒤에 건다.
-- 3팀 논리 카탈로그에 없어 물리 생성기를 거치지 않고 손으로 썼다(pickup_orders 와 같다).

CREATE TYPE "customer_status" AS ENUM ('ACTIVE', 'WITHDRAWN');
COMMENT ON TYPE "customer_status" IS '이용중 · 탈퇴';
CREATE TYPE "customer_withdrawal_reason" AS ENUM ('STORE_SHORTAGE', 'APP_INCONVENIENT', 'OTHER_SERVICE', 'REJOIN', 'DIRECT_INPUT');
COMMENT ON TYPE "customer_withdrawal_reason" IS '이용할 수 있는 점포 부족 · 앱 사용이 불편하거나 어려움 · 유사한 타 서비스 이용 · 개인정보 변경으로 인한 재가입 · 직접입력';

CREATE SEQUENCE "customers_customer_code_seq" AS INTEGER MAXVALUE 99999999;

CREATE TABLE "customers" (
    "customer_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "customer_code" TEXT NOT NULL DEFAULT ('C' || lpad(nextval('customers_customer_code_seq')::text, 8, '0')),
    "email" TEXT,
    "password_hash" TEXT,
    "name" TEXT,
    "phone" TEXT,
    "ci" TEXT,
    "status" "customer_status" NOT NULL DEFAULT 'ACTIVE',
    "failed_login_count" INTEGER NOT NULL DEFAULT 0,
    "login_lock_expires_at" TIMESTAMPTZ(3),
    "joined_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
    "last_login_at" TIMESTAMPTZ(3),
    "withdrawn_at" TIMESTAMPTZ(3),
    "withdrawal_reasons" "customer_withdrawal_reason"[] NOT NULL DEFAULT '{}',
    "marketing_push_agreed" BOOLEAN,
    "marketing_push_changed_at" TIMESTAMPTZ(3),
    "marketing_sms_agreed" BOOLEAN,
    "marketing_sms_changed_at" TIMESTAMPTZ(3),
    "location_agreed" BOOLEAN,
    "location_changed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "customers_pkey" PRIMARY KEY ("customer_id"),
    CONSTRAINT "customers_customer_code_check" CHECK ("customer_code" ~ '^C[0-9]{8}$'),
    CONSTRAINT "customers_phone_check" CHECK ("phone" ~ '^01[0-9]{8,9}$'),
    CONSTRAINT "customers_email_check" CHECK ("email" = lower("email")),
    CONSTRAINT "customers_status_check" CHECK (
        CASE "status"
            WHEN 'ACTIVE' THEN "withdrawn_at" IS NULL AND num_nulls("email", "password_hash", "name", "phone") = 0
            ELSE "withdrawn_at" IS NOT NULL AND num_nonnulls("email", "password_hash", "name", "phone", "ci", "marketing_push_agreed", "marketing_sms_agreed", "location_agreed") = 0
        END
    )
);
ALTER SEQUENCE "customers_customer_code_seq" OWNED BY "customers"."customer_code";
CREATE UNIQUE INDEX "customers_customer_code_key" ON "customers"("customer_code");
CREATE UNIQUE INDEX "customers_email_key" ON "customers"("email");
CREATE UNIQUE INDEX "customers_ci_key" ON "customers"("ci");
-- 아이디 찾기
CREATE INDEX "customers_phone_idx" ON "customers"("phone");

CREATE TABLE "customer_sessions" (
    "customer_session_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "customer_id" INTEGER NOT NULL,
    "device_identifier" TEXT,
    "refresh_token_hash" TEXT NOT NULL,
    "is_remembered" BOOLEAN NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
    "last_used_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "customer_sessions_pkey" PRIMARY KEY ("customer_session_id"),
    CONSTRAINT "customer_sessions_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX "customer_sessions_refresh_token_hash_key" ON "customer_sessions"("refresh_token_hash");
CREATE INDEX "customer_sessions_customer_id_idx" ON "customer_sessions"("customer_id");

CREATE TABLE "customer_password_reset_codes" (
    "customer_password_reset_code_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "email_key" TEXT NOT NULL,
    "customer_id" INTEGER,
    "code_hash" TEXT NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "used_at" TIMESTAMPTZ(3),

    CONSTRAINT "customer_password_reset_codes_pkey" PRIMARY KEY ("customer_password_reset_code_id"),
    CONSTRAINT "customer_password_reset_codes_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE INDEX "customer_password_reset_codes_email_key_issued_at_idx" ON "customer_password_reset_codes"("email_key", "issued_at" DESC);
CREATE INDEX "customer_password_reset_codes_customer_id_idx" ON "customer_password_reset_codes"("customer_id");
CREATE INDEX "customer_password_reset_codes_issued_at_idx" ON "customer_password_reset_codes"("issued_at");

CREATE TABLE "customer_email_find_attempts" (
    "phone_key" TEXT NOT NULL,
    "failed_count" INTEGER NOT NULL,
    "lock_expires_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customer_email_find_attempts_pkey" PRIMARY KEY ("phone_key")
);

CREATE TABLE "customer_login_histories" (
    "customer_login_history_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "customer_id" INTEGER NOT NULL,
    "is_succeeded" BOOLEAN NOT NULL,
    "attempted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "customer_login_histories_pkey" PRIMARY KEY ("customer_login_history_id"),
    CONSTRAINT "customer_login_histories_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE INDEX "customer_login_histories_customer_id_idx" ON "customer_login_histories"("customer_id");
CREATE INDEX "customer_login_histories_attempted_at_idx" ON "customer_login_histories"("attempted_at");

CREATE TABLE "customer_terms_agreements" (
    "customer_terms_agreement_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "customer_id" INTEGER NOT NULL,
    "terms_version_id" INTEGER NOT NULL,
    "agreed_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customer_terms_agreements_pkey" PRIMARY KEY ("customer_terms_agreement_id"),
    CONSTRAINT "customer_terms_agreements_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "customer_terms_agreements_terms_version_id_fkey" FOREIGN KEY ("terms_version_id") REFERENCES "terms_versions"("terms_version_id") ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE INDEX "customer_terms_agreements_customer_id_idx" ON "customer_terms_agreements"("customer_id");
CREATE INDEX "customer_terms_agreements_terms_version_id_idx" ON "customer_terms_agreements"("terms_version_id");

-- 탈퇴 때 직접 입력한 의견. 회원과 연결하지 않는다(MBR-37) — 회원 번호가 없고 날짜까지만 저장한다.
CREATE TABLE "customer_withdrawal_comments" (
    "customer_withdrawal_comment_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "comment" VARCHAR(200) NOT NULL,
    "written_on" DATE NOT NULL,

    CONSTRAINT "customer_withdrawal_comments_pkey" PRIMARY KEY ("customer_withdrawal_comment_id")
);

-- 비밀번호 찾기 인증번호 메일
INSERT INTO "notification_templates"
  ("template_code", "channel", "template_name", "preference_category", "title", "body", "variables", "kakao_template_code", "is_active")
VALUES
  ('EMAIL_PICKUP_RESET_CODE', 'EMAIL', '픽업오더 비밀번호 찾기 인증번호', NULL, '[WHALE 픽업] 비밀번호 찾기 인증번호', '비밀번호 찾기 인증번호는 #{인증번호} 입니다.

10분 안에 앱에서 비밀번호 변경까지 마쳐야 합니다. 요청하지 않았다면 이 메일을 무시해도 됩니다.', '[{"name": "인증번호", "label": "인증번호 6자리", "isRequired": true, "sampleValue": "123456"}]'::jsonb, NULL, true);
-- 관리자 웹의 「기본 문구로 되돌리기」가 쓰는 값
UPDATE "notification_templates"
   SET "default_title" = "title", "default_body" = "body", "default_variables" = "variables"
 WHERE "template_code" = 'EMAIL_PICKUP_RESET_CODE' AND "channel" = 'EMAIL';

-- 약관 종류(공통코드)와 본문 v0.1. 본문은 법무 검토 전 예시라 첫 줄에 표시한다(MBR-51). 원본은 이제 이 표다.
INSERT INTO "code_items" ("group_code", "item_code", "bp_code", "label", "manage_owner_code", "status", "sort_order")
VALUES
  ('TERMS_TYPE', 'PICKUP_SERVICE', 'BP000000', '서비스 이용약관(픽업오더 고객 앱)', 'PLATFORM_FIXED', 'ACTIVE', 7),
  ('TERMS_TYPE', 'PICKUP_PRIVACY', 'BP000000', '개인정보 수집·이용 동의(픽업오더 고객 앱)', 'PLATFORM_FIXED', 'ACTIVE', 8),
  ('TERMS_TYPE', 'PICKUP_THIRD_PARTY', 'BP000000', '개인정보 제3자 제공 동의(픽업오더 고객 앱)', 'PLATFORM_FIXED', 'ACTIVE', 9),
  ('TERMS_TYPE', 'PICKUP_POLICY', 'BP000000', '개인정보 처리방침(픽업오더 고객 앱)', 'PLATFORM_FIXED', 'ACTIVE', 10),
  ('TERMS_TYPE', 'PICKUP_LOCATION', 'BP000000', '위치기반서비스 이용약관(픽업오더 고객 앱)', 'PLATFORM_FIXED', 'ACTIVE', 11),
  ('TERMS_TYPE', 'PICKUP_FINANCE', 'BP000000', '전자금융거래 이용약관(픽업오더 고객 앱)', 'PLATFORM_FIXED', 'ACTIVE', 12),
  ('TERMS_TYPE', 'PICKUP_MARKETING', 'BP000000', '마케팅 정보 수신 동의(픽업오더 고객 앱)', 'PLATFORM_FIXED', 'ACTIVE', 13);

INSERT INTO "terms_versions" ("terms_type_code", "version", "title", "content", "effective_date", "is_active")
VALUES
  ('PICKUP_SERVICE', 'v0.1', '서비스 이용약관', $terms$[예시] 법무 검토 전 문안이며 시행일은 정해지지 않았습니다.

## 제1조 (목적)

이 약관은 주식회사 인터플러그(이하 "회사")가 운영하는 WHALE 픽업오더 서비스(이하 "서비스")의 이용 조건과 절차, 회사와 이용자의 권리·의무 및 책임사항을 규정함을 목적으로 합니다.

## 제2조 (용어의 정의)

① "서비스"란 이용자가 참여 매장의 메뉴를 앱에서 미리 주문·결제하고 매장에서 픽업하는 서비스를 말합니다.

② "이용자"란 이 약관에 동의하고 서비스를 이용하는 회원을 말합니다.

③ "매장"이란 서비스에 등록된 픽업 주문 참여 매장을 말합니다.

## 제3조 (약관의 효력 및 변경)

① 이 약관은 서비스 화면에 게시하거나 이용자에게 공지함으로써 효력이 발생합니다.

② 회사는 필요한 경우 약관을 변경할 수 있으며, 시행 7일 전에 공지합니다. 이용자에게 불리하거나 중대한 변경은 시행 30일 전에 공지하고 회원에게 개별로 알립니다.

③ 이용자는 변경된 약관에 동의하지 않을 경우 서비스 이용을 중단하고 탈퇴할 수 있습니다.

## 제4조 (회원가입)

① 이메일, 비밀번호, 이름, 휴대폰번호를 입력하고 본인인증과 약관 동의를 마치면 가입이 완료됩니다.

② 만 14세 미만은 서비스를 이용할 수 없습니다.

③ 타인의 정보를 도용하거나 허위 정보로 가입하면 서비스 이용이 제한됩니다.

## 제5조 (서비스 이용)

① 이용자는 앱에서 참여 매장의 메뉴를 선택·주문·결제하고 매장에서 픽업할 수 있습니다.

② 준비 시간은 매장 상황에 따라 다를 수 있으며, 앱에서 준비 상태를 확인할 수 있습니다.

③ 시스템 점검·장애 등으로 서비스가 일시 중단될 수 있습니다.

## 제6조 (주문 취소 및 환불)

① 이용자는 매장이 주문을 접수하기 전까지 앱에서 주문을 취소할 수 있습니다. 매장이 접수한 뒤에는 앱에서 취소할 수 없습니다.

② 매장이 주문을 거부하거나 취소한 경우, 또는 정해진 시간 안에 접수하지 않은 경우 주문은 취소되고 결제 금액은 전액 환불됩니다.

③ 환불은 결제한 수단의 결제 취소로 처리하며, 반영 시기는 결제수단에 따라 다릅니다.

④ 상품에 문제가 있는 경우 이용자는 주문한 매장에 알리고, 매장이 다시 제조하거나 주문을 취소해 처리합니다.

## 제7조 (이용자의 의무)

① 타인의 계정을 이용하거나 서비스를 방해하는 행위는 금지됩니다.

② 허위 주문·결제 사기 등 부정 이용이 확인되면 서비스 이용이 제한됩니다.

③ 계정과 비밀번호의 관리 책임은 이용자에게 있습니다.

## 제8조 (서비스 제한 및 중단)

① 회사는 이용자가 약관을 위반한 경우 서비스 이용을 제한할 수 있습니다.

② 천재지변 등 불가항력으로 인한 서비스 중단에 대해 회사는 책임을 지지 않습니다.

## 제9조 (면책 조항)

① 메뉴의 품질·위생·준비 지연 등 매장의 귀책으로 발생한 손해에 대해 회사는 책임을 지지 않습니다.

② 이용자의 귀책사유로 발생한 피해에 대해 회사는 책임을 지지 않습니다.

## 제10조 (준거법 및 관할)

분쟁이 발생하면 대한민국 법률을 적용하며, 소송은 회사 본사 소재지 관할 법원을 전속 관할로 합니다.$terms$, DATE '2026-12-24', true),
  ('PICKUP_PRIVACY', 'v0.1', '개인정보 수집·이용', $terms$[예시] 법무 검토 전 문안이며 시행일은 정해지지 않았습니다.

## 1. 수집 항목 및 이용 목적

- 이메일, 비밀번호: 회원 식별 및 로그인
- 이름, 휴대폰번호: 회원 확인, 주문 알림 발송
- 생년월일, 연계정보(CI): 본인인증을 통한 동일인 확인과 만 14세 이상 확인
- 결제 정보(카드번호 일부, 결제 승인번호): 결제 처리 및 취소·환불
- 주문 내역(매장명, 메뉴, 금액, 주문 일시): 서비스 제공, 이용 기록 조회
- 기기 정보(OS, 앱 버전, 푸시 토큰): 서비스 오류 대응, 푸시 알림 발송
- 접속 IP, 접속 일시, 서비스 이용 기록: 부정 이용 방지, 이용 통계 분석

## 2. 보유 및 이용 기간

- 회원 정보: 회원 탈퇴 시 즉시 삭제
- 결제·주문 내역: 거래 완료일로부터 5년(전자상거래법)
- 로그인 기록: 3개월(통신비밀보호법)
관계 법령에 따라 보존이 필요한 경우 해당 법령에서 정한 기간 동안 보관합니다.

## 3. 동의 거부 권리 및 불이익

이용자는 개인정보 수집·이용에 동의하지 않을 권리가 있습니다. 동의하지 않으면 회원가입과 서비스 이용이 불가합니다.$terms$, DATE '2026-12-24', true),
  ('PICKUP_THIRD_PARTY', 'v0.1', '개인정보 제3자 제공', $terms$[예시] 법무 검토 전 문안이며 시행일은 정해지지 않았습니다.

## 1. 결제 처리

- 제공받는 자: 결제 대행사(PG사) [업체 미정]
- 제공 목적: 주문 결제, 취소·환불 처리
- 제공 항목: 이름, 결제 정보, 주문 금액
- 보유 기간: 거래 완료일로부터 5년

## 2. 주문 전달

- 제공받는 자: 이용자가 주문한 매장
- 제공 목적: 주문 접수 및 픽업 처리
- 제공 항목: 일부를 가린 이름, 휴대폰번호 끝 4자리, 주문 메뉴·수량, 요청사항
- 보유 기간: 픽업 완료 후 1년

## 3. 본인인증

- 제공받는 자: 본인인증 기관 [업체 미정]
- 제공 목적: 회원가입 시 본인 확인
- 제공 항목: 이름, 휴대폰번호, 생년월일
- 보유 기간: 인증 완료 후 즉시 파기

## 4. 동의 거부 권리 및 불이익

이용자는 개인정보 제3자 제공에 동의하지 않을 권리가 있습니다. 동의하지 않으면 회원가입과 주문 서비스 이용이 불가합니다.$terms$, DATE '2026-12-24', true),
  ('PICKUP_POLICY', 'v0.1', '개인정보 처리방침', $terms$[예시] 법무 검토 전 문안이며 시행일은 정해지지 않았습니다.

주식회사 인터플러그(이하 "회사")는 개인정보 보호법에 따라 이용자의 개인정보를 보호하고 관련 고충을 신속하게 처리하기 위해 다음과 같이 개인정보 처리방침을 수립·공개합니다.

## 제1조 (수집하는 개인정보 항목)

① 필수 항목: 이름, 이메일, 비밀번호, 휴대폰번호

② 선택 항목: 마케팅 수신 동의 여부

③ 자동 수집 항목: 기기 정보(OS, 앱 버전, 푸시 토큰), 접속 IP, 접속 일시, 서비스 이용 기록, 결제 기록

④ 본인인증 시: 이름, 생년월일, 휴대폰번호, 연계정보(CI)

## 제2조 (개인정보 수집 목적)

- 회원 가입 및 관리: 본인 확인, 가입 의사 확인
- 서비스 제공: 주문 처리, 결제, 픽업 알림, 주문 내역 조회
- 마케팅(동의한 경우): 이벤트 정보 제공
- 서비스 개선 및 보호: 이용 통계 분석, 부정 이용 방지

## 제3조 (개인정보 보유 및 이용 기간)

회원 탈퇴 시 즉시 파기합니다. 다음 기록은 해당 기간 동안 보존합니다.
- 전자상거래 관련 기록: 5년(전자상거래법)
- 로그인 기록: 3개월(통신비밀보호법)

## 제4조 (개인정보 제3자 제공)

회사는 이용자가 동의한 경우와 법령에 근거가 있는 경우에만 개인정보를 외부에 제공합니다. 이용자의 동의를 받아 제공하는 내용은 다음과 같습니다.
- 결제 대행사(PG사) [업체 미정]: 결제와 취소·환불 처리를 위해 이름, 결제 정보, 주문 금액을 제공하며 거래 완료일로부터 5년 보관
- 이용자가 주문한 매장: 주문 접수와 픽업 처리를 위해 일부를 가린 이름, 휴대폰번호 끝 4자리, 주문 메뉴·수량, 요청사항을 제공하며 픽업 완료 후 1년 보관
- 본인인증 기관 [업체 미정]: 본인 확인을 위해 이름, 휴대폰번호, 생년월일을 제공하며 인증 완료 후 즉시 파기

## 제5조 (개인정보 처리 위탁)

- 수탁 업체: 문자 발송 업체 [업체 미정]
- 위탁 업무: 문자 발송
- 보유 기간: 위탁 계약 종료 시

## 제6조 (이용자의 권리와 행사 방법)

이용자는 언제든지 개인정보의 열람·정정·삭제·처리 정지를 요구할 수 있습니다. 제8조의 이메일로 요청할 수 있으며, 회원탈퇴는 앱의 [마이페이지 > 내정보 수정 / 탈퇴]에서 할 수 있습니다.

## 제7조 (개인정보 파기)

보유 기간이 지나거나 처리 목적을 달성한 개인정보는 지체 없이 파기합니다. 전자적 파일은 복구할 수 없는 방법으로 삭제하고, 종이 문서는 분쇄하거나 소각합니다.

## 제8조 (개인정보 보호책임자)

- 성명: [담당자 미정]
- 이메일: privacy@interplug.co.kr$terms$, DATE '2026-12-24', true),
  ('PICKUP_LOCATION', 'v0.1', '위치기반서비스 이용약관', $terms$[예시] 법무 검토 전 문안이며 시행일은 정해지지 않았습니다.

## 제1조 (목적)

이 약관은 주식회사 인터플러그(이하 "회사")가 제공하는 위치기반서비스의 이용과 관련하여 회사와 이용자의 권리·의무 및 책임사항을 규정함을 목적으로 합니다.

## 제2조 (위치정보의 이용)

① 회사는 현재 위치 주변의 매장 찾기, 매장까지의 거리 표시, 가까운 순 정렬에 위치정보를 이용합니다.

② 위치정보는 휴대전화의 GPS 또는 Wi-Fi 신호로 확인합니다.

③ 거리는 휴대전화 안에서 계산하며, 위치 좌표를 서버로 전송하거나 저장하지 않습니다.

④ 위치정보를 이용한 사실의 확인자료는 6개월 동안 보관합니다.

## 제3조 (위치정보 제3자 제공)

회사는 이용자의 동의 없이 위치정보를 제3자에게 제공하지 않습니다.

## 제4조 (이용자의 권리)

① 이용자는 언제든지 [마이페이지 > 환경설정]에서 동의를 철회할 수 있습니다. 철회하면 확인자료는 파기됩니다.

② 동의하지 않아도 주소를 직접 입력해 매장을 찾을 수 있습니다.

## 제5조 (위치정보 관리책임자)

- 담당 부서: [담당 부서 미정]
- 이메일: privacy@interplug.co.kr$terms$, DATE '2026-12-24', true),
  ('PICKUP_FINANCE', 'v0.1', '전자금융거래 이용약관', $terms$[예시] 법무 검토 전 문안이며 시행일은 정해지지 않았습니다.

## 제1조 (목적)

이 약관은 주식회사 인터플러그(이하 "회사")가 제공하는 전자금융거래 서비스의 이용과 관련하여 회사와 이용자의 권리·의무 및 책임사항을 규정함을 목적으로 합니다.

## 제2조 (정의)

① "전자금융거래"란 이용자가 비대면 전자적 방법으로 결제·환불하는 것을 말합니다.

② "결제수단"이란 신용카드, 체크카드, 간편결제 등 서비스가 지원하는 결제 방법을 말합니다.

③ "접근 매체"란 전자금융거래에서 거래 지시를 하기 위해 사용하는 수단·정보를 말합니다.

## 제3조 (이용 가능한 결제수단)

- 신용카드, 체크카드
- 간편결제: 카카오페이, 네이버페이, 토스페이

## 제4조 (결제 처리)

① 결제는 주문할 때 처리됩니다.

② 결제 승인은 카드사와 결제 대행사(PG사)의 처리 결과에 따릅니다.

③ 결제에 실패하면 주문은 접수되지 않습니다.

## 제5조 (결제 취소 및 환불)

① 이용자는 매장이 주문을 접수하기 전까지 앱에서 취소할 수 있습니다.

② 환불은 전액 결제 취소로 처리하며, 부분 환불은 제공하지 않습니다.

③ 환불이 반영되는 시기는 카드사와 간편결제사의 정책에 따릅니다.

## 제6조 (이용자의 책임)

① 이용자는 접근 매체를 타인에게 양도·대여하거나 노출해서는 안 됩니다.

② 접근 매체를 분실하거나 도용당한 경우 즉시 해당 카드사 또는 회사에 알려야 합니다.

## 제7조 (회사의 책임)

① 접근 매체의 위조·변조로 발생한 손해의 책임은 전자금융거래법에 따릅니다.

② 회사는 전자금융거래 기록을 5년 동안 보존합니다.

## 제8조 (분쟁 처리)

전자금융거래 관련 분쟁은 관계 법령에 따라 처리하며, 이용자는 금융감독원 금융분쟁조정위원회에 조정을 신청할 수 있습니다.$terms$, DATE '2026-12-24', true),
  ('PICKUP_MARKETING', 'v0.1', '마케팅 정보 수신 동의', $terms$[예시] 법무 검토 전 문안이며 시행일은 정해지지 않았습니다.

주식회사 인터플러그는 동의한 이용자에게 아래와 같이 마케팅 정보를 발송합니다. 푸시와 문자는 따로 동의할 수 있습니다.

## 발송 채널 및 내용

- 앱 푸시 알림: 이벤트, 신규 매장 오픈, 메뉴 소식
- 문자(SMS): 할인 프로모션, 이벤트 안내

## 이용 항목

휴대폰번호, 푸시 토큰

## 보유 및 이용 기간

동의를 철회하거나 회원을 탈퇴할 때까지

## 동의 철회 방법

- 앱: [마이페이지 > 환경설정]에서 동의 해제
- 문자: 수신한 문자의 수신거부 번호로 연락

## 안내

동의하지 않아도 서비스를 이용할 수 있습니다. 밤 9시부터 아침 8시까지는 광고성 정보를 발송하지 않습니다. 주문 상태 알림은 광고가 아니므로 이 동의와 관계없이 발송됩니다.$terms$, DATE '2026-12-24', true);

-- 회원 표가 없던 때의 주문 · 찜 · 장바구니에는 가짜 회원 번호가 있다(개발 DB). 새 회원이 그 번호를 받아 남의 주문 · 찜 · 장바구니와 이어지지 않게 다음 번호부터 시작한다.
SELECT setval(
  pg_get_serial_sequence('customers', 'customer_id'),
  GREATEST(
    (SELECT COALESCE(MAX(customer_id), 0) FROM pickup_orders),
    (SELECT COALESCE(MAX(customer_id), 0) FROM pickup_store_favorites),
    (SELECT COALESCE(MAX(customer_id), 0) FROM pickup_carts)
  ) + 1,
  false
);
