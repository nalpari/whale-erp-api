---
type: Service
title: Pickup store screens
description: 픽업오더 고객 앱의 홈 목록 · 카드 · 점포 메인 · 메뉴 목록 · 매장정보 · 메뉴 상세 · 주소 검색 API(/pickup/stores · /pickup/addresses, 로그인 없음). 영업중 1분 기준, 운영에서 /pickup 을 막는 스위치, 찜 표, 주소 검색 요청 제한.
tags: [pickup, stores, catalog, menus, addresses, public]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-23T08:30:26Z }
sources:
  - id: stores-controller
    resource: ../../src/pickup/stores/stores.controller.ts
    title: StoresController — /pickup/stores 경로
    last_modified: 2026-12-23T08:30:26Z
  - id: stores-service
    resource: ../../src/pickup/stores/stores.service.ts
    title: StoresService — 영업중 · 찜 수 · 주문수 · 이미지 주소
    last_modified: 2026-12-23T08:30:26Z
  - id: store-open
    resource: ../../src/pickup/stores/store-open.ts
    title: isOpenForBusiness — 화면의 영업중
    last_modified: 2026-12-23T06:17:41Z
  - id: store-catalog
    resource: ../../src/pickup/catalog/store-catalog.service.ts
    title: StoreCatalogService — 1팀 표를 읽는 유일한 곳
    last_modified: 2026-12-23T08:30:26Z
  - id: menu-sections
    resource: ../../src/pickup/catalog/menu-sections.ts
    title: 메뉴 목록 순서
    last_modified: 2026-12-23T08:10:15Z
  - id: api-switch
    resource: ../../src/pickup/pickup-api-switch.ts
    title: 운영 스위치 PICKUP_API_ENABLED
    last_modified: 2026-12-23T06:17:41Z
  - id: address-search
    resource: ../../src/pickup/addresses/address-search.ts
    title: AddressSearchService — 도로명주소 API · 카카오 주소 검색
    last_modified: 2026-12-23T08:30:26Z
  - id: addresses-controller
    resource: ../../src/pickup/addresses/addresses.controller.ts
    title: AddressesController — /pickup/addresses 와 요청 제한
    last_modified: 2026-12-23T08:10:15Z
  - id: favorites-migration
    resource: ../../prisma/migrations/20261223150000_team3_pickup_store_favorites/migration.sql
    title: 점포 찜 표
    last_modified: 2026-12-23T06:17:41Z
---

# 경로

모두 `@Public()` 이다. 점포 하나를 여는 경로(4 ~ 7)는 앱에 보이지 않는 점포(운영 아님 · 본사 점포 · 지움 · 구독 안 함, SMN-11)와 메뉴(노출 조건 SMN-01)가 404 고,
번호가 integer 범위 밖이거나 숫자가 아니면 DB 에 묻지 않고 404 다. 목록 · 카드(1 · 2)는 그런 점포를 404 없이 빼고, 카드의 번호가 틀리면 400 이다.[^stores-controller]

| # | 경로 | 주는 것 |
|---|---|---|
| 1 | `GET /pickup/stores` | `{ items, total }` — 앱에 보이는 점포 전체(점포 번호 순서, 쪽을 나누지 않아 total 은 items 수): 점포명 · 좌표 · 영업중 · 찜 수 · 픽업완료 주문수. 거리 · 5km · 정렬은 앱이 한다(고객 위치를 보내지 않는다, MBR-46) |
| 2 | `GET /pickup/stores/cards?ids=1,2,…` | `{ items, total }` — 받은 순서대로 카드의 나머지: 대표 이미지(없으면 서브 첫 장) 썸네일 · 도로명주소(상세 뺌) · 점포 메인에서 먼저 보이는 메뉴 이름 3개. 20곳까지, 같은 번호는 한 번(`?ids=1&ids=2` 꼴도 받는다), 보이지 않는 점포는 404 대신 뺀다. 같은 IP 는 분당 120건(확정 아님, `StoreCardsThrottlerGuard`) |
| 4 | `GET /pickup/stores/:storeId` | 점포명 · 소개 · 오늘의 공지 · 사진(대표 → 서브 순서, 원본 주소) · 영업중 · 픽업완료 주문수 · 찜 수 · 내 찜(지금은 늘 false) |
| 5 | `GET /pickup/stores/:storeId/menus` | 1단계 분류(탭)마다 바로 배정한 메뉴 → 2단계 분류 묶음. 메뉴 줄은 썸네일 주소 · 설명 · 적용 가격 · 판매가 · 품절 · 뱃지 |
| 6 | `GET /pickup/stores/:storeId/info` | 대표자명 · 사업자등록번호 · 주소 · 좌표 · 전화 · 요일별 영업시간 · 평일/주말 브레이크 · 소개 · 공지 · 편의시설(값과 한글) · SNS |
| 7 | `GET /pickup/stores/:storeId/menus/:productId` | 메뉴 줄 값 + 원본 이미지 주소 · 옵션 SET(필수 · 다중 · 기본 선택 · 기본 수량 · 품절) · 영업중 |
| 11 | `POST /pickup/addresses/search` `{ keyword, page }` · `POST /pickup/addresses/coordinates` `{ roadAddress, jibunAddress }` | 도로명주소 검색(한 쪽 10건) · 선택한 주소의 위도 · 경도. 조회라 200. 아래 「주소 검색」 |

