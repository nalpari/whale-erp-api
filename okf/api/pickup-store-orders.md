---
type: Service
title: Pickup store orders and auto-cancel
description: 픽업오더 매장 쪽 주문 처리 — 처리할 주문 조회, 접수 · 제조완료 · 픽업완료 · 완료 취소 · 거부 · 점포 취소 · 재제조, 미접수 자동 취소와 연속 2건 주문받기 OFF, 주문 이벤트 SSE · 수신 확인, 30일 지난 이벤트 · 요청 결과 삭제. 매장 프로그램 경로는 /pickup/pos 아래.
tags: [pickup, orders, idempotency, batch]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-29T00:32:00Z }
sources:
  - id: store-orders-service
    resource: ../../src/pickup/store-orders/store-orders.service.ts
    title: StoreOrdersService — 처리할 주문 조회와 매장 요청 처리
    last_modified: 2026-12-24T07:30:00Z
  - id: store-orders-controller
    resource: ../../src/pickup/store-orders/store-orders.controller.ts
    title: StoreOrdersController — 매장 프로그램 경로
    last_modified: 2026-12-24T09:00:00Z
  - id: store-order-request-dto
    resource: ../../src/pickup/store-orders/dto/store-order.request.dto.ts
    title: 사유 · 재제조 요청 검사
    last_modified: 2026-12-24T09:00:00Z
  - id: store-order-events
    resource: ../../src/pickup/store-orders/store-order-events.service.ts
    title: StoreOrderEventsService — 주문 이벤트 전달 · 수신 확인
    last_modified: 2026-12-29T00:32:00Z
  - id: store-order-stream
    resource: ../../src/pickup/store-orders/store-order-events.controller.ts
    title: StoreOrderEventsController — SSE 연결
    last_modified: 2026-12-29T00:32:00Z
  - id: store-order-purge
    resource: ../../src/pickup/store-orders/store-order-purge.ts
    title: 30일 지난 이벤트 · 요청 결과 지우기
    last_modified: 2026-12-24T09:30:00Z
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

# 경로

| 경로 | 하는 일 |
|---|---|
| `GET /pickup/pos/active-orders` | 처리할 주문(`listActive`) — 다시 연결 · 다시 시작 · 30초 조회 |
| `POST /pickup/pos/orders/{orderId}/accept` · `ready` · `pickup` · `undo-pickup` | 접수 · 제조완료 · 픽업완료 · 완료 취소 — 본문 없음, 200 |
| `POST /pickup/pos/orders/{orderId}/reject` · `cancel` | 점포 거부 · 점포 취소 `{ reason }` — 200 |
| `POST /pickup/pos/orders/{orderId}/remakes` | 재제조 `{ reason, faultType, items: [{ orderItemId, quantity }] }` — 201 |
| `GET /pickup/pos/order-events/stream` | 주문 이벤트 SSE |
| `POST /pickup/pos/order-events/{eventId}/acknowledgements` | 수신 확인 — 204 |

- 매장 프로그램 토큰(`@UserTypes('store')`)만 받고, 점포는 토큰의 점포다. 다른 점포의 주문은 404 `ORDER_NOT_FOUND`.[^store-orders-controller]
  [POS order settings](/api/pos-order-settings.md) 와 같이 `PosExceptionFilter` 를 걸고, 응답 시각은 모두 한국 시각 `+09:00` · 밀리초다(`toKstIso`)
  — 매장 프로그램 담당의 주문내역 상세와 같은 모양이어야 해서 `toStoreOrder` 가 그렇게 쓴다.
- 처리할 주문은 `/pickup/pos/orders/active` 가 아니라 `/pickup/pos/active-orders` 다. 주문내역 목록 · 상세(`/pickup/pos/orders`,
  `/pickup/pos/orders/{orderId}`)는 매장 프로그램 담당의 경로라, `active` 가 주문 번호 자리에 잡히지 않게 나눴다.
- 거절(409)은 `code` 와 지금 주문 `order` 를 준다 — 매장 프로그램은 그것으로 화면을 맞춘다(`StoreOrderErrorResponseDto`). 같은 키를
  처리 중인 409 `IDEMPOTENCY_KEY_IN_USE` 에는 `order` 가 없다 — 잠시 뒤 같은 키로 다시 보낸다.
- 상태 변경은 헤더 `Idempotency-Key`(UUID)가 꼭 있어야 한다 — 없거나 UUID 가 아니면 400 `IDEMPOTENCY_KEY_REQUIRED`.
- 요청 검사(400): 사유는 앞뒤 공백을 떼고 코드 포인트로 1~50자(DB CHECK `char_length` 와 같게 — `MaxLength` 는 「❤️」를 한 글자로 센다),
  제어 문자 · 줄 구분 문자 없음. 재제조 메뉴 줄은 1~20개, 같은 줄 두 번 금지, 수량 1~20. 그 줄의
  수량을 넘는지 · 그 주문의 줄인지는 서비스가 본다.[^store-order-request-dto]

# 주문 이벤트 SSE

