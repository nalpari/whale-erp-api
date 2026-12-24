---
type: Service
title: Pickup cancellation and refunds
description: 픽업오더 취소와 환불 — 고객 취소가 남기는 전액 환불, 이니시스 결제 취소와 재시도. 경로와 운영 알림은 아직 없다.
tags: [pickup, refunds, inicis]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-24T07:30:00Z }
sources:
  - id: refunds-service
    resource: ../../src/pickup/refunds/refunds.service.ts
    title: RefundsService — 환불 요청 · 처리 · 재시도
    last_modified: 2026-12-17T07:04:59Z
  - id: orders-service
    resource: ../../src/pickup/orders/orders.service.ts
    title: OrdersService.cancel — 고객 취소
    last_modified: 2026-12-17T07:36:31Z
  - id: refunds-migration
    resource: ../../prisma/migrations/20261217150610_team3_pickup_refunds/migration.sql
    title: 픽업오더 환불 표
    last_modified: 2026-12-17T07:04:59Z
---

# 흐름

1. 고객 취소(`OrdersService.cancel`)가 **취소와 같은 트랜잭션에** 환불을 남긴다(`RefundsService.request`). 점포 거부 · 취소 ·
   미접수 자동 취소도 같은 `request` 를 불러 아래 처리를 그대로 받는다([Pickup store orders and auto-cancel](/api/pickup-store-orders.md)).
2. 크론이 10초마다 때가 된 환불을 이니시스에 보낸다.[^refunds-service]
3. 성공하면 주문의 `updated_at` 을 올리고 주문 변경 이벤트를 남긴다. 매장 프로그램에 `REFUNDED` 로 보이는 것(ORD-01)은 매장 주문 모양(`toStoreOrder`)이 정한다. DB 의 주문 상태는
   `STORE_CANCELED` · `CUSTOMER_CANCELED` 그대로다.

# 알아 둘 것

- **이니시스 취소 API 에는 중복 방지 키가 없다.** 두 번째 시도부터는 거래조회로 이미 취소됐는지 먼저 본다 — 앞 시도가 응답만 잃고 성공했을 수
  있다.
- **실패하면 1분 · 5분 · 30분 뒤, 그다음 1시간마다 다시 한다.** 처음 실패한 때부터 24시간이 지나면 `FAILED` 로 멈추고 error 로그를 남긴다.
  그 뒤 처리는 아직 정하지 않았다(D-14).
- **`FAILED` 이면서 `failure_code` 가 `UNKNOWN` 이면 이미 환불됐을 수 있다.** 응답이나 조회를 끝까지 못 받은 경우다. 사람이 돈을 보내기 전에
  이니시스 가맹점관리자에서 먼저 확인한다 — 안 그러면 두 번 환불된다.
- 이니시스가 취소했는데 우리가 저장하지 못한 건은 24시간이 지나도 `FAILED` 로 만들지 않는다. 5분 뒤 조회로 끝낸다.
  24시간이 지난 뒤라면 그 조회까지 실패했을 때 `FAILED` · `UNKNOWN` 이 된다.
- **어떤 거절이든 24시간까지 다시 한다.** 명세는 취소 한도 초과처럼 다시 해도 안 되는 오류를 바로 끝내라고 하지만, 오류 코드 목록이 공개돼 있지
  않다. 계약 뒤 코드를 받아 가른다.
- **승인된 결제가 없는 주문은 취소되지 않는다.** 환불 없이 취소만 남으면 아무도 모른 채 돈이 묶인다.
- 처리하는 동안 `next_attempt_at` 을 5분 뒤로 밀어 다른 서버가 잡지 못하게 한다. 잡은 쪽이 꺼지면 5분 뒤 다시 잡힌다.
- 고객 취소는 중복 방지 키를 받지 않는다. 이미 고객이 취소한 주문이면 처음 결과를 준다.[^orders-service]
- `INICIS_*` 가 비어 있으면 환불을 남겨 두기만 하고, 설정하면 그때 처리한다.
- 결제(`pickup_payments`)의 상태는 환불 뒤에도 `APPROVED` 다. 환불됐는지는 `pickup_refunds` 로 본다.[^refunds-migration]

# 아직 없는 것

- 운영 알림 · 고객 알림, 환불 상태를 고객에게 주는 조회.

[^refunds-service]: RefundsService
[^orders-service]: OrdersService.cancel
[^refunds-migration]: 픽업오더 환불 표
