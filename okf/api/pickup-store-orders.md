---
type: Service
title: Pickup store orders and auto-cancel
description: 픽업오더 매장 쪽 주문 처리 — 처리할 주문 조회, 접수 · 제조완료 · 픽업완료 · 완료 취소 · 거부 · 점포 취소 · 재제조, 미접수 자동 취소와 연속 2건 주문받기 OFF. 경로 · SSE · 수신 확인은 아직 없다.
tags: [pickup, orders, idempotency, batch]
status: draft
generated: { by: claude-code/sonnet-5.6, at: 2026-12-24T08:05:00Z }
sources:
  - id: store-orders-service
    resource: ../../src/pickup/store-orders/store-orders.service.ts
    title: StoreOrdersService — 처리할 주문 조회와 매장 요청 처리
    last_modified: 2026-12-24T07:30:00Z
  - id: store-order-rules
    resource: ../../src/pickup/store-orders/store-order-rules.ts
    title: 받는 상태 · 기한 · 거절 코드
    last_modified: 2026-12-24T07:30:00Z
  - id: auto-cancel-service
    resource: ../../src/pickup/orders/auto-cancel.service.ts
    title: AutoCancelService — 미접수 자동 취소
    last_modified: 2026-12-24T07:30:00Z
  - id: unaccepted-streak
    resource: ../../src/pickup/orders/unaccepted-streak.ts
    title: 미접수 연속 횟수와 자동 OFF
    last_modified: 2026-12-24T07:30:00Z
  - id: pickup-scheduler
    resource: ../../src/pickup/pickup.scheduler.ts
    title: PickupScheduler — 1분 크론
    last_modified: 2026-12-24T07:30:00Z
  - id: store-orders-migration
    resource: ../../prisma/migrations/20261224160404_team3_pickup_store_orders/migration.sql
    title: 매장 요청 표 · 자동 OFF 칸 · 자동 취소 색인
    last_modified: 2026-12-24T07:30:00Z
---

# 누가 무엇을 하나

2026-12-23 담당 정정(3팀 채널)으로 매장 쪽 **주문 처리 다섯 가지**는 주문 담당이 이 저장소의 `src/pickup` 에서 만든다 — SSE, 처리할
주문 조회 · 수신 확인, 상태 변경, 재제조, 미접수 자동 취소. 매장 프로그램 로그인 · 연결 신호 · 주문받기 ON/OFF · 주문 설정은 매장
프로그램 담당(`src/pos`, [POS authentication](/api/pos-auth.md) · [POS order settings](/api/pos-order-settings.md))이다.
2026-12-22 에 범위를 잘못 알고 걷어 낸 코드를 되살렸고, 매장 PC 표 · 연결 끊김 처리는 되살리지 않았다.[^store-orders-migration]

# 지금 있는 것

서비스까지다. 응답 모양 · 거절 코드는 12월 11일 매장 주문 API 초안(git 기록 `6f49e772^1:docs/plans/2026-12-11-store-order-api-draft.yaml`)을
따른다. 취소 · 거부하면 환불도 함께 요청된다 — [Pickup cancellation and refunds](/api/pickup-refunds.md). 주문을 만드는 쪽은
[Pickup order creation](/api/pickup-orders.md) 이다.

- `StoreOrdersService.listActive` — 처리할 주문: 남은 주문 전체(날짜 무관)와 오늘 결제한 픽업완료, 결제 오래된순(S-SYEVNT).
- `StoreOrdersService.act` — 접수 · 제조완료 · 픽업완료 · 완료 취소 · 거부 · 점포 취소 · 재제조(S-SYCHNG). 중복 방지 키를 받는다.
- `AutoCancelService.cancelExpired` — 크론 `pickup-auto-cancel` 이 1분마다 `auto_cancel_at` 이 지난 접수대기를 매장취소(자동)로 바꾸고
  환불을 남긴다(S-AUCNCL). 매장 프로그램이 꺼져 있어도 돈다.[^auto-cancel-service]

# 알아 둘 것

- **중복 방지 키는 advisory lock + 결과 행이다.** `pg_try_advisory_xact_lock` 을 못 얻으면 409 `IDEMPOTENCY_KEY_IN_USE`, 얻으면
  `pickup_store_requests` 에서 처음 결과를 찾는다. 주문 변경과 결과를 한 트랜잭션으로 커밋한다 — 롤백되면 잠금도 함께 풀린다.[^store-orders-service]
