---
type: API
title: Notification templates
description: 알림 템플릿 관리 — 플랫폼 운영자가 운영 알림 · 앱 푸시 · 메일 · 알림톡 문구를 보고 · 고치고 · 등록하고 · 끄고 · 기본 문구로 되돌리는 /notification-templates.
tags: [notifications, templates, admin, platform]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-01T06:00:00Z }
sources:
  - id: notification-templates-menu
    resource: ../../prisma/migrations/20261201144038_team3_notification_templates_menu/migration.sql
    title: 플랫폼 메뉴 「알림 템플릿 관리」(/notification-templates) · PM 넷 모두 · PA 는 공통코드 관리 권한 복사 (WHALEERP-737)
    last_modified: 2026-12-01T06:00:00Z
  - id: staff-affiliation-kakao-reregistered
    resource: ../../prisma/migrations/20261124170903_team3_staff_affiliation_kakao_reregistered/migration.sql
    title: 소속 추가 확인 요청 알림톡 · 메일 첫 줄 근무지만, 알림톡 [요청 확인하기] 버튼 · 카카오 코드 TALK_STAFF_AFFILIATION_V2 (WHALEERP-745 · 738)
    last_modified: 2026-11-24T06:00:00Z
  - id: schedule-notice-wording
    resource: ../../prisma/migrations/20261124140348_team3_schedule_notice_wording/migration.sql
    title: 근무스케줄 앱 푸시 · 메일 제목 · 본문을 등록에도 맞게 (WHALEERP-769)
    last_modified: 2026-11-24T05:04:59Z
  - id: contract-status-labels
    resource: ../../prisma/migrations/20261109165622_team3_contract_status_labels/migration.sql
    title: 근로계약 서명 완료 · 서명 거절 알림 제목 · 본문, 발송 템플릿 변수 표시 이름 「서명 기한」, 템플릿 이름 (WHALEERP-659)
    last_modified: 2026-11-09T07:55:00Z
  - id: staff-affiliation-kakao-registered
    resource: ../../prisma/migrations/20261103175100_team3_staff_affiliation_kakao_registered/migration.sql
    title: 소속 추가 확인 요청 알림톡 카카오 템플릿 코드 · 본문을 카카오 등록본과 같게, 버튼 링크 변수 「링크」 뺌 (WHALEERP-130 후속)
    last_modified: 2026-11-03T08:51:00Z
  - id: contract-sent-alimtalk
    resource: ../../prisma/migrations/20261102114500_team3_contract_sent_alimtalk/migration.sql
    title: 48번째 기본 템플릿 TALK_STAFF_CONTRACT_SENT(근로계약서 발송 알림톡, 카카오 등록본 · 카카오 코드 PUSH_CONTRACT_SENT, WHALEERP-619)
    last_modified: 2026-11-02T04:30:00Z
  - id: staff-invitation-kakao-registered
    resource: ../../prisma/migrations/20261030174743_team3_staff_invitation_kakao_registered/migration.sql
    title: 가입 초대 알림톡 본문 · 카카오 템플릿 코드를 카카오 등록본과 같게 (WHALEERP-636)
    last_modified: 2026-10-30T08:47:43Z
  - id: reject-notices-without-reason
    resource: ../../prisma/migrations/20261030120100_team3_reject_notices_without_reason/migration.sql
    title: 근로계약 거부 · 소속 추가 거절 알림 4건에서 사유 줄 · 변수를 뺌 (WHALEERP-635)
    last_modified: 2026-10-30T10:00:00Z
  - id: wording-cleanup
    resource: ../../prisma/migrations/20261030093710_team3_notification_template_wording/migration.sql
    title: 기본 문구 42건을 「알림톡_템플릿_20261029.xlsx」 새 문구로 (운영자가 고친 문구는 그대로)
    last_modified: 2026-10-30T00:40:00Z
  - id: payslip-resent-same-wording
    resource: ../../prisma/migrations/20261021100935_team3_payslip_resent_same_wording/migration.sql
    title: 급여명세서 다시 발송 두 템플릿을 처음 발송 문구와 같게 (NOTI-6)
    last_modified: 2026-10-21T01:10:50Z
  - id: staff-signup-template
    resource: ../../prisma/migrations/20261021103042_team3_staff_signup/migration.sql
    title: 42번째 기본 템플릿 NTF_SIGNUP_UNDER_AGE(가입 불가 — 만 19세 미만, default_* 도 채움)
    last_modified: 2026-10-21T01:30:58Z
  - id: lead-reply-mail-template
    resource: ../../prisma/migrations/20261015140832_team3_lead_reply_mail_template/migration.sql
    title: 41번째 기본 템플릿 EMAIL_LEAD_REPLY — default_* 를 같은 INSERT 에서 채움
    last_modified: 2026-10-15T06:30:00Z
  - id: excel-mail-templates
    resource: ../../prisma/migrations/20261028140448_team1_excel_download_logs/migration.sql
    title: 공통 엑셀 완료 · 실패 메일 기본 템플릿 2건
    last_modified: 2026-10-28T10:30:00Z
  - id: service
    resource: ../../src/notification-templates/notification-templates.service.ts
    title: 목록 · 상세 · 등록 · 수정 · 되돌리기 · 사용 여부
    last_modified: 2026-10-29T05:17:36Z
  - id: validate
    resource: ../../src/notification-templates/validate-template.ts
    title: 저장 검사(validateTemplate)
    last_modified: 2026-10-30T06:18:28Z
  - id: controller
    resource: ../../src/notification-templates/notification-templates.controller.ts
    title: /notification-templates (플랫폼 관리자 · 메뉴 권한)
    last_modified: 2026-12-01T06:00:00Z
  - id: plan
    resource: ../../docs/plans/2026-10-13-notification-templates.md
    title: 알림 템플릿 관리 API 계획
    last_modified: 2026-12-01T06:00:00Z
