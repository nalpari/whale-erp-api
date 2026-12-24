# 매장 프로그램(POS) API 설계 — src/pos

- 날짜: 2026-12-23
- 브랜치: `marill` (worktree `petra`)
- 이 API 를 쓰는 곳: 매장 프로그램 「픽업오더 주문접수」(Tauri, 저장소 `whale-smart-pos`)
- 상태: **승인됨(2026-12-23 사용자).** 2026-12-23 사용자 결정(질문 A · B · C · D · E · H · Q · R · S · T · V · X · Y · Z ·
  G)을 반영했다. 다른 팀과 맞출 것은 「협의 필요」 표에, 아직 정하지 않은 것은 맨 끝 「미정 질문」에 A/B + 1/2 형식으로 정리했다.
- 작성: 설계 세션(Claude Opus 5.5), 지휘 세션 `pos-boss`

## 목적

매장 프로그램이 부를 API 를 이 저장소의 새 모듈 `src/pos`(`PosModule`, 같은 앱에 붙는 NestJS 모듈)로 만든다. 범위는 담당자
결정(2026-12-23)의 여섯 항목이다.

| # | 항목 | 한 줄 |
|---|---|---|
| 0 | 매장 로그인 | 점포번호 계정 · 웨일ERP 계정 로그인, 재발급, 로그아웃. 새 토큰 종류 `store` |
| 1 | 주문 설정 | 도착 최소 시간 · 미접수 자동 취소 시간 · 픽업번호 번호대(오늘 번호가 나가기 전이면 바로, 아니면 다음 0시부터) 조회 · 부분 저장 |
| 2 | 메뉴 품절 | 점포 메뉴 목록, 품절 목록 조회 · 추가 · 표시방식 변경 · 삭제 |
| 3 | 연결 신호 · 주문받기 | PC 식별값 · 실행 ID 로 켜짐 · 재시작 · 종료를 가리고 주문받기를 저장 |
| 4 | 매장 정보 | 점포 소개 · 공지 · 편의시설 조회 · 저장 |
| 5 | 주문내역 | 최근 한 달 목록(오늘 · 어제 · 이번 달 · 최근 한 달) · 상세(결제 정보 포함) |

**범위 밖**(백엔드팀 몫): SSE 주문 푸시, 처리할 주문 조회 · 수신 확인, 주문 상태 변경(접수 · 제조완료 · 픽업완료 · 완료 취소 ·
점포 거부 · 점포 취소 · 재제조), 미접수 자동 취소, 결제 · 환불. 다만 같은 규칙을 `src/pos` 에서 새로 짜지 않는다 —
`src/pickup` · `src/stores` 서비스를 부르거나 거기에 더한다(아래 「기존 코드와 나누는 선」).

## 읽은 것

- 이 저장소: `CLAUDE.md`, `okf/api/auth.md` · `admin-auth.md` · `stores.md` · `pickup-orders.md` · `pickup-payments.md` ·
  `pickup-refunds.md`, `src/auth`, `src/pickup`, `src/stores`, `prisma/schema.prisma`(Pickup* · Store* 모델), 픽업 마이그레이션
  6개, 걷어 낸 매장 쪽 커밋 `2e6d0d7b` · `dfb67db0` · `cf97ea44`(`okf/api/pickup-store-acceptance.md` 원문 포함)
- spec-store `whale-erp-pickup`: F-ORDSYN · S-SYACPT · S-SYCHNG · S-SYEVNT · PL-ORDPAY · DC-PKTECH
- spec-store `whalepos`: 트리 전체, 로그인(F-LGNIN2 · S-LGERPA · S-LGSTOR · S-LGAUTO · S-LGOUTX · PL-PSACCT), 주문받기(PL-PSACPT ·
  S-ACAUTO · S-ACTOGL · S-ACSETG · S-ACPNUM), 품절(F-SOLDOT · S-SOREGI), 매장정보(F-STRINF · S-SIEDIT), 주문내역(S-HLLIST · S-HLDETL ·
  PL-PSHIST)
- POS 저장소(읽기만): `AGENTS.md` 「Decided」, `docs/requests/backend-api-request.md`, `src/shared/api/*.ts`(모의 서버)

## 먼저 알아야 할 것 (읽고 확인한 사실)

1. **매장 쪽 코드 · 표는 2026-12-22 에 걷어 냈다**(`20261222135322_team3_pickup_drop_store_side`). `pickup_store_devices`,
   `pickup_store_requests`(중복 방지 키), `auto_off_reason` · `unaccepted_streak` 가 없다(두 칸은 2026-12-24 #400 에서 돌아왔다). 걷어 내기 전 코드(주문받기 ·
   연결 신호 서비스, e2e 532줄)는 git 에 있어 다시 쓸 수 있다.
2. **2026-12-23 재영 결정으로 주문받기 규칙이 바뀌었다**(PL-ORDPAY ORD-07 · S-SYACPT). 모든 PC 신호가 1분 없어도 서버는 주문받기를
   **바꾸지 않는다** — 고객 앱에 「영업중 = 주문받기 ON 이고 1분 안에 신호를 보낸 PC 가 있음」으로 계산해 보일 뿐이다. 그래서
   끊김을 살피는 주기 작업과 「끊기기 전 상태」 칸이 없다. 연결 신호 응답에는 실행 ID 규칙을 처리한 뒤의 **저장된** 주문받기
   값을 포함한다. **POS 명세 PL-PSACPT ACP-06 · ACP-07 · ACP-10 과 S-ACAUTO 는 아직 옛 규칙(1분 무신호 OFF · 끊기기 전 상태 복귀)이다**
   — POS 쪽 명세 갱신이 필요하다(질문이 아니라 알림).
3. **매장 프로그램 비밀번호를 넣을 칸이 없다.** `stores` 에도 3팀 표에도 없다. 웨일ERP 점포 상세의 설정 화면도 없다.
4. **픽업오더 구독 표가 없다**(`okf/api/pickup-orders.md` 「SMN-11 — 구독 표가 없다」). 「미구독 점포」 오류를 낼 근거가 지금 없다.
5. **품절 칸의 수정자가 관리자 외래키이고 NOT NULL 이다.** `store_product_settings.updated_by`,
   `store_product_service_settings.updated_by` 모두 `admin_accounts` FK, NOT NULL(1팀 표). 점포번호 계정에는 관리자 id 가 없다.
   `stores.updated_by` 와 `store_change_histories.changed_by` 는 NULL 을 받는다.
6. **픽업 구조 원칙과 부딪힌다.** DC-PKTECH 1절 「메뉴 · 점포는 웨일ERP DB 에서 읽기만 하고 1팀 테이블에는 쓰지 않는다」. 품절
   (`store_product_settings`)과 매장정보(`stores` · `store_amenities`)는 1팀 표 쓰기다.
7. **「숨김」에 맞는 칸은 따로 없다.** DB 에는 `is_sold_out`(모든 부가서비스 공통) 하나와 부가서비스별 판매 여부
   `store_product_service_settings.is_on_sale` 이 있다. `StoreCatalogService` 는 `PICK_UP_ORDER` 의 `is_on_sale = false` 인 상품 ·
   옵션을 고객에게 보이지 않는다 — 「숨김」과 같은 동작이다.
8. **품절 단위가 상품별 옵션 줄이다.** `store_product_settings` 는 (점포, 상품, `product_option_id`) 줄이고 `product_option_id` 는 그
   상품의 옵션 줄이다(옵션 상품 id 가 아니다). POS 모의 서버는 옵션 「샷 추가」를 상품과 관계없는 코드 하나(`O001`)로 본다.
9. **매장정보는 웨일ERP 와 모양이 다르다.** 웨일ERP: 소개 500자, 공지는 내용 · 시작일 · 끝일이 모두 필수이고 노출 여부 칸이 없음,
   편의시설은 DB enum `store_amenity` 17개(묶음 없음), 편의시설 노출 여부 칸 없음. POS: 소개 100자 · 3줄 필수, 공지 200자 · 5줄 +
   노출 여부, 태그 12개 4묶음(공통코드), 태그 노출 여부.
10. **결제 기록에 신용 · 체크 구분이 없다.** `pickup_payments` 는 카드 이름 · 가린 번호 · 할부 개월 · 매입사 · 승인번호만 기록한다.
11. `pickup_store_settings` 행이 없는 점포는 주문받기 OFF 이고 기본값(자동 취소 15분 · 도착 최소 5분 · 900~999)으로 동작한다.
    결제 전 확인(`order-rules.ts`)은 점포 단위 `last_heartbeat_at` 이 30초 안인지 본다.
12. 가드는 `@UserTypes` 가 없는 경로를 「인증만 되면 통과」로 연다. 새 토큰 종류를 그대로 더하면 `store` 토큰이 관리자 · 직원 경로
    가운데 `@UserTypes` 가 없는 곳을 연다.

## 공통 설계

### 모듈과 경로

- `src/pos/` 에 `PosModule` 하나. 하위 폴더: `auth`, `devices`(연결 신호 · 주문받기), `order-settings`, `sold-out-items`, `store-info`,
  `orders`(주문내역). `AppModule` 이 import 한다.
- 경로 접두어는 `/pickup/pos`(결정 A-2) — 픽업 서버를 떼어 낼 때 nginx 의 `/pickup/*` 경로 하나로 같이 옮긴다(DC-PKTECH). 경로 버전
  (`/v1`)은 쓰지 않는다(결정 Z-1). 점포 id 는 경로 · 쿼리 · 본문에 받지 않는다.
- `/pickup/pos/*` 도 픽업 운영 스위치(`src/pickup/pickup-api-switch.ts`)에 걸린다. 운영에서는 `PICKUP_API_ENABLED=true` 일 때만 열리고,
  아니면 404 다.
- 새 표 이름은 `pos_*`(결정 B-2). 이미 있는 `pickup_*` 표는 이름을 바꾸지 않는다.
- 모든 POS 컨트롤러에 `@UserTypes('store')` 와 `@ApiBearerAuth()`. 로그인 · 재발급만 `@Public()` + `@UseGuards(ThrottlerGuard)`.

### 토큰 종류 `store`

- `UserType` 에 `'store'` 를 더한다. 가드에 `store` 분기: `sid` 로 점포 세션을 찾고(`PosSessionService.findActive(sid, storeId)`),
  종료 · 만료면 401 「만료되었거나 종료된 접속입니다.」.
- 요청 사용자는 `RequestUser = AuthUser | StoreUser` 다:

```ts
export interface StoreUser {
  type: 'store';
  /** 로그인한 점포. 모든 POS 경로는 이 값만 쓴다. */
  storeId: number;
  sid: number;
  /** STORE: 점포번호 계정, ERP: 웨일ERP 계정 */
  accountKind: 'STORE' | 'ERP';
  /** 웨일ERP 계정이면 그 관리자, 점포번호 계정이면 null */
  adminAccountId: number | null;
}
```