`cards` 는 `:storeId` 보다 먼저 선언한다 — 뒤에 두면 「cards」가 점포 번호로 잡혀 404 다.

# 알아 둘 것

- **화면의 영업중은 1분, 결제를 막는 것은 30초다.** `isOpenForBusiness`(60초)와 `isTakingOrders`(30초, 주문)는 일부러 나눠 두었다.
  둘 다 `pickup_store_settings` 의 주문받기 · 마지막 연결 신호만 본다. 영업시간 · 휴무일은 영업중을 바꾸지 않는다(SIF-07).[^store-open]
  그 두 값은 매장 PC 쪽(`src/pos`)이 쓰고 이 화면들은 읽기만 한다. 점포 화면에서 그 표를 읽는 곳은 `StoresService.openStoreIds` 하나다 — 저장할 표가 바뀌면 거기와 `isOpenForBusiness` 만 고친다.[^stores-service]
- **주문수 · 찜 수는 `StoresService.countsOf` 하나가 센다.** 주문수는 전체 기간의 `PICKED_UP` 만이다(취소 · 진행 중 제외). 홈 목록과 점포 메인이 같은 함수를 쓴다.
  요청마다 `groupBy` 로 센다 — 목록이 200ms 를 넘으면 점포별 칸으로 쌓는다(`ponytail:` 표시).[^stores-service]
- **카드의 메뉴 이름은 점포 메인 메뉴 목록에서 뽑는다.** `findMenus` 결과를 `menusInOrder`(1단계마다 바로 배정 → 2단계 묶음 → 분류 없는 메뉴, 같은 메뉴는 처음 자리만)로 펴서 앞 3개다. 점포 메인 이미지 서명도 같은 함수로 한 번씩만 한다.[^menu-sections]
  점포마다 `findMenus` 를 부르되 4곳씩 읽는다 — 요청 하나가 모든 모듈이 함께 쓰는 DB 연결 풀을 여럿 잡지 않게 한다.
  점포 500곳 × 메뉴 100개 시드에서 카드 20곳이 로컬 단건 약 100ms, 동시 10건이면 건마다 약 1초다. 더 줄이려면 점포 묶음으로 읽는 함수로 바꾼다(`ponytail:` 표시).
  로그인 없이 열리는 경로라 같은 IP 는 분당 120건까지다. 통신사 망은 여러 고객이 IP 하나를 함께 써서 주소 검색(30건)보다 넉넉히 잡는다. 확정한 값이 아니다.
- **메뉴 상세는 담기 전 확인과 같은 함수를 지난다.** 노출 · 가격 · 품절 · 옵션은 `StoreCatalogService.findProducts` 와 같은 `productsOf` 다.
  주문 쪽 결과를 바꾸지 않으려고 설명 · 이미지 · 뱃지는 노출된 메뉴에만 따로 한 번 읽는다.[^store-catalog]
- **온도(HOT · ICE)는 따로 칸이 없다.** 사업자가 상품 뱃지로 붙이면 다른 뱃지와 똑같이 `badges` 로 나간다(MNU-01).
- **판매가 `listPriceAmount` 는 프로모션 가격이 다음 순위 가격(일반, 없으면 표준가격)보다 쌀 때만 있다.** 그 다음 순위 가격이고, 같거나 비싸면 null 이다(SMN-04). 적용 가격 `priceAmount` 는 그래도 프로모션 가격이라 주문 금액은 같다.
- **메뉴 목록 순서는 `buildMenuSections` 하나가 정한다.** 노출 순서가 같으면 분류 번호 순서, 분류 안은 배정 상품 순서다. 여러 분류에 배정한
  메뉴는 분류마다 나온다. 메뉴가 남지 않은 분류는 빼고, 둘 다 비면 앱이 「준비된 메뉴가 없습니다.」를 보인다.[^menu-sections]
- **분류를 쓰지 않는 상품 리스트(`isCategoryUsed=false`)의 메뉴는 `uncategorized` 에 상품 번호 순서로 준다.** 앱은 탭 · [전체 카테고리] · 분류 제목 없이
  이 한 목록을 보인다(SMN-03). 명세의 「상품 등록순」과 같다 — 상품 번호가 자동 증가라 넣은 순서대로 붙는다. 표준 상품 리스트에는 이 칸이 없다.
