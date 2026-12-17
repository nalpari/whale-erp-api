---
type: Service
title: Pickup store orders
description: 픽업오더 주문 표 8개와 매장 요청 처리(접수 · 제조완료 · 픽업완료 · 완료 취소 · 거부 · 취소 · 재제조) 서비스 — 경로는 아직 없다.
tags: [pickup, orders, idempotency]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-17T07:04:59Z }
sources:
  - id: store-orders-service
    resource: ../../src/pickup/store-orders/store-orders.service.ts
    title: StoreOrdersService — 처리할 주문 조회와 매장 요청 처리
    last_modified: 2026-12-17T07:04:59Z
  - id: store-order-rules
    resource: ../../src/pickup/store-orders/store-order-rules.ts
    title: 받는 상태 · 기한 · 거절 코드
    last_modified: 2026-12-16T05:53:00Z
  - id: pickup-orders-migration
    resource: ../../prisma/migrations/20261216172800_team3_pickup_orders/migration.sql
    title: 픽업오더 주문 표 8개
    last_modified: 2026-12-16T05:53:00Z
  - id: store-order-draft
    resource: ../../docs/plans/2026-12-11-store-order-api-draft.yaml
    title: 매장 프로그램 주문 API 초안
    last_modified: 2026-12-16T05:53:00Z
---

# 지금 있는 것

`PickupModule` 은 서비스까지다. 매장 프로그램 인증이 정해지지 않아 controller 가 없다. 응답 모양 · 거절 코드는 API 초안을
따른다.[^store-order-draft] 취소 · 거부하면 환불도 함께 남는다 — [Pickup cancellation and refunds](/api/pickup-refunds.md).

아직 없는 것(뒤 작업):

- 접수할 때 점포의 연속 미접수 횟수를 0 으로 되돌리기, 고객 알림, SSE 전송 · 수신 확인, 미접수 자동 취소.
- 30일이 지난 `pickup_store_requests` · `pickup_order_events` 삭제.
- controller 의 요청 검사: 사유 1~50자(앞뒤 공백 제거) · 줄바꿈 없음, 키는 UUID(아니면 400), 주문 ID 가 2147483647 을 넘으면 404.
  서비스는 검사하지 않는다. 길이 · 키 · 주문 ID 는 DB 오류(500)가 되지만, 줄바꿈 · 공백만 있는 사유는 DB 도 막지 않는다.
- SSE 를 만들 때 이벤트의 `status` 는 이벤트 행이 아니라 함께 보내는 `order.status`(`toStoreOrder`)를 쓴다. 행에는 DB 상태만 남아, 환불이
  끝난 이벤트도 `STORE_CANCELED` 로 적혀 있다 — 그대로 보내면 매장이 또 취소된 것으로 본다.

주문을 만드는 쪽은 [Pickup order creation](/api/pickup-orders.md) 이다.

# 알아 둘 것

- **중복 방지 키는 advisory lock + 결과 행이다.** `pg_try_advisory_xact_lock` 을 못 얻으면 409 `IDEMPOTENCY_KEY_IN_USE`, 얻으면
  `pickup_store_requests` 에서 처음 결과를 찾는다. 주문 변경과 결과를 한 트랜잭션으로 커밋하므로 초안의 「처리 잠금 30초 · 처리자
  확인」이 필요 없다 — 롤백되면 잠금도 함께 풀린다.[^store-orders-service]
- **거절은 트랜잭션 안에서 던지지 않는다.** 던지면 롤백돼 키에 결과가 남지 않는다. 결과를 값으로 돌려 커밋한 뒤 던진다.
- **기한은 주문 행을 잠근 뒤의 시각으로 본다.** `updated_at` 은 `nextUpdatedAt` 으로 늘 앞 값보다 늦다 — 받는 쪽이 오래된 변경을
  버리는 기준이다(ORD-13).[^store-order-rules]
- **PG 호출을 이 트랜잭션에 넣지 않는다.** 주문 행을 오래 쥐면 기다리는 요청이 연결 풀을 채워 다른 주문까지 실패한다.
- **`customer_id` 에 외래키가 없다.** 고객 표가 생기는 마이그레이션에서 건다.[^pickup-orders-migration]
- e2e 는 진짜 PostgreSQL 로 돌린다. PGlite 는 연결이 하나라 동시 요청 검사가 뜻이 없다.

[^store-orders-service]: StoreOrdersService
[^store-order-rules]: 받는 상태 · 기한 · 거절 코드
[^pickup-orders-migration]: 픽업오더 주문 표 8개
[^store-order-draft]: 매장 프로그램 주문 API 초안