- JWT 내용: `{ sub: storeId, type: 'store', sid, typ: 'access', kind, adminAccountId? }`.
- **서명 키는 별도 환경 변수 `POS_JWT_SECRET`**(결정 C-2). `JWT_SECRET` 과 같이 기본값이 없고 32바이트 이상인지 기동 때 검사한다
  (`readJwtSecret` 을 키 이름을 받게 고쳐 같이 쓴다). 가드는 토큰의 `type` 을 서명 확인 전에 읽지 않는다 — 두 키로 차례로 확인하고, `POS_JWT_SECRET`
  으로 확인된 토큰만 `store` 로 받는다(관리자 · 직원 키로 서명한 `type: 'store'` 는 거부). 배포 환경 변수 추가가 필요하다(「협의 필요」).
- **`store` 토큰은 허용 목록에 `store` 가 있는 경로만 연다.** `@UserTypes` 가 없는 기존 경로에서는 403
  (`ACCESS_DENIED_MESSAGE`). 기존 `admin` · `account` 동작은 그대로다 — DC-PKTECH 가 `customer` 에 정한 규칙과 같다. 이것이 없으면
  매장 PC 토큰 하나로 `@UserTypes` 가 누락된 관리자 경로가 열린다.
- `@CurrentStore()` 파라미터 데코레이터가 `StoreUser` 를 준다. 다른 종류면 500(가드가 누락된 경로를 개발 중에 드러낸다,
  `@TargetBp()` 와 같은 방식).

### 점포 id 를 꺼내는 규칙

- 점포는 **토큰의 `storeId` 하나**다. 경로 · 쿼리 · 본문 · 헤더(`X-Bp-Code-Id` 포함)로 받지 않는다. 주문 id 처럼 다른 자원 id 를
  받는 경로는 `WHERE store_id = <토큰 점포>` 로 찾고, 다른 점포 것은 없는 것과 같은 404 다.
- 매 요청 가드는 세션만 본다(관리자 웹과 같다). 점포 삭제 · 폐점 · 웨일ERP 계정 미사용 · 관리 점포에서 제외는 **재발급 때** 막는다
  — 접근 토큰 수명(제안 15분) 안에서는 통과한다. 비밀번호 변경 · 로그아웃은 세션을 바로 끊는다.

### 오류 형식

이 저장소 규칙대로 Nest 기본 `{ statusCode, message, error }` 를 유지하고, 매장 프로그램이 문구 대신 갈라 볼 곳에는 `code` 를
더한다(`TEMPORARY_PASSWORD_SEND_FAILED` · `OPEN_CHECK_IN` 과 같은 방식). POS 가 바란 `{ code, message }` 는 이 모양에 포함된다.

```json
{ "statusCode": 429, "message": "로그인이 잠겼습니다. 5분 뒤에 다시 시도해 주세요.", "error": "Too Many Requests",
  "code": "LOGIN_LOCKED", "lockExpiresAt": "2026-12-23T14:10:00.000+09:00" }
```

오류 본문의 시각(`lockExpiresAt` 등)도 응답 본문과 같이 `toKstIso` 를 거친다(결정 Y-2 · AB-1). `code` 는 `posError` 가 넣고, POS 경로의 예외 필터 하나가 시각 칸을
변환해, 서비스가 `Date` 를 그대로 넣어도 `+09:00` 문자열로 나간다.

`message` 문구는 POS 명세(ACC-07)의 문장을 그대로 쓴다. 매장 프로그램은 `code` 로 가른다.

### 시간 · 숫자

- **`/pickup/pos/*` 응답의 시각만 한국 시각 오프셋 `+09:00`** 으로 쓴다(결정 Y-2, 예 `2026-12-23T15:30:00.000+09:00`). `src/pos` 의 응답
  변환 한 곳(`toKstIso`)에서만 바꾸고, 서버 · DB 세션은 UTC 그대로다 — DB 세션을 바꾸면 저장 시각이 9시간 어긋난다(CLAUDE.md
  「The DB session must be UTC」). 밀리초는 늘 포함한다(결정 AB-1) — 주문 `updatedAt` 비교에 필요하다(POS 요청 8.3 의 25번). 요청의 시각 · 날짜는 오프셋이 있는 ISO 와 `YYYY-MM-DD`(한국 날짜)를 받는다.
- 날짜만은 `YYYY-MM-DD`(한국 날짜).
- id 는 정수(`storeId`, `orderId` = `pickup_order_id`). 주문번호 16자리는 `orderNumber` 문자열.
- 경로의 id 는 `1..2147483647` 밖이면 DB 에 묻지 않고 404.

### 중복 방지 키(Idempotency-Key)

이 범위에는 **쓰지 않는다.** 범위 안의 쓰기는 모두 같은 요청을 다시 보내도 결과가 같다 — 주문받기 켜기 · 끄기(값을 정함), 설정 부분
저장, 매장정보 저장(전체 치환), 품절 추가(이미 있으면 건너뜀) · 표시방식 변경 · 삭제, 로그아웃 · 종료 알림. 중복 방지 키가 필요한 상태
변경 · 재제조는 백엔드 범위이고, 그때 걷어 낸 `pickup_store_requests`(점포 × 키 고유, 요청 해시 · 응답 저장)를 다시 만든다.

### 기존 코드와 나누는 선

| 일 | 쓰는 것 | `src/pos` 가 새로 짜지 않는 까닭 |
|---|---|---|
| 비밀번호 해시 · 확인 | `src/auth/password.ts`(scrypt, 가짜 해시로 같은 시간) | 저장 형식 · 시간 같게 하기를 한곳에 |
| 연속 실패 잠금 5번 · 5분 | `src/auth/attempt-lock.ts` | 직원 앱 · 관리자 웹과 같은 규칙 |
| 웨일ERP 계정 확인 | `AdminAuthService` 에서 「잠금 → 비밀번호 두 번 → 상태」 부분을 `verifyCredentials` 로 떼어 낸다. 세션 발급은 각자 | 잠금을 관리자 계정 행 잠금으로 세는 규칙(5번 · 5분)을 그대로 따른다(S-LGERPA) |
| 관리하는 점포인가 | `AdminScopeService.canManageStore(adminId, storeId)` | 매핑 · 전체 점포 · 가맹 역할의 본사 제외 규칙이 이미 여기 있다 |
| 번호대 오늘 값 | `order-rules.ts` 의 `pickupNumberRangeOf` | 번호 발급(`issueNumbers`)이 같은 함수로 정한다 |
| 결제 전 확인(30초) | `order-rules.ts` 그대로, 점포 `last_heartbeat_at` 을 POS 가 갱신 | 고객 쪽 확인 코드를 고치지 않는다 |
| 점포 메뉴 목록 | `StoreCatalogService` 에 `listStoreMenu` 를 더한다 | DC-PKTECH 「1팀 표는 이 서비스 한곳에서만 읽는다」 |
| 점포 공지 · 소개 · 편의시설 쓰기 | `StoreManagementService` 의 쓰기 부분을 호출자 종류와 상관없는 함수로 떼어 낸다 | 이력(`store_change_histories`) · 행 잠금 · 같은 값 건너뛰기 규칙이 여기 있다 |
| 매장 화면 주문 모양 | `src/pickup` 에 공용 변환 함수 하나(「협의 필요」 W) | 주문내역 상세 · SSE · 처리할 주문의 `updatedAt` 과 모양이 같아야 한다(POS 요청 8.3 의 25번) |
| 환불 표시 | `pickup_refunds.status = COMPLETED` 면 매장 상태 `REFUNDED` | DB 주문 상태는 바꾸지 않는다(PL ORD-01) |

새 라이브러리는 없다.

---

## 0. 매장 로그인

### 경로

| 메서드 · 경로 | 토큰 | 하는 일 |
|---|---|---|
| `POST /pickup/pos/auth/store-login` | 공개 | 점포코드 + 매장 프로그램 비밀번호 → 세션 |
| `POST /pickup/pos/auth/erp-login` | 공개 | 웨일ERP 아이디 + 비밀번호 + 점포코드 → 세션 |
| `POST /pickup/pos/auth/refresh` | 공개 | 재발급 토큰 → 새 접근 토큰과 점포 정보(자동 로그인 재개도 이것) |
| `POST /pickup/pos/auth/logout` | store | 이 세션 종료 + 이 PC 종료 알림(3번 항목 규칙) |

### 요청 · 응답

```ts
class PosStoreLoginDto {
  storeCode: string;   // 대문자 · 앞뒤 공백 정리 뒤 ^ST[0-9]{6}$ 아니면 틀림과 같은 401(형식으로 존재를 가르지 않는다)
  password: string;    // 1~20자
  deviceUid: string;   // UUID — PC 식별값(처음 실행 때 만들어 저장)
  deviceName?: string | null; // Windows 컴퓨터 이름, 0~64자, 없으면 빈 값
}
class PosErpLoginDto {
  loginId: string; password: string; storeCode: string; deviceUid: string; deviceName?: string | null;
}
class PosSessionResponseDto {
  accountKind: 'STORE' | 'ERP';
  store: { storeId: number; storeCode: string; storeName: string };
  account: { adminAccountId: number; name: string | null; roleTypeCode: string } | null; // ERP 만, name 은 null 일 수 있다
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string | null;          // 재발급 응답에서만 null
  refreshTokenExpiresAt: string;
  subscription: { endDate: string | null; lastUsableAt: string | null; renewalNoticeDays: number | null }; // 「구독」 절, 재발급 응답에도(AE-1)
}
```

- 수명(결정 D-1 · E-1): 접근 토큰 **15분**. 재발급 토큰은 회전하지 않고, 점포번호 계정은 **마지막 사용 + 30일**(자동 로그인용으로 PC 에
  저장), 웨일ERP 계정은 **마지막 사용 + 1시간**(PC 에 저장하지 않고 메모리에만 — 프로그램을 다시 켜면 다시 로그인). 매장 프로그램은
  만료 전 미리 갱신 · 401 이면 한 번 갱신 뒤 재시도 · SSE 조용한 재연결 · 절전 복귀 때 갱신을 해야 한다(POS T17).
- 재발급 토큰은 `<sessionId>.<32바이트 base64url>`(관리자 웹 방식, 60자 안쪽). POS 요청 7.3 의 19번(자격 증명 관리자 2.5KB)에 걸리지
  않는다. DB 에는 sha256 만 저장한다.
- 재발급 응답은 `PosSessionResponseDto` 에서 `refreshToken` 만 null 인 모양(점포 이름이 바뀌었으면 새 값). `subscription` 도 포함한다 — 정보만,
  판정 없음(결정 AE-1).
- 로그인할 때 이 PC 의 `pos_devices` 행을 만들거나 `device_name` 을 고친다. 실행 ID 는 받지 않는다 — 첫 연결 신호가 정한다
  (3번 항목).

### 판정 순서

