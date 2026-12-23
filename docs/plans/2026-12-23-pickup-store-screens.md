# 픽업오더 점포 쪽 7개 화면 작업 계획 (서버 + 앱)

- 범위: 홈, 주소검색, 검색, 즐겨찾기, 점포 메인, 매장정보, 메뉴 상세. 장바구니부터는 주문 쪽이라 넣지 않는다.
- 담당: 재영(매장 — 점포 화면과 그 서버). 이 계획은 재영이 확인한 뒤에 코드를 쓴다.
  - 픽업오더 담당 나눔(2026-12-23 재영 확정): 주문 민식, POS 영주, 매장 재영, 고객 로그인 · 회원 효준.
- 기준
  - 화면 요소는 Figma 「픽업오더 2026_Fin_Ver2.0」을 따른다. 캡처는 `whale-erp-v2/_workspace/2026-12-23-pickup-store-figma/`에 있다.
  - 동작과 데이터는 명세 보관소 whale-erp-pickup을 따른다(데이터 커밋 d0e85750).
  - 코드는 whale-erp-api origin/main b9dd99e6, whale-erp-pickup origin/main 8ea2008을 보고 썼다.
- 문서 자리: 서버와 앱에 걸치는 작업이라 한 문서로 만들어 whale-erp-api에 넣는다. 이유는 두 가지다.
  - 일의 대부분이 서버다. 새 API 주소 12개와 새 표가 들어간다.
  - whale-erp-pickup은 공개 저장소라 사람 이름과 1팀 의존 관계를 적기 어렵다.
  - 앱 저장소 `docs/plans/`에는 앱 PR을 시작할 때 이 문서를 가리키는 짧은 문서만 넣는다.

## 지킬 것 (재영 결정)

1. Figma에 없는 화면은 만들지 않는다. AI 버튼, 포인트, 위치 별명은 1차에 넣지 않는다.
2. 로그인이 완성되기 전까지는 가상의 로그인 사용자로 작업한다(아래 「임시로 하는 것」 3).
3. 고객 위치는 서버로 보내지 않는다(PL MBR-46). 거리 계산, 5km 거르기, 가까운 순 정렬은 앱이 한다. 서버는 간단한 목록만 준다.
4. 영업중은 PL ORD-07 기준이다. 주문받기가 ON이고 그 점포 매장 PC 가운데 하나라도 1분 안에 연결 신호를 보냈으면 영업중이다. 계산은 서버 한 곳에서 한다.
   - 주문받기 · 연결 신호 값은 POS 쪽(영주, `src/pos` · `/pickup/pos/*`, WHALEERP-830)이 쓴다. 점포 화면은 읽기만 하고 쓰는 API나 표를 만들지 않는다.
   - 저장할 표가 바뀔 수 있어, 점포 화면에서 그 값을 읽는 곳은 `StoresService.openStoreIds` 하나, 계산은 `isOpenForBusiness` 하나다(S2).
5. 서버 코드는 `src/pickup/` 아래에, API 주소는 `/pickup/*` 아래에 만든다(DC-PKTECH 4절, whale-erp-pickup PRODUCT.md:35).
   - 지금 `src/pickup/`에는 컨트롤러가 없다(`src/pickup/pickup.module.ts:13`). 그래서 이번 점포 API가 첫 `/pickup` 주소다.
   - 이 규칙은 whale-erp-api 문서 어디에도 없다. 첫 API PR에서 `okf/conventions/naming.md`의 경로 규칙(:162 근처)에 한 줄 적는다.
   - 운영(`APP_ENV=prod` 또는 `NODE_ENV=production`)에서는 환경변수 `PICKUP_API_ENABLED=true`(대소문자 무시)일 때만 `/pickup` API가 답한다. 비었거나 다른 값이면 없는 경로와 같은 404다. local · dev · test는 값과 상관없이 열린다. `PickupModule`이 `/pickup` 경로 전체에 미들웨어(`src/pickup/pickup-api-switch.ts`) 하나로 건다. 운영 판정은 `src/config/profile.ts`의 `isProduction()`을 다시 쓴다. S1에서 `.env.example`과 okf에 적는다.
