---
type: API
title: POS order settings (매장 프로그램 주문 설정)
description: GET · PATCH /pickup/pos/order-settings — 미접수 자동 취소 시간, 도착 최소 시간, 픽업번호 번호대(다음 0시부터)의 조회 · 부분 저장.
tags: [pos, pickup, settings]
status: draft
generated: { by: claude-code/sonnet-5.6, at: 2026-12-24T02:24:42Z }
sources:
  - id: order-settings-service
    resource: ../../src/pos/order-settings/order-settings.service.ts
    title: 조회 · 저장 · 번호대 접기
    last_modified: 2026-12-24T02:24:10Z
  - id: order-settings-controller
    resource: ../../src/pos/order-settings/order-settings.controller.ts
    title: 경로 · 토큰
    last_modified: 2026-12-24T02:14:38Z
  - id: patch-order-settings-dto
    resource: ../../src/pos/order-settings/dto/patch-order-settings.dto.ts
    title: 입력 검사 · 문구
    last_modified: 2026-12-24T02:14:37Z
---

설계는 `docs/plans/2026-12-23-pos-api-design.md` 1절, 토큰 · 오류 형식 · 시각은 [POS authentication](/api/pos-auth.md) 이다.

# Routes

`@UserTypes('store')` — 점포번호 계정 · 웨일ERP 계정 둘 다. 점포는 토큰의 점포뿐이다.

| Route | Does |
|---|---|
| `GET /pickup/pos/order-settings` | `{ autoCancelMinutes, minPickupMinutes, pickupNumberRange, nextPickupNumberRange, updatedAt }` |
| `PATCH /pickup/pos/order-settings` | 보낸 칸만 저장하고 저장 뒤 전체 값을 준다 |

- `pickup_store_settings` 행이 없으면 GET 은 기본값(15 · 5 · 900~999)과 `updatedAt: null` 이고 행을 만들지 않는다. PATCH 가
  만든 행은 주문받기 OFF 다.
- PATCH 400 의 `message` 는 모두 목록(`string[]`)이다. 깨진 JSON 은 본문 해석 단계의 공통 동작이라 문자열이다.
- PATCH 400 은 `code` 가 없다 — 빈 본문(「저장할 값을 보내 주세요.」), null, 분이 5~30 · 5분 단위가 아님, 번호대가 1~9999 ·
  시작 < 끝 · 100개 이상이 아님, 시작 · 끝 가운데 하나만 보냄, 모르는 칸.

# 번호대

- 새 번호대는 **내일(한국 날짜) 0시부터**다. 그날 이미 나간 번호와 겹치지 않게 하려는 것이다.
  `pickupNumberRange` 는 오늘 값, `nextPickupNumberRange` 는 내일부터 바뀔 때만 있고 `startsOn` 을 포함한다.
- 저장은 오늘 번호대를 `pickup_number_*` 에 저장하고(지난 `next_*` 가 현재 값이 된다) 보낸 값이 다르면 `next_*` 에 내일 날짜로,
  같으면 `next_*` 를 비운다. 번호대를 보내지 않은 저장은 번호대 칸을 건드리지 않는다.
- 번호 발급은 [Pickup order creation](/api/pickup-orders.md) 의 `issueNumbers` 가 같은 `pickupNumberRangeOf` 로 정한다.
- 알려진 한계: 0시 전에 결제한 주문의 번호 발급이 0시를 넘겨 늦어지고 그 사이 점포가 번호대를 다시 저장하면, 그 주문이 새
  번호대의 번호를 받을 수 있다.
- 자동 취소 시간은 바꾼 뒤 결제된 주문부터다 — 결제 때 `auto_cancel_at` 을 정한다.

# 잠금

저장 트랜잭션은 ① `INSERT … ON CONFLICT DO NOTHING` 으로 행을 만들고(점포 행에는 외래키 KEY SHARE) ② 설정 행을
`FOR UPDATE` 로 잠근 뒤 ③ 읽고 쓴다. 오늘 날짜는 잠금 뒤에 정한다. 주문 생성 · 결제는 이 행을 잠그지 않고 읽기만 하므로
(결제는 주문 행 → 번호 기록 행) 순서가 겹치는 곳이 없다. **이 행을 주문 행 · 번호 기록 행과 함께 잠그는 코드를 더하면 순서를
다시 정한다.**

`updated_at` 은 행의 마지막 변경 시각이다. 연결 신호처럼 같은 행에 다른 값을 쓰는 코드가 Prisma `update` 를 쓰면 설정을 바꾸지
않아도 이 시각이 바뀐다.
