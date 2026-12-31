---
type: Service
title: Pickup order creation
description: 픽업오더 주문 생성 — 결제 전 확인 · 결제 대기 주문 · 승인 직전 확인 · 접수대기 전환과 주문번호 · 픽업번호 발급. 고객 경로는 /pickup/me/orders(고객 토큰).
tags: [pickup, orders, catalog, numbering]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-31T06:21:01Z }
sources:
  - id: orders-service
    resource: ../../src/pickup/orders/orders.service.ts
    title: OrdersService — 확인 · 생성 · 버리기 · 결제 완료
    last_modified: 2026-12-31T03:00:00Z
  - id: orders-controller
    resource: ../../src/pickup/orders/orders.controller.ts
    title: OrdersController — 고객 주문 경로
    last_modified: 2026-12-31T06:21:01Z
  - id: request-notes-controller
    resource: ../../src/pickup/request-notes/request-notes.controller.ts
    title: RequestNotesController — 최근 요청사항 조회 · 삭제
    last_modified: 2026-12-29T07:28:47Z
  - id: recent-request-notes
    resource: ../../src/pickup/request-notes/recent-request-notes.ts
    title: rememberRequestNote — 결제 승인 때 최근 요청사항 저장
    last_modified: 2026-12-29T07:28:47Z
  - id: recent-request-notes-migration
    resource: ../../prisma/migrations/20261229161152_team3_pickup_recent_request_notes/migration.sql
    title: 픽업 회원 최근 요청사항 표
    last_modified: 2026-12-29T07:28:47Z
  - id: order-request-dto
    resource: ../../src/pickup/orders/dto/order.request.dto.ts
    title: 결제 전 확인 · 주문 요청 검사
    last_modified: 2026-12-30T01:52:43Z
  - id: pickup-orders-migration
    resource: ../../prisma/migrations/20261216172800_team3_pickup_orders/migration.sql
    title: 픽업오더 주문 표
    last_modified: 2026-12-16T05:53:00Z
  - id: order-rules
    resource: ../../src/pickup/orders/order-rules.ts
    title: 줄 확인 · 옵션 금액 · 부가세 · 번호 규칙
    last_modified: 2026-12-31T03:00:00Z
  - id: store-catalog
    resource: ../../src/pickup/catalog/store-catalog.service.ts
    title: StoreCatalogService — 1팀 표를 읽는 유일한 곳
    last_modified: 2026-12-31T06:21:01Z
  - id: settings-migration
    resource: ../../prisma/migrations/20261217100517_team3_pickup_order_settings/migration.sql
    title: 점포 주문 설정 · 번호 발급 기록
    last_modified: 2026-12-17T01:26:26Z
---

# 흐름

1. `check` — 점포 · 픽업시간 · 메뉴 · 가격을 지금 값으로 보고 걸린 것을 모두 준다(S-PYCHCK).
2. `create` — 같은 확인을 다시 하고 주문을 결제 대기로 만든다. 걸리면 409 `ORDER_CHECK_FAILED` 와 확인 결과를 준다.
3. `assertPayable` — PG 승인을 요청하기 직전 확인(S-PYAPPR). 가격은 보지 않는다.
4. `completePayment` — 승인된 주문을 접수대기로 넘기고 번호를 매기고, 회원 장바구니를 비우고, 요청사항을 최근 요청사항에 넣는다
   (S-OCAPPR · S-OCNUMB · S-PRNOTE · [Pickup carts](/api/pickup-carts.md)).

[주문 취소] · [다른 수단으로 결제]는 `abandon` 이고 결제 실패로 남긴다. 고객 취소(`cancel`)는
[Pickup cancellation and refunds](/api/pickup-refunds.md) 에 있다.[^orders-service]

# 경로

| 경로 | 하는 일 |
|---|---|
| `POST /pickup/me/orders/check` | 결제 전 확인(`check`) — 저장하지 않음, 200 `OrderCheckDto` |
| `POST /pickup/me/orders` | [동의하고 결제](`create`) — 201 `{ orderId, paymentAmount }`, 걸리면 409 `ORDER_CHECK_FAILED` + `check` |
| `POST /pickup/me/orders/{orderId}/abandon` | 결제 실패 화면의 [주문 취소] · [다른 수단으로 결제](`abandon`) — 204, 이미 버렸어도 204, 결제됐으면 409 `ORDER_ALREADY_PAID` |
| `POST /pickup/me/orders/{orderId}/cancel` | 고객 취소(`cancel`) — 200 `{ orderId, canceledAt }`, 다시 보내면 처음 결과 |

- 고객 토큰(`@UserTypes('customer')` · `@CurrentCustomer()`)만 받는다. 명세 권한이 회원이라 결제 전 확인도 로그인해야 한다(S-PYCHCK).
  다른 회원의 주문 · 숫자가 아닌 번호는 404 `ORDER_NOT_FOUND`.[^orders-controller]
