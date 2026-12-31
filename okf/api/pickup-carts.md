---
type: Service
title: Pickup carts
description: 픽업오더 회원 장바구니 — 회원마다 하나인 서버 장바구니, 담기 · 합치기 · 고치기, 열 때 정리, 로그인 때 기기 장바구니로 바꾸기, 비회원 확인, 결제 승인 때 비우기, 7일 보관. 경로는 /pickup/me/cart(고객 토큰) · /pickup/cart/check.
tags: [pickup, carts, orders]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-31T01:00:00Z }
sources:
  - id: carts-migration
    resource: ../../prisma/migrations/20261224104655_team3_pickup_carts/migration.sql
    title: 픽업오더 회원 장바구니 표
    last_modified: 2026-12-24T02:10:00Z
  - id: cart-names-migration
    resource: ../../prisma/migrations/20261224111128_team3_pickup_cart_names/migration.sql
    title: 장바구니에 담을 때의 메뉴명 · 옵션명
    last_modified: 2026-12-24T02:40:00Z
  - id: carts-customer-fk-migration
    resource: ../../prisma/migrations/20261229111723_team3_pickup_carts_customer_fk/migration.sql
    title: 장바구니 회원 외래키
    last_modified: 2026-12-29T02:32:00Z
  - id: carts-service
    resource: ../../src/pickup/carts/carts.service.ts
    title: CartsService — 열기 · 확인 · 담기 · 고치기 · 지우기 · 바꾸기
    last_modified: 2026-12-29T02:32:00Z
  - id: carts-controller
    resource: ../../src/pickup/carts/carts.controller.ts
    title: CartsController · GuestCartController — 장바구니 경로
    last_modified: 2026-12-29T02:32:00Z
  - id: carts-request-dto
    resource: ../../src/pickup/carts/dto/cart.request.dto.ts
    title: 장바구니 요청 검사
    last_modified: 2026-12-24T05:00:00Z
  - id: cart-purge
    resource: ../../src/pickup/carts/cart-purge.ts
    title: 7일 지난 장바구니 지우기
    last_modified: 2026-12-24T02:10:00Z
  - id: orders-service
    resource: ../../src/pickup/orders/orders.service.ts
    title: OrdersService.completePayment — 승인 때 장바구니 비우기
    last_modified: 2026-12-24T02:10:00Z
  - id: store-catalog
    resource: ../../src/pickup/catalog/store-catalog.service.ts
    title: StoreCatalogService.findOperatingOptions — 운영 중인 옵션
    last_modified: 2026-12-31T06:21:01Z
---

# 무엇을 저장하나

비회원 장바구니는 기기에만 있고, 서버에는 회원 장바구니만 있다(F-CRTEDT, 2026-11-30 결정). 로그인하면 앱이 기기 장바구니를 서버로
옮기고, 그 뒤로는 서버 장바구니만 쓴다.[^carts-migration]

- `pickup_carts` — 회원마다 한 줄(`customer_id` 가 기본 키), 담은 메뉴의 점포 하나. 여러 점포 메뉴를 한 장바구니에 담지 않는다.
  행이 있으면 줄이 하나 이상이다 — 마지막 줄을 지우면 행도 지운다.
- `pickup_cart_items` — 메뉴 줄. 수량은 1~20(CHECK). 최근 담은 줄이 위라 `created_at` 으로 줄을 세운다.
- `pickup_cart_item_options` — 줄의 옵션과 옵션 수량. 그 줄의 수량 모두에 같게 적용한다(잔별 옵션은 1차 범위 밖).
- 가격은 저장하지 않는다. 보일 때와 결제할 때 지금 값으로 다시 셈한다(S-MDCART · ORD-20).
- 메뉴명 · 옵션명은 담을 때의 값을 저장하지만 뺀 것을 알릴 때만 쓴다 — 옵션 줄은 상품 수정에서 지워질 수 있어 그때는 이름을 다시 읽을 수
  없다. 보일 이름은 지금 값이다.[^cart-names-migration]
- 상품 · 옵션에는 외래키가 없다(주문 표와 같은 방식). 장바구니를 지우면 줄 · 옵션은 외래키(`ON DELETE CASCADE`)로 함께 지워진다.

# 경로