---

# 알림 템플릿 관리

문구의 운영 원본은 `notification_templates` 다. 메일 · 알림톡 · 운영 알림은 발송할 때마다 `findSendableTemplate` 으로 이 표를
읽고 `renderTemplate` 으로 채운다. 이 API 는 그 표를 플랫폼 마스터 · 플랫폼 관리자가 관리자 웹에서 고치게 한다
(WHALEERP-572 · 573 · 581). 다른 관리자는 403. 플랫폼 계정도 메뉴 「알림 템플릿 관리」(`/notification-templates`, 시스템관리 · 공통코드 관리 다음) 권한으로 `@MenuPermission(…, { platformOnly: true })` 가 판정한다 — 목록 · 상세 read, 등록 create, 수정 · 되돌리기 · 사용 여부 update(WHALEERP-737, 2026-12-01). 예전에는 PM · PA 인지만 봐 권한을 주지 않은 플랫폼 관리자에게도 열렸다. 지우는 길은 없고 사용 여부로 끈다(운영 정책 NTF-21).

| 메서드 · 경로 | 하는 일 |
|---|---|
| `GET /notification-templates?channel=&page=&pageSize=` | 채널 탭 하나. 템플릿 코드순 `{ items, total }` |
| `GET /notification-templates/:id` | 상세 + 변수 목록 + 변경 이력(최근 것부터, 「제목 · 본문」처럼 바뀐 것 요약) |
| `POST /notification-templates` | 등록. 기본 문구가 없다 |
| `PUT /notification-templates/:id` | 모든 칸 수정(NOTIFY-10). 읽은 `updatedAt` 이 다르면 409 |
| `POST /notification-templates/:id/restore` | 기본 문구로 되돌리기 — 제목 · 본문 · 변수 목록만(NOTIFY-18). 기본 문구가 없으면 409. 채널이 바뀌어 기본 문구가 지금 채널 규칙에 맞지 않으면 400 으로 되돌리지 않는다 |
| `PATCH /notification-templates/:id/active` | 사용 / 사용 안 함 |

- **고칠 때마다 바뀌기 전 행 전체를 `notification_template_histories` 에 남긴다** — 수정 · 되돌리기 · 사용 여부 모두. 한
  트랜잭션에서 이력을 쓰고, 고치기가 0건(그사이 누가 고침)이면 함께 되돌린다.
