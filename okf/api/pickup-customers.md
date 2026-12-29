---
type: Service
title: Pickup customers
description: 픽업오더 고객 앱의 로그인 · 가입 · 아이디 / 비밀번호 찾기 · 내 정보 · 수신 동의 · 탈퇴 · 약관 API(/pickup/auth · /pickup/me · /pickup/terms), customer 토큰과 그 범위, 고객 표와 보존 기간.
tags: [pickup, customers, auth, session, terms, privacy]
status: draft
generated: { by: claude-code/opus-5.6, at: 2026-12-29T04:48:00Z }
sources:
  - id: customer-auth-controller
    resource: ../../src/pickup/customers/customer-auth.controller.ts
    title: CustomerAuthController — /pickup/auth
    last_modified: 2026-12-24T01:01:50Z
  - id: customer-profile-controller
    resource: ../../src/pickup/customers/customer-profile.controller.ts
    title: CustomerProfileController — /pickup/me
    last_modified: 2026-12-24T01:01:50Z
  - id: customer-auth-service
    resource: ../../src/pickup/customers/customer-auth.service.ts
    title: 로그인 · 가입 · 아이디 찾기
    last_modified: 2026-12-24T01:01:50Z
  - id: customer-password-reset
    resource: ../../src/pickup/customers/customer-password-reset.service.ts
    title: 비밀번호 찾기 인증번호
    last_modified: 2026-12-24T01:01:50Z
  - id: customer-profile-service
    resource: ../../src/pickup/customers/customer-profile.service.ts
    title: 비밀번호 변경 · 동의 · 탈퇴
    last_modified: 2026-12-24T01:01:50Z
  - id: customer-session
    resource: ../../src/pickup/customers/customer-session.service.ts
    title: 고객 접속
    last_modified: 2026-12-24T01:01:50Z
  - id: customer-rules
    resource: ../../src/pickup/customers/customer-rules.ts
    title: 거절 값(code) · 비밀번호 규칙
    last_modified: 2026-12-24T01:01:50Z
  - id: customer-terms
    resource: ../../src/pickup/customers/customer-terms.service.ts
    title: 고객 앱 약관
    last_modified: 2026-12-24T01:01:50Z
  - id: customer-purge
    resource: ../../src/pickup/customers/customer-purge.scheduler.ts
    title: 보존 기간이 지난 기록 삭제
    last_modified: 2026-12-24T01:01:50Z
  - id: customer-migration
    resource: ../../prisma/migrations/20261224151500_team3_pickup_customers/migration.sql
    title: 고객 표 7개 · 약관 · 메일 템플릿
    last_modified: 2026-12-24T01:01:50Z
---

# 경로

| 경로 | 로그인 | 하는 일 |
|---|---|---|
| `POST /pickup/auth/login` · `refresh` | 없음 | 로그인, 액세스 토큰 갱신(갱신 토큰은 그대로 쓴다) |
| `GET /pickup/auth/me` · `POST /pickup/auth/logout` | 고객 | 내 회원 정보, 이 기기 로그아웃 |
| `POST /pickup/auth/email-availability` · `signup` | 없음 | 이메일 중복확인, 가입(가입하면 로그인된다) |
| `POST /pickup/auth/email-find` | 없음 | 이름 · 휴대폰번호로 가린 이메일 |
| `POST /pickup/auth/password-reset-codes` · `/verify` · `POST /pickup/auth/password-reset` | 없음 | 인증번호 발송 · 확인 · 비밀번호 바꾸기 |
| `POST /pickup/me/password-verification` · `PUT /pickup/me/password` | 고객 | 현재 비밀번호 확인, 비밀번호 변경 |
| `GET` · `PATCH /pickup/me/consents` | 고객 | 마케팅 푸시 · 문자, 위치 동의. 조회는 위치 동의를 바꾼 일시(동의도 철회도 한 적이 없으면 null)와 동의한 약관 버전도 준다 |
| `POST /pickup/me/withdrawal` | 고객 | 탈퇴 |
| `GET /pickup/terms/{type}` | 없음 | 지금 시행 중인 약관(Markdown) |

업무상 거절은 `{ statusCode, code, message }` 이고 앱은 `code` 로만 판단한다[^customer-rules]. 요청 제한의 429 와 만료된 토큰의 401 에는
`code` 가 없다. 운영에서는 다른 `/pickup` 경로처럼 `PICKUP_API_ENABLED=true` 일 때만 열린다.

# 고객 토큰의 범위

- 토큰의 `type` 은 `customer` 다. **`@UserTypes('customer')` 를 붙인 경로만 통과한다.** `@UserTypes` 가 없는 경로는 관리자 · 직원에게는
  「인증만 되면 통과」지만, 고객은 누구나 가입할 수 있으므로 403 이다. 새 관리자 경로에 표시를 빠뜨려도 고객에게 열리지 않는다.