| 경로 | 하는 일 |
|---|---|
| `GET /pickup/me/cart` | 장바구니 열기(`open`) |
| `PUT /pickup/me/cart` | 로그인 때 기기 장바구니 옮기기(`replace`) |
| `POST /pickup/me/cart/items` | 담기(`add`) — 200 |
| `PATCH /pickup/me/cart/items/:cartItemId` | 수량 바꾸기 `{ quantity }` |
| `PUT /pickup/me/cart/items/:cartItemId/options` | 옵션 바꾸기 `{ options }` — 그 줄의 옵션 전체 |
| `DELETE /pickup/me/cart/items/:cartItemId` | 지우기 — 204 가 아니라 바뀐 장바구니를 준다 |
| `POST /pickup/cart/check` | 비회원 장바구니 확인(`inspect`) — 로그인 없이, 200 |

- `/pickup/me/cart` 는 고객 토큰(`@UserTypes('customer')` · `@CurrentCustomer()`)으로 받는다 — 토큰이 없거나 끝난 접속 · 탈퇴한
  회원은 401. 임시 고객 헤더(`x-pickup-dev-customer`)는 읽지 않는다. 응답은 모두 `CartDto` 다.[^carts-controller]
- 요청 검사(400): 수량 1~20, 기기 장바구니 20줄, 한 줄 옵션 50개 · 같은 옵션 두 번 금지, 옵션 수량 1 이상, 기기 줄의 메뉴명 · 옵션명
  1~200자(NUL 없음), 배열 안의 배열, 모르는 칸. 400 본문은 다른 경로와 같은 ValidationPipe 꼴(`message` 가 목록, `code` 없음)이라
  앱은 HTTP 상태로 가른다. 옵션마다의 최대 수량은 메뉴 값을 아는 서비스가 본다(409 `LINE_NOT_ORDERABLE`).[^carts-request-dto]
- 줄 번호가 숫자가 아니면 404 `CART_ITEM_NOT_FOUND` 다.
- 기기 장바구니가 비었으면 `storeId` 는 null 이어도 된다(빈 장바구니 응답 그대로). 줄이 있으면 필수다.

# CartsService

| 함수 | 하는 일 |
|---|---|
| `open` | 장바구니 열기 — 아래 「열 때 정리」를 하고 보일 값을 준다 |
| `inspect` | 비회원 장바구니 확인 — 기기에서 보낸 줄로 같은 정리를 하고, 아무것도 저장하지 않는다 |
| `add` | 담기(S-MDCART). 같은 메뉴 · 같은 옵션 줄이 있으면 수량을 늘린다 |
| `changeQuantity` · `changeOptions` · `remove` | 수량 · 옵션 바꾸기, 지우기(S-CEQTYD · S-CEOPTC) |
| `replace` | 로그인 때 기기 장바구니로 바꾸기 |

쓰는 함수는 모두 바뀐 장바구니를 `open` 으로 다시 읽어 준다.[^carts-service]

## 담기 · 고치기

- **같은 메뉴 · 같은 옵션이란 옵션과 옵션 수량이 모두 같은 것이다.** 합친 수량이 20을 넘으면 20까지만 담고 `QUANTITY_CAPPED` 를
  알린다. 다시 담은 줄은 `created_at` 을 지금으로 바꿔 위로 올린다.
- **새 줄이 생길 때만 20줄을 센다.** 20줄에서 합쳐지는 담기는 되고, 새 줄은 409 `CART_FULL` 이다.
- **다른 점포 메뉴가 있으면 409 `CART_OTHER_STORE`(`cartStoreId`) 다.** 앱이 묻고, [담기]면 `replaceOtherStore` 로 다시 보내 앞의
  메뉴를 모두 지운 뒤 새 메뉴를 넣는다.
- **담기는 영업중 점포여야 한다**(MNU-15, 409 `STORE_NOT_OPEN`). 점포 화면과 같은 1분 기준(`isOpenForBusiness`)이다 — 결제를 막는
  30초 기준은 [결제하기] 확인이 본다. 옵션 바꾸기는 준비중이어도 된다.