6. 구독 구조는 이번에 함께 만들어질 예정이다. 다만 누가 언제 만드는지 아직 모르므로 아래 「기대는 것」에 넣는다.
7. **가정:** 홈의 재주문 카드는 자리만 먼저 만들고 주문 기능이 생긴 뒤에 연결한다. 기획 세션이 권했고 재영이 따로 답하지는 않았다.

## 지금 있는 것과 없는 것

### 서버 (whale-erp-api)

| 구분 | 있음 | 없음 |
|---|---|---|
| 픽업 모듈 | `src/pickup/pickup.module.ts`가 `src/app.module.ts:98`에 등록돼 있다 | 컨트롤러, `exports` |
| 1팀 표 읽기 | `StoreCatalogService`(`src/pickup/catalog/store-catalog.service.ts:47`)가 1팀 표를 읽는 유일한 곳이다. `findStore :53`은 운영 중이고 본사가 아닌 점포 하나와 사업자정보를 준다. `findProducts :93`은 넘긴 메뉴들의 노출 여부(SMN-01), 적용 가격(SMN-04), 품절, 옵션을 준다. `findSchedule :248`은 오늘의 상품 리스트를 정한다 | 점포 전체 목록, 좌표·사진·영업시간·소개·공지·편의시설, 카테고리 트리와 점포의 메뉴 전체 목록, 메뉴 이미지·설명·뱃지 |
| 영업중 | `isTakingOrders`(`src/pickup/orders/order-rules.ts:157`)가 주문받기 ON이고 신호가 30초 안이면 참을 준다. 결제를 막는 기준이다(ORD-07 · 08) | 화면에 보일 「영업중」(1분 기준) 함수 |
| 주문받기 · 연결 신호 | `pickup_store_settings.is_accepting_orders` · `last_heartbeat_at`(`prisma/schema.prisma:2440-2442`). 행이 없는 점포는 OFF로 본다 | 두 칸을 쓰는 API — POS 쪽(영주, WHALEERP-830)이 만든다. PC별 표(`pickup_store_devices`)는 `f13ec7a6`에서 지웠다. 그 API가 나오기 전에는 어느 점포도 영업중이 아니다(`okf/api/pickup-orders.md:80`) |
| 주문수 | `PickupOrder`(`schema.prisma:2199`), 상태 `PICKED_UP`(:2155) | 점포별 픽업완료 건수 조회 |
| 고객 | `PickupOrder.customerId`는 FK 없는 정수다(:2207) | `customers` 표, 고객 인증. `UserType`이 `'admin' \| 'account'`뿐이다(`src/auth/auth.types.ts:6`) |
| 즐겨찾기 | — | 표, API |
| 구독 | — | 표. `store-catalog.service.ts:52`, `okf/api/pickup-orders.md:70`에 없다고 적혀 있다 |
| 주소 검색 | — | 도로명주소 API · 카카오 주소 검색 연동과 승인키 |
| 다시 쓸 1팀 코드 | `src/stores/store-operation-info.ts`의 `WEEKDAYS :11` · `breakTimesOf :224`, `StorageService.downloadUrl :153` · `thumbnailUrl :181` | 1팀 `src/stores/` 서비스는 관리자 범위가 걸려 있고 exports도 없다. 그래서 픽업이 직접 부르지 않고 `StoreCatalogService`에서 표를 바로 읽는다 |
| 편의시설 이름 | `GET /enums/StoreAmenity`(`src/enums/enums.controller.ts:8-9`, `@Public`) | — (`/pickup` 밖이라 아래 「정할 것」 4) |

### 앱 (whale-erp-pickup)

- 있는 것은 빈 첫 화면 `lib/main.dart`(19줄)와 위젯 테스트 하나(`test/widget_test.dart`)뿐이다.
- 라우팅, 공통 머리줄, API 호출, 상태 관리, 위치 권한, 기기 저장소는 아직 없다.
- `docs/plans/2026-12-22-화면-이동-뒤로가기.md`는 첫 화면을 만들 때 함께 만들 것을 정해 두었다. 화면 목록(NAV-15), 공통 뒤로가기 함수, 공통 머리줄, 위에 뜬 것부터 닫기, PR 검사가 그것이다.

## 새 표와 칸 (whale-erp-api `prisma/schema.prisma`, 이름은 `pickup_` 접두어)

