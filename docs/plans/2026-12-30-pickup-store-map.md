# 픽업오더 점포 지도 창 작업 계획 (서버 + 앱)

- 범위: 점포 정보의 [지도보기]가 여는 앱 안 지도 창과, 그 창이 불러오는 지도 페이지. 장바구니 [위치보기]는 주문 쪽 작업이 같은 창을 부른다(아래 「장바구니에서 부르기」).
- 기준
  - 명세 보관소 whale-erp-pickup — PL-STRINF SIF-03, 지도보기와 전화 연결(S-SDCALL), F-STRDTL, PL-NAVBCK (2026-12-30 결정).
  - 모양은 Figma 픽업오더 2026_Fin_Ver2.0 지도 시트(75:2306), 앱의 참고 화면 `lib/design/map_sheet.dart`.
- 문서 자리: 서버와 앱에 걸치는 작업이라 이 문서 하나로 쓴다. whale-erp-pickup `docs/plans/`에는 이 문서를 가리키는 짧은 문서를 넣는다.

## 정한 것 (2026-12-30)

1. 지도는 웹뷰에 카카오 지도 JavaScript API를 띄운다. 카카오 공식 Flutter 플러그인이 없고, 네이티브 SDK는 Android ARM 전용이라 웹뷰를 쓴다.
2. 지도 페이지는 api 서버가 낸다. JavaScript 키는 등록한 도메인에서만 동작하므로, `https://api-dev.whaleerp.co.kr`을 카카오 앱의 「JavaScript SDK 도메인」에 더한다(등록 요청함, 등록 전에는 지도가 나오지 않는다).
3. 키는 서버 환경 값 `KAKAO_MAP_APP_KEY`로 읽는다. 앱에는 키가 없다. 값은 직원 근무 앱 웹의 `KAKAO_MAP_APP_KEY`와 같은 카카오 앱의 JavaScript 키라 이름도 같게 했다(2026-12-31, 처음 이름 `KAKAO_MAP_JS_KEY`는 어느 서버에도 넣기 전에 바꿈).
4. 고객 위치는 읽지도 보내지도 않는다(PL MBR-46, F-LOCSET). 페이지는 `navigator.geolocation`을 부르지 않고, 앱은 새 권한을 더하지 않는다.

## 우선 이렇게 만든다 (바뀔 수 있음 — 명세의 미정 질문은 그대로)

| 경우 | 보이는 것 | 고칠 곳 |
|---|---|---|
| 지도 끌기 · 확대 | 막는다(지도 생성 옵션 `draggable: false` · `disableDoubleClickZoom: true` · `setZoomable(false)` — 두 번 탭 확대는 setZoomable 로 막히지 않는다). 창은 끌어내려 닫는다 | 서버 페이지의 `MAP_OPTIONS` 한 곳 |
| 불러오기 실패(네트워크 · 키 없음 · 도메인 · 쿼터 · 시간 초과) | 「지도를 불러오지 못했습니다」, [다시 시도], [카카오맵에서 보기] 유지 | 앱 `store_map_sheet.dart`의 문구 상수 |
| 좌표 없음 | 「지도를 표시할 수 없습니다」와 주소, [카카오맵에서 보기]는 주소 검색 | 같은 파일 |
| 제목 · [닫기] | 시안대로 없다. 끌어내리기와 뒤로가기(NAV-12)로 닫는다 | 같은 파일 |

## 서버 — `GET /pickup/stores/:storeId/map`

- 로그인 없이 연다(`@Public`). 응답은 `text/html` 한 장이다. Swagger 에서는 뺀다(JSON API 가 아니다).
- **점포 번호만 받는다.** 이름 · 좌표를 주소로 받아 그대로 HTML에 넣으면 아무 글이나 우리 도메인 페이지에 띄울 수 있다. 서버가 `StoreCatalogService.findVisibleStores({ storeIds })`로 앱에 보이는 점포의 이름과 좌표를 읽는다.
  - 앱에 보이지 않는 점포, 좌표가 없는 점포는 404 다(문구만 다르다). 키가 없으면 503 이다. 앱은 HTTP 오류를 모두 불러오기 실패로 본다.
- **넣는 값은 JSON 한 덩어리**다. `<script type="application/json">` 안에 넣고 `<` · `>` · `&` · U+2028 · U+2029 를 `\uXXXX`로 바꾼다. 페이지 스크립트는 이 값을 `JSON.parse`로 읽고, 점포명은 `textContent`로만 넣는다(HTML 로 해석하지 않는다).
- **CSP**: `default-src 'none'`, 우리 인라인 스크립트는 요청마다 만드는 nonce 로만 허용한다. 카카오 SDK 와 그것이 더 부르는 스크립트(`dapi.kakao.com` · `*.daumcdn.net`), 지도 타일 이미지(`*.daumcdn.net`), 인라인 스타일(SDK 가 붙인다)만 연다. `frame-ancestors 'none'` · `base-uri 'none'` · `form-action 'none'`.
  - 카카오가 실제로 부르는 주소는 도메인 등록 뒤 개발 서버에서 브라우저 콘솔로 확인하고, 막힌 것이 있으면 CSP 에만 더한다.