- **담기 · 옵션 바꾸기는 메뉴 상세와 같은 규칙으로 확인한다.** 보이지 않는 메뉴 · 품절 · 선택할 수 없는 옵션 · 필수 묶음 비움 · 옵션 수량
  넘침이면 409 `LINE_NOT_ORDERABLE`(`issues`) 이다. 옵션을 바꿔 다른 줄과 같아지면 그 줄을 이 줄에 합친다(S-CEOPTC).
- 수량 범위(1~20)는 부르는 쪽이 검사한다. 없는 줄 · 남의 줄은 404 `CART_ITEM_NOT_FOUND` 다.

## 열 때 정리

되돌아오지 않는 변경만 정리하고 알린다(F-CRTEDT 확인 시점). 정리한 것은 저장돼 다시 열면 알리지 않는다.

- 앱에 보이지 않는 점포(폐점 · 삭제 · 본사 · 구독 안 함)면 장바구니를 비우고 `STORE_UNAVAILABLE`.
- 상품이 없어진 줄(지워짐 · 다른 BP)은 빼고 `PRODUCT_REMOVED`. 메뉴명은 담을 때의 이름이다. 상품은 한 번도 활성화하지 않았을 때만
  지울 수 있어 실제로는 드물다 — 비활성 · 상품 리스트 제외 · 점포 매핑 해제는 「판매 중지 · 노출 조건 탈락」으로 보고 남긴다
  (F-CRTEDT 의 「메뉴관리에서 지워진 메뉴」를 행이 지워진 상품으로 읽었다).
- 운영을 멈춘 옵션은 지우고 `OPTION_REMOVED`. **운영 중이란 옵션 줄 · 옵션 묶음이 지워지지 않았고 활성이며, 옵션 상품이 활성이고 지워지지 않은 것이다**
  (`findOperatingOptions`) — 점포의 판매 중지 · 품절은 되돌아오는 변경이라 지우지 않는다.[^store-catalog] 장바구니는 픽업 채널(`PICK_UP_ORDER`, 카탈로그의
  기본 채널)로 읽는다.
- 품절 · 판매 중지 · 노출 조건 탈락 · 주문받기 · 가격은 보지 않는다. 가격은 지금 값으로 보이고 줄의 `issues` 에는 옵션 문제만 넣는다
  — `OPTION_UNAVAILABLE`(점포가 판매를 멈춘 옵션), `OPTION_INVALID`(필수 묶음이 비었거나 옵션 수량이 넘침). 걸린 줄은
  `lineAmount` 가 null 이다.
- 옵션을 지워 같은 메뉴 · 같은 옵션이 된 줄은 위의 줄에 합친다(20까지, 넘치면 `QUANTITY_CAPPED`).
- 7일이 지난 장바구니는 열 때 지우고 빈 장바구니로 준다.
- **메뉴 값은 잠그기 전에 읽는다.** 잠금을 쥔 채 풀에서 연결을 더 빌리면 동시 요청에 풀이 바닥날 수 있고, 결제 승인도 그만큼 기다린다.
  그래서 잠근 뒤 점포 · 줄 번호 · 수량 · 옵션이 읽을 때와 다르면(그 사이 담기 · 고치기 · 다른 열기의 정리 · 승인) 정리하지 않고 다시
  읽는다(두 번까지). 정리는 `updated_at` 을 바꾸지 않아 그 값으로는 가를 수 없다. 줄 번호로만 지우고, 합쳐 늘어난 줄의 수량만 고친다. 옵션 바꾸기도 같은 까닭으로 확인을 먼저 한다.
- 알림은 종류마다 하나이고, 여럿이면 `message` 를 줄바꿈으로 잇는다. 문구는 명세 원문이다.

## 로그인 때 바꾸기

기기 장바구니가 비었으면 서버 장바구니를 그대로 쓰고, 서버 장바구니가 비었으면 옮기기만 한다. 기기 점포가 앱에 보이지 않으면 바꾸지
않고 서버 장바구니를 그대로 둔 채 `STORE_UNAVAILABLE` 을 알린다. 기기 줄이 정리로 모두 빠져도 바꾸지 않고 뺀 것만 알린다 — 바꾼
뒤 열면 비워져 서버 장바구니까지 잃기 때문이다. 둘 다 있으면 합치지 않고 기기
장바구니로 바꾸고 `CART_REPLACED` 를 알린다. 기기가 담을 때 이미 지킨 규칙(합치기 · 20줄)은 다시 보지 않고, 줄 수 · 수량의 범위만
부르는 쪽이 검사한다.

