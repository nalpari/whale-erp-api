---
type: API
title: POS authentication (매장 프로그램 로그인)
description: 매장 프로그램의 웨일ERP 계정 로그인 · 토스 POS 플러그인 로그인과 가맹점 연결 · 토스 POS 메뉴 · 재발급 · 로그아웃 (/pickup/pos/auth/*, /pickup/pos/menus), store · toss 토큰(별도 키 POS_JWT_SECRET), pos_sessions, POS 오류 형식과 +09:00 시각.
tags: [auth, jwt, pos, pickup, session]
status: draft
generated: { by: claude-code/sonnet-5.6, at: 2026-12-31T05:17:44Z }
sources:
  - id: pos-auth-service
    resource: ../../src/pos/auth/pos-auth.service.ts
    title: erp-login · toss-login · refresh · logout
    last_modified: 2026-12-29T05:31:00Z
  - id: pos-auth-controller
    resource: ../../src/pos/auth/pos-auth.controller.ts
    title: /pickup/pos/auth/* 경로 · 요청 한도 · 오류 문서
    last_modified: 2026-12-29T02:30:00Z
  - id: pos-device-runs
    resource: ../../src/pos/devices/device-runs.ts
    title: 로그아웃 · 로그인의 PC 실행 처리
    last_modified: 2026-12-29T05:31:00Z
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
    last_modified: 2026-12-31T04:16:27Z
  - id: pos-toss-merchants-migration
    resource: ../../prisma/migrations/20261229160100_team3_pos_toss_merchants/migration.sql
    title: 토스 POS 가맹점 연결 표
    last_modified: 2026-12-29T05:36:00Z
  - id: pos-menus-controller
    resource: ../../src/pickup/stores/pos-menus.controller.ts
    title: GET /pickup/pos/menus · /pickup/pos/menus/:productId
    last_modified: 2026-12-29T02:30:00Z
  - id: store-catalog-service
    resource: ../../src/pickup/catalog/store-catalog.service.ts
    title: 판매 채널(PICK_UP_ORDER · POS)별 메뉴 읽기
    last_modified: 2026-12-31T06:21:01Z
  - id: toss-merchants-service
    resource: ../../src/pos/toss/toss-merchants.service.ts
    title: 토스 가맹점 연결 해제(플랫폼 관리자)
    last_modified: 2026-12-29T02:30:00Z
  - id: toss-sales-service
    resource: ../../src/pos/toss/toss-sales.service.ts
    title: 토스 POS 매출 보고(첫 매출 시각)
    last_modified: 2026-12-29T02:30:00Z
  - id: pos-session-service-toss
    resource: ../../src/pos/session/pos-session.service.ts
    title: 토스 플러그인 접속 30일
    last_modified: 2026-12-29T02:30:00Z
  - id: guard
    resource: ../../src/auth/jwt-auth.guard.ts
    title: store 토큰 분기
    last_modified: 2026-12-29T04:42:00Z
  - id: migration
    resource: ../../prisma/migrations/20261223161555_team3_pos_sessions/migration.sql
    title: pos_sessions · pos_devices · pos_login_attempts
    last_modified: 2026-12-24T00:30:00Z
---

설계는 `docs/plans/2026-12-23-pos-api-design.md` 다. 로그인은 웨일ERP 계정 것만 있다. 점포번호 로그인
(`pos_login_attempts` 를 쓴다), 구독 판정은 아직 없다. 로그인 뒤에 쓰는 경로는
[POS order settings](/api/pos-order-settings.md) · [POS acceptance](/api/pos-acceptance.md) ·
[POS order history](/api/pos-order-history.md) 가 있다.

# Routes

| Route | Public | Does |
|---|---|---|
| `POST /pickup/pos/auth/erp-login` | yes | `{ loginId, password, storeCode, deviceUid, deviceName? }`(`deviceName` 은 `null` 가능) → 200 접속 |
| `POST /pickup/pos/auth/toss-login` | yes | 토스 POS 플러그인 — `{ loginId, password, deviceUid, deviceName?, storeCode?, tossMerchantId, tossBusinessNumber, tossMerchantName? }` → 200 접속(erp-login 과 같은 모양). 아래 「토스 POS 플러그인」 |
| `POST /pickup/pos/auth/refresh` | yes | `{ refreshToken }` → 새 접근 토큰. `refreshToken` 은 `null`(회전 없음) |
| `POST /pickup/pos/auth/logout` | `@UserTypes('store', 'toss')` | 204, 이 접속만 종료 |
| `GET /pickup/pos/menus` · `GET /pickup/pos/menus/{productId}` | `@UserTypes('store', 'toss')` | 토큰 점포의 POS 판매 채널 메뉴 목록 · 상세. 아래 「토스 POS 플러그인」 |
| `DELETE /pickup/pos/toss-merchants/{tossMerchantId}` | `@UserTypes('admin')`, 플랫폼 관리자(PM · PA)만 | 204. 토스 가맹점 연결 해제 — 아래 「토스 POS 플러그인」 |
| `POST /pickup/pos/toss-sales` | `@UserTypes('toss')` | 204. 토스 플러그인 접속의 가맹점에 첫 매출 시각을 기록한다(여러 번 보내도 된다). store 토큰은 가드의 403(`code` 없음) |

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

- 접근 토큰 15분. `type` 은 매장 프로그램이 `store`, 토스 POS 플러그인(`toss_merchant_id` 있는 접속)이 `toss` 다. `sub` = storeId,
  `sid` = pos_session_id. **둘 다 `POS_JWT_SECRET` 으로 서명한다.** 가드는 두 키로 확인한 뒤 토큰 종류와 키가 어긋나면 401 이고,
  토큰 종류가 접속의 것(가맹점 있음 → `toss`)과 다르면 401 이다. 직원 앱 · 픽업 고객 토큰처럼 각 종류는 `@UserTypes` 에 그 종류가
  있는 경로만 열고, `@UserTypes` 가 없는 경로도 403 이다. `toss` 는 메뉴 · 매출 보고 · 로그아웃만 연다 — 픽업 주문 · 주문 이벤트 ·
  주문 설정 · 주문받기 · 연결 신호 · PC 종료는 `store` 만이라 403 이다.
- 재발급 토큰 `<sessionId>.<무작위>`, DB 에는 무작위 부분의 sha256. 웨일ERP 계정은 마지막 사용 + 1시간,
  토스 POS 플러그인 접속(`toss_merchant_id` 있음)과 점포번호 계정은 30일이다. 가드는 요청마다 접속을 확인해 로그아웃하면 접근 토큰이 바로 401 이다.
- 재발급은 점포와 계정 · 관리 점포를 다시 확인하고 어긋나면 접속을 끝내며 `revoke_reason` 에 사유를 기록한다 —
  삭제 · 폐점 `STORE_CLOSED`, 계정 미사용 · 삭제 · 탈퇴 `ACCOUNT_UNAVAILABLE`, 강제 변경 대상 `PASSWORD_CHANGED`,
  관리 점포 제외 `STORE_NOT_MANAGED`, 토스 가맹점이 다른 점포로 옮겨졌으면 `TOSS_MERCHANT_RELINKED`. 실패 응답은 401
  `SESSION_EXPIRED` 하나다.
- `POS_JWT_SECRET` 이 `JWT_SECRET` 과 같으면 기동이 멈춘다.

# 토스 POS 플러그인

토스 POS 안에서 도는 우리 플러그인(탭 화면 「웨일ERP 메뉴」)이 쓴다(2026-12-29 사용자). 토스 Open API · 플러그인 SDK 에는
카탈로그를 **만드는** 기능이 없어(조회만), 우리 메뉴를 토스 상품으로 넣지 않고 플러그인이 우리 API 에서 받아 그려 토스
임시 주문에 `item.id = 0`(토스에 없는 상품)으로 추가한다. 플러그인 소스는 아직 저장소 밖이다.

**토스 가맹점 ↔ 점포 연결은 로그인이 만든다** — `pos_toss_merchants`(가맹점 ID 기본키, 점포 · 사업자등록번호 · 상호 · 연결한
관리자). 관리자 웹 화면은 없다. 가맹점 ID 와 사업자등록번호는 플러그인이 토스 SDK `merchant.getMerchant()` 에서 읽어 보내는
값이라 **서버가 진위를 확인할 수 없다**(토스 문서에 서명 검증이 없다). 그래서 연결은 웨일ERP 계정 판정을 통과하고 그 점포를
관리하는 사람만 만들 수 있고, 새 연결은 점포의 사업자등록번호가 토스 것과 같아야 한다.

점포를 정하는 순서(계정 판정 — 잠금 · 비밀번호 · 강제 변경 — 은 erp-login 과 같은 함수, 그 뒤):

1. 이 가맹점이 이미 연결됐으면 그 점포 — `storeCode` 가 없거나(`null` 도 같다) 같으면 사업자등록번호는 다시 보지 않는다. 다르면 **점포 변경**이다 —
   요청 번호가 **연결 때 저장한 번호**와 다르면 403 `BUSINESS_NUMBER_MISMATCH`, 2번처럼 그 점포를 확인하고(관리 · 번호), 옛 점포와
   BP 가 다르거나(옛 점포가 삭제됐어도 그 BP 와 비교한다) 살아 있는 옛 점포를 관리하지 않으면 409 `TOSS_MERCHANT_LINKED`, 첫 매출이 기록됐으면 409 `TOSS_MERCHANT_HAS_SALES`, 아니면 연결을 옮긴다. 번호를 연결 때
   값과 맞추는 것은 남의 가맹점 ID 에 자기 점포 번호를 보내 가져가는 것을 막으려는 것이다(PR 전 리뷰).
2. `storeCode` 를 보냈으면 그 점포 — 관리하지 않으면 403 `STORE_NOT_MANAGED`, 사업자등록번호가 다르면 403 `BUSINESS_NUMBER_MISMATCH`.
3. 둘 다 아니면 관리하는 점포(폐점 제외) 가운데 사업자등록번호가 같은 점포 — 하나면 그 점포, 없으면 403
   `BUSINESS_NUMBER_MISMATCH`, 여럿이면 409 `STORE_SELECTION_REQUIRED` 와 `stores: [{ storeCode, storeName }]`(플러그인이
   선택 목록을 보이고 `storeCode` 를 넣어 다시 보낸다).

연결 기록은 접속을 만드는 트랜잭션에서 점포 행을 잠근 뒤 한다(`createMany` + `skipDuplicates` = `ON CONFLICT DO NOTHING`).
기본키라 동시에 두 점포로 연결하려 하면 먼저 들어온 쪽이 이기고, 진 쪽은 접속을 만들지 않고 409 `TOSS_MERCHANT_LINKED` 다
— 점포코드를 보냈어도 그렇다. 잠근 뒤 연결을 옮기는 것은 1번의 점포 변경 검사(저장 번호 · 같은 BP · 매출)를 마친 바로 그
연결일 때뿐이고, 그 사이 연결이 다른 점포로 바뀌었거나 행이 삭제됐으면 409 다(PR 리뷰 — 처음 연결하려던 요청이 검사 없이
남의 연결을 가져가는 경합). 점포를 변경할 때 `tossMerchantName` 을 보내지 않거나 `null` 이면 저장된 상호를 유지한다. 옛 점포의 관리 여부를 보는 것은 같은
BP 안에서 관리하지 않는 점포의 연결을 가져가 그 접속을 끊지 못하게 하려는 것이다(PR #409 리뷰) — 삭제 · 폐점된 옛 점포는 보지 않는다. 한 점포에 가맹점이
여럿일 수는 있다.

**점포 변경은 첫 매출 전까지만 된다**(2026-12-29 사용자). 우리 서버는 토스 결제를 볼 수 없어, 플러그인이 토스 SDK
`payment` 의 `paid` 에서 웨일ERP 상품(`item.code` 가 `WHALE-…`)이 포함된 주문을 찾으면 `POST /pickup/pos/toss-sales` 로 알리고,
서버는 `pos_toss_merchants.first_sale_at` 을 한 번 기록한다. 이미 기록됐으면 그대로 204, 그 사이 연결이 다른 점포로
옮겨졌으면 옛 점포의 보고는 기록하지 않고 401 `SESSION_EXPIRED` 다 — 플러그인이 다시 로그인해 새 점포로 다시 보고한다(204 로
답하면 결제가 있었는데도 매출이 기록되지 않아 점포 변경이 계속 열린다).
접속을 만드는 트랜잭션은 연결 행을 `FOR UPDATE` 로 다시 읽어, 점포 변경 · 매출 보고 · 같은 가맹점의 다른 로그인이 이 행에서
줄을 선다. 옮기면 그 가맹점의 살아 있는 접속을 `TOSS_MERCHANT_RELINKED` 로 끝내고, 재발급도 접속의 점포가 연결의 점포와 다르면
같은 사유로 끝낸다. **플러그인이 꺼져 있는 동안의 결제는 알 수 없다** — 그 결제만 있으면 점포를 바꿀 수 있다.
**선점된 연결은 플랫폼 관리자가 해제한다**(PR #409 리뷰, 2026-12-29 사용자). 가맹점 ID 와 번호를 서버가 확인할 수 없어, 아무 BP 의
관리자가 남의 가맹점 ID 에 자기 점포 번호를 보내 먼저 연결하고 매출 보고로 점포 변경을 막으면 실제 주인은 그 가맹점으로 로그인할
수 없다. `DELETE /pickup/pos/toss-merchants/{tossMerchantId}`(플랫폼 BP 의 사용 중인 PM · PA 만, 그 밖은 403, 연결이 없거나 가맹점 ID
모양이 아니면 404)가 연결 행을 `FOR UPDATE` 로 잠근 뒤 그 가맹점의 살아 있는 접속을 `TOSS_MERCHANT_UNLINKED` 로 끝내고 행을 삭제한다 —
첫 매출 기록도 함께 삭제되고, 다음 플러그인 로그인이 다시 연결한다. 접속을 먼저 끝내는 것은 행을 삭제하면 외래키가 접속의
`toss_merchant_id` 를 NULL 로 만들어 찾을 수 없어서다. 관리자 웹 화면은 없고 서버 로그에 가맹점 · 점포 · 관리자를 기록한다. 경로가
`/pickup` 아래라 운영에서는 `PICKUP_API_ENABLED=true` 일 때만 열린다.

**화면에서도 막는다.** 로그인 · 재발급 응답의 `tossMerchant`(`{ tossMerchantId, hasSales }`, 토스 플러그인 접속만 — 그 밖에는
`null`)로 플러그인이 매출 뒤에는 점포 변경 안내와 점포코드 칸을 표시하지 않는다. 플러그인은 그 값을 기기 저장소에도 저장해
로그인 전 화면도 같게 한다. 기기 저장소가 비었으면(재설치 · 다른 기기) 칸이 보이지만 서버가 409 로 막는다.

**토스 플러그인은 매장 PC 로 등록하지 않는다**(PR #409 리뷰). 로그인이 `pos_devices` 행과 실행 기록(`last_run_uid`)을 만들지 않아,
플러그인 로그아웃의 PC 종료도 아무것도 하지 않는다 — 플러그인은 연결 신호를 보내지 않고 주문받기에 관여하지 않는데, PC 로 등록하면
매장 프로그램 PC 신호가 잠시 끊긴 순간의 플러그인 로그아웃이 켜진 PC 가 없다고 보고 점포의 주문받기를 껐다. 접속(`pos_sessions`)은
PC 행을 참조하지 않는다. 플러그인(`toss` 토큰) 로그아웃은 PC 종료를 부르지 않고 접속만 끝내며, 매장 PC 의 로그아웃 · 종료 알림이 보는
「그 PC 의 더 나중 접속」에서도 토스 접속은 세지 않는다 — 플러그인이 보낸 기기 ID 가 매장 PC 와 겹쳐도 그 PC 를 닫거나 닫지 못하게
막지 않는다(PR #409 리뷰).

**토스 플러그인 접속은 마지막 사용 + 30일이다**(2026-12-29 사용자 — 웨일ERP 계정 접속의 1시간 예외). `pos_sessions.toss_merchant_id`
가 있는 접속이 그렇다. 비밀번호 변경 · 탈퇴 · 계정 미사용 · 관리 점포 제외 · 폐점에서 끊기는 것은 다른 ERP 접속과 같다(아래 「관리자 계정이 바뀔 때」 —
미사용 · 삭제는 다음 재발급에서 끊겨 접근 토큰이 최대 15분 통과한다). 플러그인은
10분마다 재발급하고, 재발급 토큰은 토스 SDK `secureStore` 에 저장한다.
**30일 접속은 토큰 종류가 따로다(`toss`)** (PR #409 리뷰, 2026-12-29 사용자 — 3팀의 직원 앱 · 픽업 토큰과 같은 방식). 로그인 ·
재발급이 `type: 'toss'` 로 서명하고, 경로는 `@UserTypes` 로만 연다. 매장 프로그램과 같은 `store` 토큰이면 유출된 플러그인 토큰이 30일
동안 그 점포의 픽업 주문을 수락 · 거절하고 고객 주문 정보를 받는다 — ERP 접속 1시간이 막던 노출이다. 새 POS 경로는 `toss` 를 적지
않는 한 플러그인에 닫혀 있다.

**메뉴** — `GET /pickup/pos/menus` · `/{productId}` 는 픽업 메뉴 목록 · 상세(픽업 API 5 · 7)와 같은 모양이고 상세에 `isOpen` 이
없다. 점포는 토큰의 점포이고 삭제됐거나 폐점이면 404 `STORE_NOT_FOUND`. 픽업 앱 노출 조건(운영 중 · 구독)은 보지 않는다 —
미운영 점포도 매장에서 POS 를 쓴다. 가격 · 판매 여부 · 품절은 **판매 채널 `POS`** 의 것이다: `StoreCatalogService` 의
`findMenus` · `findMenu` 가 채널(`PICK_UP_ORDER` 기본 · `POS`)을 받아 `price_list_item_service_prices` ·
`store_product_service_settings` 를 그 채널 줄로 읽는다. 이 점포 POS 메뉴가 아닌 상품은 404 `MENU_NOT_FOUND`.

실제 DB 확인은 `test/pos-toss.e2e-spec.ts` 다 — 자동 선택 · 재로그인 · 번호 불일치 점포 변경 403 · 30일 접속 · 매출 전 점포 변경과
옛 접속 `TOSS_MERCHANT_RELINKED` · 매출 보고 두 번 · 매출 뒤 409 `TOSS_MERCHANT_HAS_SALES` · `hasSales` · 후보 409 · 번호 불일치 ·
비밀번호 틀림 · store 토큰 메뉴, 다른 BP 관리자가 연결된 가맹점을 가져가지 못하는 것(403 · 409, 연결 · 접속 그대로), 두 BP 의
동시 첫 연결(다섯 번 — 한쪽만 200, 진 쪽은 접속 없음), 플랫폼 관리자의 선점 연결 해제(BP 관리자 403 · 접속 종료 · 404 · 실제 주인 재연결).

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
