---
type: Service
title: Pickup store screens
description: 픽업오더 고객 앱의 점포 메인 · 메뉴 목록 · 매장정보 · 메뉴 상세 API(/pickup/stores, 로그인 없음). 영업중 1분 기준, 운영에서 /pickup 을 막는 스위치, 찜 표.
tags: [pickup, stores, catalog, menus, public]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-23T06:17:41Z }
sources:
  - id: stores-controller
    resource: ../../src/pickup/stores/stores.controller.ts
    title: StoresController — /pickup/stores 네 경로
    last_modified: 2026-12-23T06:17:41Z
  - id: stores-service
    resource: ../../src/pickup/stores/stores.service.ts
    title: StoresService — 영업중 · 찜 수 · 주문수 · 이미지 주소
    last_modified: 2026-12-23T06:17:41Z
  - id: store-open
    resource: ../../src/pickup/stores/store-open.ts
    title: isOpenForBusiness — 화면의 영업중
    last_modified: 2026-12-23T06:17:41Z
  - id: store-catalog
    resource: ../../src/pickup/catalog/store-catalog.service.ts
    title: StoreCatalogService — 1팀 표를 읽는 유일한 곳
    last_modified: 2026-12-23T06:17:41Z
  - id: menu-sections
    resource: ../../src/pickup/catalog/menu-sections.ts
    title: 메뉴 목록 순서
    last_modified: 2026-12-23T06:17:41Z
  - id: api-switch
    resource: ../../src/pickup/pickup-api-switch.ts
    title: 운영 스위치 PICKUP_API_ENABLED
    last_modified: 2026-12-23T06:17:41Z
  - id: favorites-migration
    resource: ../../prisma/migrations/20261223150000_team3_pickup_store_favorites/migration.sql
    title: 점포 찜 표
    last_modified: 2026-12-23T06:17:41Z
---

# 경로

모두 `@Public()` 이다. 앱에 보이지 않는 점포(운영 아님 · 본사 점포 · 지움 · 구독 안 함, SMN-11)와 메뉴(노출 조건 SMN-01)는 404 다.
번호가 integer 범위 밖이거나 숫자가 아니면 DB 에 묻지 않고 404 다.[^stores-controller]

| # | 경로 | 주는 것 |
|---|---|---|
| 4 | `GET /pickup/stores/:storeId` | 점포명 · 소개 · 오늘의 공지 · 사진(대표 → 서브 순서, 원본 주소) · 영업중 · 픽업완료 주문수 · 찜 수 · 내 찜(지금은 늘 false) |
| 5 | `GET /pickup/stores/:storeId/menus` | 1단계 분류(탭)마다 바로 배정한 메뉴 → 2단계 분류 묶음. 메뉴 줄은 썸네일 주소 · 설명 · 적용 가격 · 판매가 · 품절 · 뱃지 |
| 6 | `GET /pickup/stores/:storeId/info` | 대표자명 · 사업자등록번호 · 주소 · 좌표 · 전화 · 요일별 영업시간 · 평일/주말 브레이크 · 소개 · 공지 · 편의시설(값과 한글) · SNS |
| 7 | `GET /pickup/stores/:storeId/menus/:productId` | 메뉴 줄 값 + 원본 이미지 주소 · 옵션 SET(필수 · 다중 · 기본 선택 · 기본 수량 · 품절) · 영업중 |

# 알아 둘 것

- **화면의 영업중은 1분, 결제를 막는 것은 30초다.** `isOpenForBusiness`(60초)와 `isTakingOrders`(30초, 주문)는 일부러 나눠 두었다.
  둘 다 `pickup_store_settings` 의 주문받기 · 마지막 연결 신호만 본다. 영업시간 · 휴무일은 영업중을 바꾸지 않는다(SIF-07).[^store-open]
- **메뉴 상세는 담기 전 확인과 같은 함수를 지난다.** 노출 · 가격 · 품절 · 옵션은 `StoreCatalogService.findProducts` 와 같은 `productsOf` 다.
  주문 쪽 결과를 바꾸지 않으려고 설명 · 이미지 · 뱃지는 노출된 메뉴에만 따로 한 번 읽는다.[^store-catalog]
- **판매가 `listPriceAmount` 는 프로모션 가격이 다음 순위 가격(일반, 없으면 표준가격)보다 쌀 때만 있다.** 그 다음 순위 가격이고, 같거나 비싸면 null 이다(SMN-04). 적용 가격 `priceAmount` 는 그래도 프로모션 가격이라 주문 금액은 같다.
- **메뉴 목록 순서는 `buildMenuSections` 하나가 정한다.** 노출 순서가 같으면 분류 번호 순서, 분류 안은 배정 상품 순서다. 여러 분류에 배정한
  메뉴는 분류마다 나온다. 메뉴가 남지 않은 분류는 빼고, 둘 다 비면 앱이 「준비된 메뉴가 없습니다.」를 보인다.[^menu-sections]
- **분류를 쓰지 않는 상품 리스트(`isCategoryUsed=false`)의 메뉴는 `uncategorized` 에 상품 번호 순서로 준다.** 명세에 이때의 탭 · 순서 규칙이
  없어 임시로 둔 모양이다.
- **이미지 주소는 300초 서명 주소다.** 서명이 실패하거나 저장소 설정이 없으면 null 이고 앱은 기본 그림을 보인다. 실패는 요청마다 warn 한 줄이다. 운영에서 저장소 설정이 없으면 기동 때 warn 을 한 번 남긴다.
- **점포 전화번호는 DB 에 숫자만 있다.** 관리자 웹처럼 하이픈을 넣어 보이는 것은 앱이 한다(SIF-04).
- **픽업오더 구독은 `isSubscribed` 하나가 본다.** 구독 표가 없어 지금은 모두 참이다. 표가 생기면 이 함수만 바꾼다 — 주문의 `findStore` 도 같이 따른다.
- **찜 수는 `pickup_store_favorites` 를 바로 센다.** 표만 먼저 만들었고 넣고 빼는 API 는 고객 인증과 함께 붙인다. `customer_id` 에는
  외래키가 없다(고객 표가 아직 없다).[^favorites-migration]

# 운영 스위치

`/pickup` 아래 모든 경로는 `PickupApiSwitchMiddleware` 를 지난다. `PickupModule` 이 경로(`pickup`, `pickup/*path`)로 걸어서, 컨트롤러가
어느 모듈에 생겨도 빠지지 않는다. 운영(`APP_ENV=prod` 또는 `NODE_ENV=production`)은 `PICKUP_API_ENABLED=true`(대소문자 무시)일 때만 열고,
비었거나 그 밖의 값이면 없는 경로와 같은 404 를 준다. 값을 넣었는데 `true` 가 아니면 기동 때 warn 을 한 줄 남긴다(응답만으로는 설정 실수를 가를 수 없다). 인증 가드보다 먼저 돌아 401 로 경로가 있다는 것을 알리지 않는다. 운영이 아니면 늘 열린다.[^api-switch]

# 아직 없는 것

- 점포 목록 · 카드 · 검색 · 찜 넣기/빼기 · 주소 검색(픽업 API 1 · 2 · 3 · 8 ~ 11), 고객 인증과 내 찜 여부.
- 메뉴 상세의 온도 분류 — 1팀 상품 표에 칸이 없다.

[^stores-controller]: StoresController
[^stores-service]: StoresService
[^store-open]: isOpenForBusiness
[^store-catalog]: StoreCatalogService
[^menu-sections]: 메뉴 목록 순서
[^api-switch]: 운영 스위치 PICKUP_API_ENABLED
[^favorites-migration]: 점포 찜 표
