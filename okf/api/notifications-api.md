---
type: API
title: Operations notifications
description: 운영 알림 — 업무 쪽이 부르는 공통 함수 OpsNotificationService.notify와 수신자 판정 셋, 관리자 웹 운영 알림함 API(GET /notifications · 읽음 · 모두 읽음 · 선택 삭제), 직원 근무 앱 알림함(/me/notifications)과 알림 수신 설정(/me/notification-preferences).
tags: [notifications, admin, inbox, template, staff-app]
status: draft
generated: { by: claude-code/opus-5.6, at: 2026-12-24T08:03:00Z }
sources:
  - id: ops-notification-service
    resource: ../../src/notifications/ops-notification.service.ts
    title: OpsNotificationService.notify — 공통 생성 함수
    last_modified: 2026-10-14T00:46:29Z
  - id: recipients
    resource: ../../src/notifications/recipients.ts
    title: platformOperators · storeManagers · activeAdmin
    last_modified: 2026-11-17T07:56:00Z
  - id: notifications-service
    resource: ../../src/notifications/notifications.service.ts
    title: 운영 알림함 목록 · 읽음 · 모두 읽음 · 삭제
    last_modified: 2026-10-29T05:17:36Z
  - id: notifications-controller
    resource: ../../src/notifications/notifications.controller.ts
    title: /notifications (admin only)
    last_modified: 2026-10-13T06:00:00Z
  - id: my-notifications-service
    resource: ../../src/notifications/my-notifications.service.ts
    title: 직원 알림함 · 수신 설정
    last_modified: 2026-12-07T03:50:43Z
  - id: my-notifications-controller
    resource: ../../src/notifications/my-notifications.controller.ts
    title: /me/notifications · /me/notification-preferences (account only)
    last_modified: 2026-10-22T06:44:43Z
  - id: staff-notification-target
    resource: ../../src/notifications/staff-notification-target.ts
    title: 직원 알림 갈 곳 · 14일 보관
    last_modified: 2026-12-07T03:50:43Z
  - id: staff-notice
    resource: ../../src/notifications/staff-notice.ts
    title: noticeStaff — 근로계약서 · 급여명세서 발송 직원 알림
    last_modified: 2026-11-02T04:30:00Z
  - id: push-send-service
    resource: ../../src/notifications/push/push-send.service.ts
    title: 직원 앱 푸시 발송 · 결과 기록 (WHALEERP-261)
    last_modified: 2026-12-24T08:03:00Z
  - id: fcm-client
    resource: ../../src/notifications/push/fcm.client.ts
    title: Firebase Cloud Messaging HTTP v1 호출
    last_modified: 2026-12-24T08:03:00Z
  - id: push-pending-index
    resource: ../../prisma/migrations/20261224161445_team3_push_pending_index/migration.sql
    title: 결과가 없는 발송 줄의 부분 인덱스
    last_modified: 2026-12-24T07:17:00Z
  - id: staff-plan
    resource: ../../docs/plans/2026-10-22-staff-notifications.md
    title: 직원 알림함 · 수신 설정 API 계획
    last_modified: 2026-10-22T07:26:30Z
  - id: plan
    resource: ../../docs/plans/2026-10-13-ops-notifications.md
    title: 운영 알림 API 계획
    last_modified: 2026-10-13T06:00:00Z
---

# 운영 알림