**점포번호 로그인** — 잠금(PC) → 점포 · 비밀번호 → 구독.

0. 점포코드당 10분에 30번을 넘으면 429(본문에 `lockExpiresAt` 없음) — 그 점포 모든 PC 에 걸린다(결정 R-1). PC 잠금을 PC 식별값만
   바꿔 피하는 것을 막는다. `ThrottlerGuard` 계정 축에 정규화한 `storeCode` 를 더하고 이 경로만 `@Throttle` 로 30 / 10분.
1. 이 PC(PC 식별값 `deviceUid`, 결정 S-1)의 잠금이 살아 있으면 비밀번호를 보지 않고 429 `LOGIN_LOCKED` + `lockExpiresAt`. 세지 않는다.
2. 점포가 없거나 삭제 · 폐점이면 가짜 해시로 scrypt 를 한 번 돌리고 401 `INVALID_CREDENTIALS`(실패로 센다).
3. 매장 프로그램 비밀번호가 없으면 403 `PASSWORD_NOT_SET`. 비교할 값이 없어 이 응답은 「그 점포코드가 있다」를 알린다 — 명세(ACC-07)가
   정한 문구라 받아들인다. 점포코드는 차례 번호라 원래 짐작할 수 있는 값이다.
4. 틀리면 이 PC 의 실패를 행 잠금 아래에서 센다. 5번째면 429, 아니면 401.
5. 맞으면 구독을 본다(「구독」 절, 로그인 때만 — 결정 H-2). 쓸 수 있는 마지막 시각이 지났으면 403 `NOT_SUBSCRIBED` — 비밀번호가 맞은
   뒤에만 알린다.
6. 성공: 이 PC 실패 횟수 0, 세션 발급. 처음 보는 PC 면 PC 행을 새로 만들고 그 `created_at` 이 첫 로그인 시각이다. 새 PC 알림(ACC-08)은
   다음 차례(결정 T-2)라 지금은 보내지 않는다.

**웨일ERP 로그인** — 관리자 웹 판정(잠금 → 아이디 · 비밀번호 → 계정 상태)을 `verifyCredentials` 로 그대로 쓰고 그 뒤에 점포를 본다.

1. 관리자 계정 잠금 · 틀림 · 탈퇴 · 삭제: 관리자 웹과 같은 401 · 429. 실패는 관리자 계정에서 센다(관리자 웹 잠금과 같은 횟수).
2. 미사용 · 소속 BP 탈퇴: 403 `ACCOUNT_UNAVAILABLE`(관리자 웹 문구).
3. 임시 비밀번호로 맞았거나 강제 변경 대상이면 403 `PASSWORD_CHANGE_REQUIRED` 「웨일ERP에서 비밀번호를 먼저 변경해 주세요」(결정 Q-1,
   POS SPEC-login 오류 표에 추가 필요). 실패로 세지 않는다.
4. 점포코드가 없거나 `canManageStore` 가 false 면 403 `STORE_NOT_MANAGED` 「이 계정으로 관리할 수 없는 점포입니다.」. 있는 점포인지
   가르지 않는다. 폐점 점포도 같은 403 이다. 플랫폼 계정(PM · PA)은 탭 BP 없이 부르면 관리 점포가 없어 여기서 막힌다 — 명세의 「BM · BA · FM · FA」와 같다.
5. 구독 확인(「구독」 절) → 403 `NOT_SUBSCRIBED`.
6. 성공: `admin_login_logs` 에 한 줄(로그인 경로가 POS 임을 가를 칸은 없다 — 지금은 그대로 기록), 점포 세션 발급. 관리자 웹 세션
   (`admin_sessions`)은 만들지 않는다.

**재발급** — 세션 · 해시 확인 → 점포(삭제 · 폐점이면 세션 종료 + 401 `SESSION_EXPIRED`) → ERP 세션이면 계정 사용 중 · 강제 변경 대상 아님 · 관리 점포 다시
확인(아니면 종료 + 401, 사유를 `revoke_reason` 에 기록) → 만료 연장(STORE 30일 · ERP 1시간). 구독은 재발급 때 보지 않는다(결정 H-2) — 구독이 끝난 점포의
세션은 배치가 끊는다. 재발급 토큰은 회전하지 않는다(직원 앱 · 관리자 웹과 같다).

**비밀번호 변경**(웨일ERP 점포 상세, 1팀에 요청 — 결정 G-2, 「협의 필요」) — 그 점포의 `STORE` 세션 전부 종료, 그 점포 PC 잠금 전부 해제(ACC-05). ERP 세션은
그대로다.

### 오류 코드

| HTTP | code | 문구(ACC-07) |
|---|---|---|
| 401 | `INVALID_CREDENTIALS` | ! 아이디와 비밀번호가 올바르지 않습니다. |
| 403 | `NOT_SUBSCRIBED` | 픽업오더를 구독한 점포만 사용할 수 있습니다. |
| 403 | `STORE_NOT_MANAGED` | 이 계정으로 관리할 수 없는 점포입니다. |
| 403 | `PASSWORD_NOT_SET` | 웨일ERP 점포 상세에서 매장 프로그램 비밀번호를 먼저 설정해 주세요. |
| 403 | `ACCOUNT_UNAVAILABLE` | 관리자 웹 `INACTIVE_MESSAGE` |
| 403 | `PASSWORD_CHANGE_REQUIRED` | 웨일ERP에서 비밀번호를 먼저 변경해 주세요 |
| 429 | `LOGIN_LOCKED` | 로그인이 잠겼습니다. 5분 뒤에 다시 시도해 주세요. (+ `lockExpiresAt`) |
| 429 | (없음) | 요청 한도(IP 축 · 점포코드당 10분 30번) — Nest 기본 본문. `lockExpiresAt` 유무로 가른다(직원 앱과 같다) |
| 401 | `SESSION_EXPIRED` | 재발급 토큰 만료 · 종료 · 비밀번호 변경 |

### 표 · 마이그레이션

- `pos_sessions` — `pos_session_id` PK, `store_id`(→ stores), `device_uid` uuid, `account_kind` enum(STORE · ERP),
  `admin_account_id`(→ admin_accounts, ERP 만 · CHECK 로 짝), `refresh_token_hash` 고유, `issued_at`, `last_used_at`, `expires_at`,
  `revoked_at`, `revoke_reason`(로그아웃 · 비밀번호 변경 · 구독 종료 · 점포 폐점 · 계정 사용 불가 · 관리 점포 제외, enum). 인덱스 (`store_id`) · (`admin_account_id`). 행을 삭제하지 않는다.
- `pos_devices` — 3번 항목 「표 · 마이그레이션」. 로그인이 행을 만든다.
- `pos_login_attempts`(PC 잠금) — PK (`store_id`, `device_uid`), `failed_count` 0~5 CHECK, `lock_expires_at`. 계정 행이 없는
  잠금이라 이 행을 `SELECT … FOR UPDATE` 로 잠그고 센다(없으면 `INSERT … ON CONFLICT`).
- 매장 프로그램 비밀번호 칸 — 1팀 협의(「협의 필요」 F).
- enum 을 만들면 같은 파일에 `COMMENT ON TYPE` 을 쓰고 `pnpm enums:generate`(규칙 6).

### 손댈 기존 코드

`auth.types.ts`(UserType · StoreUser · JwtPayload), `jwt-auth.guard.ts`(store 분기 · 허용 목록 규칙), `auth.decorators.ts`,
`admin-auth.service.ts`(`verifyCredentials` 떼어 내기 — 동작 변경 없음, 기존 spec 으로 확인), `throttle.ts`(계정 축에 `storeCode` 추가),
`jwt-secret.ts`(키 이름 인자), `.env.example`(`POS_JWT_SECRET`).

### 테스트

- 단위: 가드 — store 토큰이 `@UserTypes('store')` 경로 통과, `@UserTypes` 없는 경로 403, 종료 세션 401, admin · account 동작 그대로.
  점포번호 로그인 판정 순서(잠금 중 비밀번호 미확인 · 미설정 · 미구독은 비밀번호가 맞은 뒤 · 5번째 429), 웨일ERP 로그인(관리하지 않는 점포
  403, 미사용 403, 임시 비밀번호 403 `PASSWORD_CHANGE_REQUIRED`), 재발급(폐점 · 관리 점포 제외 401, ERP 1시간 · STORE 30일 연장),
  비밀번호 변경이 STORE 세션만 끊음. 가드 — 관리자 키로 서명한 `type: 'store'` 토큰 거부, `POS_JWT_SECRET` 이 없거나 짧으면 기동 실패.
  `toKstIso` 가 UTC 값을 `+09:00` 으로 바꿈(한국 0시 경계 포함).
- e2e(`test/pos-auth.e2e-spec.ts`): 두 로그인 응답 모양, 병렬 틀린 시도 8건에서 잠금이 걸림(행 잠금), 다른 PC 는 잠기지 않음, 웨일ERP 쪽
  잠금이 관리자 웹 로그인과 같은 횟수, 로그아웃 뒤 접근 토큰 401, store 토큰으로 관리자 경로(`GET /stores`) 403, 점포코드당 31번째
  요청 429(PC 식별값을 바꿔도), 응답 시각이 `+09:00`.

---

## 0-1. 구독 (결정 H-2)

### 정한 것

- 구독은 **로그인 때만** 본다(재발급 · 매 요청에는 보지 않는다). 구독이 끝난 점포는 **배치가** 그 점포 POS 세션을 끊는다.
- 구독 판정은 **날짜 기준** — 종료일 그날 끝까지 유효하다. 다만 그날 영업은 끝까지 하게 한다.
- **쓸 수 있는 마지막 시각** = 「종료일 다음 날 05:00(한국)」과 「종료일 영업의 등록 마감 시각(익일 마감이면 다음 날의 그 시각)」 가운데
  늦은 쪽. 로그인과 배치가 **같은 함수**를 쓴다.
- 종료일 3일 전부터 로그인 응답에 갱신 알림 일수를 포함하고, 매장 프로그램이 헤더 아래 띠 「구독 종료까지 n일」을 보인다(새 POS
  기능 → POS 명세 추가 필요).

### 3팀 구독 서비스를 부르는 자리

구독 표 · 서비스는 3팀이 만든다(「협의 필요」). `src/pos` 는 아래 모양 하나로만 부른다. **3팀 서비스가 생기기 전에는 모든 점포를 구독
중으로 보는 임시 구현**을 꽂는다(결정 AA-1) — `findEndDate` · `findEndDates` 는 늘 「구독 중 · 종료일 없음(무기한)」이라 배치는
아무 점포도 끊지 않는다. 그 구현에는 `// shortcut: 3팀 구독 서비스 전이라 모든 점포를 구독 중으로 본다, 파일럿 전에 3팀 구독 서비스로 교체`
주석을 달고, 아래 「파일럿 전 교체 목록」에 올린다. 무기한이면 `subscription` 은 `{ endDate: null, lastUsableAt: null, renewalNoticeDays: null }`.