| 표 | 칸 | 쓰는 곳 |
|---|---|---|
| `pickup_store_favorites` | `customer_id` Int(FK 없음, `customers` 표가 생기면 FK를 건다), `store_id` → stores, `created_at`. 고유키는 (customer_id, store_id) | 즐겨찾기, 찜 수, 점포 메인 [찜]. 찜 수를 S1 · S2의 API가 읽으므로 마이그레이션은 S1에 넣는다. 넣고 빼는 API와 가드는 S3이다 |
| 구독 | 1팀 · 3팀 누가 만들지 모른다(「기대는 것」 1). 필요한 것은 점포가 픽업오더를 구독했는지 하나다 | 노출 조건 SMN-11 |

- 찜 수는 이 표를 바로 세고 따로 칸에 쌓지 않는다. 최대 100개씩이라 셀 행이 적다.
  - 숨긴 찜(노출 조건에서 제외된 점포)과 탈퇴 회원의 찜은 세지 않는다(F-FAVSTR:79-80). 탈퇴는 `customers` 표가 생긴 뒤에 붙인다.
- 주문수는 `pickup_orders`에서 `PICKED_UP`을 센다. 점포가 늘어 느려지면 그때 칸으로 쌓는다.
  - `ponytail:` 표시를 남기고 바꾸는 시점은 목록 API가 200ms를 넘을 때로 잡는다.

## API 목록 (전체 주소)

로그인 없이 여는 것은 `@Public()`을 붙인다. 고객이 필요한 것은 임시 고객 가드를 쓴다(「임시로 하는 것」 3).

| # | 주소 | 인증 | 주는 것 | 화면 |
|---|---|---|---|---|
| 1 | `GET /pickup/stores` | 공개 | 앱에 보이는 점포 전체의 간단한 목록: 점포 ID, 점포명, 좌표, 영업중 여부, 찜 수, 주문수 | 홈 |
| 2 | `GET /pickup/stores/cards?ids=1,2,…`(20개까지) | 공개 | 카드의 나머지 정보: 점포 사진(썸네일), 메뉴 이름 3개, 주소(동 단위로 줄이는 것은 앱이 F-STRLST:72-75 규칙으로) | 홈 · 즐겨찾기(메뉴 이름은 앱이 앞 2개만 씀) |
| 3 | `GET /pickup/stores/search?q=` | 공개 | [매장] 점포명이 맞는 점포 목록, [메뉴] 메뉴명이 맞는 점포마다 한 줄(대표 메뉴 이름 · 적용 가격 포함, F-STRSCH:67-69) | 검색 |
| 4 | `GET /pickup/stores/{storeId}` | 공개(로그인했으면 찜 여부) | 사진 목록, 점포명, 소개, 오늘의 공지(게시 중일 때만), 주문수, 찜 수, 영업중 여부, 내 찜 여부(S3 전까지는 늘 false) | 점포 메인 |
| 5 | `GET /pickup/stores/{storeId}/menus` | 공개 | 1단계 분류와 순서, 분류별 메뉴: 이미지, 메뉴명, 설명, 적용 가격 · 판매가, 마케팅 뱃지, 품절 | 점포 메인 |
| 6 | `GET /pickup/stores/{storeId}/info` | 공개 | 점포명, 대표자명, 사업자번호, 주소, 좌표, 전화, 요일별 영업시간(24시간 · 익일 마감 · 브레이크 포함), 정기 휴무, 소개, 공지, 편의시설(값과 한글 이름), SNS URL | 매장정보 |
| 7 | `GET /pickup/stores/{storeId}/menus/{productId}` | 공개 | 이미지, 뱃지(온도 HOT · ICE도 상품 뱃지로 붙인 것이 그대로 나간다, MNU-01), 메뉴명, 설명, 적용 가격 · 판매가(프로모션일 때 취소선으로 보일 다음 순위 가격, S-MDVIEW), 옵션 SET과 옵션(필수 · 다중선택 · 추가 가격 · 품절 · 기본 선택 · 수량입력 · 기본 수량), 영업중 여부 | 메뉴 상세 |
| 8 | `GET /pickup/me/favorites?q=` | 고객 | 찜 전체(100개까지)의 간단한 목록: 점포 ID, 점포명, 좌표, 영업중 여부, 찜 수, 주문수, 찜한 시각. 검색어가 있으면 맞는 찜만 | 즐겨찾기 |
| 9 | `PUT /pickup/me/favorites/{storeId}` | 고객 | 찜 넣기. 이미 있으면 그대로 두고 성공, 101번째는 거절(FAV-03 · 04) | 점포 메인 |
| 10 | `DELETE /pickup/me/favorites/{storeId}` | 고객 | 찜 빼기 | 점포 메인 · 즐겨찾기 |
| 11 | `GET /pickup/addresses?keyword=&page=` · `GET /pickup/addresses/coordinates?roadAddress=&jibunAddress=` | 공개 · IP당 요청 제한 | 도로명주소 API · 카카오 주소 검색을 승인키를 숨기고 대신 부른다. 검색어와 선택한 주소는 저장하지 않는다(F-LOCSET:70) | 주소검색 |

