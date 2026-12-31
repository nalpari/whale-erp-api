---
type: API
title: POS order history (매장 프로그램 주문내역)
description: GET /pickup/pos/orders · /pickup/pos/orders/{orderId} — 최근 한 달의 결제된 주문 목록(탭별 건수 · 합계 · 검색)과 상세(공용 주문 모양 + 누적 주문 수 · 옵션 금액 · 결제 · 영수증 점포).
tags: [pos, pickup, orders]
status: draft
generated: { by: claude-code/sonnet-5.6, at: 2026-12-31T05:17:44Z }
sources:
  - id: order-history-service
    resource: ../../src/pos/orders/order-history.service.ts
    title: OrderHistoryService — 범위 · 검색 · 합계 · 상세
    last_modified: 2026-12-31T05:17:44Z
  - id: store-order-view
    resource: ../../src/pickup/store-orders/store-order-view.ts
    title: toStoreOrder — 공용 주문 모양
    last_modified: 2026-12-24T08:36:36Z
  - id: order-history-controller
    resource: ../../src/pos/orders/order-history.controller.ts
    title: 경로 · 토큰 · 404
    last_modified: 2026-12-31T05:17:39Z
  - id: order-list-query-dto
    resource: ../../src/pos/orders/dto/order-list.query.dto.ts
    title: 목록 조회 조건
    last_modified: 2026-12-31T05:17:38Z
  - id: order-list-response-dto
    resource: ../../src/pos/orders/dto/order-list.response.dto.ts
    title: 목록 응답
    last_modified: 2026-12-31T05:17:39Z
  - id: order-detail-response-dto
    resource: ../../src/pos/orders/dto/order-detail.response.dto.ts
    title: 상세 응답
    last_modified: 2026-12-31T05:17:38Z
---

설계는 `docs/plans/2026-12-23-pos-api-design.md` 5절, 토큰 · 오류 형식 · 시각은 [POS authentication](/api/pos-auth.md) 이다.

# Routes

`@UserTypes('store')` 만이다(`toss` 토큰은 403). 점포는 토큰의 점포뿐이다.

| Route | Does |
|---|---|
| `GET /pickup/pos/orders` | `from` · `to` · `tab` · `q` · `page` · `pageSize`(20 · 50 · 100, 기본 50) → `{ items, total, counts, summary }` |
| `GET /pickup/pos/orders/{orderId}` | 상세 |

# 알아 둘 것

- **범위는 결제 시각의 한국 날짜로 한 달 전 같은 날 ~ 오늘이다.** 같은 날이 없으면 그 달 말일(3/31 → 2/28, `addMonths`). 매장 프로그램의
  `sameDayLastMonth` 와 같은 답이어야 한다. 밖이거나 `from > to` 면 400(`message` 목록, `code` 없음).[^order-history-service]
- **0시 앞뒤에 PC 시계가 서버와 다르면 정상 화면도 400 을 받을 수 있다**(빠르면 `to`, 느리면 한 달 전 `from`). 매장 프로그램은 선택한 기간이
  PC 시계로 범위를 벗어났을 때만 「오늘」로 되돌린다.
- **`q` 가 있으면 `from` · `to` 는 모양만 보고 범위를 검사하지 않는다** — 열려 있는 화면의 지난 기간 때문에 검색이 막히지 않게. 빈 `q` 는 없는 것으로 본다.
  16자리는 주문번호, 4자리는 휴대전화 끝 4자리 또는 픽업번호, 그 밖은 픽업번호다. 숫자가 아니거나 int 를 넘으면 DB 에 묻지 않고 빈 결과다.
  앱은 `q` 를 로그에 기록하지 않는다. **앞단 프록시의 access log 는 쿼리 문자열을 기록할 수 있다.**
- 환불이 `COMPLETED` 인 취소 주문만 `REFUNDED` 다(실패 · 처리 중은 매장취소 · 고객취소 그대로). `CANCELED` 탭은 셋을 모두 포함한다.
- `counts` 는 탭과 상관없이 기간 · 검색 기준이고 `total` 은 선택한 탭의 건수다. `summary.amount` 는 `CANCELED` 탭만 취소 · 환불 금액의 합이고 그 밖은
  취소 · 환불을 뺀 합이다. `excludedCancelCount` 는 `ALL` 탭에서만 센다. 건수 · 목록은 `RepeatableRead` 한 스냅숏으로 읽는다.
- **상세는 처리할 주문 · SSE 와 같은 공용 모양(`toStoreOrder`, [Pickup store orders](/api/pickup-store-orders.md))에 칸을 더한 것이다**[^store-order-view](2026-12-31
  결정). 설계 처음의 칸 이름(`productName` · `cancel` …)은 쓰지 않는다. 더한 칸: `customer.orderCount`, `items[].optionsAmount`,
  `items[].options[].addedAmount` · `optionSetName`, `payment.approvalNumber` · `approvedAt` · `tid` · `card`, `receiptStore`.[^order-detail-response-dto]
- **`items[].unitPriceAmount` 에는 옵션 금액이 이미 들어 있다** — `optionsAmount` 를 다시 더하지 않는다. 옵션이 메뉴 1개에 더한 금액은
  `addedAmount` 이고 `priceAmount`(옵션 1개의 추가 가격) × `quantity` 가 아니다(MNU-05).
- `card` 는 `method` 가 `CARD` 일 때만이다. 신용 · 체크 구분은 없다.
- **대사로 확정한 결제**(`PaymentsService.settle` — 승인 응답을 놓친 결제)는 `tid` 와 `approvedAt`(인증 시각)만 저장한다. `approvalNumber` 는 `null`,
  `card` 는 안의 칸이 모두 `null` 이다. `installmentMonths` 는 `0` 이 일시불, `null` 이 모름이다.
- `orderCount` 는 같은 고객 · 같은 점포에서 이 주문 결제 시각까지의 주문 수다. 기간 제한이 없고 취소 · 환불은 빼서, 이 주문이 취소면 자신도 세지 않는다(0 일 수 있다).
- 없는 주문 · 다른 점포 · 결제되지 않은 주문 · 한 달보다 오래된 주문 · 잘못된 번호는 같은 404 `ORDER_NOT_FOUND` 다.[^order-history-controller]
- 고객 이름 · 전화번호 전체는 어떤 응답에도 없다(가린 이름 · 끝 4자리). 점포 정보는 주문 시점 값이다.

마이그레이션은 없다. e2e 는 `test/pos-order-history.e2e-spec.ts` 다.

[^store-order-view]: toStoreOrder — 공용 주문 모양
[^order-history-service]: OrderHistoryService — 범위 · 검색 · 합계 · 상세
[^order-history-controller]: 경로 · 토큰 · 404
[^order-detail-response-dto]: 상세 응답