- **기본 문구**는 기본 템플릿 50건(처음 넣은 40건과 뒤에 더한 `EMAIL_LEAD_REPLY` · `NTF_SIGNUP_UNDER_AGE` · `TALK_STAFF_AFFILIATION_REQUEST` · `EMAIL_STAFF_AFFILIATION_REQUEST` · `EMAIL_EXCEL_READY` · `EMAIL_EXCEL_FAILED` · `EMAIL_SCHEDULE_CHANGED` · `TALK_STAFF_CONTRACT_SENT` · `NTF_STAFF_WITHDRAWN` · `EMAIL_STAFF_WITHDRAW_DONE`(직원 앱 회원 탈퇴, 임시 문구, `20261124122247_team3_staff_withdrawal`))의 `default_title` · `default_body` · `default_variables` 다(NOTIFY-17). 목록 · 상세의
  `hasDefault` 가 되돌리기 단추를 보일지 정한다. 채널이 바뀌어 기본 문구가 지금 채널 규칙에 맞지 않으면 400 으로 되돌리지
  않는다(NOTIFY-18).
- **급여명세서를 다시 보내도 처음 발송과 같은 문구다**(쟁점 NOTI-6, 2026-10-20 재영 · 운영 정책 NTF-20).
  `20261021100935_team3_payslip_resent_same_wording` 이 `PUSH_PAYSLIP_RESENT` · `EMAIL_PAYSLIP_RESENT` 의 기본 문구를
  `PUSH_PAYSLIP_SENT` · `EMAIL_PAYSLIP_SENT` 의 기본 문구로 바꾸고(앱 푸시 변수에 `#{근무지}` 가 더해진다), 지금 문구는
  제목 · 본문 · 변수 목록이 셋 다 옛 기본값일 때만 같이 바꾼다 — 운영자가 고친 문구는 그대로 둔다. 코드 · 이름 · 채널 ·
  수신 설정 묶음 · 사용 여부는 그대로다.
- **기본 문구 정리**(2026-10-29 노영주, 「알림톡_템플릿_20261029.xlsx」 — 카카오 심사 전 문구 다듬기 포함).
  `20261030093710_team3_notification_template_wording` 이 기본 템플릿 46건 중 42건의 `default_title` · `default_body` 를 새 문구로
  바꾸고, 엑셀에 없는 4건(`EMAIL_EXCEL_READY` · `EMAIL_EXCEL_FAILED` · `TALK_STAFF_AFFILIATION_REQUEST` · `EMAIL_STAFF_AFFILIATION_REQUEST`)은
  건드리지 않는다. `default_variables` 는 `NTF_AFFILIATION_REJECTED` · `EMAIL_AFFILIATION_REJECTED` 두 건만 바뀐다 — 선택 변수
  `#{거절사유}`(`isRequired: false`)가 더해진다. 소속 추가 거절 발송은 `거절사유` 를 넘기지 않아 빈칸으로 렌더됐고, 곧이은
  `20261030120100_team3_reject_notices_without_reason`(WHALEERP-635 — 두 거절 모두 사유를 받지 않는다)이 이 두 건의 「- 거절 사유」 줄과
  변수를 다시 뺀다. 같은 마이그레이션이 근로계약 거부 두 건의 「- 거부 사유」 줄도 걷는다 — 운영 알림은 그 자리를 「- 근무지: #{근무지}」로
  바꾸고 변수도 근무지(필수)로 바뀐다. 이 네 건은 운영자가 고친 문구도 덮어쓴다([근로계약 API](/api/contracts-api.md)).
  `TALK_STAFF_INVITATION` 의 제목은 null 그대로다. 지금 문구(`title` · `body` · `variables`)는 셋 다 옛 기본값 그대로일 때만 같이
  바꾸고(운영자가 고친 문구는 그대로), 되돌리기 원본은 늘 바꾼다. 코드 · 이름 · 채널 · 수신 설정 묶음 · 사용 여부 · 카카오 템플릿
  코드는 그대로이고 변경 이력은 남기지 않는다.
  예외로 `PUSH_PAYSLIP_RESENT` · `EMAIL_PAYSLIP_RESENT` 는 엑셀의 재발송 문구 대신 `PUSH_PAYSLIP_SENT` · `EMAIL_PAYSLIP_SENT` 의 새 문구를 따른다 — 다시 보내도 처음 발송과 같은 문구(NTF-20 유지, 2026-10-29 노영주).