- 5 · 7의 판매가: 지금 `CatalogProduct`(`src/pickup/catalog/store-catalog.service.ts:19-24`)는 적용 가격 `priceAmount` 하나만 준다. 같은 함수가 가격 순위를 정할 때(:199-214) 프로모션 다음 순위 가격도 `listPriceAmount`로 함께 돌려주게 고친다. 프로모션 가격이 그 가격보다 쌀 때만 채우고, 프로모션이 아니거나 같거나 비싸면 비운다. 적용 가격은 그대로 프로모션 가격이다. 5와 7이 이 값 하나를 같이 쓴다.
- 7은 담기 전 확인과 같은 규칙을 쓴다. 노출 · 가격 · 품절 · 옵션은 `StoreCatalogService.findProducts`를 거친다. 그래야 메뉴 상세에서 본 값과 주문할 때 확인하는 값이 어긋나지 않는다.
- 2 · 3 · 5가 쓰는 「점포 메인에서 먼저 보이는 메뉴」는 5와 같은 함수에서 뽑는다.
- API 11의 바깥 호출은 관리자 웹의 `src/lib/address-search.ts`(whale-erp-front origin/main)를 따른다.
  - 환경변수 이름을 같게 `JUSO_API_KEY` · `KAKAO_REST_API_KEY`로 맞춘다. whale-erp-api에는 아직 없다. S2에서 `.env.example`에 이름만 더하고, 배포 환경에 값을 넣는 일을 PR 본문에 적는다. 키 값은 문서 · 메시지 · 커밋에 쓰지 않는다.
  - 도로명주소: 검색어를 다듬어 2글자 미만이면 부르지 않는다. 한 쪽 10건, 5초 제한, 캐시하지 않는다(오류도 HTTP 200으로 오기 때문). `E0001` · `E0014`(승인키)와 `-`로 시작하는 오류는 서버 로그에 error로 남기고 고객에게는 원인 대신 할 일을 보인다. 그 밖의 `E` 오류는 검색어 문제라 그 문구를 그대로 준다.
  - 좌표: 카카오 「주소 검색」에 참고항목을 뺀 도로명주소(`roadAddrPart1`)를 먼저, 못 찾으면 지번주소로 묻는다. 5초 제한. 401 · 403은 설정 오류로 error 로그, 429는 사용량 초과다. 좌표를 못 찾으면 F-LOCSET:51 문구 「이 주소의 위치를 찾지 못했습니다.」를 쓴다.
- API 11의 요청 제한: 로그인 없이 바깥의 한도 있는 키를 대신 부르므로 IP마다 막는다.
  - `@nestjs/throttler`(package.json:41)가 이미 있다. 가입은 `SignupThrottlerGuard`(`src/admin-signup/admin-signup.controller.ts:43`, `ThrottlerGuard`를 상속해 안내 문구만 바꿈)와 `@Throttle({ ip: { limit, ttl } })`(:63)로 막는다. IP는 `src/auth/throttle.ts:157`의 `ipTracker`가 세고, 프록시 뒤의 실제 IP는 `TRUST_PROXY`(`src/config/trust-proxy.ts`)가 믿을 때만 쓴다.
  - 키 하나를 관리자 웹과 나눠 쓰므로 하루 호출 한도도 함께 쓴다. 고객 앱 쪽에서 한도를 다 쓰면 관리자 웹의 점포 주소 검색까지 막히므로 요청 제한이 꼭 필요하다.
  - 같은 방식을 쓴다. 주소 컨트롤러에 같은 꼴의 가드와 `@Throttle({ ip: { limit: 30, ttl: 60_000 } })`를 붙인다. 주소 API에는 계정이 없어 계정 축은 건너뛴다(`@SkipThrottle`).
  - `ThrottlerModule.forRoot(AUTH_THROTTLERS)`는 `src/auth/auth.module.ts:62`에 있다. `PickupModule`에서 이 설정이 보이는지 S2에서 먼저 확인하고, 보이지 않으면 `PickupModule`도 같은 설정으로 등록한다. 한도(분당 30건)는 「정할 것」에 넣었다.
