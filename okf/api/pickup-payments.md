---
type: Service
title: Pickup payments (KG Inicis)
description: 픽업오더 결제 — KG이니시스 결제창 값 · 승인 · 망취소 · 대사. 결과를 모르는 결제를 어떻게 맞추는지와 매뉴얼에 없던 것. 고객 경로는 결제창 열기 · 결제 결과, 이니시스 인증 결과는 로그인 없이 받는다.
tags: [pickup, payments, inicis]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-31T06:21:01Z }
sources:
  - id: payments-service
    resource: ../../src/pickup/payments/payments.service.ts
    title: PaymentsService — 결제 시도 · 인증 결과 처리 · 대사
    last_modified: 2026-12-29T06:48:46Z
  - id: orders-controller
    resource: ../../src/pickup/orders/orders.controller.ts
    title: OrdersController — 결제창 열기 · 결제 결과
    last_modified: 2026-12-31T06:21:01Z
  - id: inicis-return-controller
    resource: ../../src/pickup/payments/inicis-return.controller.ts
    title: InicisReturnController — P_NEXT_URL 인증 결과
    last_modified: 2026-12-29T06:48:46Z
  - id: inicis-client
    resource: ../../src/pickup/payments/inicis.client.ts
    title: InicisClient — INIpay PRO · INIAPI V1
    last_modified: 2026-12-17T02:05:00Z
  - id: payments-migration
    resource: ../../prisma/migrations/20261217130614_team3_pickup_payments/migration.sql
    title: 픽업오더 결제 표
    last_modified: 2026-12-17T02:05:00Z
  - id: inicis-manual
    resource: https://manual.inicis.com/pay/pro.html
    title: KG이니시스 INIpay PRO 매뉴얼
  - id: inicis-community
    resource: https://github.com/kginicis-ts/INICIS_Stdpay/issues
    title: KG이니시스 기술지원 공식 질문 게시판
---

# 흐름

`start` 가 결제 시도(READY)를 만들고 결제창 값을 준다 → 고객이 결제창을 마치면 `handleAuthResult` 가 우리 기록과 맞춰 본다 →
`APPROVING` 을 커밋하고 승인을 요청한다 → 주문 접수대기와 `APPROVED` 를 한 트랜잭션에 남긴다.[^payments-service]

# 경로

| 경로 | 하는 일 |
| --- | --- |
| `POST /pickup/me/orders/{orderId}/payments` | 결제창 열기(`start`) — 본문 `{ method }`(CARD · KAKAO_PAY · NAVER_PAY · TOSS_PAY), 201 `{ fields }`. [다시 시도]도 같은 주문의 새 시도다. [다른 수단으로 결제]는 여기를 부르지 않는다 — 앱이 주문을 버리고(`abandon`) 장바구니로 돌아가 새 주문을 만든다 |
| `GET /pickup/me/orders/{orderId}/payment` | 결제 결과(`findOutcome`) — `PAID`(픽업번호 · 도착 예정 시각) · `FAILED`(code · message) · `CONFIRMING`(잠시 뒤 다시 묻는다) |
| `POST /pickup/payments/inicis/return` | 이니시스 인증 결과(P_NEXT_URL) — 로그인 없음, form 으로 받아 승인하고 웹뷰에 짧은 화면(200 HTML)을 준다. openapi 에서 뺐다 |