- **근로계약 서명 완료 · 서명 거절 문구**(WHALEERP-659, 2026-11-09 — 상태 표시 이름 변경 · 「날인」을 「서명」으로). `20261109165622_team3_contract_status_labels`
  가 `NTF_CONTRACT_SIGNED` · `EMAIL_CONTRACT_SIGNED` 의 제목 「근로계약 체결 완료」 → 「근로계약 서명 완료」, 본문 「근로계약 체결이 완료되었습니다.」
  → 「근로계약 서명이 완료되었습니다.」, `NTF_CONTRACT_REJECTED` · `EMAIL_CONTRACT_REJECTED` 의 「서명 거부」 → 「서명 거절」 · 「거부했습니다」 →
  「거절했습니다」로, 직원에게 가는 소속 추가 확인 요청 메일 `EMAIL_STAFF_AFFILIATION_REQUEST` 본문의 「받아 날인할 수 있고」를
  「받아 서명할 수 있고」로 바꾼다. 위 문구 정리와 같은 방식이다 — 지금 값은 셋 다 되돌리기 원본 그대로일 때만, 되돌리기 원본은 늘. 만료 알림
  「근로계약서 서명 기한 만료」는 그대로다. `PUSH_CONTRACT_SENT` · `TALK_STAFF_CONTRACT_SENT` 는 변수 `날인기한` 의 표시 이름(label)만
  「서명 기한」으로 — 변수 이름은 발송 코드가 넘기는 키라 그대로, 본문 · 카카오 등록 문구도 그대로다. 템플릿 이름은 되돌리기 원본이 없어
  처음 넣은 이름일 때만 바꾼다: 근로계약 날인 → 근로계약 서명 완료, 근로계약 거부 → 근로계약 서명 거절, 근로계약 만료 → 근로계약 서명 기한 만료.
- **근무스케줄 알림 · 메일 문구**(WHALEERP-769, 2026-11-24 — 처음 등록해도 「변경」으로 가던 것). `20261124140348_team3_schedule_notice_wording`
  이 `PUSH_SCHEDULE_CHANGED` · `EMAIL_SCHEDULE_CHANGED` 의 제목 「근무스케줄 변경」 → 「근무스케줄 안내」(메일은 「[WHALE ERP] 」 머리 그대로),
  본문 「… 근무스케줄이 변경되었습니다. / - 변경 내용: … / … 바뀐 스케줄을 확인해 주세요.」 → 「#{근무지} 근무스케줄이 등록 · 변경되었습니다. /
  - 내용: #{변경내용} / 직원 근무 앱에서 근무스케줄을 확인해 주세요.」로 바꾼다(두 채널 같은 본문 — 메일 HTML 틀 · 버튼은 발송 코드가 붙인다).
  지금 값은 제목 · 본문이 둘 다 되돌리기 원본 그대로일 때만(변수 목록은 바꾸지 않아 보지 않는다), 되돌리기 원본은 늘 — 되돌리기 원본만 바꿀 때는
  `updated_at` 을 올리지 않는다(위 서명 완료 문구와 같다). 템플릿 코드 · 이름(「근무스케줄 변경」 · 「근무스케줄 변경 메일」) · 변수 · 발송 로직은 그대로다.
