---
type: API
title: POS acceptance and heartbeats (매장 프로그램 연결 신호 · 주문받기)
description: POST /pickup/pos/heartbeats · PUT /pickup/pos/accepting-orders · POST /pickup/pos/devices/current/close — 실행 ID 로 새로 켜짐 · 종료를 가려 점포의 주문받기를 저장한다.
tags: [pos, pickup, orders]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-29T05:31:00Z }
sources:
  - id: acceptance-service
    resource: ../../src/pos/devices/acceptance.service.ts
    title: 연결 신호 · 켜기/끄기 · 종료 알림
    last_modified: 2026-12-24T08:05:00Z
  - id: device-runs
    resource: ../../src/pos/devices/device-runs.ts
    title: 실행 · 종료 규칙과 PC 행 잠금
    last_modified: 2026-12-29T05:31:00Z
  - id: lock-store-setting
    resource: ../../src/pos/lock-store-setting.ts
    title: 설정 행 잠금
    last_modified: 2026-12-24T07:40:00Z
  - id: acceptance-response-dto
    resource: ../../src/pos/devices/dto/acceptance.response.dto.ts
    title: 응답 모양
    last_modified: 2026-12-24T08:05:00Z
  - id: unaccepted-streak
    resource: ../../src/pickup/orders/unaccepted-streak.ts
    title: 미접수 연속 횟수와 자동 OFF
    last_modified: 2026-12-24T08:05:00Z
  - id: acceptance-controller
    resource: ../../src/pos/devices/acceptance.controller.ts
    title: 경로 · 토큰
    last_modified: 2026-12-24T07:40:00Z
---

설계는 `docs/plans/2026-12-23-pos-api-design.md` 3절, 토큰 · 오류 형식 · 시각은 [POS authentication](/api/pos-auth.md) 이다.

# Routes

`@UserTypes('store')` — 두 계정 모두. 점포는 토큰의 점포, PC 는 접속에 기록된 `pos_sessions.device_uid` 다(요청에서 받지 않는다).

| Route | 요청 | 응답 |
|---|---|---|
| `POST /pickup/pos/heartbeats` (15~20초마다) | `{ runUid }` | 200 `{ isAcceptingOrders, autoOffReason, serverTime }` |
| `PUT /pickup/pos/accepting-orders` | `{ runUid, isAcceptingOrders }` | 200 같은 모양 |
| `POST /pickup/pos/devices/current/close` (프로그램 종료) | `{ runUid }` | 204 |

`isAcceptingOrders` 는 규칙을 처리한 뒤 **저장된** 값이다(영업중 계산값이 아니다). 400 은 `code` 없이 `message` 목록이다. 409 는 `code: RUN_ENDED` 다(아래).
200 응답은 `{ isAcceptingOrders, autoOffReason, serverTime }` 이다. `autoOffReason` 은 저장된 「자동으로 꺼진 이유」
(`UNACCEPTED_STREAK` | `null`)다. 요청 한도는 걸지 않는다.

# 규칙 (ORD-07 · S-SYACPT)

- 켜져 있는 PC = 1분 안(60초 포함, 고객 화면 영업중과 같은 `OPEN_HEARTBEAT_MS`)에 신호를 보냈고 `closed_at` 이 없으며 `last_run_uid` 가 있는 PC. 재로그인해
  첫 신호 전인 PC 는 세지 않는다 — 그래서 A 가 재로그인한 직후 B 가 새로 켜지면 OFF 다.
- 신호의 실행 ID 가 그 PC 의 `last_run_uid` 와 다르면(첫 신호 포함) 새로 켠 것이다. 켜져 있는 다른 PC 가 없으면 OFF 저장.
- 모든 PC 가 끊겨도 바꾸지 않는다. 주기 작업이 없다.
- 켜기 · 끄기는 연결 신호로 먼저 처리한 뒤 보낸 값을 저장한다. 품절 · 밀린 주문은 확인하지 않는다.
- **켜기 · 끄기는 `auto_off_reason` 을 비운다**(S-SYACPT). 켜기는 같은 UPDATE 로 `unaccepted_streak` 도 0 이다(S-AUSTRK) — 이유를
  남긴 채 켜면 CHECK 에 걸리고, 횟수를 남기면 다음 미접수 한 건에 꺼진다. 끄기는 횟수를 바꾸지 않는다.
