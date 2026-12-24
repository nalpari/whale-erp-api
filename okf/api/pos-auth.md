---
type: API
title: POS authentication (매장 프로그램 로그인)
description: 매장 프로그램의 웨일ERP 계정 로그인 · 재발급 · 로그아웃 (/pickup/pos/auth/*), store 토큰(별도 키 POS_JWT_SECRET), pos_sessions, POS 오류 형식과 +09:00 시각.
tags: [auth, jwt, pos, pickup, session]
status: draft
generated: { by: claude-code/sonnet-5.6, at: 2026-12-24T07:40:00Z }
sources:
  - id: pos-auth-service
    resource: ../../src/pos/auth/pos-auth.service.ts
    title: erp-login · refresh · logout
    last_modified: 2026-12-24T07:40:00Z
  - id: pos-auth-controller
    resource: ../../src/pos/auth/pos-auth.controller.ts
    title: /pickup/pos/auth/* 경로 · 요청 한도 · 오류 문서
    last_modified: 2026-12-24T07:00:00Z
  - id: pos-device-runs
    resource: ../../src/pos/devices/device-runs.ts
    title: 로그아웃 · 로그인의 PC 실행 처리
    last_modified: 2026-12-24T07:40:00Z
  - id: pos-jwt-service
    resource: ../../src/pos/session/pos-jwt.service.ts
    title: POS_JWT_SECRET 검사
    last_modified: 2026-12-24T00:30:00Z
  - id: revoke-erp-pos-sessions
    resource: ../../src/pos/session/revoke-erp-pos-sessions.ts
    title: 비밀번호 변경 · 탈퇴 때 ERP 접속 종료
    last_modified: 2026-12-24T00:30:00Z
  - id: pos-session-service
    resource: ../../src/pos/session/pos-session.service.ts
    title: pos_sessions 발급 · 검증 · 종료
    last_modified: 2026-12-24T07:00:00Z
  - id: pos-error
    resource: ../../src/pos/pos-error.ts
    title: POS 오류 형식(code)과 시각 변환 필터
    last_modified: 2026-12-24T00:30:00Z
  - id: guard
    resource: ../../src/auth/jwt-auth.guard.ts
    title: store 토큰 분기
    last_modified: 2026-12-24T00:30:00Z
  - id: migration
    resource: ../../prisma/migrations/20261223161555_team3_pos_sessions/migration.sql
    title: pos_sessions · pos_devices · pos_login_attempts
    last_modified: 2026-12-24T00:30:00Z
---

설계는 `docs/plans/2026-12-23-pos-api-design.md` 다. 로그인은 웨일ERP 계정 것만 있다. 점포번호 로그인
(`pos_login_attempts` 를 쓴다), 구독 판정은 아직 없다. 로그인 뒤에 쓰는 경로는
[POS order settings](/api/pos-order-settings.md) · [POS acceptance](/api/pos-acceptance.md) 가 있다.

# Routes

| Route | Public | Does |
|---|---|---|
| `POST /pickup/pos/auth/erp-login` | yes | `{ loginId, password, storeCode, deviceUid, deviceName? }`(`deviceName` 은 `null` 가능) → 200 접속 |
| `POST /pickup/pos/auth/refresh` | yes | `{ refreshToken }` → 새 접근 토큰. `refreshToken` 은 `null`(회전 없음) |
| `POST /pickup/pos/auth/logout` | `@UserTypes('store')` | 204, 이 접속만 종료 |

운영에서는 `/pickup` 전체와 같이 `PICKUP_API_ENABLED=true` 일 때만 열린다.

# Login

판정은 관리자 웹과 같은 함수(`AdminAuthService.verifyCredentials` · `confirmUnderLock`,
[Admin authentication](/api/admin-auth.md))라 **잠금 횟수를 함께 센다**. 그 뒤 순서는 강제 변경 → 점포.

| 응답 `code` | 상태 | 때 |
|---|---|---|
| `INVALID_CREDENTIALS` | 401 | 아이디 · 비밀번호 불일치, 탈퇴 · 삭제 |
| `LOGIN_LOCKED` | 429 | 잠금. `lockExpiresAt` 이 온다 |
| `ACCOUNT_UNAVAILABLE` | 403 | 미사용 · 탈퇴 BP |
| `PASSWORD_CHANGE_REQUIRED` | 403 | 임시 · 초기 비밀번호, 강제 변경 대상. 임시 비밀번호는 쓴 것으로 기록하지 않는다 |
| `STORE_NOT_MANAGED` | 403 | 없는 점포코드, 폐점 점포, 관리하지 않는 점포(`canManageStore`) |
| `LOGIN_BUSY` | 409 | 다른 처리와 겹쳐 두 번 교착 · 시간 초과. 다시 시도한다 |

비밀번호가 맞은 뒤 잠금 안에서 다시 확인해 거부한 시도(잠금 · 미사용 · 탈퇴 · 비밀번호 변경)는 관리자 웹과 같이 로그인 이력에
기록한다. 403 `STORE_NOT_MANAGED` · `PASSWORD_CHANGE_REQUIRED` 는 기록하지 않는다. PC 이름은 `deviceName` 을 보냈을 때만 고친다.

**잠금 순서는 관리자 행 → 점포 행(`FOR SHARE`)이다.** 점포를 잠근 뒤 폐점 · 삭제를 다시 확인해 그 사이 닫혔으면 403
`STORE_NOT_MANAGED` 다. 본인 회원 탈퇴(관리자 → 점포)와 순서가 같다. BP 마스터 탈퇴(마스터 → 점포 → 하위 관리자)와 하위
관리자의 로그인, 점포 저장(점포 → 관리자 `updated_by` 외래키)과 같은 계정의 로그인은 순서가 반대라 교착할 수 있어, 로그인
트랜잭션을 `retryOnDeadlock` 으로 **한 번 다시 한다** — 잠금 뒤 판정부터 다시 하고, 되돌려진 트랜잭션의 성공 이력은
기록되지 않는다. 두 번 다 교착이거나 트랜잭션이 시간을 넘기면 409 `LOGIN_BUSY` 다. `test/admin-withdrawal-db.e2e-spec.ts` 가
실제 PostgreSQL 에서 확인한다.

성공하면 실패 횟수를 비우고 `pos_devices` · `pos_sessions` 를 쓰고 `admin_login_logs` 에 성공을 기록한다.
**관리자 웹 세션은 만들지 않고 `last_login_at` 도 바꾸지 않는다.** 플랫폼 계정은 `canManageStore` 가 BP 지정 없이는
false 라 `STORE_NOT_MANAGED` 다.

PC 이름은 64자(코드 포인트, DB CHECK 와 같다)까지다.

# Tokens

- 접근 토큰 15분. `type: 'store'`, `sub` = storeId, `sid` = pos_session_id. **`POS_JWT_SECRET` 으로 서명한다.**
  가드는 두 키로 확인한 뒤 토큰 종류와 키가 어긋나면 401 이다. store 토큰은 `@UserTypes` 에 `store` 가 있는 경로만 열고,
  `@UserTypes` 가 없는 경로도 403 이다.
- 재발급 토큰 `<sessionId>.<무작위>`, DB 에는 무작위 부분의 sha256. 웨일ERP 계정은 마지막 사용 + 1시간
  (점포번호 계정은 30일로 정해져 있다). 가드는 요청마다 접속을 확인해 로그아웃하면 접근 토큰이 바로 401 이다.
- 재발급은 점포와 계정 · 관리 점포를 다시 확인하고 어긋나면 접속을 끝내며 `revoke_reason` 에 사유를 기록한다 —
  삭제 · 폐점 `STORE_CLOSED`, 계정 미사용 · 삭제 · 탈퇴 `ACCOUNT_UNAVAILABLE`, 강제 변경 대상 `PASSWORD_CHANGED`,
  관리 점포 제외 `STORE_NOT_MANAGED`. 실패 응답은 401 `SESSION_EXPIRED` 하나다.
- `POS_JWT_SECRET` 이 `JWT_SECRET` 과 같으면 기동이 멈춘다.

# 관리자 계정이 바뀔 때

**비밀번호가 바뀌면 관리자 웹 접속은 유지하고 POS 의 ERP 접속만 끊는다**(2026-12-23 사용자, S-PTWREE 는 그대로). 까닭은
매장 PC 에서 종료되지 않은 접속을 막는 것이다 — 켜 둔 PC 는 재발급이 이어져, 끊지 않으면 옛 비밀번호로 받은 접속이 계속 산다.

| 관리자 웹의 일 | 관리자 웹 접속 | 매장 프로그램 ERP 접속 |
|---|---|---|
| 본인 비밀번호 변경(마이페이지 · 강제 변경) | 유지(강제 변경은 만료를 늘림) | 같은 트랜잭션에서 종료 `PASSWORD_CHANGED` |
| 비밀번호 초기화(플랫폼 · BP 마스터 · BP 관리자) | 유지 | 같은 트랜잭션에서 종료 `PASSWORD_CHANGED` |
| 회원 탈퇴(본인 · 하위 관리자) | 종료 | 같은 트랜잭션에서 종료 `ACCOUNT_UNAVAILABLE` |
| 계정 미사용 · 삭제 | 화면별 규칙 그대로 | 바로 끊지 않는다. 다음 재발급에서 종료 `ACCOUNT_UNAVAILABLE`, 접근 토큰은 최대 15분 통과 |
| 임시 비밀번호 발급(찾기) | 유지 | 유지(해시가 그대로). 그 값으로 관리자 웹에 로그인하면 다음 재발급에서 종료 |

**관리자 비밀번호 해시를 바꾸거나 무효로 하는 경로를 더하면 `revokeErpPosSessions` 를 같은 트랜잭션에서 부른다.** 점포번호
계정 접속은 관리자 계정이 없어 걸리지 않는다.

# 응답 모양

오류는 `{ statusCode, message, error, code }` 이고 `PosExceptionFilter` 를 건 컨트롤러는 시각을 밀리초 포함
`+09:00` 으로 낸다. **새 POS 컨트롤러에도 `@UseFilters(PosExceptionFilter)` 를 건다** — 전역이 아니다. 가드의 401 에는
`code` 가 없다. `subscription` 은 구독 판정 전이라 세 칸이 늘 `null`(무기한)이다.

`code` 가 없는 응답은 넷이다 — 입력 검사 400(`message` 가 `string[]`), 가드의 401 · 403, 요청 제한 429.

**로그아웃은 접속을 끝내는 트랜잭션에서 이 PC 의 종료도 기록한다**(종료 알림과 같은 처리 — 켜져 있는 다른 PC 가 없으면 주문받기
OFF, [POS acceptance](/api/pos-acceptance.md)). 그 점포 · 그 PC 에 더 나중에 만든 살아 있는 접속이 있으면 PC 는 닫지 않는다 —
늦게 온 로그아웃이 새 로그인을 닫지 않게 한다. 요청 모양은 그대로다. 이 트랜잭션이 실패하면 오류를 기록하고 접속만 따로
끝낸다 — PC 는 닫히지 않아 신호가 끊긴 것과 같다. 로그인은 그 PC 의 `last_run_uid` 를 `ended_run_uids` 에
넣고 비운다.

# 배포 순서

1. dev · prod 환경 변수에 `POS_JWT_SECRET` 을 넣는다(없으면 새 코드가 기동하지 않는다).
2. main 에 병합한다.
3. `pnpm db:deploy`.
4. 컨테이너를 교체한다.

표보다 코드가 먼저 뜨면 `pos_sessions` 를 끊는 관리자 웹의 비밀번호 변경 · 초기화 · 탈퇴가 500 이다.