- **가입 초대 알림톡 = 카카오 등록본**(WHALEERP-636, 2026-10-30 등록). 알림톡은 등록한 본문과 글자 · 줄바꿈까지 같아야 나간다.
  `20261030174743_team3_staff_invitation_kakao_registered` 가 `TALK_STAFF_INVITATION` 의 `body` · `default_body` 를 등록본(빈 줄 없는 다섯 줄 —
  「#{근무지}에서 근로계약서를 보내려고 합니다.」 … 「초대 코드와 링크는 30일 동안 쓸 수 있습니다.」)으로, `kakao_template_code` 를
  `WHALE_INVITE_01` 에서 등록한 코드 `TALK_STAFF_INVITATION` 으로 바꾼다. 운영자가 고친 문구도 덮어쓴다 — 등록본과 다르면 카카오가
  거절해 대체 문자로만 간다. 변수 목록은 되돌리기 원본(근무지 · 초대코드 · 링크=버튼 링크)으로 맞춘다 — 발송 코드가 이 셋만 넘긴다.
  제목(null) · 버튼(「가입하기」, 코드가 싣는다)은 그대로다. 대체 문자는 이 본문 끝에 링크를
  붙여 「아래 링크를 누르면」과 맞는다.
- **소속 추가 확인 요청 알림톡 = 카카오 등록본**(WHALEERP-130 후속, 2026-11-03 등록 — 기본형, 강조 제목 없음, 버튼 없음).
  `20261103175100_team3_staff_affiliation_kakao_registered` 가 `TALK_STAFF_AFFILIATION_REQUEST` 의 `kakao_template_code` 를 등록 전
  임시 이름 `WHALE_AFFILIATION_01` 에서 등록한 코드 `TALK_STAFF_AFFILIATION_REQUEST` 로 바꾼다 — 그 전에는 비즈뿌리오가 알림톡을 거절해
  대체 문자로 갔다. 등록본 본문은 처음 넣은 기본 문구(`20261027154954`)와 같은 네 줄이고, `body` · `default_body` 를 그 값으로 맞춘다 —
  운영자가 고친 문구도 덮어쓴다. 등록본에 버튼이 없어 `variables` · `default_variables` 에서 버튼 링크 변수 「링크」를 빼고
  사업자 · 근무지 · 고용형태만 남긴다 — 버튼을 실으면 알림톡이 거절돼 대체 문자로 간다. 코드도 이 템플릿의 버튼(「요청 확인하기」)을
  뺐다([Kakao Alimtalk](/api/alimtalk.md)). 그래서 그때는 저장 검사가 이 템플릿의 버튼 링크 표시를 `NO_BUTTON_NAME` 으로 막았다(`20261124170903` 이 버튼을 되돌려 지금은
  「링크」에 표시가 있어야 한다). 제목(null)은 그대로이고, 메일 `EMAIL_STAFF_AFFILIATION_REQUEST` 의 링크 버튼도 그대로다.
  코드와 함께 배포한다 — 이 마이그레이션만 적용되면 옛 코드가 `LINK_MISMATCH`, 코드만 나가면 `NO_BUTTON_NAME` 으로 소속 추가 확인 요청을 막는다.
- **소속 추가 확인 요청 = 카카오 재등록본**(WHALEERP-745 첫 줄 · WHALEERP-738 버튼). 등록본은 승인 뒤 고칠 수 없어 새 카카오 코드
  `TALK_STAFF_AFFILIATION_V2`(카카오 쪽 이름 「소속 추가 요청」)로 다시 등록했다 — 2026-11-24 김민식 등록 · 같은 날 승인(등록 화면의 본문 · 버튼 「요청 확인하기」 `https://#{링크}` 를 대조했다).
  `20261124170903_team3_staff_affiliation_kakao_reregistered` 가 알림톡 `TALK_STAFF_AFFILIATION_REQUEST`(우리 코드는 그대로)의
  `kakao_template_code` 를 그 코드로, `body` · `default_body` 를 첫 줄 「#{근무지}에서 소속 추가를 요청했습니다.」인 네 줄로, `variables` ·
  `default_variables` 를 근무지 · 고용형태 · 링크(버튼 링크, `20261027154954` 원본 항목)로 맞춘다 — 운영자가 고친 문구도 덮어쓴다.
  점포 이름이 상호로 시작하면 「도레미커피 도레미커피 신촌점에서」처럼 겹쳐 사업자를 뺐다(본사 근무지도 점포 이름 그대로, 「[본사]」 없음).
  메일 `EMAIL_STAFF_AFFILIATION_REQUEST` 도 본문 첫 줄 「#{사업자} #{근무지}에서」 → 「#{근무지}에서」, 변수에서 사업자를 뺀다 —
  되돌리기 원본은 늘 바꾼다. 지금 값도 운영자가 고쳤든 아니든 본문 맨 앞의 「#{사업자} 」를 걷어내고, 제목 · 본문에 #{사업자} 가 더
  없으면 변수 사업자도 뺀다 — 코드가 사업자를 넘기지 않아 남으면 필수 변수가 비어 메일이 로그만 남기고 나가지 않는다(PR #323
  code-review). 첫 줄 맨 앞만 걷어낸다 — 운영자가 다른 곳에 #{사업자} 를 써서 그래도 남으면 마이그레이션이 멈춘다(한 번에 보내는
  스크립트라 아무것도 바뀌지 않고 실패로 기록된다). 그 문구를 고치거나 기본으로 되돌린 뒤 `prisma migrate resolve --rolled-back
  <폴더 이름>` 으로 실패 기록을 지우고 다시 deploy 한다. 2026-11-24 개발 DB 는 지금 값이 되돌리기 원본 그대로였다. 코드도 [요청 확인하기] 버튼과 링크를 싣는다.
  코드와 함께 배포한다 — 이 마이그레이션만 적용되면 옛 코드가 `NO_BUTTON_NAME`, 코드만 나가면 `LINK_MISMATCH` 로 소속 추가 확인 요청을 막는다.