- 요청 검사(400): 줄 1~100개(20줄을 넘으면 400 이 아니라 `CART_FULL` 로 알린다), 수량 1~20, 한 줄 옵션 50개 · 같은 옵션 두 번 금지,
  앱이 보인 줄 금액 0 이상, 요청사항은 앞뒤 공백을 떼고 1~80자(DB CHECK 처럼 코드 포인트로 센다, NUL 없음 — 비면 없는 것), 모르는 칸.
  픽업시간은 0 ~ 2,147,483,647 의 정수가 아니면 400 이고, 그 안에서 앱의 여섯 칸(0 「지금」 · 5 · 10 · 15 · 20 · 30분) 중
  점포의 도착 최소 시간 이상이 아니면 `PICKUP_MINUTES_UNAVAILABLE` 로 알린다. 결제 전 확인 응답과 매장정보(`/pickup/stores/:id/info`)의 `minPickupMinutes` 가 그 최소 시간이고(둘 다 `order-rules.ts` 의 `minPickupMinutesOf`),
  앱은 여섯 칸 중 이 값 이상만 보인다. 점포 설정이 없으면 0(「지금」)으로 본다(2026-12-30 재영 결정 · 정정 — 디자인 Fin_Ver2.0 기준).
  매장 프로그램에서 최소 시간을 「지금」으로 정하려면 점포 설정의 DB 제약(5~30분)을 바꿔야 한다 — 그 전에는 「지금」 주문이 늘 걸린다.[^order-request-dto]
- 결제 금액이 999,999,999원(이니시스 `P_AMT` 9자리)을 넘으면 `ABOVE_MAXIMUM_AMOUNT` 다 — DB 의 정수 칸을 넘기 전에 막는다.
- **주문자 이름 · 휴대전화번호는 회원 정보에서 복사한다.** `create` 가 회원별 잠금 뒤에 `customers` 를 읽고, 이용중이 아니면 401 —
  탈퇴도 같은 잠금을 먼저 잡으므로, 탈퇴와 동시에 오면 주문이 먼저면 탈퇴가 그 주문을 버리고(결제 실패) 탈퇴가 먼저면 주문이 401 이다 —
  탈퇴한 회원의 결제 대기 주문은 남지 않는다.
- **승인 요청 직전에도 같은 잠금으로 회원을 다시 본다**(`refusalBeforeApproval`). 결제 기록을 승인 요청 중으로 바꾸는 트랜잭션에서 부르고,
  이용중이 아니면 `CUSTOMER_INACTIVE`, 결제 대기가 아니면 `ORDER_ABANDONED` · `ORDER_ALREADY_PAID` 를 결제 실패 까닭으로 준다.
  승인을 요청하는 중에 온 탈퇴는 승인 중인 결제를 보고 `ORDER_IN_PROGRESS` 로 거절된다 — [Pickup payments](/api/pickup-payments.md).

# 최근 요청사항

| 경로 | 하는 일 |
|---|---|
| `GET /pickup/me/request-notes` | 요청사항 바텀시트 — 200 `{ items: [{ requestNoteId, note }] }`, 최근 것이 위 · 최대 5개 |
| `DELETE /pickup/me/request-notes/{requestNoteId}` | [삭제] — 204, 이미 삭제된 항목이거나 남의 것이어도 204(아무것도 하지 않음), 숫자가 아니면 404 `REQUEST_NOTE_NOT_FOUND` |

- **넣는 것은 결제 승인이다**(S-PRNOTE, 2026-12-09 결정). `completePayment` 가 승인과 같은 트랜잭션에서 그 주문의 요청사항을
  `pickup_recent_request_notes` 맨 위에 넣는다 — 대사가 뒤늦게 승인을 확정해도 같다. 결제 실패 · 버린 주문은 넣지 않고, 나중에 취소된
  주문도 빼지 않는다. 직접 넣는 경로는 없다 — 요청사항 칸의 값은 앱 기기 메모리에만 있다.
- 같은 글(주문 요청 검사가 앞뒤 공백을 뗀 글)은 한 줄이고 `used_at` 만 바꿔 맨 위로 올린다(고유 인덱스 · `ON CONFLICT`). 5개를 넘는
  옛 줄은 같은 트랜잭션에서 삭제한다.
- 회원 행이 없으면 넣지 않는다(`INSERT … SELECT FROM customers`) — 외래키 오류로 승인 저장이 실패해 망취소되지 않게.[^recent-request-notes-migration]
- 탈퇴하면 장바구니 · 찜과 함께 삭제한다.[^request-notes-controller][^recent-request-notes]

# 알아 둘 것

- **`completePayment` 는 승인을 확인하지 않는다.** [Pickup payments](/api/pickup-payments.md) 가 승인된 결제 기록과 같은 트랜잭션에서만 부른다.
  같은 주문으로 다시 부르면 처음 결과를 주므로, 두 번째 승인인지는 부르는 쪽이 결제 기록으로 가른다.