- 연결 신호 · 새 실행의 OFF · 종료 · 로그아웃은 이유와 횟수를 바꾸지 않는다 — 재시작해도 매장이 까닭을 본다. 자동 OFF 는
  [미접수 자동 취소](/api/pickup-store-orders.md)가 한다.
- 신호마다 PC 와 점포(`pickup_store_settings`)의 `last_heartbeat_at` 을 고친다. 새 실행이면 앞 실행을 `ended_run_uids`(최근
  20개)에 넣고 `closed_at` 을 비운다.
- 종료: `closed_at` 을 기록하고 점포의 `last_heartbeat_at` 을 닫히지 않았고 `last_run_uid` 가 있는 다른 PC 의 가장 늦은 신호로 다시 정한다(없으면
  null — 결제 전 30초 확인이 바로 막힌다). 켜져 있는 다른 PC 가 없으면 OFF. 이미 닫힌 PC 면 아무것도 바꾸지 않는다.
- 끝난 실행(`closed_at` 이 있는 같은 실행, `ended_run_uids` 의 실행)의 신호 · 켜기/끄기는 **409 `RUN_ENDED`** 「이미 종료한
  실행입니다. 새 실행 ID로 다시 보내 주세요.」이고 아무것도 저장하지 않는다(2026-12-24 사용자). 종료 알림은 그대로 204 다.
- 잠금을 기다리는 사이 접속이 끝난 신호 · 켜기/끄기는 401 `SESSION_EXPIRED` 다.

# 매장 프로그램이 409 `RUN_ENDED` 를 받으면

**새 실행 ID 를 만들어 같은 요청을 다시 보낸다**(아래 조건). 새 실행의 첫 신호라, 켜져 있는 다른 PC 가 없으면 주문받기가 OFF 로 저장되니
응답의 `isAcceptingOrders` 를 화면에 따른다. 켜기 · 끄기를 다시 보내면 보낸 값이 저장된다.

살아 있는 프로그램의 실행이 끝난 것으로 기록되는 경우가 있어 409 로 알린다 — 같은 PC 의 다른 로그인이 뒤에 커밋됐거나, 서버가
본 적 없는 옛 실행의 첫 신호가 늦게 와 지금 실행을 밀어낸 때다. 200 을 답하면 매장이 모른 채 주문을 놓친다. 서버는 409 때 점포 · 접속 id 를 warn 으로 기록한다.

매장 프로그램이 지킬 것:

- **PC 마다 프로그램은 하나만 실행한다.** 같은 PC 식별값으로 둘이 살아 있으면 서로의 실행을 끝내 409 가 되풀이되고 그때마다
  주문받기가 OFF 가 된다.
- **새 실행 ID 로 회복한 뒤 곧바로 또 409 면 자동 재전송을 멈춘다.** 그때 화면에 보일 것은 POS 작업(WHALEERPPO-64)에서 정한다.
- **실행 ID 는 프로그램 안에서 하나를 함께 쓴다.** 409 를 받은 요청의 `runUid` 가 지금 실행 ID 와 같을 때만 새로 만들고, 이미
  바뀌었으면 지금 ID 로 다시 보낸다 — 신호와 켜기가 각자 새 ID 를 만들면 방금 켠 주문받기가 꺼진다.

# 알아 둘 것