- 영업시간 문구(「월화수목 07:30~21:00」, SIF-15)는 앱이 만든다. 서버는 요일별 원래 값을 준다.

## 속도

- `findProducts`(`store-catalog.service.ts:93`)는 점포 하나의 메뉴만 계산한다. API 2(카드 20곳)와 API 3(전국 점포의 메뉴 검색)이 이것을 점포마다 반복하면 점포 수만큼 쿼리가 나간다.
- 여러 점포를 한 번에 읽는 함수를 따로 만든다. 점포 ID 묶음으로 상품 리스트 · 가격 리스트 · 품절 설정을 `IN`으로 한 번씩 읽고, 노출 · 가격 계산은 지금 함수와 같은 순수 함수에 맡긴다. 그러면 점포 수와 상관없이 쿼리 수가 일정하다.
- API 3은 먼저 메뉴명이 맞는 상품을 DB에서 거른 뒤(`ILIKE`), 그 상품을 가진 점포만 위 함수로 계산한다.
- S2 · S3에서 점포 500곳 × 메뉴 100개 시드로 잰다. 목표는 API 1 · 2 · 3 모두 로컬에서 500ms 안이다. 넘으면 그때 칸을 쌓거나 캐시를 붙인다. 시드는 커밋하지 않는다.
- S2 측정(로컬 일회용 PostgreSQL, 점포 500곳 · 메뉴 100개 · 찜 1,500건 · 픽업완료 주문 10,000건, 데움 뒤 5번의 가운데 값): API 1 약 10ms(첫 요청 37ms), API 2(카드 20곳) 약 98ms(첫 요청 123ms).
  - 그래서 API 2는 묶음 조회 함수를 만들지 않고 점포마다 `findMenus`를 부른다(`ponytail:` 표시). 묶음 조회는 API 3(전국 메뉴 검색)을 재 보고 S3에서 정한다.
  - 리뷰 뒤(DB 연결 풀을 모든 모듈이 함께 쓴다): API 2는 4곳씩 읽고 같은 IP 분당 120건(확정 아님)으로 막았다. 응답은 목록 응답 규칙대로 API 1 · 2 모두 `{ items, total }`이다.
  - 동시 10건 측정(같은 시드): 4곳씩 읽으면 건마다 약 1.0초(단건 약 101ms), 20곳을 한꺼번에 읽던 때는 약 1.2초(단건 약 118ms). 동시 요청에서는 500ms를 넘는다. 줄이려면 점포 묶음으로 읽는 함수가 필요하다.

## 서버에 새로 둘 것 (모두 `src/pickup/`)

| 파일 | 내용 |
|---|---|
| `catalog/store-catalog.service.ts`(고침) | 보이는 점포 전체(SMN-11), 점포 정보 · 사진 · 영업시간 · 편의시설, 카테고리와 메뉴 목록, 메뉴 상세. 1팀 표는 계속 여기서만 읽는다 |
| `stores/store-open.ts` | `isOpenForBusiness(setting, now)`: 주문받기 ON이고 마지막 신호가 60초 안이면 참. `isTakingOrders`(30초, 결제용)와 이름과 시간을 나눈다. 단위 테스트를 함께 넣는다 |
| `stores/stores.controller.ts` · `stores.service.ts` | API 1~7 |
| `favorites/favorites.controller.ts` · `favorites.service.ts` | API 8~10, 100개 제한 |
| `addresses/addresses.controller.ts` · `address-search.ts`(도로명주소 · 카카오 호출을 한 파일에) | API 11, 키는 환경변수 |
| `customer/dev-customer.guard.ts` | 임시 고객 가드(「임시로 하는 것」 3) |

## 앱에서 만들 것 (whale-erp-pickup `lib/`)