- **Referer 를 막지 않는다.** 카카오가 Referer 로 등록 도메인을 확인한다. 기본 정책(strict-origin-when-cross-origin)이면 우리 도메인이 간다. 앞단에서 `no-referrer`로 덮으면 지도가 나오지 않는다.
- `Cache-Control: no-store` (nonce 가 요청마다 다르다).
- 페이지가 앱에 알리는 것: 타일을 다 그리면 `ready`, 그 전에 스크립트를 불러오지 못하거나 오류가 나면(도메인 미등록 · 쿼터 포함) `error`. 먼저 생긴 것 하나만 알린다. 응답이 없으면 앱의 시간 초과가 실패로 본다. 웹뷰의 `MapSheet` 채널이 없으면(브라우저로 열었을 때) 알리지 않는다.

## 앱 — 함께 쓰는 지도 창

- 패키지는 `webview_flutter` 하나만 더한다(Flutter 3.47.9).
- 파일: `lib/store/store_map_sheet.dart` — `showStoreMap(StoreMapTarget)`(점포 번호 · 이름 · 주소 · 좌표 레코드)이 공통 `layerSheet`로 연다. 점포 정보 [지도보기]가 부른다.
  - 좌표가 없어도 주소가 있으면 [지도보기]를 보이고, 창에서 「지도를 표시할 수 없습니다」를 보인다(지금은 좌표가 없으면 버튼을 숨긴다).
- 상태는 불러오는 중 · 보임 · 실패 · 좌표 없음 넷이다. 실패는 페이지의 `error`, 웹뷰의 HTTP 오류 · 주 프레임 불러오기 오류, 10초 안에 `ready`가 오지 않을 때다.
- **창 안에서 다른 주소로 가지 못한다.** 주 프레임의 이동은 처음 연 지도 페이지 주소만 허용한다(`NavigationDelegate.onNavigationRequest`). 카카오 로고 · 저작권 링크 같은 것을 눌러도 창 안에서 다른 사이트가 열리지 않는다.
- 끌기: 웹뷰의 `gestureRecognizers`는 기본(비어 있음)이라 세로 끌기는 시트가 받는다. 지도는 페이지에서 끌기 · 확대를 막는다.
- [카카오맵에서 보기]는 지금의 `_openMap`(카카오맵 앱, 없으면 웹 지도)을 이 파일로 옮겨 함께 쓴다. 좌표가 없으면 `https://map.kakao.com/link/search/<주소>`를 연다.
- 테스트: 웹뷰는 위젯 테스트에서 돌지 않으므로 지도 칸을 `storeMapView` 전역으로 바꿔 끼운다(`deviceLocation` · `api`와 같은 방식). 상태 넷, 시간 초과, [다시 시도], 주소 허용 규칙을 테스트한다.

### 장바구니에서 부르기

```dart
import 'package:pickup/store/store_map_sheet.dart';

showStoreMap((
  storeId: store.storeId,
  name: store.name,
  address: store.address,
  latitude: store.latitude,
  longitude: store.longitude,
));
```

장바구니 화면은 주문 쪽 작업이라 이번에 고치지 않는다.

## 순서

1. 서버 PR(whale-erp-api, main) — 페이지 · 테스트 · `.env.example`에 이름만 · okf.
2. 앱 PR(whale-erp-pickup, main) — 지도 창 · [지도보기] · 테스트 · 캡처(정상 · 불러오기 실패 · 좌표 없음).
3. 개발 서버에 `KAKAO_MAP_APP_KEY`를 넣고 도메인을 등록한 뒤 실제 지도를 확인한다. 웹뷰 콘솔의 CSP 위반이 0건인지 본다 — 막힌 것이 있으면 그 종류(`connect-src` 등)만 연다.
   - 2026-12-31 도메인 등록 뒤 헤드리스 Chrome 확인: sdk.js 가 `t1.kakaocdn.net` 의 kakao.js 를 부르고 타일은 `t1` · `mts.kakaocdn.net` 에서 와서, `KAKAO_SCRIPTS` · `KAKAO_IMAGES` 에 `https://*.kakaocdn.net` 을 더했다(daumcdn.net 은 그대로). 더한 뒤 ready 가 약 0.3초에 오고 CSP 위반은 0건이었다.
4. 운영 api 도메인도 출시 전에 「JavaScript SDK 도메인」에 등록하고 운영 환경 값을 넣는다.