# 알아 둘 것

- **결제가 승인되면 같은 트랜잭션에서 회원 장바구니를 통째로 비운다.** `completePayment` 가 접수대기로 넘길 때 지운다. 앱이 승인 결과를
  받지 못해도, 대사가 승인을 확정해도 장바구니가 남지 않는다. 결제하는 사이 다른 기기에서 담은 메뉴도 함께 지워진다(F-CRTEDT ·
  S-OCDONE, 2026-12-09 결정).[^orders-service]
- **`updated_at` 은 7일 보관의 기준이다.** 담기 · 고치기 · 지우기마다 장바구니 행의 `updated_at` 을 바꾼다 — Prisma 의
  `@updatedAt` 을 쓰지 않았으므로 직접 넣는다. 열 때 정리는 고객이 바꾼 것이 아니라 바꾸지 않는다.
- **7일이 지난 장바구니는 하루 한 번(04:20 KST) 지운다.** 크론 `pickup-cart-purge` 다. 지우기 전에 열면 `open` 이 지운다. 여러 서버가
  함께 돌아도 지울 것을 지울 뿐이라 잠그지 않는다.[^cart-purge]
- **장바구니 행은 지우고 다시 만들지 않는다.** 다른 점포로 바꾸기 · 로그인 때 바꾸기는 줄만 지우고 행의 점포를 고친다. 행을 지우고
  새로 만들면 겹친 결제 승인의 `deleteMany` 가 새 행을 보지 못해 장바구니를 비우지 못한다.
- **잠금 차례는 회원 행(FOR KEY SHARE) → 회원별 advisory lock → 장바구니 행이다.** 회원 행은 `ACTIVE` 일 때만 잡고 아니면 401 —
  가드를 지난 뒤 탈퇴하면 탈퇴(회원 행 FOR UPDATE → 장바구니 삭제)가 지운 장바구니를 다시 만들지 않는다. FOR KEY SHARE 라 비밀번호
  변경 같은 회원 행 수정은 기다리지 않는다. 행이 없을 때 둘이 함께 만들지 않게 advisory lock 을 잡는다. 승인 트랜잭션은 주문 행 →
  장바구니 행 차례이므로, 장바구니를 잠근 채 주문 행을 잠그면 승인과 교착한다.[^carts-service]
- 영업중은 `StoresService.openStoreIds` 가 private 이라 설정 행을 직접 읽고 같은 판정 함수(`isOpenForBusiness`)를 쓴다.
- `customer_id` 는 `customers` 에 외래키(`ON DELETE CASCADE`)로 잇는다 — 회원 모델을 고치지 않으려고 SQL 에만 있다. 탈퇴는 회원 행을
  지우지 않고 장바구니를 직접 지운다. 외래키를 걸 때 그때까지의 장바구니는 모두 지웠다 — 임시 고객 가드로 만든 시험 자료라, 번호가
  실제 회원과 겹치면 남의 장바구니가 붙는다(`20261229111723_team3_pickup_carts_customer_fk`).[^carts-customer-fk-migration]

# 아직 없는 것

- 서비스는 요청 범위를 다시 검사하지 않으므로, 다른 곳에서 서비스를 부를 때도 같은 검사를 거쳐야 한다(넘치면 DB 오류 500).
- 같은 메뉴 담기 · 원터치 재주문(S-RESAME) — 같은 합치기 규칙을 쓴다.

[^carts-migration]: 픽업오더 회원 장바구니 표
[^carts-customer-fk-migration]: 장바구니 회원 외래키
[^cart-names-migration]: 장바구니에 담을 때의 메뉴명 · 옵션명
[^carts-controller]: CartsController · GuestCartController — 장바구니 경로
[^carts-request-dto]: 장바구니 요청 검사
[^carts-service]: CartsService — 열기 · 확인 · 담기 · 고치기 · 지우기 · 바꾸기
[^cart-purge]: 7일 지난 장바구니 지우기
[^orders-service]: OrdersService.completePayment — 승인 때 장바구니 비우기
[^store-catalog]: StoreCatalogService.findOperatingOptions — 운영 중인 옵션