- **종료 알림은 `runUid` 가 `last_run_uid` 와 같을 때 PC 를 닫는다**(2026-12-24 사용자). 옛 실행의 늦은 알림이 새 실행을 닫으면
  그 PC 의 신호가 계속 409 다. 다르면 그 `runUid` 를 `ended_run_uids` 에 넣는다(이미 있으면 그대로). 그중 `last_run_uid` 가
  null(첫 신호 전)이고 처음 보는 `runUid` 이며 더 나중의 살아 있는 접속이 없으면 PC 도 닫는다 — 강제 종료 뒤 재로그인해 첫 신호
  전에 종료해도 앞 실행의 ON 과 신호 시각이 유지되지 않는다. 뒤늦게 온 그 실행의 신호 · 켜기는 409 다.
- **실행 ID 는 프로그램을 켤 때(자동 로그인 재개 포함)와 로그인할 때마다 새로 만들고 저장하지 않는 UUID 다.** 저장했다 다시 쓰면
  끝난 실행이라 409 다.
- **로그아웃은 실행 ID 없이 이 PC 를 닫는다**([POS authentication](/api/pos-auth.md)). 그 PC 에 더 나중에 만든 살아 있는 접속이
  있으면 닫지 않는다. 토스 POS 플러그인 접속은 이 「더 나중 접속」에 세지 않고, 그 로그아웃은 PC 를 닫지 않는다(매장 PC 가 아니다).
- **로그인은 그 PC 의 앞 실행을 끝낸다** — `last_run_uid` 를 `ended_run_uids` 에 넣고 비운다.
- **로그아웃의 PC 종료가 실패하면**(잠금 대기 시간 초과 등) 오류를 기록하고 접속만 끝낸다. PC 는 닫히지 않아 신호가 끊긴 것과 같다.
- **비밀번호 변경 · 탈퇴 · 재발급 거부로 끝난 접속은 PC 를 닫지 않아** 끊김과 같다 — ON 이 유지되고 결제는 마지막 신호부터 30초까지
  통과하며 고객 화면은 1분 뒤 준비중이다.
- **설정 행 잠금이 길면 로그아웃은 잠금이 풀리거나 트랜잭션이 실패한 뒤 답한다.**
- **더 나중의 접속이 있으면, 409 에서 회복한 앞 접속의 로그아웃은 PC 를 닫지 않는다.** 영향은 끊김과 같다.
- **자동 로그인 재개 뒤 첫 신호 전에 종료하면 PC 가 닫히지 않는다**(`last_run_uid` 에 앞 실행이 있다). 영향은 끊김과 같다.
- **폐점한 점포도 접근 토큰이 사는 동안(최대 15분) 켜기가 저장된다.** 주문은 운영 점포만 찾아 막힌다.
- **신호 · 켜기/끄기 · 종료는 `pickup_store_settings.updated_at` 을 바꾸지 않는다** — 주문 설정 응답의 `updatedAt` 이다. 알려진
  차이: 신호 · 종료 · 로그아웃이 설정 행을 처음 만든 점포는 설정을 저장한 적이 없어도 `updatedAt` 이 null 이 아니다.

# 잠금

모든 판단은 설정 행을 `FOR UPDATE` 로 잠그고 한다(행이 없으면 만든다, 주문 설정 저장과 같은 `lockStoreSetting`). 순서는
**설정 행 → PC 행(`pos_devices`) → 접속 행(`pos_sessions`)** 이고 시각은 잠금 뒤에 정한다.

- 로그인은 설정 행을 잠그지 않고 관리자 → 점포(`FOR SHARE`) → PC 행 순이다. 신호가 로그인의 것을 기다리는 곳은 PC 행 하나(설정
  행을 처음 만들 때는 점포 KEY SHARE 도 잡지만 `FOR SHARE` 와 겹치지 않는다)이고 로그인은 설정 행을 기다리지 않아 순환이 없다.
- 비밀번호 변경 · 탈퇴의 접속 종료는 접속 행만 잠그고 설정 · PC 행을 기다리지 않는다.
- **설정 행이나 PC 행을 잠근 채 관리자 행을 잠그는 코드를 더하면 순서를 다시 정한다.**