- **승인을 기다리는 사이에 주문이 버려질 수 있다.** PG 호출 동안 주문 행을 잠그지 않아서다. 그러면 `completePayment` 가 409
  `PAID_ORDER_ABANDONED` 를 주고, 부르는 쪽이 반드시 망취소한다.
- **1팀 표는 `StoreCatalogService` 한 곳에서만 읽는다**(DC-PKTECH 4절). 노출 조건 다섯 가지와 프로모션 → 일반 → 표준가격 순서가
  여기 있다. 점포 화면 API([Pickup store screens](/api/pickup-stores.md))도 같은 계산을 쓴다. 판매 채널은 인자라(기본 `PICK_UP_ORDER`) 주문 ·
  장바구니는 픽업 채널로 읽고, 매장 프로그램 메뉴만 `POS` 를 넘긴다.[^store-catalog]
- **기간 상품 리스트가 겹치면 늦게 시작한 것을 쓴다.** 1팀 문의 Q9 의 답이 오기 전까지의 임시 규칙이다. 하루 경계는 한국 0시로 본다.
- **세트 상품은 안에 든 상품이 품절 · 비활성이어도 주문된다.** 연결은 세트의 가격 · 노출을 바꾸지 않는다(기초정보 PL-46). 점포가 세트도 품절로
  바꿔야 한다.
- **비과세는 면세와 같이 면세 금액에 넣는다.** 명세에는 면세만 적혀 있다.
- **옵션이 더하는 금액은 단가 × 수량이 아니다.** 기본 수량이 있으면 넘긴 개수만큼, 없으면 한 번이다(MNU-05). 주문 상세 · 영수증은
  `pickup_order_item_options.added_amount` 를 쓴다 — 기본 수량은 나중에 바뀔 수 있어 다시 셈할 수 없다.[^order-rules]
- **회원마다 결제 대기는 하나다.** 회원별 advisory lock 으로 차례로 만들고, 부분 고유 인덱스가 마지막에 막는다.[^settings-migration]
- **번호는 `pickup_number_counters` 한 줄을 고치는 동안의 행 잠금으로 차례로 매긴다.** 영업일은 처리한 때가 아니라 결제 시각의
  한국 날짜다.
- **`pickup_store_settings` 행이 없는 점포는 주문받기 OFF 다.**

# 아직 없는 것

- 서비스는 요청 범위를 다시 검사하지 않는다 — 다른 곳에서 부를 때도 같은 검사를 거쳐야 한다(넘치면 DB 오류 500).
- 결제 대기 유효 시간.
- 픽업오더 구독 확인(SMN-11) — 구독 표가 없어 `StoreCatalogService.isSubscribed` 가 늘 참이다.

# 매장 쪽 주문 처리

접수 뒤 처리(접수 · 제조완료 · 픽업완료 · 완료 취소 · 거부 · 점포 취소 · 재제조)와 미접수 자동 취소는
[Pickup store orders and auto-cancel](/api/pickup-store-orders.md) 에 있다(2026-12-23 담당 정정으로 주문 담당이 만든다). 주문받기 ON/OFF ·
연결 신호([POS acceptance](/api/pos-acceptance.md))와 점포 주문 설정([POS order settings](/api/pos-order-settings.md))은 매장 프로그램 담당이다.

- **점포 주문 설정의 `is_accepting_orders` · `last_heartbeat_at`** — 결제 전에 읽는다(ORD-07). 쓰는 것은
  [POS acceptance](/api/pos-acceptance.md) 이고, 매장 프로그램이 주문받기를 켜지 않은 점포는 주문을 받지 않는다.
- **`pickup_orders.auto_cancel_at`** — 접수대기가 될 때 정한다. 그 시각에 자동 취소가 취소한다.
- 주문의 `updated_at` 은 `nextUpdatedAt` 으로 늘 앞 값보다 늦다 — 받는 쪽이 오래된 변경을 버리는 기준이다(ORD-13).
- 주문 표의 `customer_id` 에는 외래키가 없다. 고객 표가 생기는 마이그레이션에서 건다.[^pickup-orders-migration]

[^orders-service]: OrdersService
[^orders-controller]: OrdersController
[^order-request-dto]: 결제 전 확인 · 주문 요청 검사
[^order-rules]: 줄 확인 · 옵션 금액 · 부가세 · 번호 규칙
[^store-catalog]: StoreCatalogService
[^settings-migration]: 점포 주문 설정 · 번호 발급 기록
[^pickup-orders-migration]: 픽업오더 주문 표
[^request-notes-controller]: RequestNotesController — 최근 요청사항 조회 · 삭제
[^recent-request-notes]: rememberRequestNote — 결제 승인 때 최근 요청사항 저장
[^recent-request-notes-migration]: 픽업 회원 최근 요청사항 표