```ts
// 3팀 구독 서비스에 요청할 모양(이름은 협의)
interface PickupSubscriptionReader {
  /** 그 점포의 픽업오더 구독 종료일(한국 날짜). 구독한 적 없으면 null. 시각까지 오는지는 3팀 확인 */
  findEndDate(storeId: number): Promise<{ subscribed: boolean; endDate: string | null }>;   // endDate null = 무기한
  /** 배치용 — 여러 점포를 한 번에. 없는 점포는 subscribed: false */
  findEndDates(storeIds: number[]): Promise<Map<number, { subscribed: boolean; endDate: string | null }>>;
}
```

### 함수

```ts
/** src/pos/subscription/subscription-rules.ts — 로그인 · 배치 공용. 순수 함수라 단위 테스트로 고정한다. */
export function lastUsableAt(endDate: string, closing: BusinessClosing | null): Date;
export function renewalNoticeDays(endDate: string, now: Date): number | null;   // 종료일까지 남은 날(결정 AC-1): 3 · 2 · 1 · 0, 그 밖에는 null
```

- `closing` 은 종료일 요일의 영업시간(`store_business_hours`) — 마감 시각과 익일 마감 여부. 1팀 표라 `StoreCatalogService` 에
  `findBusinessClosing(storeId, weekday)` 를 더해 읽는다(DC-PKTECH 「1팀 표는 한곳에서만 읽는다」).
- 정기 휴무 · 영업시간 없는 날은 05:00 만 본다. 24시간 영업인 날은 마감을 다음 날 00:00 으로 보아 마지막 시각이 다음 날 05:00 이다(결정 AD-1).
- n 은 종료일까지 남은 날이다(결정 AC-1) — 종료일 12-31 이면 12-28 은 3, 12-31 당일은 0. 0 이면 매장 프로그램이 「구독이 오늘 끝납니다」를
  보인다(POS 명세 추가).
- 로그인: 비밀번호(웨일ERP 는 관리 점포 확인까지)가 맞은 뒤 `now > lastUsableAt` 이거나 구독 없음이면 403 `NOT_SUBSCRIBED`.
- 로그인 응답 `subscription: { endDate, lastUsableAt, renewalNoticeDays }`. **재발급(자동 로그인 재개) 응답에도 같은 값을 포함한다**(결정 AE-1)
  — 며칠씩 켜 둔 PC 도 띠를 본다. 재발급은 정보만 주고 판정(403)은 하지 않는다(결정 H-2).

### 배치

- 1시간마다(`@nestjs/schedule` — 이미 쓰는 크론과 같다), `BatchLockService`(advisory lock)로 서버 여러 대에서도 한 번만 돈다. e2e 에서는
  다른 크론처럼 끈다(`test/e2e-env.ts`).
- 대상: **살아 있는 `pos_sessions`(종료 안 됨 · 만료 안 됨)가 있는 점포**. 그 점포들의 구독을 `findEndDates` 로 한 번에 읽고, 구독 없음이거나
  `lastUsableAt` 이 지난 점포만 처리한다. 날짜 창으로 선택하지 않는다 — 배치나 서버가 며칠 멈췄다 돌아와도 끊을 점포가 그대로 대상이고, 재발급이
  구독을 보지 않으므로 날짜 창에서 벗어난 점포의 세션이 끝없이 연장되는 일이 없다. 대상 수는 「지금 POS 를 쓰는 점포 수」라 작다.
- 처리(점포마다 한 트랜잭션): `pickup_store_settings` 행 잠금 → 주문받기 OFF → 그 점포의 살아 있는 `pos_sessions` 전부 종료
  (`revoke_reason = SUBSCRIPTION_ENDED`) → 그 점포 `pos_devices` 를 종료로 표시하고 점포 `last_heartbeat_at` 을 비운다. 가드가 매 요청 세션을
  보므로 끊는 즉시 접근 토큰도 401 이다.
- 한 점포가 실패해도 나머지는 처리하고, 다음 차례에 다시 한다. 1시간 주기라 실제로 끊기는 때는 마지막 시각 뒤 최대 1시간이다.
- 연장으로 종료일이 늦춰진 점포는 처리 직전 `findEndDate` 로 다시 확인해 거른다(배치가 들고 있던 목록만 믿지 않는다).
- 배치가 세션을 읽은 뒤 새로 로그인한 세션은 다음 차례에 잡힌다. 로그인 자체가 `lastUsableAt` 을 보므로 구독이 끝난 점포에는 새 세션이 생기지 않는다.

### 테스트

- 단위: `lastUsableAt` — 마감 22:00 → 다음 날 05:00, 익일 02:00 마감 → 05:00, 익일 06:00 마감 → 06:00, 정기 휴무 → 05:00. `renewalNoticeDays` 경계.
  로그인이 마지막 시각 직전 통과 · 직후 403.
- 단위: 24시간 영업 종료일 → 다음 날 05:00, `renewalNoticeDays` 3 · 0 · 4일 전 null, 임시 구현이 무기한 · 빈 목록.
- e2e: 배치가 사흘 멈췄다 돌아온 경우(종료일이 나흘 전인 점포의 세션이 재발급으로 살아 있음) — 그 점포 세션을 끊는다. 배치가 끝난 점포 세션만 끊고 주문받기를 끔, 연장된 점포는 그대로, 끊긴 뒤 접근 토큰 401 · 재발급 401(구독 서비스를 가짜로 바꿔 돌린다),
  재발급 응답의 `subscription`.

### 파일럿 전 교체 목록

| 무엇 | 지금 | 교체 |
|---|---|---|
| 구독 확인 | 임시 구현 — 모든 점포 구독 중, 배치는 아무도 끊지 않음(`shortcut:` 주석) | 3팀 구독 서비스(`PickupSubscriptionReader`) |

---

## 1. 주문 설정

### 경로

| 메서드 · 경로 | 하는 일 |
|---|---|
| `GET /pickup/pos/order-settings` | 지금 값 |
| `PATCH /pickup/pos/order-settings` | 보낸 칸만 저장(POS 요청 8.2 의 6번 — 전체 저장은 다른 PC 가 바꾼 번호대를 되돌린다) |

### 요청 · 응답

```ts
class OrderSettingsResponseDto {
  autoCancelMinutes: number;        // 5~30, 5분 단위
  minPickupMinutes: number;         // 5~30, 5분 단위
  pickupNumberRange: { start: number; end: number };          // 오늘 쓰는 번호대
  nextPickupNumberRange: { start: number; end: number; startsOn: string } | null; // 내일 0시부터 쓸 값, 바뀐 게 없거나 바로 적용했으면 null
  updatedAt: string | null;       // 설정 행이 없으면 null(2026-12-24 사용자). 신호 · 종료 · 로그아웃이 행을 먼저 만든 점포는 null 이 아니다
}
class PatchOrderSettingsDto {
  autoCancelMinutes?: number; minPickupMinutes?: number;
  pickupNumberRange?: { start: number; end: number };
}
```

- 행이 없으면 기본값으로 답하고(행은 만들지 않는다), 저장할 때 `INSERT … ON CONFLICT` 로 만든다. 행을 만들어도 주문받기는 OFF 다.
- 저장은 `pickup_store_settings` 행을 잠그고 한다. 번호대(2026-12-24 사용자): 그 점포의 오늘(한국 날짜) `pickup_number_counters` 행이
  없으면(픽업번호가 하나도 안 나감) 적용일은 오늘이고 — 설치한 날 · 문 열기 전에 정한 번호대를 그날부터 쓴다 — 있으면 내일이다.
  적용일 전날의 번호대를 `pickup_number_*` 에 저장하고(지난 `next_*` 가 현재 값이 된다), 보낸 값이 그 번호대와 같으면 `next_*` 를
  비우고, 다르면 `next_*` = 보낸 값 · 적용일. 바로 적용해도 0시 뒤에 늦게 발급되는 어제 결제는 옛 번호대를 쓴다. 저장과 그날 첫 결제가 겹치면 그 결제가 옛 번호대의 번호를 받을 수 있고, 그
  발급이 새 번호대 결제보다 뒤에 오면 번호가 시작 번호로 돌아가 같은 픽업번호가 다시 나갈 수 있다(받아들인 한계 — 2026-12-24 사용자
  결정, 주문 쪽에 잠금을 더하지 않는다).
- 자동 취소 시간은 바꾼 뒤 결제된 주문부터 쓰인다 — `completePayment` 가 결제 때 `auto_cancel_at` 을 정한다(코드 확인함).
- 응답은 저장 뒤의 전체 값(POS 는 저장 뒤 다시 읽는 단계를 줄일 수 있다).

### 오류

400 — 분이 5~30 · 5분 단위가 아님(「5분부터 30분까지 5분 단위로 정해 주세요.」, 2026-12-24 사용자), 번호대가 1~9999 · 시작 < 끝 · 100개 이상이 아님(문구는 POS 화면 문구 「1부터 9999 사이로 정해
주세요.」 · 「시작 번호는 끝 번호보다 작아야 합니다.」 · 「100개 이상으로 정해 주세요.」), 빈 본문(「저장할 값을 보내 주세요.」, 2026-12-24 사용자). DB CHECK 와 같은 범위라 500 이 되지 않는다.

### 권한 · 표

store 토큰, 두 계정 모두(S-ACSETG · S-ACPNUM). 표 `pickup_store_settings`(마이그레이션 없음).

### 테스트

- 단위: 번호대 접기(지난 `next_*` → 현재, 적용일 전날과 같은 값 → `next_*` 비움), 오늘 번호가 안 나갔으면 적용일은 오늘, 0시 경계(한국 23:59 · 00:00), 범위 검사.
- e2e: 행 없는 점포 GET 기본값, 부분 PATCH 가 다른 칸을 건드리지 않음, 번호대 저장이 첫 결제 전이면 그날부터 새 번호대 · 결제 뒤면 오늘은 옛 번호대, 내일은 새 번호대
  (`issueNumbers` 로 확인).

---

## 2. 메뉴 품절

### 경로

| 메서드 · 경로 | 하는 일 |
|---|---|
| `GET /pickup/pos/menu` | 품절상품 추가 팝업용 — 이 점포에 오늘 보이는 상품 · 옵션과 카테고리 |
| `GET /pickup/pos/sold-out-items` | 품절 목록(최근 것이 위) |
| `POST /pickup/pos/sold-out-items` | 여러 개를 일시품절로 추가. 이미 품절이면 건너뛴다 |
| `PATCH /pickup/pos/sold-out-items` | 한 항목의 표시방식(일시품절 · 숨김) 변경 |
| `DELETE /pickup/pos/sold-out-items` | 한 항목 삭제(다시 판매) — 대상은 쿼리 |

### 요청 · 응답 (대상 모양은 「협의 필요」 K — 사용자 의견 K-1)