- 메시지는 `id:` 이벤트 ID(`event_uid`), `event: order`, `data:` `StoreOrderEventDto` 한 줄(`eventId` · `kind` · `orderId` · `status` ·
  `occurredAt` · `order`)이다. `status` 는 이벤트 행이 아니라 지금 주문의 상태(`toStoreOrder`)다 — 행에는 DB 상태만 기록돼, 환불이 끝난
  이벤트도 `STORE_CANCELED` 로 적혀 있다(ORD-01).[^store-order-events]
- **서버가 여러 대라 이벤트를 만든 서버가 바로 보내지 않는다.** 연결이 하나라도 있는 서버는 1초마다 그 서버에 연결된 점포의 「최근 10초 안에
  만든 이벤트」를 읽어, 아직 보내지 않은 것을 보낸다. 이벤트 번호는 커밋 순서가 아니라 INSERT 순서라 번호로만 따라가면 늦게 커밋된 이벤트를
  놓친다. 10초보다 늦게 커밋된 것은 매장 프로그램이 30초마다 하는 처리할 주문 조회가 채운다. 놓친 이벤트를 다시 보내지 않고
  `Last-Event-ID` 도 읽지 않는다(ORD-13).
- **인증은 연결할 때 한 번이다**(`Authorization: Bearer`, 쿼리 · 쿠키 아님). 접속 토큰의 `exp` 시각에 서버가 끊고, 로그아웃 · 접속 종료는
  1초마다 하는 이벤트 조회 차례에 연결된 접속을 함께 확인해 끊는다(S-SYEVNT 「바로 끊는다」). 접속 종료는 `pos_sessions.revoked_at` 에
  기록되므로 로그아웃을 받은 서버와 스트림을 가진 서버가 달라도 다음 조회 차례에 끊긴다(조회가 늦으면 그만큼 늦다). 15초마다
  보내는 `: ping` 때도 한 번 더 확인한다(확인하지 못하면 끊는다).[^store-order-stream]
- 수신 확인은 처음 확인한 시각만 남기고 이미 확인된 이벤트도 204 다. 다른 점포 · 없는 이벤트 · UUID 가 아닌 번호는 404 `EVENT_NOT_FOUND`.
- 프록시가 모아 두지 않게 `X-Accel-Buffering: no` · `Cache-Control: no-transform` 을 보낸다. 앞단 프록시의 읽기 제한 시간은 15초보다 길어야 한다.
- 이 서버에 그 점포의 첫 연결이면 연결 전 최대 10초 안의 이벤트도 받는다(이미 연결이 있었으면 받지 않는다). 매장 프로그램은 이벤트 ID 로
  거르므로 해는 없다. 「10초」는 이벤트를 쓴 서버와 읽는 서버의 시계로 재므로 서버 시계가 NTP 로 맞아 있어야 한다.
- 서버를 끌 때 열린 연결을 모두 소켓째 끊고(`onModuleDestroy`), 그 뒤 들어오는 연결은 503 이다 — `server.close()` 는 쉬는 연결만 닫아,
  그대로 두면 열린 스트림이나 곧바로 다시 붙은 연결이 토큰 만료까지 종료를 붙잡는다. 매장이 끊으면 응답의 `close` 로 정리하고, 보내지
  못한 글이 1MB 넘게 쌓이면 소켓을 끊는다. 토큰 만료 · 접속 종료로 닫을 때도 5초 안에 끝을 받지 못하면 끊는다.
- 1초마다 읽을 때는 이벤트 번호만 읽고, 아직 보내지 않은 이벤트의 주문만 메뉴 · 결제와 함께 다시 읽는다.
- 30일이 지난 `pickup_order_events` · `pickup_store_requests` 는 크론 `pickup-store-order-purge` 가 매일 04:40(KST) 5,000건씩 나눠 지운다(S-SYEVNT).
  주문 상태 이력은 지우지 않는다.[^store-order-purge] 두 표 모두 `created_at` 색인을 쓴다
  (`20261224174348_team3_pickup_order_events_created_at`).

# 지금 있는 것

응답 모양 · 거절 코드는 12월 11일 매장 주문 API 초안(git 기록 `6f49e772^1:docs/plans/2026-12-11-store-order-api-draft.yaml`)을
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

- 고객 알림(접수 · 제조완료 · 취소 푸시, ORD-18).

[^store-orders-service]: StoreOrdersService — 처리할 주문 조회와 매장 요청 처리
[^store-orders-controller]: StoreOrdersController — 매장 프로그램 경로
[^store-order-request-dto]: 사유 · 재제조 요청 검사
[^store-order-events]: StoreOrderEventsService — 주문 이벤트 전달 · 수신 확인
[^store-order-stream]: StoreOrderEventsController — SSE 연결
[^store-order-purge]: 30일 지난 이벤트 · 요청 결과 지우기
[^store-order-rules]: 받는 상태 · 기한 · 거절 코드
[^auto-cancel-service]: AutoCancelService — 미접수 자동 취소
[^unaccepted-streak]: 미접수 연속 횟수와 자동 OFF
[^pickup-scheduler]: PickupScheduler — 1분 크론
[^store-orders-migration]: 매장 요청 표 · 자동 OFF 칸 · 자동 취소 색인
