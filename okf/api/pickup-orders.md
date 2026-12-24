---
type: Service
title: Pickup order creation
description: 픽업오더 주문 생성 — 결제 전 확인 · 결제 대기 주문 · 승인 직전 확인 · 접수대기 전환과 주문번호 · 픽업번호 발급. 경로와 PG 는 아직 없다.
tags: [pickup, orders, catalog, numbering]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-24T07:00:00Z }
sources:
  - id: orders-service
    resource: ../../src/pickup/orders/orders.service.ts
    title: OrdersService — 확인 · 생성 · 버리기 · 결제 완료
    last_modified: 2026-12-24T02:10:00Z
  - id: pickup-orders-migration
    resource: ../../prisma/migrations/20261216172800_team3_pickup_orders/migration.sql
    title: 픽업오더 주문 표
    last_modified: 2026-12-16T05:53:00Z
  - id: drop-store-side-migration
    resource: ../../prisma/migrations/20261222135322_team3_pickup_drop_store_side/migration.sql
    title: 매장 쪽 표 · 칸 걷어 내기
    last_modified: 2026-12-22T05:00:56Z
  - id: order-rules
    resource: ../../src/pickup/orders/order-rules.ts
    title: 줄 확인 · 옵션 금액 · 부가세 · 번호 규칙
    last_modified: 2026-12-24T02:40:00Z
  - id: store-catalog
    resource: ../../src/pickup/catalog/store-catalog.service.ts
    title: StoreCatalogService — 1팀 표를 읽는 유일한 곳
    last_modified: 2026-12-24T02:40:00Z
  - id: settings-migration
    resource: ../../prisma/migrations/20261217100517_team3_pickup_order_settings/migration.sql
    title: 점포 주문 설정 · 번호 발급 기록
    last_modified: 2026-12-17T01:26:26Z
---

# 흐름

1. `check` — 점포 · 픽업시간 · 메뉴 · 가격을 지금 값으로 보고 걸린 것을 모두 준다(S-PYCHCK).
2. `create` — 같은 확인을 다시 하고 주문을 결제 대기로 만든다. 걸리면 409 `ORDER_CHECK_FAILED` 와 확인 결과를 준다.
3. `assertPayable` — PG 승인을 요청하기 직전 확인(S-PYAPPR). 가격은 보지 않는다.
4. `completePayment` — 승인된 주문을 접수대기로 넘기고 번호를 매기고, 회원 장바구니를 비운다(S-OCAPPR · S-OCNUMB ·
   [Pickup carts](/api/pickup-carts.md)).

[주문 취소]는 `abandon` 이고 결제 실패로 남긴다. 고객 취소(`cancel`)는
[Pickup cancellation and refunds](/api/pickup-refunds.md) 에 있다.[^orders-service]

# 알아 둘 것

- **`completePayment` 는 승인을 확인하지 않는다.** [Pickup payments](/api/pickup-payments.md) 가 승인된 결제 기록과 같은 트랜잭션에서만 부른다.
  같은 주문으로 다시 부르면 처음 결과를 주므로, 두 번째 승인인지는 부르는 쪽이 결제 기록으로 가른다.
- **승인을 기다리는 사이에 주문이 버려질 수 있다.** PG 호출 동안 주문 행을 잠그지 않아서다. 그러면 `completePayment` 가 409
  `PAID_ORDER_ABANDONED` 를 주고, 부르는 쪽이 반드시 망취소한다.
- **1팀 표는 `StoreCatalogService` 한 곳에서만 읽는다**(DC-PKTECH 4절). 노출 조건 다섯 가지와 프로모션 → 일반 → 표준가격 순서가
  여기 있다. 점포 화면 API([Pickup store screens](/api/pickup-stores.md))도 같은 계산을 쓴다.[^store-catalog]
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

- controller · 고객 인증, 요청 검사(메뉴 수량 1~20, 요청사항 80자). 서비스는 검사하지 않아 DB 오류(500)가 된다. 결제 금액이
  999,999,999원(이니시스 `P_AMT` 9자리)을 넘는 주문도 여기서 막는다.
- 결제 대기 유효 시간, 최근 요청사항.
- 고객 표 — 주문자 이름 · 휴대전화번호를 부르는 쪽이 준다.
- 픽업오더 구독 확인(SMN-11) — 구독 표가 없어 `StoreCatalogService.isSubscribed` 가 늘 참이다.

# 매장 쪽은 이 저장소의 픽업 범위가 아니다

접수 뒤 처리(접수 · 제조완료 · 픽업완료 · 거부 · 점포 취소 · 재제조), 미접수 자동 취소, SSE 는 매장 쪽 담당이 만든다. 주문받기
ON/OFF · 연결 신호는 [POS acceptance](/api/pos-acceptance.md) 다. 한때 있던 코드와 표는 `20261222135322_team3_pickup_drop_store_side` 에서 걷어 냈다(2026-12-22).[^drop-store-side-migration]
점포 주문 설정 변경은 [POS order settings](/api/pos-order-settings.md) 에 있다.
남겨 둔 것과 그 까닭:

- **주문 표 7개**(주문 · 메뉴 · 옵션 · 상태 이력 · 이벤트 · 클레임 · 클레임 메뉴) — 주문 생성 · 결제 · 고객 취소가 쓴다.[^pickup-orders-migration]
  `customer_id` 에는 외래키가 없다. 고객 표가 생기는 마이그레이션에서 건다.
- **점포 주문 설정의 `is_accepting_orders` · `last_heartbeat_at`** — 결제 전에 읽는다(ORD-07). 쓰는 것은
  [POS acceptance](/api/pos-acceptance.md) 이고, 매장 프로그램이 주문받기를 켜지 않은 점포는 주문을 받지 않는다.
- **`pickup_orders.auto_cancel_at`** — 접수대기가 될 때 정한다. 그 시각에 취소하는 것은 매장 쪽 몫이다.
- 주문의 `updated_at` 은 `nextUpdatedAt` 으로 늘 앞 값보다 늦다 — 받는 쪽이 오래된 변경을 버리는 기준이다(ORD-13).

[^orders-service]: OrdersService
[^order-rules]: 줄 확인 · 옵션 금액 · 부가세 · 번호 규칙
[^store-catalog]: StoreCatalogService
[^settings-migration]: 점포 주문 설정 · 번호 발급 기록
[^pickup-orders-migration]: 픽업오더 주문 표
[^drop-store-side-migration]: 매장 쪽 표 · 칸 걷어 내기