```ts
// K-1(사용자 의견, 협의 필요): 상품은 { productId }, 옵션은 { optionProductId } — 그 점포에서 그 옵션 상품을 쓰는 모든 상품의 옵션 줄을 함께 바꾼다.
// K-2: 옵션도 { productId, productOptionId }.
type SoldOutTarget = { productId: number } | { optionProductId: number };
class PosMenuResponseDto {
  categories: { categoryId: number; name: string }[];
  products: { productId: number; name: string; categoryIds: number[]; priceAmount: number }[];
  options: { optionProductId: number; name: string; extraPriceAmount: number }[];   // K-1: 옵션 상품 단위로 한 줄
}
class SoldOutItemDto extends SoldOutTarget { name: string; productName: string; mode: 'SOLD_OUT' | 'HIDDEN'; updatedAt: string }
class AddSoldOutItemsDto { items: SoldOutTarget[] }            // 1~100개
class AddSoldOutItemsResponseDto { added: SoldOutItemDto[]; skipped: SoldOutTarget[] }
class ChangeSoldOutModeDto extends SoldOutTarget { mode: 'SOLD_OUT' | 'HIDDEN' }
```

### 칸 대응 (「협의 필요」 L)

| POS | DB(`store_product_settings` · `store_product_service_settings`) |
|---|---|
| 일시품절 | `is_sold_out = true`, `PICK_UP_ORDER` 판매 여부 true(또는 행 없음) |
| 숨김 | `PICK_UP_ORDER` 의 `is_on_sale = false` |
| 삭제 | `is_sold_out = false`, `PICK_UP_ORDER` 판매 여부 행 삭제 |

- 쓰기는 raw `INSERT … ON CONFLICT (store_id, product_id, product_option_id)` — 고유 제약이 SQL 에만 있어 Prisma `upsert` 를 쓸 수 없다
  (`okf/domain/team1-physical-schema.md`). 옵션 줄은 `productOptionId` 를 명시적으로 `null` 로 설정한다(`undefined` 면 모든 옵션 줄이 변경된다).
- `updated_by` 는 「협의 필요」 J. 품절 · 숨김은 웨일ERP 와 같은 데이터라 고객 앱 · 결제 전 확인(`order-rules.ts`)이 그대로 따른다.
- 메뉴 목록은 `StoreCatalogService.listStoreMenu(store, now)` — 지금 `findProducts` 의 노출 조건(상품 리스트 · 매핑 · 카테고리 · 사용 여부)을
  상품 id 목록 없이 돈다. 숨김 상품도 목록에 포함한다(숨김을 풀 수 있어야 해서) — 노출 조건에서 판매 여부 하나만 빼고 본다.
- 이미 결제한 주문에는 영향이 없다(Q43).
- K-1 이면 옵션 상품 품절 뒤 **새로 붙는 옵션 줄**(1팀 상품 수정으로 그 옵션 상품을 쓰는 상품 옵션이 늘어남)도 품절이어야 한다. 줄마다
  기록하면 새 줄은 판매 중이 되므로, 옵션 상품 단위로 따로 기록할지 · 상품 저장 때 따라 바꿀지 1팀과 같이 정한다(「협의 필요」 K).

### 오류

400 형식 · 개수, 404 `MENU_NOT_FOUND` — 이 점포 메뉴가 아닌 대상(추가는 하나라도 있으면 아무것도 저장하지 않고 404, 어느 것인지
`targets` 로 준다 — POS 요청 7.2 의 6번 「없는 상품 코드를 보냈을 때의 응답」). 삭제할 대상이 품절이 아니면 204(이미 판매 중).

### 권한 · 표

store 토큰. 두 계정 모두(S-SOREGI 결정, 기획 답 대기 Q58). 표: 1팀 `store_product_settings` · `store_product_service_settings`
(「협의 필요」 I · J 에 따라 1팀 마이그레이션이 생길 수 있다).

### 테스트

- 단위: 대응표 세 가지, 추가의 건너뛰기, 옵션 줄 `null` 필터.
- e2e: 추가 → 고객 쪽 `StoreCatalogService.findProducts` 가 품절 · 숨김으로 읽음, 삭제 → 다시 판매, 다른 점포 상품 404, 같은 요청 두 번.

---

## 3. 연결 신호 · 주문받기

### 규칙 (PL-ORDPAY ORD-07 · S-SYACPT, 2026-12-23 재영 결정)

- 켜져 있는 PC = 1분 안에 신호를 보냈고 종료를 알리지 않았으며 마지막 실행 ID 가 있는 PC. 재로그인해 첫 신호 전인 PC 는 세지 않는다 — 그래서
  A 가 재로그인한 직후 B 가 새로 켜지면 OFF 다.
- 신호의 실행 ID 가 그 PC 의 마지막 실행 ID 와 다르면(처음 보는 PC 포함) 새로 켜진 것 — 켜져 있는 **다른** PC 가 없으면 주문받기 OFF 저장.
  같으면 그대로.
- 로그아웃 · 종료 알림 — 켜져 있는 다른 PC 가 없으면 바로 OFF.
- 모든 PC 가 끊겨도 바꾸지 않는다. 주기 작업 없음.
- 응답에는 위 규칙을 처리한 뒤의 **저장된** 주문받기 값.
- 「자동으로 꺼진 이유」(`autoOffReason`): 신호 · 켜기/끄기 응답에 저장값을 넣는다. 켜기 · 끄기는 이유를 비우고, 켜기는 미접수 횟수도 0 으로
  한다. 신호 · 새 실행의 OFF · 종료 · 로그아웃은 둘 다 바꾸지 않는다. 칸은 #400 의 마이그레이션에 있다(2026-12-24 사용자).
- 종료 알림은 `{ runUid }` 를 받고 그 PC 의 마지막 실행 ID 와 같을 때 PC 를 닫는다(2026-12-24 사용자). 옛 실행의 늦은 알림이 새 실행을 닫지 않게 한다. 다르면 그 실행을 끝난 실행에 넣고, 첫 신호 전(마지막 실행 ID 없음)이고 더 나중의 살아 있는 접속이 없으면 PC 도 닫는다(2026-12-24 사용자).
- 로그아웃은 접속을 끝내는 트랜잭션에서 종료와 같은 처리를 한다. 요청 모양은 그대로다. 그 점포 · 그 PC 에 더 나중에 만든 살아 있는 접속이 있으면 PC 를 닫지 않는다(2026-12-24 사용자).
- 연결 신호 · 켜기/끄기 · 종료는 `pickup_store_settings.updated_at` 을 바꾸지 않는다(2026-12-24 사용자).
- 주문받기 상태 조회 GET 은 만들지 않는다 — 연결 신호 응답이 저장값을 준다(결정 V-1, pickup S-SYACPT 의 미정 질문을 닫을 수 있다).

### 경로

| 메서드 · 경로 | 하는 일 |
|---|---|
| `POST /pickup/pos/heartbeats` | 연결 신호(15~20초마다) |
| `PUT /pickup/pos/accepting-orders` | 주문받기 켜기 · 끄기. 신호로도 친다 |
| `POST /pickup/pos/devices/current/close` | 프로그램 종료 알림 — 이 세션의 PC(로그아웃은 `/pickup/pos/auth/logout` 이 같은 일을 한다) |

```ts
class HeartbeatDto { runUid: string }              // UUID. PC 식별값은 받지 않고 세션 값을 쓴다
class SetAcceptingOrdersDto extends HeartbeatDto { isAcceptingOrders: boolean }
class AcceptanceResponseDto {
  isAcceptingOrders: boolean;   // 저장값(계산한 영업중 여부가 아님)
  autoOffReason: 'UNACCEPTED_STREAK' | null;   // 저장값. 사람이 켜거나 끄면 null
  serverTime: string;           // POS 요청 8.3 의 24번 — 시계 보정
}
```

### 처리

- 모든 판단은 `pickup_store_settings` 행을 `FOR UPDATE` 로 잠그고 한다(행이 없으면 만든다). 주문과 같이 잠글 때는 늘 주문 → 설정 순서
  (걷어 낸 코드의 규칙, 백엔드의 자동 취소와 같은 순서를 맞춘다).
- 신호마다 PC 행의 `last_heartbeat_at` 과 점포 `pickup_store_settings.last_heartbeat_at`(결제 전 30초 확인 · 고객 앱 영업중 계산이
  읽는 값)을 고친다. 종료 알림이 오면 점포 값을 닫히지 않았고 마지막 실행 ID 가 있는 다른 PC 의 가장 늦은 신호로 다시 계산한다 — 아니면 한 대만 있던 점포가 종료한 뒤
  30초 동안 결제가 통과한다.
- **PC 는 세션의 `pos_sessions.device_uid` 로 정한다.** 요청에서 PC 식별값을 받지 않는다. 로그인 때 받은 값이 세션에 기록돼 있고, 요청 값을
  믿으면 한 PC 의 토큰으로 다른 PC 를 종료로 표시하거나 「새 실행」으로 읽혀 점포 주문받기를 끌 수 있다. 요청에 남길 까닭은 찾지 못했다 — PC 가
  저장한 식별값을 잃으면 다시 로그인하므로(자동 로그인 토큰도 같이 잃는다) 세션과 PC 가 어긋날 일이 없다. 실행 ID 는 세션에서 알 수 없다(자동
  로그인 재개는 같은 세션의 새 실행이다) — 그래서 요청으로 받는다.
- 늦게 온 요청: 종료를 알린 실행(`closed_at` 이 있는 같은 실행 ID, 또는 `ended_run_uids` 에 있는 실행)의 신호 · 켜기 · 끄기는 아무것도
  저장하지 않고 409 `RUN_ENDED` 로 답한다. 매장 프로그램은 새 실행 ID 를 만들어 다시 보낸다. 잠금을 기다리는 사이 접속이 끝났으면 401
  이다(2026-12-24 사용자). 새로 로그인하면 앞 실행 ID 를 `ended_run_uids`(최근 20개)에 더한다 — 늦게 온 옛 실행 신호가 「새 실행」으로 읽혀 점포를
  끄지 않게 한다(`cf97ea44` 에서 겪은 문제).
- 매장 프로그램이 지킬 것: PC 마다 하나만 실행한다(둘이 살아 있으면 서로의 실행을 끝내 409 와 OFF 가 되풀이된다). 새 실행 ID 로 회복한 뒤 곧바로
  또 409 면 자동 재전송을 멈춘다(화면에 보일 것은 WHALEERPPO-64). 실행 ID 는 프로그램 안에서 하나를 함께 쓰고, 409 를 받은 요청의 `runUid` 가
  지금 ID 와 같을 때만 새로 만든다 — 이미 바뀌었으면 지금 ID 로 다시 보낸다. 서버는 409 때 점포 · 접속 id 를 warn 으로 기록한다.