- **템플릿 코드**는 고칠 수 있다. 형식(`^[A-Z][A-Z0-9_]*$`)과 고유만 보고 겹치면 409. 채널을 바꿔도 코드가 저절로 바뀌지
  않는다. 발송 코드가 이 값으로 부르므로 화면이 「발송 코드도 함께 바꿔야 합니다」 확인을 받는다.

# 저장 검사 (`validateTemplate`)

등록 · 수정 모두 400 과 고칠 문장 목록(`message` 배열)을 준다. 발송 때의 `renderTemplate` 과 같은 규칙을 저장 쪽에서 먼저
막아, 운영자가 고친 템플릿 때문에 발송이 멈추지 않게 한다.

- 채널별: 운영 알림 · 앱 푸시 · 메일은 제목 · 본문 필수, 알림톡은 제목 없이 본문 · 카카오 템플릿 코드 필수(NTF-22 · 23).
  수신 설정 묶음은 앱 푸시만. 앱 푸시는 제목 40자 · 본문 100자(NOTIFY-4).
- 변수 목록: 이름 필수 · 겹치지 않음 · `#` · 중괄호 · 공백 없음, 표시 이름 필수, 50개까지. 「버튼 링크」(`isButtonLink`)는
  메일 · 알림톡 변수에만(NOTIFY-20). 알림톡은 카카오에 등록한 버튼 하나만 싣는다 — 버튼을 다는 템플릿 코드(`ALIMTALK_BUTTONS`)는
  정해진 링크 변수(`링크`) 하나에만 버튼 링크를 표시해야 하고(없음 · 다른 변수로 옮김 · 둘 이상은 「이 알림톡의 버튼 링크는
  #{링크} 변수 하나에만 표시합니다.」), 버튼을 달지 않는 템플릿 코드에 표시하면 「이 템플릿 코드는 알림톡 버튼 이름이 정해지지
  않아 버튼 링크를 쓸 수 없습니다. …」(WHALEERP-636, `alimtalkButtonProblem`, [Kakao Alimtalk](/api/alimtalk.md)). 발송이 보내기
  전에 같은 규칙으로 던진다. 이미 저장된 행은 다음 저장 때 막힌다.
- 제목 · 본문의 `#{…}` 가 모두 목록 안에 있는지, 닫히지 않은 `#{` 가 없는지 — 「본문 2번째 줄: …」처럼 위치를 알려 준다.
  필수 변수(버튼 링크 제외)는 제목 · 본문 어딘가에 있어야 한다.
- NUL 은 받지 않는다.

# 발송 쪽 규칙

템플릿이 없거나 · 사용 안 함이거나 · 읽다 실패하면 채널과 상관없이 보내지 않고 서버 로그를 남기며 부른 쪽에 실패를 알린다.
기본 문구로 대신 보내지 않는다(운영 정책 NTF-25, NOTIFY-19 2026-10-13 재영). 이미 만든 운영 알림은 템플릿을 고쳐도 바뀌지 않는다.
