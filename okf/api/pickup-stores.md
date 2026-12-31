---
type: Service
title: Pickup store screens
description: 픽업오더 고객 앱의 홈 목록 · 카드 · 검색 · 점포 메인 · 메뉴 목록 · 매장정보 · 메뉴 상세 · 주소 검색 API · 점포 지도 페이지(/pickup/stores · /pickup/addresses, 로그인 없음)와 내 즐겨찾기(/pickup/me/favorites, 고객 토큰). 영업중 1분 기준, 운영에서 /pickup 을 막는 스위치, 점포 묶음 메뉴 읽기, 요청 제한.
tags: [pickup, stores, catalog, menus, search, favorites, addresses, public]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-31T03:00:00Z }
sources:
  - id: stores-controller
    resource: ../../src/pickup/stores/stores.controller.ts
    title: PickupStoresController — /pickup/stores 경로
    last_modified: 2026-12-24T09:30:00Z
  - id: stores-service
    resource: ../../src/pickup/stores/stores.service.ts
    title: StoresService — 영업중 · 찜 수 · 주문수 · 이미지 주소 · 검색 · 도착 최소 시간
    last_modified: 2026-12-31T03:00:00Z
  - id: store-map
    resource: ../../src/pickup/stores/store-map.controller.ts
    title: StoreMapController — 점포 지도 페이지(HTML)
    last_modified: 2026-12-30T05:58:51Z
  - id: store-map-page
    resource: ../../src/pickup/stores/store-map-page.ts
    title: storeMapPage — 카카오 지도 HTML · CSP
    last_modified: 2026-12-30T06:18:58Z
  - id: order-rules
    resource: ../../src/pickup/orders/order-rules.ts
    title: minPickupMinutesOf — 도착 최소 시간(결제 전 확인과 같은 기준)
    last_modified: 2026-12-31T03:00:00Z
  - id: store-open
    resource: ../../src/pickup/stores/store-open.ts
    title: isOpenForBusiness — 화면의 영업중
    last_modified: 2026-12-24T07:20:00Z
  - id: store-catalog
    resource: ../../src/pickup/catalog/store-catalog.service.ts
    title: StoreCatalogService — 1팀 표를 읽는 유일한 곳
    last_modified: 2026-12-31T01:00:00Z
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
  - id: favorites-service
    resource: ../../src/pickup/favorites/favorites.service.ts
    title: FavoritesService — 내 찜 목록 · 넣기 · 빼기, 100개 제한
    last_modified: 2026-12-24T02:09:55Z
  - id: optional-customer-guard
    resource: ../../src/pickup/customers/optional-customer.guard.ts
    title: OptionalCustomerGuard — 공개 경로에서 고객 토큰이 있을 때만 읽기
    last_modified: 2026-12-29T05:00:00Z
  - id: favorites-customer-fk
    resource: ../../prisma/migrations/20261229160000_team3_pickup_store_favorites_customer_fk/migration.sql
    title: 점포 찜 회원 외래키
    last_modified: 2026-12-29T05:00:00Z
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
| 3 | `GET /pickup/stores/search?q=` | `{ stores, menuStores }`(둘 다 `{ items, total }`) — [매장] 점포명에 검색어가 든 점포, [메뉴] 메뉴명에 검색어가 든 노출 메뉴를 파는 점포마다 한 줄 + 대표 메뉴 `menu: { name, priceAmount }`. 줄은 1번과 같은 값이고 사진 · 주소는 2번으로 받는다. 대소문자 무시 포함 검색(`%` · `_` · `\` 는 글자 그대로), 앞뒤 공백을 지운 검색어가 비면 빈 결과, 다듬은 뒤 50자를 넘거나 NUL 문자가 있으면 400. 같은 IP 분당 120건(확정 아님) |
| 4 | `GET /pickup/stores/:storeId` | 점포명 · 소개 · 오늘의 공지 · 사진(대표 → 서브 순서, 원본 주소) · 영업중 · 픽업완료 주문수 · 찜 수 · 내 찜(고객 토큰이 있으면 그 고객의 찜, 없으면 false. 토큰이 맞지 않으면 401 — 아래 「즐겨찾기」) |
| 5 | `GET /pickup/stores/:storeId/menus` | 1단계 분류(탭)마다 바로 배정한 메뉴 → 2단계 분류 묶음. 메뉴 줄은 썸네일 주소 · 설명 · 적용 가격 · 판매가 · 품절 · 뱃지 |
| 6 | `GET /pickup/stores/:storeId/info` | 대표자명 · 사업자등록번호 · 주소 · 좌표 · 전화 · 요일별 영업시간 · 평일/주말 브레이크 · 소개 · 공지 · 편의시설(값과 한글) · SNS · 도착 최소 시간 `minPickupMinutes`(분 — 장바구니가 첫 결제 전 확인 전에도 선택할 수 있는 픽업시간만 보이게. 결제 전 확인과 같은 `minPickupMinutesOf`, 설정 행이 없으면 0) |
| 7 | `GET /pickup/stores/:storeId/menus/:productId` | 메뉴 줄 값 + 원본 이미지 주소 · 옵션 SET(필수 · 다중 · 기본 선택 · 기본 수량 · 품절) · 영업중 |
| 8 | `GET /pickup/me/favorites?q=` | `{ items, total }` — 보이는 내 찜 전체(숨긴 찜이 다시 보이면 100개를 넘을 수 있다), 최근 찜한 순. 줄은 1번 값 + `favoritedAt`. 검색어가 있으면 점포명이나 그 점포의 노출 메뉴명에 든 찜만(FAV-17), 다듬은 뒤 50자를 넘거나 NUL 문자가 있으면 400. 아래 「즐겨찾기」 |
| 9 | `PUT /pickup/me/favorites/:storeId` | 찜 넣기 204. 이미 있으면(숨긴 찜이어도) 204, 보이지 않는 점포 404, 보이는 찜이 100개면 409 |
| 10 | `DELETE /pickup/me/favorites/:storeId` | 찜 빼기 204. 없어도 · 숨긴 점포여도 204 |
| 11 | `POST /pickup/addresses/search` `{ keyword, page }` · `POST /pickup/addresses/coordinates` `{ roadAddress, jibunAddress }` | 도로명주소 검색(한 쪽 10건) · 선택한 주소의 위도 · 경도. 조회라 200. 아래 「주소 검색」 |
| 12 | `GET /pickup/stores/:storeId/map` | `text/html` — 앱의 점포 지도 창(웹뷰)이 여는 카카오 지도 페이지. 아래 「점포 지도 페이지」 |

`cards` · `search` 는 `:storeId` 보다 먼저 선언한다 — 뒤에 두면 점포 번호로 잡혀 404 다. 8 ~ 10 은 `@Public()` 이 아니라 고객 토큰(`@UserTypes('customer')`)만 받는다.

# 알아 둘 것

- **화면의 영업중은 1분, 결제를 막는 것은 30초다.** `isOpenForBusiness`(60초)와 `isTakingOrders`(30초, 주문)는 일부러 나눠 두었다.
  둘 다 `pickup_store_settings` 의 주문받기 · 마지막 연결 신호만 본다. 영업시간 · 휴무일은 영업중을 바꾸지 않는다(SIF-07).[^store-open]
  그 두 값은 매장 PC 쪽(`src/pos`)이 쓰고 이 화면들은 읽기만 한다. 점포 화면에서 그 표를 읽는 곳은 `StoresService.openStoreIds` 하나다 — 저장할 표가 바뀌면 거기와 `isOpenForBusiness` 만 고친다.[^stores-service]
- **주문수 · 찜 수는 `StoresService.countsOf` 하나가 센다.** 주문수는 전체 기간의 `PICKED_UP` 만이다(취소 · 진행 중 제외). 홈 목록과 점포 메인이 같은 함수를 쓴다.
  요청마다 `groupBy` 로 센다 — 목록이 200ms 를 넘으면 점포별 칸으로 쌓는다(`ponytail:` 표시).[^stores-service]
- **카드의 메뉴 이름은 점포 메인 메뉴 목록에서 뽑는다.** `findMenus` 결과를 `menusInOrder`(1단계마다 바로 배정 → 2단계 묶음 → 분류 없는 메뉴, 같은 메뉴는 처음 자리만)로 펴서 앞 3개다. 점포 메인 이미지 서명도 같은 함수로 한 번씩만 한다.[^menu-sections]
- **오늘 파는 상품 리스트는 점포 적용 표(`product_list_schedules`)만 날짜로 정한다**(2026-12-24 사용자 결정) — 오늘(한국 날짜)이 든 기간 줄,
  없으면 오늘이 든 기본 줄(`pickOnDate`, [store products](/api/store-products.md)). 일정 변경 이력은 읽지 않는다. 품절 · 판매 채널도 그 리스트의 설정이다.
- **판매 채널은 인자다.** `findMenus` · `findMenu` 는 채널(`PICK_UP_ORDER` 기본 · `POS`)을 받아 채널별 가격 · 판매 여부 · 품절 줄을 그 채널로 읽는다.
  픽업 화면은 기본값을 쓰고, 매장 프로그램 메뉴(`GET /pickup/pos/menus`, `StoresService.posMenus` · `posMenu`)는 `POS` 를 넘기며 노출 조건(운영 중 · 구독)을
  보지 않는 `findPosStore` 로 점포를 찾는다([POS authentication](/api/pos-auth.md) 「토스 POS 플러그인」).[^store-catalog]
- **카드 · 검색은 `findMenusOfStores` 로 점포 여러 곳의 메뉴를 한 번에 읽는다.** 스케줄 · 분류 · 상품 리스트 · 상품(가격 · 품절 · 판매 · 매핑 포함) · 설명 · 이미지 · 뱃지를 점포 수와 상관없이 한 번씩 읽고,
  노출 · 가격 계산은 `findMenus` 와 같은 `catalogProductOf` · `buildMenuSections` 를 지난다. e2e 가 점포마다 `findMenus` 와 결과가 같은지 비교한다.
  상품마다 설정 · 매핑 줄을 점포 번호로 한 번 묶어 점포 × 메뉴마다 훑지 않고, 설정 줄은 기본값(품절 아님 · 판매)과 다른 것만 읽는다 — 같은 줄은 결과를 바꾸지 않는다. `productIds`(검색)를 주면 분류 · 리스트 줄도 그 메뉴로 좁혀 읽는다.
  점포 500곳 × 메뉴 100개 시드에서 카드 20곳이 동시 10건 건마다 약 250 ~ 300ms, 전국 메뉴 검색이 약 300ms 다(점포마다 읽으면 약 12초). BP 한 곳에 점포 500곳이 몰리고 한 글자 검색어가 메뉴 대부분에 맞으면 동시 10건 건마다 약 460 ~ 510ms 다.[^store-catalog]
  로그인 없이 열리는 경로라 같은 IP 는 경로마다 분당 120건까지다. 통신사 망은 여러 고객이 IP 하나를 함께 써서 주소 검색(30건)보다 넉넉히 잡는다. 확정한 값이 아니다.
- **검색은 메뉴명이 맞는 상품을 DB 에서 먼저 거른다.** 그 상품의 BP 점포만 묶음 함수로 계산하고 맞은 노출 메뉴가 있는 점포만 남긴다.
  대표 메뉴는 맞은 메뉴 가운데 이름이 검색어와 똑같은 것(대소문자 무시)이다. 똑같은 것이 둘 이상이면 그중 점포 메인에서 앞의 것, 없으면 맞은 메뉴 가운데 점포 메인에서 앞의 것이다(F-STRSCH).[^stores-service]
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
- **찜 수는 `pickup_store_favorites` 를 바로 센다.** `customer_id` 는 `customers` 에 외래키(CASCADE)가 SQL 에만 있다. 외래키를 걸 때 임시 고객 번호로 만든 찜은 모두 지웠다.[^favorites-customer-fk]

# 점포 지도 페이지

앱의 점포 지도 창(PL-STRINF SIF-03)이 웹뷰로 연다. Swagger 에서는 뺀다(`@ApiExcludeController`).[^store-map]

- 점포 번호만 받는다. 이름 · 좌표는 `findVisibleStores` 로 앱에 보이는 점포에서 읽는다 — 주소로 받은 글을 우리 도메인 페이지에 띄우면 그 도메인으로 아무 글이나 보일 수 있다. 보이지 않는 점포 · 좌표 없음은 404, `KAKAO_MAP_APP_KEY`(직원 근무 앱 웹과 같은 이름 · 값) 가 없으면 503. 앱은 HTTP 오류를 모두 불러오기 실패로 본다.
- 값은 `<script type="application/json">` 한 덩어리로 넣고 `<` · `>` · `&` · U+2028 · U+2029 를 `\uXXXX` 로 바꾼다(`jsonForScript`). 점포명은 `textContent` 로만 넣는다.[^store-map-page]
- CSP 는 `default-src 'none'`, 인라인 스크립트는 요청마다 만든 nonce 만, 카카오 스크립트 · 타일 주소만 연다. 카카오 주소는 `KAKAO_SCRIPTS` · `KAKAO_IMAGES` 두 곳이다 — sdk.js 가 `*.kakaocdn.net` 의 kakao.js · 타일을 불러 daumcdn.net 과 함께 연다(2026-12-31 도메인 등록 뒤 확인). 막힌 것이 더 나오면 여기에만 더한다. nonce 가 요청마다 달라 `no-store` 다. 오류(404 · 503)도 `no-store` 라 좌표 · 키를 넣은 뒤 다시 열면 바로 보인다.
- **Referrer-Policy 를 `no-referrer` 로 하지 않는다.** 카카오가 Referer 로 「JavaScript SDK 도메인」을 확인한다 — 앞단(nginx)에서 덮어도 지도가 나오지 않는다.
- 지도 끌기 · 확대 · 두 번 탭 확대(`disableDoubleClickZoom`)는 `MAP_OPTIONS` 에서 막는다(창은 끌어내려 닫는다, 2026-12-30 우선 이렇게). 다 그리면 `MapSheet.postMessage('ready')`, 그 전에 스크립트를 불러오지 못하거나 오류가 나면 `'error'` — 먼저 생긴 것 하나만 알린다. 응답이 없으면 앱의 10초 시간 초과가 실패로 본다. 「다 그림」은 tilesloaded 이고, 타일 일부가 실패하면 SDK 가 tilesloaded 를 보내지 않으므로 지도 · 마커를 그렸고 타일(256px 이상 그림)을 한 장이라도 받았으면, 실패한 타일이 있을 때는 곧바로, 응답 없이 매달린 타일이 있을 때는 첫 타일 3초 뒤(`SETTLE_MS`) 다 그린 것으로 본다. 그림의 load 는 window 까지 오지 않아 document 에서 받는다. 한 장도 못 받으면 알리지 않는다. 고객 위치는 쓰지 않는다(MBR-46).

# 운영 스위치

`/pickup` 아래 모든 경로는 `PickupApiSwitchMiddleware` 를 지난다. `PickupModule` 이 경로(`pickup`, `pickup/*path`)로 걸어서, 컨트롤러가
어느 모듈에 생겨도 빠지지 않는다. 운영(`APP_ENV=prod` 또는 `NODE_ENV=production`)은 `PICKUP_API_ENABLED=true`(대소문자 무시)일 때만 열고,
비었거나 그 밖의 값이면 없는 경로와 같은 404 를 준다. 값을 넣었는데 `true` 가 아니면 기동 때 warn 을 한 줄 남긴다(응답만으로는 설정 실수를 가를 수 없다). 인증 가드보다 먼저 돌아 401 로 경로가 있다는 것을 알리지 않는다. 운영이 아니면 늘 열린다.[^api-switch]

# 주소 검색

위치 설정(F-LOCSET)의 주소 검색 · 좌표다. 관리자 웹(whale-erp-front `src/lib/address-search.ts`)과 같은 바깥 API · 같은 환경변수(`JUSO_API_KEY` · `KAKAO_REST_API_KEY`)를 쓰고,
키는 서버에만 있다. 검색어와 선택한 주소는 URL 이 아니라 요청 본문으로 받는다 — 앞단 접속 기록에 남지 않게. 저장하지도 로그에 남기지도 않는다 — 로그에는 오류 코드 · HTTP 상태만 남긴다(바깥 API 의 오류 문구에도 검색어가 실릴 수 있어 남기지 않는다).[^address-search]

- 검색: 특수문자 · SQL 예약어를 빼고 다듬은 검색어가 2글자 미만이면 부르지 않고 빈 결과다. 한 쪽 10건, 5초 제한, 캐시하지 않는다(오류도 HTTP 200 으로 온다).
  승인키 오류(`E0001` · `E0014`)와 키 없음은 503(error 로그), `-` 로 시작하는 시스템 오류 · 연결 실패 · 다른 응답 모양은 502, 그 밖의 `E` 코드는 검색어 문제라 400 이고, 도로명주소 문구 대신 우리 문구(`KEYWORD_ERRORS`, 모르는 코드는 「이 검색어로는 주소를 찾을 수 없습니다.」)를 준다.
  오류 코드가 글자가 아니거나 `E`+네 자리 · `-`로 시작하는 코드 · `0` 이 아니거나, 전체 수가 숫자가 아니거나, 결과 목록이 배열이 아니면(빈 칸 섞임 포함) 502 다.
- 좌표: 카카오 「주소 검색」에 참고항목을 뺀 도로명주소(`roadAddressBase`)를 먼저, 못 찾으면 지번주소로 묻는다. 401 · 403 · 키 없음은 503, 429 · 연결 실패 · 다른 모양은 502,
  둘 다 못 찾으면 404 「이 주소의 위치를 찾지 못했습니다.」(F-LOCSET). 카카오 응답은 x 가 경도 · y 가 위도이고 십진수 글자만 받는다.
- 요청 제한: 로그인 없이 관리자 웹과 나눠 쓰는 키를 부르므로 같은 IP 는 경로마다 분당 30건이다(`AddressThrottlerGuard`, 계정 축은 뺀다). `ThrottlerModule` 이 전역이라
  `PickupModule` 에 따로 등록하지 않는다. IP 는 `TRUST_PROXY` 가 믿을 때만 앞단이 넘긴 실제 IP 다 — 아니면 모든 고객이 한 칸을 나눠 쓴다.[^addresses-controller]
  하루 전체 사용 상한은 없다. 운영에서 열기 전에 카카오 한도를 확인하고 정한다(미정).

# 즐겨찾기

- **8 ~ 10 은 고객 토큰으로 받는다.** 전역 인증 가드가 고객 접속을 확인하고 `@CurrentCustomer()` 로 고객을 읽는다. 토큰이 없거나 끝난 접속이면 401 이다. 임시 고객 헤더(`X-Pickup-Dev-Customer`)는 2026-12-29 에 없앴다.
- **4 는 토큰이 있을 때만 고객을 읽는다.** 전역 인증 가드는 `@Public()` 경로에서 토큰을 읽지 않아 `OptionalCustomerGuard` 가 따로 읽는다 — 토큰이 없으면 비회원(내 찜 false), 있는데 맞지 않거나 끝난 접속이면 401 이라 앱이 토큰을 갱신해 다시 부른다. 확인하는 것은 전역 가드의 고객 분기와 같다.[^optional-customer-guard]
- **넣기는 회원 행을 먼저 잠근다.** 가드가 확인한 뒤 탈퇴했을 수 있어 같은 트랜잭션에서 `customers` 행을 `FOR KEY SHARE` 로 읽고, 이용중이 아니면 401 이다. 탈퇴(회원 행 `FOR UPDATE` → 찜 삭제)와 잠금 차례가 같아 지운 뒤 다시 들어가지 않는다.
- **숨긴 찜(FAV-05)은 지우지 않는다.** 앱에 보이지 않게 된 점포의 찜은 목록과 100개 개수에서 빠지고, 다시 보이면 돌아온다. 빼기는 노출을 보지 않아 숨긴 찜도 뺀다.
- **100개 제한은 보이는 찜만 센다.** 넣기는 고객마다 `pg_advisory_xact_lock` 으로 잠근 트랜잭션에서 이미 있는지 먼저 보고(있으면 개수와 상관없이 204), 그다음 점포 노출과 개수를 같은 연결로 한 번에 읽는다.
  숨긴 찜이 다시 보여 100개를 넘으면 그대로 두고 새로 넣기만 막는다.[^favorites-service]

[^stores-controller]: PickupStoresController
[^stores-service]: StoresService
[^store-open]: isOpenForBusiness
[^store-catalog]: StoreCatalogService
[^menu-sections]: 메뉴 목록 순서
[^api-switch]: 운영 스위치 PICKUP_API_ENABLED
[^favorites-migration]: 점포 찜 표
[^favorites-service]: FavoritesService
[^optional-customer-guard]: OptionalCustomerGuard
[^favorites-customer-fk]: 점포 찜 회원 외래키
[^address-search]: AddressSearchService
[^addresses-controller]: AddressesController — /pickup/addresses 와 요청 제한

[^store-map]: StoreMapController
[^store-map-page]: storeMapPage