- 가드가 요청마다 `customer_sessions` 를 확인하므로 로그아웃 · 비밀번호 변경 · 탈퇴가 바로 반영된다[^customer-session].
- 접속은 마지막 사용 뒤 30일, 자동로그인을 끄면 7일 유지된다(MBR-20).

# 알아 둘 것

- 이메일은 소문자로 저장한다. 비밀번호는 영문 · 숫자 · 특수문자를 모두 포함한 8~20자로, 직원 · 관리자 계정의 규칙과 다르다.
- 로그인과 아이디 찾기는 연속 5회 실패하면 5분 잠긴다. 잠긴 동안의 시도는 세지 않는다.
- 인증번호는 숫자 6자리 · 10분 · 5회 · 1분 간격 · 24시간 10회다. **가입하지 않은 이메일도 같은 줄을 만들고 메일만 보내지 않는다** — 모든 답이
  같아 가입 여부를 알 수 없다(MBR-27)[^customer-password-reset]. 중복확인과 가입은 가입 여부를 알려 줄 수밖에 없어 요청 제한만 있다.
- `MAIL_*` 가 없으면 발송이 503 이다. `APP_ENV=local` 이면 메일 대신 서버 로그에 인증번호를 기록한다.
- 인증번호 메일의 발송 이력(`mail_send_logs`)에는 받는 주소를 가려 저장한다. 탈퇴해도 이력은 유지되기 때문이다.
- 이메일 · 휴대폰번호로 세는 표에는 원문 대신 `JWT_SECRET` 으로 만든 HMAC 을 저장한다.
- 동의할 때 화면에 보인 약관 버전을 함께 받아 지금 버전과 다르면 409 `TERMS_CHANGED` 다(MBR-47)[^customer-terms].

# 탈퇴와 보존

- 접수대기 · 준비중 · 픽업대기 주문, 끝나지 않은 환불, 승인 중인 결제가 있으면 409 `ORDER_IN_PROGRESS` 다. 결제창만
  연 주문은 버리고 탈퇴한다 — 탈퇴한 뒤에 결제가 승인되지 않게.
- 주문에 복사된 이름 · 휴대폰번호는 거래 기록이라 5년 보존한다(MBR-38).
- 탈퇴하면 개인정보 · 동의 · 접속 · 찜 · 장바구니 · 위치 동의 기록을 바로 삭제하고 회원 행만 유지한다. 직접 입력한 의견은 회원과 연결하지 않고 날짜와
  함께 `customer_withdrawal_comments` 에 저장한다[^customer-profile-service].
- 매일 03:50 에 로그인 기록 3개월, 끝난 접속, 하루 지난 인증번호 · 찾기 횟수를 삭제한다. 주문과 로그인 기록이 모두 없어진 탈퇴 회원은 행도
  삭제한다[^customer-purge].

# 약관

웨일ERP 의 공개 약관 목록(`GET /public-terms-versions`)에서는 `PICKUP_` 약관을 제외한다.
공통코드 `TERMS_TYPE` 에 `PICKUP_` 으로 시작하는 7종을 추가했고 본문은 `terms_versions` 의 v0.1 이다. **법무 검토 전 예시 문안이므로 공개
전에 바꿔야 한다.**

# 아직 없는 것

- 약관의 새 버전을 관리자 웹에서 등록하는 기능. 동의 이력을 어디에서 읽는지(`agreementSourceOf`)에 `PICKUP_` 종류가 없어 등록이 거절된다.
- 결제 승인(`PaymentsService` 의 승인 요청 직전)이 잠금을 얻은 뒤 회원이 이용중인지 다시 보지 않는다. 결제 경로를 연결할 때 함께 넣어야
  탈퇴와 동시에 온 결제를 막는다. 주문 생성은 넣었다 — [Pickup order creation](/api/pickup-orders.md).
- 본인인증(CI), 소셜 로그인, 이름 · 휴대폰번호 변경.
- `pickup_orders` 의 `customer_id` 외래키(`pickup_carts` · `pickup_store_favorites` 는 걸었다 — [Pickup carts](/api/pickup-carts.md) · [Pickup store screens](/api/pickup-stores.md)).

[^customer-password-reset]: 비밀번호 찾기 인증번호
[^customer-profile-service]: 비밀번호 변경 · 동의 · 탈퇴
[^customer-session]: 고객 접속
[^customer-rules]: 거절 값(code) · 비밀번호 규칙
[^customer-terms]: 고객 앱 약관
[^customer-purge]: 보존 기간이 지난 기록 삭제
