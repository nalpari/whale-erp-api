---
type: Service
title: Pickup order acceptance and auto-cancel
description: 픽업오더 주문받기 ON/OFF · 매장 PC 연결 신호 · 자동 OFF 와 복귀, 미접수 주문 자동 취소. 경로와 설정 변경은 아직 없다.
tags: [pickup, stores, heartbeat, batch]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-17T07:36:31Z }
sources:
  - id: acceptance-service
    resource: ../../src/pickup/store-acceptance/store-acceptance.service.ts
    title: StoreAcceptanceService — 주문받기와 연결 신호
    last_modified: 2026-12-17T07:36:31Z
  - id: auto-cancel-service
    resource: ../../src/pickup/orders/auto-cancel.service.ts
    title: AutoCancelService — 미접수 자동 취소
    last_modified: 2026-12-17T07:36:31Z
  - id: pickup-scheduler
    resource: ../../src/pickup/pickup.scheduler.ts
    title: PickupScheduler — 1분 · 10초 크론
    last_modified: 2026-12-17T07:36:31Z
  - id: devices-migration
    resource: ../../prisma/migrations/20261222095738_team3_pickup_store_devices/migration.sql
    title: 매장 PC 표와 자동 OFF 칸
    last_modified: 2026-12-17T07:36:31Z
---

# 주문받기가 바뀌는 때

| 일 | 결과 |
|---|---|
| 사람이 켬 · 끔 | 그대로. 자동으로 꺼진 이유를 비우고, 켜면 미접수 횟수가 0 |
| 새 실행 ID 의 신호, 켜져 있는 다른 PC 없음 | OFF(이유 없음) |
| 로그아웃 · 종료 알림, 켜져 있는 다른 PC 없음 | 바로 OFF. `DISCONNECTED` 는 비우고 `UNACCEPTED_STREAK` 는 남긴다 |
| 모든 PC 의 신호가 1분 넘게 없음 | OFF `DISCONNECTED` — 10초마다 본다 |
| `DISCONNECTED` 뒤 처음 돌아온 신호 | 같은 실행이면 ON, 다른 실행이면 OFF. 한 번만 정한다 |
| 미접수 자동 취소 2건 연속 | OFF `UNACCEPTED_STREAK`. 신호가 와도 켜지지 않는다 |

근거는 S-SYACPT · S-AUSTRK · PL ORD-07 이다.[^acceptance-service]

# 알아 둘 것

- **「끊기기 전 상태」 칸이 없다.** 켜져 있던 점포만 끊김으로 끄므로 이유가 `DISCONNECTED` 면 끊기기 전은 늘 ON 이다.[^devices-migration]
- **판단은 설정 행을 잠그고 한다.** 주문과 함께 잠글 때는 늘 주문 → 설정 순서다.
- 매장 프로그램은 신호의 응답(`StoreAcceptanceDto`)을 그대로 따른다. 다른 PC 가 바꾼 것도 다음 신호(15~20초)에 안다.
- 자동 취소는 1분마다 `auto_cancel_at` 이 지난 접수대기를 찾는다. 한 건이 실패해도 나머지는 취소하고, 남은 것은 다음 차례에 다시
  한다.[^auto-cancel-service] 환불은 [Pickup cancellation and refunds](/api/pickup-refunds.md) 가 이어받는다.
- 크론은 `test/e2e-env.ts` 가 e2e 전체에서 끈다 — 같은 DB 를 쓰는 다른 스위트의 주문 · 점포를 바꿀 수 있어서다.[^pickup-scheduler]
- 종료를 알린 실행의 신호와 켜기 · 끄기는 무시한다. 늦게 온 요청이 꺼진 PC 를 되살리면 아무도 없는 점포가 주문을 받는다.
- 켜고 끄는 요청도 신호로 친다(`setAccepting` 이 PC 를 받는다). 첫 신호보다 먼저 켜도 꺼지지 않는다.

- 첫 신호보다 종료 알림이 먼저 오면 그 실행을 끝난 실행으로만 남긴다 — 늦게 온 첫 신호가 꺼진 PC 를 되살리지 않는다.
- 새로 로그인하면 앞 실행 ID 를 끝난 실행(`ended_run_uids`, 최근 20개)에 더해, 연달아 다시 로그인해도 늦게 온 옛 실행의 요청을 무시한다.
- **연결이 끊긴 동안 2건이 자동 취소되면 이유를 `UNACCEPTED_STREAK` 로 바꾼다.** 끊김은 1분이면 판정되고 자동 취소는 5분 넘게 걸려, 오래
  끊기면 흔히 생긴다. 명세(S-AUSTRK)는 「이미 OFF 면 횟수만 센다」고만 하는데, 그대로 두면 신호가 돌아올 때 아무도 확인하지 않은 점포가
  저절로 켜진다.

# 아직 없는 것

- controller, 점포가 자동 취소 시간 · 도착 최소 시간 · 번호대를 바꾸는 기능, 고객 알림, SSE.

[^acceptance-service]: StoreAcceptanceService
[^auto-cancel-service]: AutoCancelService
[^pickup-scheduler]: PickupScheduler
[^devices-migration]: 매장 PC 표와 자동 OFF 칸
