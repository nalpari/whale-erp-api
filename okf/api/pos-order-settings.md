---
type: API
title: POS order settings (매장 프로그램 주문 설정)
description: GET · PATCH /pickup/pos/order-settings — 미접수 자동 취소 시간, 도착 최소 시간, 픽업번호 번호대(오늘 번호가 나가기 전이면 바로, 아니면 다음 0시부터)의 조회 · 부분 저장.
tags: [pos, pickup, settings]
status: draft
generated: { by: claude-code/sonnet-5.6, at: 2026-12-24T07:40:00Z }
sources:
  - id: order-settings-service
    resource: ../../src/pos/order-settings/order-settings.service.ts
    title: 조회 · 저장 · 번호대 접기
    last_modified: 2026-12-24T07:00:00Z
  - id: order-settings-response-dto
    resource: ../../src/pos/order-settings/dto/order-settings.response.dto.ts
    title: 응답 모양
    last_modified: 2026-12-24T07:40:00Z
  - id: lock-store-setting
    resource: ../../src/pos/lock-store-setting.ts
    title: 설정 행 잠금
    last_modified: 2026-12-24T07:40:00Z
  - id: order-settings-controller
    resource: ../../src/pos/order-settings/order-settings.controller.ts
    title: 경로 · 토큰
    last_modified: 2026-12-24T02:14:38Z
  - id: patch-order-settings-dto
    resource: ../../src/pos/order-settings/dto/patch-order-settings.dto.ts
    title: 입력 검사 · 문구
    last_modified: 2026-12-24T05:19:00Z
---

설계는 `docs/plans/2026-12-23-pos-api-design.md` 1절, 토큰 · 오류 형식 · 시각은 [POS authentication](/api/pos-auth.md) 이다.

# Routes

`@UserTypes('store')` — 점포번호 계정 · 웨일ERP 계정 둘 다. 점포는 토큰의 점포뿐이다.

| Route | Does |
|---|---|
| `GET /pickup/pos/order-settings` | `{ autoCancelMinutes, minPickupMinutes, pickupNumberRange, nextPickupNumberRange, updatedAt }` |
| `PATCH /pickup/pos/order-settings` | 보낸 칸만 저장하고 저장 뒤 전체 값을 준다 |

- `pickup_store_settings` 행이 없으면 GET 은 기본값(15 · 5 · 900~999)과 `updatedAt: null` 이고 행을 만들지 않는다. 연결 신호 · 종료 · 로그아웃이 행을 먼저 만든 점포는 저장한
  적이 없어도 `updatedAt` 이 null 이 아니다. PATCH 가
  만든 행은 주문받기 OFF 다.
- PATCH 400 의 `message` 는 모두 목록(`string[]`)이다. 깨진 JSON 은 본문 해석 단계의 공통 동작이라 문자열이다.
- PATCH 400 은 `code` 가 없다 — 빈 본문(「저장할 값을 보내 주세요.」), null, 분이 5~30 · 5분 단위가 아님, 번호대가 1~9999 ·
  시작 < 끝 · 100개 이상이 아님, 시작 · 끝 가운데 하나만 보냄, 모르는 칸.

# 번호대

- 그 점포의 오늘(한국 날짜) 픽업번호가 **하나도 안 나갔으면 새 번호대를 바로 쓴다**(2026-12-24 사용자) — 설치한 날이나 문 열기 전에
  정한 번호대가 그날부터다. `next_*` 에 보낸 값을 **오늘 날짜**로 쓴다(내일로 잡힌 예약은 덮어쓴다).
- 하나라도 나갔으면 **내일 0시부터**다. 이미 나간 번호와 겹치지 않게 하려는 것이다. `next_*` 에 보낸 값을 내일 날짜로 쓴다.
- 두 경우 모두 적용일 **전날**의 번호대를 `pickup_number_*` 에 저장한다(지난 `next_*` 가 현재 값이 된다). 보낸 값이 그 번호대와 같으면
  `next_*` 를 비운다. 바로 적용해도 `pickup_number_*` 는 어제 번호대라, 0시 뒤에 늦게 발급되는 어제 결제(대사 등)는 옛 번호대를 쓴다.
- 「나갔다」는 `pickup_number_counters` 에 (점포, 오늘 영업일) 행이 있는지다. 번호대를 보내지 않은 저장은 번호대 칸을 건드리지 않고 이
  표도 읽지 않는다.
- `pickupNumberRange` 는 오늘 값, `nextPickupNumberRange` 는 내일부터 바뀔 때만 있고 `startsOn` 을 포함한다.
- 알려진 한계(2026-12-24 사용자 결정): 저장이 그날 첫 결제와 겹치면(발급 기록이 아직 커밋 전) 바로 적용되고, 저장 전에 설정을 읽은 결제는 옛 번호대의 번호를
  받는다. 그런 결제의 발급이 새 번호대 결제보다 뒤에 오면 번호가 시작 번호로 돌아가 **같은 픽업번호가 다시 나갈 수 있다**. 주문 쪽은
  설정 행을 잠그지 않는다.
- 번호 발급은 [Pickup order creation](/api/pickup-orders.md) 의 `issueNumbers` 가 같은 `pickupNumberRangeOf` 로 정한다.
- 알려진 한계: 0시 전에 결제한 주문의 번호 발급이 늦어지고, 그 사이 오늘 번호가 나간 뒤 번호대를 저장하면 그 주문이 오늘
  번호대의 번호를 받을 수 있다.
- 자동 취소 시간은 바꾼 뒤 결제된 주문부터다 — 결제 때 `auto_cancel_at` 을 정한다.

# 잠금

저장 트랜잭션은 ① `INSERT … ON CONFLICT DO NOTHING` 으로 행을 만들고(점포 행에는 외래키 KEY SHARE) ② 설정 행을
`FOR UPDATE` 로 잠근 뒤 ③ 읽고 쓴다. 오늘 날짜는 잠금 뒤에 정한다. 번호 기록(`pickup_number_counters`)은 잠그지 않고 읽기만 한다. 주문 생성 · 결제는 설정 행을 잠그지 않고 읽기만 하므로
(결제는 주문 행 → 번호 기록 행) 순서가 겹치는 곳이 없다. **이 행을 주문 행 · 번호 기록 행과 함께 잠그는 코드를 더하면 순서를
다시 정한다.**

`updated_at` 은 설정의 마지막 변경 시각이다. 같은 행에 신호 · 주문받기를 쓰는 [POS acceptance](/api/pos-acceptance.md) 는 앞 값을
그대로 넣는다. 이 행에 다른 값을 쓰는 코드를 더하면 Prisma `@updatedAt` 이 바꾸지 않게 같이 해야 한다.