- 켜기는 다른 조건을 보지 않는다(품절 · 밀린 주문 확인은 매장 몫, S-ACTOGL).
- 부하: PC 한 대가 15초마다 행 잠금 하나와 UPDATE 두 번. 점포 수 × PC 수 / 15초. 한도(throttle)는 걸지 않는다.

### 오류

400 `runUid` 형식. 409 `RUN_ENDED` 끝난 실행의 신호 · 켜기 · 끄기(종료 알림에는 없다). 401 `SESSION_EXPIRED` 잠금을 기다리는 사이 끝난 접속의
신호 · 켜기 · 끄기. PC 행은 로그인이 만들고 세션이 가리키므로 「없는 PC」 오류는 없다.

### 표 · 마이그레이션

로그인 절과 같은 마이그레이션(작업 차례 2)에서 만든다:

```sql
CREATE TABLE "pos_devices" (
  "store_id" INTEGER NOT NULL,                 -- → stores
  "device_uid" UUID NOT NULL,                  -- PC 식별값
  "device_name" TEXT NOT NULL DEFAULT '',      -- Windows 컴퓨터 이름(새 PC 알림 · 관리용), 64자
  "last_run_uid" UUID,                         -- 첫 신호 전에는 NULL
  "ended_run_uids" UUID[] NOT NULL DEFAULT '{}',
  "last_heartbeat_at" TIMESTAMPTZ(3),
  "closed_at" TIMESTAMPTZ(3),                  -- 로그아웃 · 종료를 알린 시각, 새 실행의 신호가 오면 비운다
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),   -- 그 점포에 이 PC 가 처음 로그인한 시각(새 PC 알림이 나중에 쓴다)
  CONSTRAINT "pos_devices_pkey" PRIMARY KEY ("store_id", "device_uid")
);
```