운영 알림 묶음(Plane #244 · #245) 가운데 공통 부분만 이 모듈이 맡는다. 사건을 알아채 알림을 부르는 일은 각 업무
일감이 맡는다(#247, 2026-10-13 재영) — 이 모듈은 배치 · 계약 · 문의 처리를 건드리지 않는다. 유형마다 함수를 두지
않는다. 유형이 늘면 템플릿만 등록하고 같은 함수를 부른다.

# 업무 쪽이 부르는 법

`NotificationsModule` 을 import 하고 `OpsNotificationService` 를 주입한다. **업무 트랜잭션이 커밋된 뒤에** 부른다
— 안에서 부르면 알림 쪽 오류가 업무를 되돌릴 수 있다. `notify` 는 어떤 실패에도 던지지 않고 서버 로그에 남긴다
(운영 정책 NTF-08). 결과를 기다릴 필요도 없다.

```ts
await this.opsNotification.notify({
  templateCode: 'NTF_CONTRACT_SIGNED',
  variables: { 직원이름: staff.name, 근무지: store.name }, // 템플릿 variables 이름 그대로
  related: { type: 'CONTRACT', id: contract.contractId },
  link: `/contracts/${contract.contractId}`,           // 눌러서 갈 내 화면 — 업무 쪽이 정한다
  eventKey: String(history.contractStatusHistoryId),     // 사건마다 하나인 값
  recipients: await storeManagers(this.prisma, contract.staffMemberId),
});
```

- **링크**는 알림을 만드는 업무 쪽이 자기 관리자 웹 화면 경로를 넘긴다(NOTIFY-16, 2026-10-13 재영). 운영 알림 쪽은 업무
  화면 경로를 모른다. `/` 로 시작하는 관리자 웹 안의 경로만 받고(`//` · 바깥 주소 · 백슬래시 · 공백은 버리고 warn
  로그, 알림은 만든다 — DB CHECK `notifications_link_internal_path` 도 같다), 갈 화면이 없으면 빼면 된다. 알림함 · 종은
  `/notifications/{id}/open` 에서 읽음 처리한 뒤 이 링크로 간다.
- **받는 사람**은 `src/notifications/recipients.ts` 의 셋으로 만든다(운영 정책 NTF-04). 규칙은 그 안에만 있다.
  - `platformOperators(prisma)` — 사용 중인 플랫폼 마스터 · 플랫폼 관리자
  - `storeManagers(prisma, staffMemberId)` — 그 직원 근무지 BP 의 사업자 관리자 가운데 전체 점포이거나 그 점포가
    매핑된 사람. 가맹 점포면 BP 마스터 · BP 관리자는 그 직원이 본사 제공에 동의했을 때만 받는다(`hidesPersonalData`
    기준, NOTIFY-13 2026-10-13 재영). 폐점한 가맹 점포면 동의했어도 받지 않는다(ATT-30 v227). 동의는 직원 계정의 값이고(2026-10-20), 가입 전이라 계정이 없으면 동의하지 않은 것으로
    보고 셋째 인자로 false 를 넘긴다. 그 직원 근무지가 본사(`stores.is_hq`)면 가맹 마스터 · 가맹 관리자는 본사를 보지 못하므로(`canSeeHq`) 받지 않는다 — 근로계약 날인 · 거부 · 만료 · 갱신 예정 등 모두(2026-11-17 리뷰 반영)
  - `activeAdmin(prisma, adminAccountId)` — 그 한 사람이 사용 중이면 `[id]`
- **중복**: `dedupe_key = {템플릿 코드}:{eventKey}` 에 부분 유일 인덱스가 있다. 같은 사건으로 두 번 부르면 두 번째는
  만들지 않는다(NTF-05). 같은 대상에서 되풀이되는 사건(재발송 뒤 다시 만료)은 상태 이력 ID 처럼 사건마다 다른
  값을 넘긴다.
- **문구**는 `notification_templates` 의 NOTIFICATION 채널 템플릿에서 읽어 알림에 박아 둔다. 템플릿을 고쳐도 이미 만든
  알림은 바뀌지 않는다. 템플릿이 없거나 꺼졌거나 읽다 실패하거나 필수 변수가 비면 만들지 않고 서버 로그만 남긴다
  (NOTIFY-15 2026-10-13 재영, 운영 정책 NTF-25).
- **받는 사람이 없으면** 만들지 않고 warn 로그를 남긴다.
- **메일은 붙이지 않는다**(운영 정책 NTF-03 v114, 2026-10-13 재영). 운영 알림 · 메일 · 둘 다 가운데 무엇을 보낼지는
  업무 쪽이 정하고, 메일이 필요하면 `MailService.send` 를 따로 부른다([Mail](/api/mail.md)). 메일 버튼은
  `ADMIN_WEB_URL + 업무 경로` 로 바로 가고, 메일로 봐도 알림함 읽음은 맞추지 않는다. #249(짝 메일)는 취소했다.

| 템플릿 코드 | 사건 키 | 받는 사람 | 부르는 업무 일감 |
|---|---|---|---|
| `NTF_INQUIRY_RECEIVED` | 문의 ID | `platformOperators` | #281 |
| `NTF_LEAD_RECEIVED` | 도입문의 ID | `platformOperators` | #296 |
| `NTF_INQUIRY_ANSWERED` | 문의 ID (첫 답변만, 고칠 때는 부르지 않음 — CNT-17) | `activeAdmin(문의 등록자)` | #274 |
| `NTF_LEAD_ANSWERED` | `{도입문의 ID}:{상태}` (처리중 · 답변완료가 될 때) | `platformOperators` | #274 (2026-10-14 재영) |
| `NTF_CONTRACT_SIGNED` · `NTF_CONTRACT_REJECTED` · `NTF_CONTRACT_EXPIRED` | 상태 이력 ID | `storeManagers(계약 직원 레코드)` | #154 — `ContractNoticeService` (날인 · 거부는 직원 앱 커밋 뒤, 만료는 하루 배치 커밋 뒤) |
| `NTF_CONTRACT_RENEWAL_DUE` | 계약 ID (계약당 한 번 — `contracts.renewal_notified_at`) | `storeManagers(계약 직원 레코드)` | #152 · #154 — 하루 배치 커밋 뒤 |
| `NTF_LINK_HOLD` | 보류 ID | `activeAdmin(contracts.created_by)` | #137 — 연결 보류를 없애 사용 안 함(2026-10-19, `20261019153734_team3_link_hold_templates_off`) |
| `NTF_AFFILIATION_REJECTED` | 초대 ID | `activeAdmin(contracts.created_by)` | 맡은 일감 없음 |
| `NTF_STAFF_WITHDRAWN` | `{계정 ID}:{직원 레코드 ID}` (이 계정에 이어진 모든 직원 레코드마다 + 계약을 닫거나 초대를 만료시킨 후보 레코드, 같은 근무지는 한 번) | `storeManagers(직원 레코드)` — 본사 제공 동의를 지우기 **전에** 트랜잭션 안에서 정한다 | WHALEERP-770 — `MyWithdrawalService` 직원 앱 회원 탈퇴 커밋 뒤, 임시 문구 |

`related.type` 은 `CONTRACT` · `INQUIRY` · `LEAD` · `STAFF_MEMBER` 다(`src/notifications/related-type.ts`). 가입 연결
보류 · 소속 추가 확인 거절은 직원 레코드를 가리킨다. 화면의 「관련 업무 #41」 표시와 중복 방지에 쓰고, 갈 곳은 `link` 가 정한다.

# 제목

템플릿의 제목을 `notifications.title`, 둘째 줄을 `body` 에 박아 둔다(NOTIFY-12 2026-10-13 재영,
`20261013144718_team3_notification_title`). 알림함 목록 · 종 팝오버가 제목을 쓴다. 운영 알림은 열 가지뿐이고, 만 19세
미만 가입 불가 · 직원 자료 일괄 저장 완료 · 실패는 운영 알림이 아니라 각 화면 상태로 보인다(NOTIFY-14).

# 운영 알림함 API

모두 관리자 웹 전용(`@UserTypes('admin')`)이고 늘 로그인한 관리자가 받은 행(`admin_account_id = 나`, 지우지 않은 것)만
다룬다. 가드가 계정 사용 여부를 보지 않아 서비스가 다시 확인한다 — 사용 중이 아니면 403.

| 메서드 · 경로 | 응답 |
|---|---|
| `GET /notifications?page&pageSize` | `{ items, total, unreadCount }`. 최신순. 종 팝오버는 `pageSize=5` |
| `POST /notifications/:id/read` | 그 한 줄(갈 곳 `relatedType` · `relatedId` 포함). 이미 읽었으면 읽은 시각을 그대로 둔다. 남의 것 · 지운 것은 404 |
| `POST /notifications/read-all` | `{ updated }` — 내 미확인만 |
| `DELETE /notifications?ids=1,2` | 204. 받은 사람별 지운 표시. 남의 ID 는 조용히 빠진다 |

한 줄의 `id` 는 받는 사람별 행(`notification_recipient_id`)이다. `kind` 는 지금 템플릿 이름이고 템플릿이 없으면
템플릿 코드다. `link` 는 알림을 만든 업무 쪽이 정한 관리자 웹 경로다.
운영자가 템플릿 코드를 바꾸면 지난 운영 알림은 그 코드로 템플릿을 찾지 못해 구분 표시가 템플릿 이름 대신 옛 템플릿 코드로 나온다
(화면에 따라 비어 보일 수 있다). 지난 알림을 고쳐 쓰지 않고 감수한다(운영 정책 NTF-24, 2026-10-13).

# 직원 알림함 · 수신 설정

직원 근무 앱의 종에서 들어가는 알림함(WHALEERP-265)과 수신 설정(WHALEERP-268). 직원 앱 토큰만, 관리자 토큰은 403.

- `GET /me/notifications?page=&pageSize=` — 내 계정이 받은 직원 알림(`notification_target = STAFF`), 지우지 않은 것, **받은 지 14일 안**(NOTI-3, `retentionStart`), 새것부터 `{ items, total, unreadCount }`. 모든 근무지의 것이다(2026-10-22 재영 — 근무지 선택기를 따르지 않는다, 퇴직해도 본다). 수신 설정으로 앱 푸시를 끈 알림도 보인다.
- 줄마다 `category`(지금 템플릿의 수신 설정 묶음)와 `target`(눌러 열 곳) — `WORK_SCHEDULE { staffMemberId, workDate }`(지운 근무스케줄도 그 날짜로) · `TODO { staffMemberId, todoId }`(지운 TO-DO 는 null) · `CONTRACT { staffMemberId, contractId }`(내 계약 — 서명 대기 이후, 체결 없이 종료된 계약은 빼고 null — 직원 앱 목록 · 상세와 같은 `myVisibleContractWhere`, WHALEERP-800) · `PAYSLIP { payslipId }`(내가 볼 수 있는 명세서 — 발송된 것 · 3년, 근무지와 상관없어 소속이 없다). 내 재직 소속(`ACTIVE_STAFF`)으로 닿지 않거나 관련 행이 없으면 null — 앱이 「열 수 없습니다」를 보인다. 화면 경로는 앱이 정한다(`staff-notification-target.ts`).
- `POST :id/read` · `POST :id/unread`(한 줄, NOTI-7) · `POST read-all`(14일 안의 미확인). 남의 것 · 14일 지난 것 · 운영 알림은 404.
- `GET /me/notification-preferences` — 네 묶음(enum 순서), 행이 없으면 켜짐. `PUT /me/notification-preferences/:category { isEnabled }` — 한 줄 upsert. 네 묶음 모두 끈다(NOTI-8 — DB CHECK 는 `20261020135907` 에서 지웠다). 만드는 쪽(근무스케줄 저장 · 수행 임박)이 만들 때 이 행을 읽어 앱 푸시 발송 대기를 건너뛴다.
- 직원 알림을 만드는 곳은 넷이다 — 근무스케줄 변경(`work-schedule-notice.ts`) · TO-DO 수행 임박(`todo-due-soon.service.ts`) · 근로계약서 발송 · 급여명세서 발송(#259). 뒤의 둘은 공통 함수 `noticeStaff`(`staff-notice.ts`)를 쓴다 — 템플릿 확인 · 렌더 → 직원 알림 · 받는 사람 → 수신 설정 묶음을 끄지 않았으면 앱 푸시 발송 대기. 템플릿 문제면 만들지 않고 업무는 그대로 간다. 만들었으면 앱 푸시 발송 대기까지(`'QUEUED'`) · 묶음을 꺼 알림함 줄만(`'MUTED'`)인지를, 못 만들었으면 `false` 를 돌려준다.
  - 근로계약서(PUSH_CONTRACT_SENT): `ContractDeliveryService.prepare` 가 앱으로 받는 가입한 직원일 때(저장 · 재발송 · 수정 요청 고침). 계정만 있는 번호(소속 확인 대기)와 직원이 스스로 가입하며 서명 대기로 넘어가는 경우는 만들지 않는다. `'QUEUED'` 이면 커밋 뒤 같은 변수의 근로계약서 발송 알림톡(`TALK_STAFF_CONTRACT_SENT`, WHALEERP-619)도 간다 — 묶음을 끈 직원은 알림함 줄만 있고 알림톡은 없다([Contracts API](/api/contracts-api.md)).
  - 급여명세서(PUSH_PAYSLIP_SENT · RESENT, 문구는 같다 NOTI-6): 메일이 나가 상태가 발송 완료로 옮겨진 트랜잭션에서. 퇴직한 직원도 받는다.
- 앱 푸시 토큰 등록은 `PUT /me/push-token`([Authentication](/api/auth.md), #321)이 한다. 발송은 아래 「앱 푸시 발송」.

# 앱 푸시 발송

`PushSendService`(WHALEERP-261, 명세 S-AYBNWF)가 10초마다 커밋된 발송 대기 줄을 가져가 Firebase 로 보낸다.
업무 저장은 Firebase 를 기다리지 않고, 발송이 실패해도 그대로다. 네 알림이 모두 이 길로 간다.

`notification_deliveries` 의 `PUSH` 줄은 이렇게 바뀐다.

| 상태 | `sent_at` | `result` |
| --- | --- | --- |
| 발송 대기 | 비었다 | 비었다 |
| 보내는 중 | 잡은 시각 | 비었다 |
| 성공 — 기기 하나라도 Firebase 가 받았다 | 보낸 시각 | `SUCCEEDED` |
| 실패 | 비었다(메일 줄과 같다) | `FAILED` |

- **받는 기기**: 보내기 직전에 그 계정의 살아 있는 접속에서 토큰을 읽는다 — 끝난 접속 · 만료된 접속 · 탈퇴 계정은 뺀다.
- **싣는 값**: 제목 · 본문과 `data.path` = `/notifications/<받는 사람별 행 번호>` 하나. 근무지 값은 싣지 않는다. 직원 웹이 그 번호로
  `POST /me/notifications/:id/read` 를 불러 본인 알림인지 확인하고(남의 것은 404) `target` 으로 화면을 연다.
- **유효 시간**: 폰이 꺼져 있거나 연결이 없으면 TO-DO 수행 임박(`related_type = TODO`)은 1시간, 나머지는 24시간까지만 전한다
  (`android.ttl` · `apns-expiration`, 2026-12-24 재영). 이미 지난 TO-DO 알림이 폰을 켠 뒤 울리지 않게 한다. 알림함 줄은 그대로다.
- **보낼 기기가 없으면** 보낸 것이 없어 발송 대기 줄을 삭제한다. 알림함 줄은 그대로다.
- **만든 지 10분이 지난 발송 대기 줄은 보내지 않고 삭제한다** — 앱 푸시를 켜기 전에 쌓인 줄을 정리하는 규칙(NTF-18)이고, 서버가 오래
  멈췄다 떴을 때 늦은 알림이 한꺼번에 가는 것도 막는다. Firebase 장애로 쉬는 동안 지난 줄은 `FAILED` 로 기록한다.
- **다시 보내기**: 429 · 5xx · 통신 실패 · 접근 토큰 발급 실패는 발송 대기로 돌리고 10초부터 2분까지 늘려 가며 쉰다(`Retry-After` 가
  더 길면 그만큼). 10분 안에 못 보내면 `FAILED`. 한 기기라도 받았으면 다시 보내지 않는다. 그 밖의 거절은 곧바로 `FAILED` 이고 코드만
  error 로그에 있다(토큰 · 제목 · 본문은 로그에 쓰지 않는다).
- **`UNREGISTERED`** 답을 받은 토큰은 접속에서 삭제한다. 보내는 사이 새 토큰을 등록했으면 새 토큰은 유지한다.
- 여러 서버가 함께 돌아도 줄마다 하나만 보낸다(조건부 UPDATE). 보내다 서버가 꺼진 줄은 5분 뒤 `FAILED` 로 끝낸다 — 나갔을 수도 있어
  다시 보내지 않는다.
- **서버 키**는 `FIREBASE_SERVICE_ACCOUNT` — Firebase 서비스 계정 JSON 파일을 base64 한 줄로. 비면 api 는 뜨고 발송만 쉰다(발송 대기 줄을
  건드리지 않는다). 값이 잘못되면 기동을 멈춘다.
- 직원이 알림을 봤는지, 실제 기기에 닿았는지는 알 수 없다 — `SUCCEEDED` 는 Firebase 가 받았다는 뜻이다.

# 검증

단위 테스트는 `src/notifications/*.spec.ts`. `test/notifications.e2e-spec.ts` 는 실제 DB 로 수신자 판정의 관계
조건 · 중복 방지 인덱스 · 읽음 · 삭제를 본다. PGlite 소켓 서버에서는 「같은 사건으로 다시 부르면」이 실패한다 —
유일 위반으로 트랜잭션이 깨진 뒤 응답 순서가 어긋나는 PGlite 의 한계라, 실제 PostgreSQL 에서 돌린다. 직원 알림함 · 수신 설정은 `test/my-notifications.e2e-spec.ts`,
앱 푸시 발송은 `test/push-send.e2e-spec.ts`(Firebase 는 가짜 응답).