| 묶음 | 내용 |
|---|---|
| 뼈대 | 화면 목록 · 공통 뒤로가기 · 공통 머리줄(앞서 쓴 뒤로가기 계획 1~4), 아래 탭(홈 · 찜 · 내역 · MY, AI 버튼은 빼고), API 호출부, 가상 로그인 사용자 설정 |
| 점포 메인 | 사진 슬라이드 「1/N」, 점포명 · 소개 · 주문수 · ★, [매장정보] · [☆ 찜], 오늘의 공지 두 줄, 고정되는 카테고리 탭 + [전체 카테고리] 바텀시트, 메뉴 줄 · 일시품절 · 준비중, 당겨서 새로고침과 앱 복귀 때 다시 읽기(SMN-10) |
| 매장정보 | 사업자정보 표, 영업시간 문구 만들기(SIF-10 · 15), 휴무일 · 연중무휴, 소개/공지 · 편의시설 · SNS, 지도는 카카오맵 앱(없으면 웹), 전화는 전화 앱 |
| 메뉴 상세 | 이미지 전체 화면, 뱃지, 옵션(필수 · 라디오 · 체크박스 · 기본 선택 · 수량입력), 수량 1~20, 버튼 금액 계산(MNU-05 · 07). [장바구니 담기]는 준비중이면 끄고 누르면 아직 장바구니가 없다는 자리만 보인다 |
| 홈 | 위치 버튼 네 가지 상태(F-LOCSET:55), 정렬 · [영업중] · [초기화], 5km 거르기 · 도보 시간(분당 67m), 위치가 없을 때 동 단위 주소와 정렬, 20개씩 이어 불러오기, 빈 목록 문구, 재주문 카드 자리 |
| 주소검색 | 위치 설정 바텀시트, 주소 검색 화면, 기기에 마지막 주소 하나만 저장, 위치 권한과 위치기반서비스 동의(MBR-46) |
| 검색 | 최근 검색어 10개(기기), [매장] 가로 목록, 「이 메뉴를 파는 매장」 10개씩, 일치한 글자 파란색, 정렬 · 필터 |
| 즐겨찾기 | 목록 · 정렬 3가지 · [영업중] · [초기화] · 검색, [★ 찜 삭제], 빈 목록 문구, 「검색 결과 N곳」, 찜 실패 때 누르기 전으로 되돌리기(FAV-02) |

- 패키지는 위치(`geolocator`), 기기 저장(`shared_preferences`), 바깥 앱 열기(`url_launcher`), HTTP(`http` 또는 `dio`) 정도로 시작한다.
- 상태 관리와 라우터는 앱 뼈대를 맡은 유상욱 님과 먼저 맞춘다(「기대는 것」 2).

## PR 나누기와 순서

권하는 순서는 기획 세션 안과 같다: (1) 점포 메인 · 매장정보 · 메뉴 상세 → (2) 홈 · 주소검색 → (3) 검색 · 즐겨찾기. 코드를 보고 그대로 두기로 한 이유는 이렇다.

- 서버에 이미 있는 것(`findStore` · `findProducts` · `findSchedule`)을 가장 많이 다시 쓰는 것이 (1)이다. 첫 `/pickup` 컨트롤러와 공개 경로 규칙을 작은 범위에서 먼저 굳힐 수 있다.
- (2)의 점포 목록은 (1)의 「먼저 보이는 메뉴」 함수와 영업중 함수를 그대로 쓴다.
- (3)은 즐겨찾기 표와 임시 고객 가드가 필요해 의존이 가장 많다. 그래서 가장 뒤에 한다.
- 한 가지만 바꿨다. 점포 메인의 [☆ 찜] 버튼은 (1)에서 모양만 두고 동작은 (3)에서 붙인다.