CHECK: `device_name` 길이, `cardinality(ended_run_uids) <= 20`. 「자동으로 꺼진 이유」 · 미접수 연속 횟수 칸은 `pickup_store_settings` 에 있다(#400, 「협의 필요」 U 가 정해졌다). `pos_*` 표 셋은 한 마이그레이션이다.
고객 앱 영업중 계산(점포 목록 등)은 `is_accepting_orders && last_heartbeat_at 1분 안` 으로 점포 행 하나만 읽으면 된다 — PC 표를 읽지 않는다.

### 테스트

- 단위: 판정 표 — 새 실행 · 다른 PC 없음 → OFF, 새 실행 · 다른 PC 켜짐 → 그대로, 같은 실행 → 그대로, 종료 알림 · 다른 PC 없음 → OFF,
  종료한 실행의 늦은 신호 409, 옛 실행(ended)의 늦은 신호 409, 1분 경계(59.9초 · 60초).
- e2e(걷어 낸 `test/pickup-store-acceptance.e2e-spec.ts` 를 바탕으로): PC 두 대 시나리오, 모든 PC 끊김 뒤 같은 실행 복귀 → 저장값 그대로,
  다른 실행 복귀 → OFF, 종료 뒤 결제 전 확인이 막힘, 병렬 신호(두 PC 동시 첫 신호에서 OFF 가 한 번만 판정).

---

## 4. 매장 정보

### 다시 쓸 수 있는가

- `PUT /stores/:id` · `PUT /stores/:id/notice` 를 그대로 부를 수는 **없다.** 관리자 토큰 · 메뉴 권한 · `@TargetBp()` 를 요구하고,
  `PUT /stores/:id` 는 전체 양식(보내지 않은 칸은 비움)이라 POS 가 소개만 보내면 영업시간 · 층별 정보까지 비워진다.
- 서비스 단계에서는 다시 쓴다: `StoreManagementService` 의 공지 쓰기(`writeNotice` — 행 잠금 · 같은 값 건너뛰기 · 「점포 공지」 이력 ·
  `updated_at` 을 건드리지 않는 raw SQL)와 `update` 안의 소개 · 편의시설 쓰기(같은 값이면 건너뛰고 「점포 소개」 · 「편의시설」 이력)를
  호출자(관리자 id 또는 점포 세션)를 받는 함수로 떼어 내고, 관리자 웹 경로와 POS 경로가 같이 부른다. 폐점 · 소속 BP 미사용 409 규칙도
  같다.
- **규칙이 서로 달라 「협의 필요」 M · N · O · P 의 결론이 먼저다.** 아래는 「웨일ERP 칸을 그대로 쓰는」 쪽으로 적은 제안이다.

### 경로

| 메서드 · 경로 | 하는 일 |
|---|---|
| `GET /pickup/pos/store-info` | 소개 · 공지 · 편의시설과 선택지 |
| `PUT /pickup/pos/store-info` | 전체 저장(POS 화면은 [저장] 한 번에 셋을 보낸다) |

```ts
class PosStoreInfoDto {
  introduction: string;                        // 필수, 「협의 필요」 M 의 한도
  notice: { content: string; startDate: string; endDate: string } | null;   // 「협의 필요」 N 에 따라 바뀐다
  amenities: string[];                         // 「협의 필요」 O — 제안은 store_amenity 값
  isAmenitiesVisible?: boolean;                // 「협의 필요」 P
}
class PosStoreInfoResponseDto extends PosStoreInfoDto {
  amenityGroups: { name: string; values: { value: string; label: string }[] }[];  // 화면이 그대로 그린다
}
```

- 글자 수는 보이는 글자(grapheme) 하나를 1자로 센다 — `Intl.Segmenter`(Node 내장, 새 라이브러리 아님). 줄바꿈은 CRLF → LF 로 바꾼 뒤
  센다(점포 공지와 같다). 지금 웨일ERP 쪽은 `char_length`(코드 포인트)라 이모지 하나가 2자 이상이 될 수 있다 — 같은 칸을 두 기준으로 세면
  POS 에서 통과한 글이 DB CHECK 에서 500 이 될 수 있어, 서버 검사를 grapheme 기준으로 하되 DB 한도보다 작은 값만 받는다.
- 저장은 점포 행을 잠그고 한다. 소개 · 편의시설이 바뀌면 `stores.updated_at` 을 올린다 — 관리자 웹 수정 화면이 POS 저장을 모르고 덮어쓰지
  않게 409 로 알리기 위해서다. 공지는 웨일ERP 처럼 `updated_at` 을 건드리지 않는다. 이력 `changed_by` 는 ERP 계정이면 관리자 id, 점포번호
  계정이면 NULL(「협의 필요」 J 와 같이 정한다).
- 영수증 머리의 점포 정보(점포명 · 전화 · 주소 · 대표자 · 사업자번호)는 이 경로가 아니라 주문 상세(5번)의 주문 시점 값으로 준다 — 주문에
  이미 복사돼 있고(PL ORD-20), 그 뒤 점포 정보가 바뀌어도 영수증은 주문 때 값이어야 한다.

### 오류

400 형식 · 한도, 409 `STORE_CLOSED` · `BP_UNAVAILABLE`(웨일ERP 점포 저장과 같은 규칙).

### 표

1팀 `stores`(`introduction` · `notice_*`), `store_amenities`, `store_change_histories`. 「협의 필요」 N · P 에 따라 1팀 마이그레이션(칸 추가)이 생긴다.

### 테스트

- 단위: grapheme 세기(합친 이모지 1자, 줄바꿈 1자), 같은 값 저장이 이력을 쓰지 않음, 떼어 낸 함수로 바꾼 뒤 `store-management.service.spec`
  이 그대로 통과.
- e2e: POS 저장 → 관리자 웹 상세에 같은 값, POS 저장 뒤 관리자 웹이 옛 `updatedAt` 으로 `PUT /stores/:id` → 409, 폐점 점포 409.

---

## 5. 주문내역

### 경로

| 메서드 · 경로 | 하는 일 |
|---|---|
| `GET /pickup/pos/orders` | 최근 한 달 목록 · 탭별 건수 · 합계 |
| `GET /pickup/pos/orders/{orderId}` | 상세 — 결제 · 취소 · 환불 · 재제조 · 영수증 점포 정보 · 누적 주문 수 |

### 목록

```ts
class PosOrderListQueryDto {
  from: string; to: string;        // YYYY-MM-DD 한국 날짜, to 포함. 한 달 전 같은 날 ~ 오늘 밖이면 400
  tab?: 'ALL' | 'WAITING_ACCEPTANCE' | 'PREPARING' | 'READY' | 'PICKED_UP' | 'CANCELED';  // 기본 ALL
  q?: string;                      // 있으면 기간을 무시하고 최근 한 달 전체
  page?: number;                   // 1부터
  pageSize?: 20 | 50 | 100;        // 기본 50 (HST-07)
}
class PosOrderListResponseDto {
  items: { orderId: number; orderNumber: string; pickupNumber: number; status: PosOrderStatus;
           maskedCustomerName: string; menuNames: string[]; paymentAmount: number; paidAt: string }[];
  total: number;                   // 이 탭의 건수
  counts: Record<Tab, number>;     // 기간 · 검색 기준 탭별 건수
  summary: { amount: number; excludedCancelCount: number };   // HST-06
}
type PosOrderStatus = 'WAITING_ACCEPTANCE' | 'PREPARING' | 'READY' | 'PICKED_UP'
                    | 'STORE_CANCELED' | 'CUSTOMER_CANCELED' | 'REFUNDED';
```

- 대상: 이 점포, `paid_at` 이 있는 주문(결제 대기 · 결제 실패 제외). 기간은 결제 시각의 한국 날짜.
- 상태: DB 상태 그대로, 다만 취소 주문의 환불이 `COMPLETED` 면 `REFUNDED`. `CANCELED` 탭 = 매장취소 · 고객취소 · 환불.
- 정렬: `paid_at` 최신순, 마지막에 `pickup_order_id`(목록 규칙). `findMany` 와 `count` 같은 `where`, `$transaction`.
- 검색: 숫자만(`#` 앞머리 허용). 16자리 → 주문번호, 4자리 → 휴대전화 끝 4자리 또는 픽업번호, 그 밖 → 픽업번호. 고객명 검색 없음.
  검색어는 로그에 기록하지 않는다.
- 합계: `ALL` 과 진행 탭은 취소 · 환불을 뺀 결제금액 합, `CANCELED` 탭은 취소 · 환불 결제금액 합, `excludedCancelCount` 는 `ALL` 에서만.
- 인덱스 `pickup_orders_store_id_status_paid_at_idx` 로 한 점포 한 달을 읽는다. 끝 4자리 검색은 그 범위 안의 문자열 비교라 새 인덱스는
  만들지 않는다.

### 상세

```ts
class PosOrderDetailDto {
  orderId: number; orderNumber: string; pickupNumber: number; status: PosOrderStatus;
  paidAt: string; arrivalAt: string; autoCancelAt: string | null; updatedAt: string;   // updatedAt 은 ms, SSE 와 같은 값
  statusTimes: { acceptedAt: string | null; readyAt: string | null; pickedUpAt: string | null };
  requestNote: string | null;
  customer: { maskedName: string; phoneLast4: string; orderCount: number };
  items: { orderItemId: number; productName: string; quantity: number; unitPriceAmount: number; optionsAmount: number;
           lineAmount: number; isTaxFree: boolean;
           options: { optionSetName: string; optionName: string; quantity: number; addedAmount: number }[] }[];
  payment: { itemsAmount: number; discountAmount: number; discounts: []; paymentAmount: number;
             taxableAmount: number; vatAmount: number; taxFreeAmount: number;
             method: 'CARD' | 'KAKAO_PAY' | 'NAVER_PAY' | 'TOSS_PAY';
             approvalNumber: string | null; approvedAt: string | null; tid: string | null;
             card: { cardName: string | null; maskedNumber: string | null; installmentMonths: number | null;
                     acquirerName: string | null } | null };   // 신용 · 체크 구분은 1차에서 뺀다(결정 X-1)
  cancel: { canceledAt: string; actor: 'STORE' | 'CUSTOMER' | 'SYSTEM'; reason: string; refundedAt: string | null } | null;
  remakes: { createdAt: string; reason: string; faultType: 'STORE_FAULT' | 'CUSTOMER_MISTAKE';
             items: { orderItemId: number; quantity: number }[] }[];
  receiptStore: { storeName: string; storePhone: string | null; storeAddress: string | null;
                  bizRegistrationNumber: string | null; bizCeoName: string | null };   // 주문 시점 값
}
```

- 결제: 그 주문의 `APPROVED` 결제 한 건. 카드번호는 이니시스가 가린 값 그대로. `discounts` 는 1차에 늘 빈 배열(할인 없음).
- 옵션 금액은 `added_amount`(MNU-05 — 다시 셈하지 않는다).
- 이름 가림(박*준)과 끝 4자리는 서버가 만든다. 가림 함수는 `src/common/personal-data-mask.ts` 에 더한다(이름 가림 함수가 아직 없다).
- 누적 주문 수: 같은 고객 · 같은 점포의 결제된 주문 가운데 이 주문 결제 시각까지, 취소 · 환불 제외(HST-08). 인덱스
  `pickup_orders_customer_id_paid_at_idx`.
- 없음 · 다른 점포 · 한 달보다 오래됨: 하나의 404 `ORDER_NOT_FOUND`(POS 요청 3.7 「찾을 수 없을 때의 응답」).
- 상세 · 목록의 「매장 화면 주문 모양」 변환은 SSE · 처리할 주문과 같은 함수를 쓴다(「협의 필요」 W).

### 표

`pickup_orders` · `pickup_order_items` · `pickup_order_item_options` · `pickup_payments` · `pickup_refunds` · `pickup_claims` ·
`pickup_claim_items`. 마이그레이션 없음.

### 테스트

- 단위: 상태 대응(환불 완료 → REFUNDED, 환불 실패 → 매장취소 그대로), 검색어 해석, 기간 경계(한 달 전 같은 날 포함 · 그 전날 400,
  한국 0시), 합계 · 제외 건수, 이름 가림.
- e2e: 결제 대기 주문 제외, 다른 점포 주문 404, 페이지 넘김(`{ items: [], total }`), 끝 4자리 검색이 기간을 무시, 상세의 결제 · 옵션 금액,
  누적 주문 수에서 취소 제외.

---

## POS 모의 서버(src/shared/api)와 다른 곳

| 곳 | 모의 서버가 가정한 것 | 이 설계 |
|---|---|---|
| 공통 | 오류는 클래스 · `{ code, message }` | `{ statusCode, message, error, code }` — `code` 로 가른다 |
| 공통 | 시각은 ms 숫자 또는 +09:00 | ISO `+09:00` 문자열(결정 Y-2), 날짜는 `YYYY-MM-DD` |
| 공통 | 경로 버전 `/v1` | 없음(결정 Z-1). 접두어 `/pickup/pos` |
| 로그인 | `accountType: "store" \| "master"` | `accountKind: 'STORE' \| 'ERP'` |
| 로그인 | `store.id` 문자열 | `store.storeId` 숫자 · `storeCode` · `storeName` |
| 로그인 | `loginWithMaster(erpId, …)` | `loginId` |
| 로그인 | 요청에 `deviceName` 만 | `deviceUid`(UUID) 추가 — 잠금 · PC 행 기준(결정 S-1, POS T17) |
| 로그인 | `expiresIn` 초 | `accessTokenExpiresAt` · `refreshTokenExpiresAt` |
| 로그인 | `resume(refreshToken)` → Session | `POST /pickup/pos/auth/refresh` → 같은 모양(재발급 토큰은 null) |
| 로그인 | 웨일ERP 계정은 재발급 토큰 없음 | 재발급 토큰을 준다 — PC 에 저장하지 않고 메모리에만(결정 E-1) |
| 로그인 | 구독 정보 없음 | `subscription`(종료일 · 마지막 시각 · 갱신 알림 n일) |
| 로그인 | 오류 6종 | `PASSWORD_CHANGE_REQUIRED` 추가(결정 Q-1) |
| 주문 설정 | `arrivalMinMinutes` | `minPickupMinutes`(DB · 고객 쪽 이름) |
| 주문 설정 | `pickupRange`(저장값) · `activePickupRange`(오늘) | `pickupNumberRange`(오늘) · `nextPickupNumberRange`(내일부터, 없으면 null) |
| 주문 설정 | `save(전체)` → void | `PATCH` 부분 저장 → 저장 뒤 전체 값 |
| 주문받기 | `setAcceptingOrders(bool)` → void | `PUT` 에 `runUid` 포함(PC 는 세션에서) → 저장값 · `serverTime` |
| 주문받기 | `sendHeartbeat()` 본문 없음, `serverTime` ms | `runUid` 필수(PC 는 세션에서), 응답에 저장값 · `autoOffReason` · `serverTime`(`+09:00`) |
| 주문받기 | `getAcceptingOrders()` | 없음 — 신호 응답으로 대신(결정 V-1) |
| 주문받기 | 끊기면 서버가 OFF, 이어지면 직전 상태 | 끊겨도 저장값 그대로(2026-12-23 재영) — 모의 서버 동작을 바꿔야 한다 |
| 품절 | 대상은 코드 문자열(`M001` · `O001`) | `productId` · `optionProductId`(K-1 일 때, 협의 필요) |
| 품절 | 옵션은 상품과 관계없는 한 줄 | K-1 이면 같음(옵션 상품 단위), K-2 면 상품별 옵션 줄 |
| 품절 | `mode: "temp" \| "hidden"`, `addedAt` ms | `'SOLD_OUT' \| 'HIDDEN'`, `updatedAt` ISO |
| 품절 | `add` → 추가된 항목만 | `{ added, skipped }` |
| 품절 | 목록 · 카탈로그의 `price` | 상품 `priceAmount`(오늘 가격), 옵션 `extraPriceAmount` |
| 매장정보 | `intro` · `notice` · `noticeVisible` · `selectedTags` · `tagsVisible` · `tagGroups` | `introduction` · `notice`(「협의 필요」 N) · `amenities` · `isAmenitiesVisible`(「협의 필요」 P) · `amenityGroups` |
| 매장정보 | 태그 코드 소문자(`wifi`) 12개 | enum 값(`WIFI`) 17개(「협의 필요」 O) |
| 주문내역 | `fromDay` · `toDay` ms, `size` | `from` · `to` 날짜, `pageSize` |
| 주문내역 | 탭 · 상태 kebab(`picked-up`) | UPPER_SNAKE(`PICKED_UP`) |
| 주문내역 | `rows` · `counts` · `summary` | `items` · `total` · `counts` · `summary`(목록 규칙) |
| 주문내역 | `orderId` 문자열 | `orderId` 숫자 + `orderNumber` 16자리 |
| 주문내역 | 메뉴 줄 순번(`itemIndex`) | `orderItemId` |
| 주문내역 | `payment.method` 표시 이름 | enum 4가지 — 표시 이름은 화면 |
| 주문내역 | `card.kind` 신용 · 체크, `division` 글자 | 신용 · 체크 없음(결정 X-1), `installmentMonths` 숫자(0 = 일시불) |
| 주문내역 | `transactionId` | `tid` |
| 주문내역 | `cancel.by` `store` · `customer` · `auto` | `actor` `STORE` · `CUSTOMER` · `SYSTEM` |
| 주문내역 | `fetchReceiptStore()` 따로 | 상세의 `receiptStore`(주문 시점 값) |
| 주문내역 | 옵션 `{ name, price }` | `{ optionSetName, optionName, quantity, addedAmount }` |

## POS 명세의 옛 규칙과 ORD-07(2026-12-23 재영 결정)

재영 결정 원문 위치: spec-store `whale-erp-pickup` 의 **PL-ORDPAY ORD-07**(출처 줄 「영업중 기준은 2026-12-23 재영 결정, 연결 끊김 때 주문받기를
바꾸지 않는 서버 처리는 2026-12-23 기획 세션 정리」), **S-SYACPT**(동작 · 예외 · 데이터, 같은 날짜), **F-ORDSYN**(동작 · 예외). POS 쪽은 spec-store
`whalepos` 의 PL-PSACPT · S-ACAUTO 이고 2026-12-01 결정 기준이다. 이 설계는 ORD-07 을 따른다.

| 항목 | POS 명세(옛 규칙) | ORD-07 · S-SYACPT(2026-12-23) |
|---|---|---|
| 모든 PC 신호가 1분 없음 | 서버가 주문받기를 OFF 로 바꾼다(PL-PSACPT ACP-06, S-ACAUTO 시작 조건 · 동작) | 바꾸지 않는다. 고객 앱에만 영업중 기준(ON + 1분 안 신호)으로 준비중이 보인다 |
| 끊겼다 돌아옴 | 서버가 「끊기기 전 상태」를 기억했다가 되돌린다(ACP-07, S-ACAUTO 예외) | 되돌릴 것이 없다 — 저장값이 그대로라 같은 실행 ID 면 끊기기 전처럼 보인다. 「끊기기 전 상태」 칸 · 주기 작업 없음 |
| 모든 PC 끊김 뒤 첫 신호 | 같은 실행이면 끊기기 전 상태로, 다르면 OFF(ACP-10) | 다른 PC 가 없을 때 새 실행 ID 면 OFF, 같으면 그대로(로그인 · 재시작 규칙 하나) |
| 결과 표시 | 「1분 넘게 끊겨 OFF」가 매장 화면 상태로 생긴다(ACP-07) | 매장 화면에는 저장값. 연결 신호 응답이 저장값을 준다(놓친 PC 도 다음 신호에 맞춰짐) |
| 자동 OFF 이유 | 매장 응답 없음 · 미접수 2건 두 가지(S-ACAUTO 미정 질문) | 미접수 연속 2건만(끊김 OFF 가 없으므로). 응답에 이유를 포함한다(2026-12-24 사용자) |
| 주문받기 상태 조회 | 로그인 직후 · 재연결 때 조회(S-ACTOGL 동작) | 별도 GET 없음, 연결 신호 응답으로 대신(결정 V-1) |

POS 쪽에서 고칠 곳: PL-PSACPT ACP-06 · ACP-07 · ACP-10, S-ACAUTO(시작 조건 「매장 응답 없음」, 동작 · 예외의 끊김 OFF · 복귀), S-ACTOGL(상태 조회),
POS 모의 서버 `createMockOrderBackend`(끊기면 OFF · 이어지면 직전 상태).

## 협의 필요

결론을 쓰지 않는다. 선택지는 앞선 질문 번호 그대로다.

| # | 상대 | 무엇 | 선택지 | 사용자 의견 |
|---|---|---|---|---|
| F | 1팀(재영) | 매장 프로그램 비밀번호 저장 위치 | 1. 새 `pos_*` 표(점포당 한 행) 2. 1팀 `stores` 칸 | — |
| G | 1팀(재영) | 비밀번호 설정 API · 웨일ERP 점포 상세 화면 | 1팀에 요청(결정 G-2). 비밀번호를 바꾸면 그 점포 STORE 세션 종료 · PC 잠금 해제를 POS 쪽 함수로 부르는 방식 협의 | 1팀에 요청 |
| I | 1팀(재영) | 1팀 표 쓰기(품절 · 매장정보) — DC-PKTECH 「1팀 표에는 쓰지 않는다」와 부딪힘 | 1. 협의해 `src/pos` 가 쓴다 2. 1팀이 서비스를 만들고 `src/pos` 는 부른다 | — |
| J | 1팀(재영) | 점포번호 계정 저장의 `updated_by`(관리자 FK, NOT NULL) | 1. NULL 허용으로 바꾸는 1팀 마이그레이션 2. 점포마다 시스템 관리자 계정 3. 점포번호 계정은 품절 · 매장정보 저장 불가 | — |
| K | 1팀 · 재영 | 옵션 품절 단위, 새로 붙는 옵션 줄 처리 | 1. 옵션 상품 단위 2. 상품별 옵션 줄 | **K-1** |
| L | 1팀(재영) | 「숨김」 저장 칸 | 1. 픽업 서비스 `is_on_sale = false` 2. 새 칸 | — |
| M | 1팀(재영) | 점포 소개 한도(웨일ERP 500자 · POS 100자 3줄) | 1. POS 경로만 100자 검사 2. 둘 다 100자 | — |
| N | 1팀(재영) | 점포 공지(웨일ERP 기간 필수 · POS 노출 여부) | 1. 웨일ERP 공지 그대로 + POS 화면에 기간 2. 노출 여부 칸 추가 3. POS 는 기간 자동 채움 · 노출 끄기 = 삭제 | — |
| O | 1팀(재영) | 편의시설 태그 출처 | 1. enum `store_amenity` 17개 2. 새 공통코드 그룹(12개 4묶음) | — |
| P | 1팀(재영) | 편의시설 노출 여부 칸 | 1. `stores` 에 칸 추가 2. 만들지 않음 | — |
| U | 백엔드(민식) | 자동으로 꺼진 이유 · 미접수 연속 횟수 칸 | 1. POS 마이그레이션에 칸, 백엔드 자동 취소가 쓴다 2. 백엔드가 자동 취소와 같이 | 2(#400) |
| W | 백엔드(민식) | 매장 화면 주문 모양 공용 변환(주문내역 상세 · SSE · 처리할 주문, `updatedAt` 같은 값) | 1. POS 작업이 `src/pickup` 에 먼저 2. 백엔드가 먼저 | — |
| 구독 | 3팀 | 구독 서비스 — 종료일이 날짜인지 시각까지인지, `findEndDate` · `findEndDates`(여러 점포 한 번에) 모양, 일정 | — | 날짜 기준(결정 H-2) |
| 키 | 배포 | `POS_JWT_SECRET` 환경 변수(dev · prod, 32바이트 이상) — 없으면 api 가 뜨지 않는다 | 머지 전에 넣는다 | — |

## 작업 순서와 기간

일수는 한 사람 기준 근무일, 단위 · e2e · okf 문서 포함. 협의 · 미정 질문 결론을 받은 뒤부터 센다.

| 차례 | 일 | 기대는 것 | 기간 | F 없이 시작 |
|---|---|---|---|---|
| 1 | 공통: `store` 토큰 · `POS_JWT_SECRET` · 가드 분기 · 허용 목록 규칙 · `PosModule` 뼈대 · 오류 형식 · `toKstIso` | 배포(키) | 2일 | 된다 |
| 2a | `pos_*` 표 마이그레이션 하나(`pos_sessions` · `pos_login_attempts` · `pos_devices`) | 1 | 0.5일 | 된다 |
| 2b | 웨일ERP 계정 로그인 · 재발급 · 로그아웃 · 세션 · `verifyCredentials` 떼어 내기 | 2a | 1.5일 | 된다 — 관리자 비밀번호만 쓴다 |
| 2c | 점포번호 계정 로그인 · PC 잠금 · 점포코드 한도 · 비밀번호 변경 때 세션 끊기 | 2a, F | 1.5일 | 안 된다 — 비밀번호 저장 위치가 F |
| 3 | 0-1 구독 — 함수 · 로그인 판정 · 배치(임시 구현으로 먼저, 파일럿 전 3팀 서비스로 교체) | 2b | 2일 | 된다 |
| 4 | 3번 연결 신호 · 주문받기 | 2b, U | 2일 | 된다 — 웨일ERP 계정 세션으로 시험 |
| 5 | 1번 주문 설정 | 2b | 1일 | 된다 |
| 6 | 5번 주문내역 목록 · 상세 · 공용 주문 모양 | 2b, W | 3일 | 된다 |
| 7 | 2번 품절 · 메뉴 목록 | 2b, I · J · K · L | 2.5일 | F 와는 무관(I · J 대기) |
| 8 | 4번 매장정보 · `StoreManagementService` 떼어 내기 | 2b, I · J · M · N · O · P | 2.5일 | F 와는 무관(I · J 대기) |
| 9 | `pnpm openapi:export` · okf 개념 문서(`okf/api/pos-*.md`) · 로그 | 모두 | 1일 | — |

웨일ERP 계정 로그인은 F 와 무관하다(확인함) — 관리자 계정의 비밀번호 · 잠금(`admin_accounts`)과 `canManageStore` 만 쓰고, 점포 세션 · PC 표는
`pos_*` 라 1팀 답이 필요 없다. F 를 기다리는 것은 2c 하나다. 2b 가 끝나면 웨일ERP 계정 토큰으로 3 · 4 · 5 · 6 을 만들고 시험할 수 있다.

합계 약 19.5일. 1 → 2a → 2b 는 차례대로, 그 뒤 3 · 4 · 5 · 6 은 언제든, 2c 는 F, 7 · 8 은 1팀 협의(I · J) 결과를 기다린다. 비밀번호 설정 API(G)와 새 PC
알림(T-2, 다음 차례)은 이 일정에 넣지 않았다.

## 정한 것 (2026-12-23 사용자)

A-2 `/pickup/pos/*` · B-2 `pos_*` · C-2 `POS_JWT_SECRET` · D-1 STORE 재발급 마지막 사용 + 30일 회전 없음, 접근 15분 · E-1 ERP 재발급 메모리만,
마지막 사용 + 1시간 · G-2 비밀번호 설정 API 는 1팀 요청 · H-2 구독은 로그인 때만 + 배치(0-1 절) · Q-1 임시 비밀번호 ERP 계정 403
`PASSWORD_CHANGE_REQUIRED` · R-1 점포코드당 10분 30번 · S-1 PC 잠금은 `deviceUid` · T-2 새 PC 알림은 다음 차례(첫 로그인 시각은 PC 표에 기록) ·
V-1 주문받기 조회 GET 없음 · X-1 신용 · 체크 구분 1차 제외 · Y-2 POS 응답만 `+09:00` · Z-1 경로 버전 없음.
AA-1 구독 서비스 전에는 모든 점포 구독 중(shortcut, 파일럿 전 교체) · AB-1 시각에 밀리초 늘 포함 · AC-1 n = 종료일까지 남은 날(당일 0 →
「구독이 오늘 끝납니다」) · AD-1 24시간 영업 종료일의 마감 = 다음 날 00:00 · AE-1 재발급 응답에도 `subscription`(정보만).
K 는 사용자 의견 K-1, 협의 필요.

**구현하며 정한 것 (2026-12-23 사용자, WHALEERP-830)**

- 폐점 점포의 웨일ERP 로그인은 관리할 수 없는 점포와 같은 403 `STORE_NOT_MANAGED` 다.
- 재발급에서 계정 · 관리 점포 때문에 끝낸 접속은 `revoke_reason` 에 사유를 기록한다.
- `POS_JWT_SECRET` 이 `JWT_SECRET` 과 같으면 기동 때 거부한다.
- 웨일ERP 로그인에 성공해도 관리자 계정의 `last_login_at` 은 바꾸지 않는다.
- 비밀번호가 맞은 뒤의 403(`STORE_NOT_MANAGED` · `PASSWORD_CHANGE_REQUIRED`)은 로그인 이력에 기록하지 않는다(B-2).
- 로그인 트랜잭션은 관리자 행을 잠근 뒤 점포 행을 `FOR SHARE` 로 잠그고 폐점 · 삭제를 다시 본다. 본인이 탈퇴하는 순서(관리자 → 점포)와 같다.
- 그래도 순서가 반대인 일(BP 마스터 탈퇴 × 하위 관리자 로그인, 같은 계정의 점포 저장 × 로그인)은 교착할 수 있어, 로그인
  트랜잭션을 `retryOnDeadlock` 으로 한 번 다시 한다(2026-12-23 사용자 — 재시도를 넣지 않는다던 앞 결정을 바꿨다).
  탈퇴 코드의 잠금 순서는 바꾸지 않는다. 두 번 다 교착이거나 시간을 넘기면 409 `LOGIN_BUSY` 「다른 처리와 겹쳐
  로그인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.」다(2026-12-24 사용자).
- 웨일ERP 계정의 비밀번호가 바뀌면(본인 변경 · 강제 변경 · 운영자 초기화 · 탈퇴) 그 계정의 ERP POS 접속만 그 트랜잭션에서 바로 끊는다.
  **관리자 웹 접속은 유지한다(S-PTWREE).** 까닭: 매장 PC 에 남은 접속을 막는다 — 켜 둔 PC 는 재발급이 이어져 옛 비밀번호로 계속 쓸 수
  있다. 임시 비밀번호 발급(찾기)은 해시가 그대로라 끊지 않는다. 점포번호 계정 접속은 그대로다. 재발급도 강제 변경 대상이면 접속을 끝낸다.

## 미정 질문

없음. 남은 것은 「협의 필요」 표의 상대 팀 결론이다.