- 고객 경로는 고객 토큰만 받고, 다른 회원의 주문은 404 다.[^orders-controller]
- 앱의 웹뷰는 `fields` 를 POST · UTF-8 form 으로 이니시스 결제 JS(`INIPayPro_v2.js`)에 넘긴다. form 의 주소는 매뉴얼에 없고 JS 가 정한다.
- `P_NEXT_URL` 은 `API_PUBLIC_URL`(이 api 의 바깥 주소) 뒤에 경로를 붙여 만든다. 요청의 Host 를 쓰지 않는다 — 프록시 뒤에서 http 로
  바뀌면 안드로이드 웹뷰가 결과를 보내지 못할 수 있다. 비었거나 https 주소가 아니면(쿼리 · # 포함) 결제 시도를 만들지 않고 503 이다.
- 인증 결과는 고객 브라우저를 거쳐 오므로 DTO 를 두지 않고 쓰는 칸만 글자로 읽는다 — 이니시스가 칸을 더해도 막지 않고, 같은 칸을 두 번
  보내 배열이 되면 없는 값으로 본다. 모르는 주문번호 · 서버 오류여도 같은 화면(200)을 주고 로그에 기록한다.[^inicis-return-controller]
- **승인 요청 직전에 회원 잠금을 잡고 이용중인지 다시 본다.** 탈퇴와 같은 잠금(회원 잠금 → 주문 행)이다. 탈퇴가 먼저면 탈퇴가 결제 대기
  주문을 버렸으므로 보통 `ORDER_ABANDONED`, 승인 직전 확인과 겹치면 `CUSTOMER_INACTIVE` 로 실패하고 승인을 요청하지 않는다. 승인을
  요청하는 중에 온 탈퇴는 승인 중인 결제를 보고 `ORDER_IN_PROGRESS` 로 거절된다. 같은 잠금 안에서 주문이 아직 결제 대기인지도 본다
  (`ORDER_ABANDONED` · `ORDER_ALREADY_PAID`).

# 앱이 지킬 것

- **웹뷰는 이 주소의 화면을 다 불러온 뒤 닫는다**(페이지 로드 완료). 이동을 가로채 닫으면 인증 결과가 서버에 오지 않아 결제가 결제창
  상태(READY)에 머문다 — 대사는 이 결제를 보지 않는다.
- **`CONFIRMING` 은 정해진 만큼만 다시 묻는다.** 결제창 상태(인증 결과가 오지 않음)와 승인 결과를 모르는 결제가 모두 `CONFIRMING` 이다.
  승인 · 망취소 요청은 각각 30초 안에 끝나므로 2초 간격으로 1분쯤 묻는다. 그래도 `CONFIRMING` 이면 결제 실패로 안내하지 않고 다시 결제하게 하지도 않는다.
  [다시 확인] · [주문내역] · [홈으로]를 보인다. 결제창 열기가 409 면 결제 결과를 다시 묻고 그 상태대로 안내한다 — 그 사이 승인됐으면 `PAID` 고, 여전히 `CONFIRMING` 이면 승인
  결과를 모르는 결제가 있다는 뜻이라 「결제를 확인하고 있습니다」를 보이고 주문내역에서 다시 보게 한다(대사가 10분마다 맞춘다). 앞 결제가 뒤늦게 승인되면 나중 결제는 승인을 요청하지 않는다(같은 주문의 다른 결제).
# 결과를 모를 때

승인 응답을 놓쳤는데 실패로 다루면 돈만 빠져나간 주문이 남는다.

- **응답을 못 받았거나 저장하지 못하면 바로 망취소한다.** 먼저 `NET_CANCELING` 으로 옮긴다. 커밋 중인 저장이 있으면 행 잠금을 기다리므로
  저장이 끝난 결제를 되돌리지 않고, 늦게 끝난 저장은 되돌린 결제를 승인으로 남기지 못한다.
- **망취소 결과도 모르면 `NET_CANCELING` 으로 남는다.** 10분마다 `settleUnconfirmed` 가 5분 넘은 `APPROVING` · `NET_CANCELING` 을 거래조회로
  맞춘다. 5분은 결제창을 연 때가 아니라 이니시스에 요청한 때부터다. `APPROVING` 은 승인돼 있으면 주문을 마저 처리하고, 쓸 수 없으면 보통
  취소로 돌려준다 — 금액이 다름, 주문이 버려졌거나 다른 결제로 끝남, 도착 예정 시각이 지남, 점포가 주문을 받지 않음, 품절(망취소는 10분까지만 된다).
  대사는 요청한 지 5분이 지난 결제만 보므로, 픽업시간 5분 주문(점포 설정 DB 제약이 바뀐 뒤에는 「지금」 0분 주문도)은 대사까지 가면 늘 도착 예정 시각이 지난 것으로 보고 취소한다.
- **`NET_CANCELING` 이 된 결제는 취소로만 끝난다.** 이미 보낸 취소가 뒤늦게 반영될 수 있어, 승인돼 있어도 주문으로 되살리지 않고 다시
  취소한다.
- 결과를 모르는 결제가 남은 주문은 다시 결제하지 못한다(409). 다만 고객이 새 주문을 만들어 결제하는 것은 막지 않아, 대사가 돌 때까지 두 번
  빠져나간 상태일 수 있다.
- **인증 거래번호는 한 번만 쓴다**(고유 인덱스). 다른 주문에 다시 쓰면 그 번호로 나간 망취소가 앞 결제를 되돌릴 수 있다.
- **같은 주문의 다른 결제가 승인됐거나 결과를 모르면 승인을 요청하지 않는다.** 결제창을 미리 여럿 열어 두었어도 하나만 승인된다.
- 승인 직후 DB 가 잠깐 끊기면 몇 초 동안 다시 해 보고 망취소한다. 그래도 안 되면 거래번호를 로그에 남긴다.

# 이니시스에서 알아 둘 것

- **결제창 해시는 SHA-512 바이트를 Base64 로 적은 값이다.** 16진수 글자를 Base64 로 바꾸면 틀린다. 기술지원이 공개한 검산 값을 단위 테스트에
  넣었다.[^inicis-community]
- **인증 거래번호와 승인 거래번호가 다르다.** 승인 · 망취소는 인증 거래번호, 취소 · 조회는 승인 거래번호다.
- **센터 이름(`P_IDCNAME`)은 고객 브라우저를 거쳐 온다.** 매뉴얼에 적힌 값(fc · ks, 스테이징 stg)만 주소에 쓴다.
- **취소 API 에 중복 방지 키가 없다.** 응답을 못 받은 취소는 거래조회로 먼저 확인한다.
- **「주문번호 중복방지」 계약은 실제 결제를 열기 전에 꼭 있어야 한다.** 없으면 승인 응답을 통째로 놓친 결제를 주문번호로 찾을 수 없어 사람이
  가맹점관리자에서 확인해야 한다. 계약한 뒤 `INICIS_ORDER_ID_INQUIRY=true` 로 켠다.
- 승인 응답의 모양(JSON · key=value)이 매뉴얼에 없어 둘 다 읽는다.[^inicis-manual]
- 테스트 상점아이디로도 실제로 결제되고 그날 자정 전에 자동 취소된다. 최소 결제 금액은 1,000원이다.

# 아직 없는 것

- **`P_NEXT_URL` 로 오는 HTTP 메서드 · 인코딩이 매뉴얼에 없다.** POST form 으로 받게 했다 — GET 으로 오면 404 다. 스테이징에서 먼저 확인한다.
- 결제 시도 횟수 제한(명세 최대 3회) — 서버는 세지도 막지도 않는다.
- 결제 대기 유효 시간, 대사 3회 실패 · 망취소 때의 알림.
- 결제창 값 가운데 iOS 앱으로 돌아올 `app_scheme` 과 창 닫기 주소 `P_CLOSE_URL` — 앱을 만들 때 더한다.
- 간편결제 화면을 바로 여는 코드(`d_easypay`) — 공개 문서에 없어 계약 뒤 받는다. 그 전에는 결제창에서 고객이 고른다.
- 면세 금액(`P_TAX` · `P_TAXFREE`) — 「부가세 업체정함」 계약이 있어야 보낼 수 있다.
- **실제 이니시스와 통신해 보지 않았다.** 상점아이디 · 키를 받으면 스테이징에서 먼저 확인한다 — 승인 응답의 모양, 망취소한 거래를 조회하면
  취소(1) · 거래없음(9) · 오류 중 무엇이 오는지(오류면 대사가 끝내지 못한다), 다른 주문번호로 보낸 망취소를 거절하는지.

[^payments-service]: PaymentsService
[^orders-controller]: OrdersController — 결제창 열기 · 결제 결과
[^inicis-return-controller]: InicisReturnController — P_NEXT_URL 인증 결과
[^inicis-client]: InicisClient
[^payments-migration]: 픽업오더 결제 표
[^inicis-manual]: KG이니시스 INIpay PRO 매뉴얼
[^inicis-community]: KG이니시스 기술지원 공식 질문 게시판