| PR | 저장소 | 내용 | 확인 |
|---|---|---|---|
| S1 | api | API 4 · 5 · 6 · 7, `pickup_store_favorites` 마이그레이션(표만), `isOpenForBusiness`, 구독 임시 함수, 운영 스위치 `PICKUP_API_ENABLED`, 경로 규칙 한 줄(`okf/conventions/naming.md`), okf 문서 `okf/api/pickup-stores.md` | 단위: 영업중 60초 경계, 노출 조건, 「먼저 보이는 메뉴」 순서. e2e(`test/pickup-stores.e2e-spec.ts`, 진짜 PostgreSQL): HTTP로 불러 운영 아닌 점포 · 본사 점포 · 품절 · 프로모션 가격 확인. lint · tsc · build |
| A1 | pickup | 뼈대(화면 목록 · 뒤로가기 · 머리줄 · 탭 · API 호출부), 점포 메인 · 매장정보 · 메뉴 상세 | `flutter analyze` · `flutter test`(가짜 API로 위젯 테스트: 일시품절 · 준비중 · 옵션 금액 · 영업시간 문구), iPhone 17 시뮬레이터에서 로컬 api에 붙여 Figma와 나란히 캡처 |
| S2 | api | API 1 · 2 · 11, `.env.example`에 `JUSO_API_KEY` · `KAKAO_REST_API_KEY` 이름 추가(배포 환경에 값 넣기는 PR 본문에 적음) | 속도: 점포 500곳 × 메뉴 100개 시드로 API 1 · 2를 잰다. 단위: 주문수 · 찜 수 세기(DB `groupBy`라 e2e에서 픽업완료만 세는지 확인했다). e2e: 목록에 좌표 · 영업중이 맞게 나오는지. 주소 API는 바깥 호출을 가짜로 바꿔 시험하고 키가 있으면 한 번 실제로 부른다 |
| A2 | pickup | 홈 · 주소검색 · 위치 설정 바텀시트, 재주문 카드 자리 | 위젯 테스트: 5km 거르기 · 정렬 세 가지 · 위치 없을 때 · 도보 시간 · 빈 목록 문구. 시뮬레이터 위치를 바꿔 가며 확인 |
| S3 | api | 임시 고객 가드, API 3 · 8 · 9 · 10, API 4의 내 찜 여부 | 단위: 100개 제한, 같은 점포 두 번. e2e: 임시 가드가 `APP_ENV` local · dev · test에서만 받고, 비었거나 모르는 값이면 401인지, 숨긴 찜 제외, 검색(점포명 · 메뉴명). 속도: 점포 500곳 × 메뉴 100개 시드로 API 3을 잰다 |
| A3 | pickup | 검색 · 즐겨찾기, 점포 메인 [찜] 동작 | 위젯 테스트: 최근 검색어, 결과 한쪽만 없을 때, 찜 실패 되돌리기. 시뮬레이터 확인 |

- 각 쌍은 서버 PR이 먼저 머지된 뒤에 앱 PR을 연다. 앱 PR은 가짜 API로 먼저 만들 수 있어서 같이 진행해도 된다.
- 모든 PR은 브랜치를 따서 올리고 기획 세션 리뷰 뒤에 머지한다. 미니는 api를 띄우지 않으므로 반영 대상이 아니다.

## 다른 사람 작업에 기대는 것과 그 전까지 임시로 하는 것

| # | 기대는 것 | 누구 | 없을 때 임시로 하는 것 |
|---|---|---|---|
| 1 | 구독 구조(점포가 픽업오더를 구독했는지) | 모름. 이번에 함께 만들 예정(재영) | `StoreCatalogService` 안에 `isSubscribed` 함수 하나를 만들고 지금은 모두 참을 돌려준다. 표가 생기면 그 함수만 바꾼다. 숨긴 찜(FAV-05)도 이 함수로 가른다 |
| 2 | 앱 뼈대(라우터 · 상태 관리 · 테마)와 로그인 | 유상욱 | A1 전에 뼈대 방식을 맞춘다. 뼈대가 늦으면 앞서 쓴 뒤로가기 계획대로 A1에서 최소로 만들고 뼈대가 나오면 옮긴다 |
| 3 | 고객 표 · 고객 인증(`customers`, 사용자 유형 `customer`) | 최효준(서버, 언제 되는지는 모름). 앱 로그인 화면은 유상욱 | `dev-customer.guard.ts`: `APP_ENV`가 `local` · `dev` · `test` 가운데 하나로 분명히 적혀 있을 때만 헤더 `X-Pickup-Dev-Customer: <번호>`를 고객 번호로 받는다. 값이 비었거나 모르는 값이면 401이다(운영 포함). 앱은 가상 사용자 번호를 설정 하나에 넣는다. 진짜 인증이 들어오면 가드 하나만 갈아 끼운다 |
| 4 | 연결 신호 · 주문받기 API(매장 PC) | 영주(POS, `src/pos` · `/pickup/pos/*`, WHALEERP-830). 저장할 표는 바뀔 수 있다 — 바뀌면 점포 화면은 `openStoreIds` 만 고친다 | 그 전에는 어느 점포도 영업중이 아니다. 시험용 시드에서 `pickup_store_settings`에 ON과 지금 시각을 넣어 영업중 화면을 본다. 시드는 커밋하지 않는다 |
| 5 | 점포 · 메뉴 데이터(1팀 표) | 1팀 | 읽기만 한다. 기간 상품 리스트가 겹칠 때는 지금 쓰는 임시 규칙(늦게 시작한 것)을 따른다(1팀 Q9 대기) |
| 6 | 도로명주소 API 승인키 · 카카오 REST 키 | 관리자 웹과 같은 키를 쓴다(재영 결정). whale-erp-api 배포 환경에 값을 넣는 일만 하면 된다 | 값이 들어가기 전에는 서버를 가짜 클라이언트로 시험하고, A2는 「현재 위치 사용」으로 먼저 시험한다 |