- **거절은 트랜잭션 안에서 던지지 않는다.** 던지면 롤백돼 키에 결과가 남지 않는다. 결과를 값으로 돌려 커밋한 뒤 던진다.
- **기한은 주문 행을 잠근 뒤의 시각으로 본다.** `updated_at` 은 `nextUpdatedAt` 으로 늘 앞 값보다 늦다 — 받는 쪽이 오래된 변경을
  버리는 기준이다(ORD-13).[^store-order-rules]
- **PG 호출을 이 트랜잭션에 넣지 않는다.** 주문 행을 오래 쥐면 기다리는 요청이 연결 풀을 채워 다른 주문까지 실패한다.
- **미접수 자동 취소가 2건 이어지면 주문받기를 끄고 `auto_off_reason = UNACCEPTED_STREAK` 를 남긴다**(ORD-06 · S-AUSTRK). 점포가
  접수하면 `unaccepted_streak` 를 0 으로 되돌린다. 거부 · 고객 취소는 세지도 지우지도 않는다. 사람이 이미 꺼 두었으면 횟수만 센다.[^unaccepted-streak]
- **두 칸은 SQL 로 바로 고친다.** Prisma 의 update 는 `@updatedAt` 인 `pickup_store_settings.updated_at` 을 바꾸는데, 매장 프로그램이 그 칸을
  「주문 설정을 마지막으로 고친 시각」으로 쓴다(2026-12-24 매장 프로그램 담당 요청). **주문받기를 다시 켤 때는 같은 UPDATE 로 `auto_off_reason = NULL` · `unaccepted_streak = 0` 을 함께 써야 한다** — 이유만 비우면 횟수가 2 그대로라
  다시 켠 뒤 미접수 한 건에 바로 꺼지고, 이유를 남긴 채 켜면 CHECK 에 걸린다. 이 일과,
  연결 신호 응답에 이유를 넣는 것은 매장 프로그램 쪽이 한다([POS acceptance](/api/pos-acceptance.md)). CHECK 는 주문받기가 켜진 상태에서 이유가 저장되는 것을 막는다.
- **잠금 차례는 주문 → 설정이다.** 자동 취소와 접수는 주문 행을 잠근 뒤 설정 행을 고친다.
- 자동 취소는 한 건이 실패해도 나머지는 취소하고, 남은 것은 다음 차례에 다시 한다. 크론은 `test/e2e-env.ts` 가 e2e 전체에서 끈다 — 같은
  DB 를 쓰는 다른 스위트의 주문을 취소할 수 있어서다.[^pickup-scheduler]
- `customer_id` 에 외래키가 없다. 고객 표가 생기는 마이그레이션에서 건다.
- e2e 는 진짜 PostgreSQL 로 돌린다. PGlite 는 연결이 하나라 동시 요청 검사가 뜻이 없다.

# 아직 없는 것

- 매장 프로그램 경로(`/pickup/pos/orders…`, 매장 로그인 토큰)와 요청 검사: 사유 1~50자(앞뒤 공백 제거) · 줄바꿈 없음, 키는 UUID(아니면
  400), 주문 ID 가 2147483647 을 넘으면 404. 서비스는 검사하지 않는다.
- SSE 전송 · 수신 확인, 고객 알림. SSE 를 만들 때 이벤트의 `status` 는 이벤트 행이 아니라 함께 보내는 `order.status`(`toStoreOrder`)를 쓴다 —
  행에는 DB 상태만 기록돼, 환불이 끝난 이벤트도 `STORE_CANCELED` 로 적혀 있다.
- 30일이 지난 `pickup_store_requests` · `pickup_order_events` 삭제.

[^store-orders-service]: StoreOrdersService — 처리할 주문 조회와 매장 요청 처리
[^store-order-rules]: 받는 상태 · 기한 · 거절 코드
[^auto-cancel-service]: AutoCancelService — 미접수 자동 취소
[^unaccepted-streak]: 미접수 연속 횟수와 자동 OFF
[^pickup-scheduler]: PickupScheduler — 1분 크론
[^store-orders-migration]: 매장 요청 표 · 자동 OFF 칸 · 자동 취소 색인