- **이미지 주소는 300초 서명 주소다.** 서명이 실패하거나 저장소 설정이 없으면 null 이고 앱은 기본 그림을 보인다. 실패는 요청마다 warn 한 줄이다. 운영에서 저장소 설정이 없으면 기동 때 warn 을 한 번 남긴다.
- **점포 전화번호는 DB 에 숫자만 있다.** 관리자 웹처럼 하이픈을 넣어 보이는 것은 앱이 한다(SIF-04).
- **픽업오더 구독은 `isSubscribed` 하나가 본다.** 구독 표가 없어 지금은 모두 참이다. 표가 생기면 이 함수만 바꾼다 — 주문의 `findStore` 도 같이 따른다.
- **찜 수는 `pickup_store_favorites` 를 바로 센다.** 표만 먼저 만들었고 넣고 빼는 API 는 고객 인증과 함께 붙인다. `customer_id` 에는
  외래키가 없다(고객 표가 아직 없다).[^favorites-migration]

# 운영 스위치

`/pickup` 아래 모든 경로는 `PickupApiSwitchMiddleware` 를 지난다. `PickupModule` 이 경로(`pickup`, `pickup/*path`)로 걸어서, 컨트롤러가
어느 모듈에 생겨도 빠지지 않는다. 운영(`APP_ENV=prod` 또는 `NODE_ENV=production`)은 `PICKUP_API_ENABLED=true`(대소문자 무시)일 때만 열고,
비었거나 그 밖의 값이면 없는 경로와 같은 404 를 준다. 값을 넣었는데 `true` 가 아니면 기동 때 warn 을 한 줄 남긴다(응답만으로는 설정 실수를 가를 수 없다). 인증 가드보다 먼저 돌아 401 로 경로가 있다는 것을 알리지 않는다. 운영이 아니면 늘 열린다.[^api-switch]

# 주소 검색

위치 설정(F-LOCSET)의 주소 검색 · 좌표다. 관리자 웹(whale-erp-front `src/lib/address-search.ts`)과 같은 바깥 API · 같은 환경변수(`JUSO_API_KEY` · `KAKAO_REST_API_KEY`)를 쓰고,
키는 서버에만 있다. 검색어와 선택한 주소는 URL 이 아니라 요청 본문으로 받는다 — 앞단 접속 기록에 남지 않게. 저장하지도 로그에 남기지도 않는다 — 로그에는 오류 코드 · 바깥 API 의 오류 문구 · HTTP 상태만 남긴다.[^address-search]

- 검색: 특수문자 · SQL 예약어를 빼고 다듬은 검색어가 2글자 미만이면 부르지 않고 빈 결과다. 한 쪽 10건, 5초 제한, 캐시하지 않는다(오류도 HTTP 200 으로 온다).
  승인키 오류(`E0001` · `E0014`)와 키 없음은 503(error 로그), `-` 로 시작하는 시스템 오류 · 연결 실패 · 다른 응답 모양은 502, 그 밖의 `E` 코드는 검색어 문제라 400 이고, 도로명주소 문구 대신 우리 문구(`KEYWORD_ERRORS`, 모르는 코드는 「이 검색어로는 주소를 찾을 수 없습니다.」)를 준다.
  오류 코드가 글자가 아니거나 `E`+네 자리 · `-`로 시작하는 코드 · `0` 이 아니거나, 전체 수가 숫자가 아니거나, 결과 목록이 배열이 아니면(빈 칸 섞임 포함) 502 다. 로그에 남기는 도로명주소 문구에 검색어가 실려 오면 `***` 로 가린다.
- 좌표: 카카오 「주소 검색」에 참고항목을 뺀 도로명주소(`roadAddressBase`)를 먼저, 못 찾으면 지번주소로 묻는다. 401 · 403 · 키 없음은 503, 429 · 연결 실패 · 다른 모양은 502,
  둘 다 못 찾으면 404 「이 주소의 위치를 찾지 못했습니다.」(F-LOCSET). 카카오 응답은 x 가 경도 · y 가 위도이고 십진수 글자만 받는다.
- 요청 제한: 로그인 없이 관리자 웹과 나눠 쓰는 키를 부르므로 같은 IP 는 경로마다 분당 30건이다(`AddressThrottlerGuard`, 계정 축은 뺀다). `ThrottlerModule` 이 전역이라
  `PickupModule` 에 따로 등록하지 않는다. IP 는 `TRUST_PROXY` 가 믿을 때만 앞단이 넘긴 실제 IP 다 — 아니면 모든 고객이 한 칸을 나눠 쓴다.[^addresses-controller]
  하루 전체 사용 상한은 없다. 운영에서 열기 전에 카카오 한도를 확인하고 정한다(미정).

# 아직 없는 것

- 검색 · 찜 넣기/빼기(픽업 API 3 · 8 ~ 10), 고객 인증과 내 찜 여부.

[^stores-controller]: StoresController
[^stores-service]: StoresService
[^store-open]: isOpenForBusiness
[^store-catalog]: StoreCatalogService
[^menu-sections]: 메뉴 목록 순서
[^api-switch]: 운영 스위치 PICKUP_API_ENABLED
[^favorites-migration]: 점포 찜 표
[^address-search]: AddressSearchService
[^addresses-controller]: AddressesController — /pickup/addresses 와 요청 제한