## 재영이 정할 것과 권하는 안

| # | 정할 것 | 권하는 안 |
|---|---|---|
| 1 | 연결 신호를 PC별로 쌓을지 | 화면 영업중에는 「아무 PC나 1분 안」만 알면 된다. 그래서 `last_heartbeat_at` 한 칸(가장 최근 신호)이면 충분하다. 실행 ID 규칙 때문에 PC별 표가 필요하면 그것은 「기대는 것」 4번 담당이 정한다. 화면 쪽은 `isOpenForBusiness`가 그 값만 보게 한다 |
| 2 | 임시 고객 가드 방식 | 「기대는 것」 3의 헤더 방식. `APP_ENV`가 local · dev · test일 때만 받고, 나머지는 401인 것을 e2e로 지킨다 |
| 3 | 구독 임시 처리 | 모두 참. 시험용 점포가 적어 거를 것이 없다 |
| 4 | 편의시설 한글 이름을 `GET /enums/StoreAmenity`에서 받을지 | `/pickup/*` 규칙과 나중에 서버를 나눌 것을 생각해 API 6이 값과 한글 이름을 같이 준다. 명세(PL-STRINF SIF-12 · S-SDINFO)는 이 안으로 고쳤다(승인 · 반영, 데이터 커밋 845bf8c · 2c245b3) |
| 5 | 주소 API 요청 제한 한도 | IP당 분당 30건. 앱은 글자를 칠 때마다 부르지 않고 입력이 멈춘 뒤에 부른다. S2는 이 안으로 시작했다(재영이 따로 확정한 값은 아님). 검색 · 좌표 경로마다 따로 센다 |
| 6 | 구독 표를 누가 언제 만드는지 | 「기대는 것」 1 |

## 이미 명세로 정해진 것 (계획이 따르는 것)

| 내용 | 근거 |
|---|---|
| 홈 머리줄은 로고와 장바구니 아이콘만 보인다. Figma의 포인트는 1차 제외다. PL-NAVBCK NAV-01도 같게 고쳤다(승인 · 반영, ff7aca8) | F-STRLST:76, PRD 1차 범위에서 제외 |
| 장바구니 아이콘은 자리만 두고 뱃지는 장바구니를 만들 때 붙인다 | F-STRLST:55, 장바구니는 이 계획 밖 |
| 「위치편집」 풀팝업은 화면 목록에 넣지 않는다. PL-NAVBCK에서도 뺐다(승인 · 반영, ff7aca8) | F-LOCSET:69 |
| 메뉴 검색은 한글 메뉴명만, 노출 메뉴(SMN-01)만 찾는다 | F-STRSCH:66 (PL-MNUDTL:36의 다국어 질문은 아직 열려 있음) |
| 주문수는 `PICKED_UP`만 센다 | F-STRLST:70 |
| 메뉴 데이터는 픽업 서버가 웨일ERP 표를 읽기 전용 조회 한 곳으로 읽는다. F-STRMAN의 미정 질문은 지웠다(승인 · 반영, 0a955e0) | DC-PKTECH 2 · 4절 |

## 이 계획 밖

- 장바구니, 결제, 주문내역, 재주문 동작, 알림, 로그인 · 회원가입 화면
- 매장 PC 쪽 API(연결 신호 · 주문받기)
- 구독 관리 화면
