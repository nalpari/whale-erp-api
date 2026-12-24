---
type: Service
title: Pickup carts
description: 픽업오더 회원 장바구니 — 회원마다 하나인 서버 장바구니 표, 결제 승인 때 비우기, 7일 보관. 담기 · 고치기와 경로는 아직 없다.
tags: [pickup, carts, orders]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-24T02:10:00Z }
sources:
  - id: carts-migration
    resource: ../../prisma/migrations/20261224104655_team3_pickup_carts/migration.sql
    title: 픽업오더 회원 장바구니 표
    last_modified: 2026-12-24T02:10:00Z
  - id: cart-purge
    resource: ../../src/pickup/carts/cart-purge.ts
    title: 7일 지난 장바구니 지우기
    last_modified: 2026-12-24T02:10:00Z
  - id: orders-service
    resource: ../../src/pickup/orders/orders.service.ts
    title: OrdersService.completePayment — 승인 때 장바구니 비우기
    last_modified: 2026-12-24T02:10:00Z
---

# 무엇을 저장하나

비회원 장바구니는 기기에만 있고, 서버에는 회원 장바구니만 있다(F-CRTEDT, 2026-11-30 결정). 로그인하면 앱이 기기 장바구니를 서버로
옮기고, 그 뒤로는 서버 장바구니만 쓴다.[^carts-migration]

- `pickup_carts` — 회원마다 한 줄(`customer_id` 가 기본 키), 담은 메뉴의 점포 하나. 여러 점포 메뉴를 한 장바구니에 담지 않는다.
- `pickup_cart_items` — 메뉴 줄. 수량은 1~20(CHECK). 최근 담은 줄이 위라 `created_at` 으로 줄을 세운다.
- `pickup_cart_item_options` — 줄의 옵션과 옵션 수량. 그 줄의 수량 모두에 같게 적용한다(잔별 옵션은 1차 범위 밖).
- 가격 · 메뉴명은 저장하지 않는다. 보일 때와 결제할 때 지금 값으로 다시 셈한다(S-MDCART · ORD-20).
- 상품 · 옵션에는 외래키가 없다. 메뉴관리에서 지워진 메뉴 · 운영을 멈춘 옵션은 장바구니를 열 때 빼고 알린다(주문 표와 같은 방식).
- 장바구니를 지우면 줄 · 옵션은 외래키(`ON DELETE CASCADE`)로 함께 지워진다.

# 알아 둘 것

- **결제가 승인되면 같은 트랜잭션에서 회원 장바구니를 통째로 비운다.** `completePayment` 가 접수대기로 넘길 때 지운다. 앱이 승인 결과를
  받지 못해도, 대사가 승인을 확정해도 장바구니가 남지 않는다. 결제하는 사이 다른 기기에서 담은 메뉴도 함께 지워진다(F-CRTEDT ·
  S-OCDONE, 2026-12-09 결정).[^orders-service]
- **`updated_at` 은 7일 보관의 기준이다.** 줄을 담거나 고치거나 지울 때마다 장바구니 행의 `updated_at` 도 바꿔야 한다 — 줄만 바꾸면
  쓰고 있는 장바구니가 7일 뒤 지워진다. Prisma 의 `@updatedAt` 을 쓰지 않았으므로 직접 넣는다.
- **7일이 지난 장바구니는 하루 한 번(04:20 KST) 지운다.** 크론 `pickup-cart-purge` 다. 그래서 지우기 전 최대 하루 동안은 7일이 지난
  장바구니를 읽을 수 있다 — 읽는 쪽이 `updated_at` 을 보고 빈 장바구니로 다뤄야 한다. 여러 서버가 함께 돌아도 지울 것을 지울
  뿐이라 잠그지 않는다.[^cart-purge]
- **잠금 차례는 주문 → 장바구니다.** 승인 트랜잭션이 주문 행을 잠근 뒤 장바구니를 지운다. 장바구니를 고치는 쪽은 장바구니 행을 먼저
  잠그고 줄을 바꾸고, 장바구니를 잠근 채 주문 행을 잠그지 않는다 — 차례가 엇갈리면 승인과 교착한다.
- `customer_id` 에는 외래키가 없다. 고객 표(`customers`)가 생기는 마이그레이션에서 건다.

# 아직 없는 것

- 담기 · 합치기(같은 메뉴 · 같은 옵션은 한 줄, 한 줄 20개, 20줄), 수량 · 옵션 바꾸기, 지우기, 다른 점포 메뉴로 바꾸기.
- 장바구니를 열 때 정리 — 폐점 · 앱에 보이지 않는 점포면 비우기, 지운 메뉴 · 운영을 멈춘 옵션 빼기와 알림 문구. 비회원 장바구니도
  서버에 같은 것을 묻는다.
- 로그인 때 기기 장바구니로 바꾸기.
- 경로 — 고객 인증이 붙어야 연다.

[^carts-migration]: 픽업오더 회원 장바구니 표
[^cart-purge]: 7일 지난 장바구니 지우기
[^orders-service]: OrdersService.completePayment — 승인 때 장바구니 비우기
