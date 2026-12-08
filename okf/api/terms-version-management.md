---
type: API
title: 이용약관 관리
description: 관리자 웹 「이용약관 관리」(/terms-versions, 플랫폼 시스템관리) — 약관 유형별 버전 목록 · 상세 · 등록 · 수정 · 삭제(시행 예정만)와 버전별 동의 이력, 그리고 매시 도는 배치(terms-version-activate)가 시행일이 온 버전을 켜고 간주 동의를 남긴다.
tags: [admin, terms, platform, team1, batch]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-07T09:00:00Z }
sources:
  - id: terms-management-controller
    resource: ../../src/terms-versions/terms-version-management.controller.ts
    title: /terms-versions routes (path-form @MenuPermission, platformOnly)
    last_modified: 2026-12-03T08:00:00Z
  - id: terms-management-service
    resource: ../../src/terms-versions/terms-version-management.service.ts
    title: TermsVersionManagementService (types · list · detail · create · update · remove, per-type advisory lock)
    last_modified: 2026-12-03T08:00:00Z
  - id: terms-version-rules
    resource: ../../src/terms-versions/terms-version-rules.ts
    title: 버전 상태 · 시행일 순서 · 배치가 켤 버전 · 동의 이력이 있는 곳 · 관리자 약관 칸 대응표
    last_modified: 2026-12-03T08:00:00Z
  - id: terms-agreement-history
    resource: ../../src/terms-versions/terms-agreement-history.service.ts
    title: TermsAgreementHistoryService (관리자 · 직원 · 위치정보 동의 이력)
    last_modified: 2026-12-03T00:56:34Z
  - id: terms-activation
    resource: ../../src/terms-versions/terms-version-activation.service.ts
    title: TermsVersionActivationService (전환(매시) · 유형별 SAVEPOINT · 간주 동의 SQL · 커밋 뒤 로그)
    last_modified: 2026-12-03T08:00:00Z
  - id: terms-activation-scheduler
    resource: ../../src/terms-versions/terms-version-activation.scheduler.ts
    title: TermsVersionActivationScheduler (매시 cron · 커밋 뒤 report)
    last_modified: 2026-12-03T08:00:00Z
  - id: admin-terms
    resource: ../../src/auth/admin-terms-reagreement.service.ts
    title: AdminTermsReagreementService (관리자 재동의)
    last_modified: 2026-12-03T10:00:00Z
  - id: admin-terms-rules
    resource: ../../src/auth/admin-terms.ts
    title: currentAdminTerms · outdatedAdminTerms (적용 중 관리자 약관 · 다시 동의할 약관)
    last_modified: 2026-12-03T08:00:00Z
  - id: terms-management-migration
    resource: ../../prisma/migrations/20261203144259_team1_terms_version_management/migration.sql
    title: is_reagreement_required · 버전 모양 · 제목 길이 CHECK · 메뉴 /terms-versions · PM000001 권한
    last_modified: 2026-12-03T08:00:00Z
  - id: terms-mockup
    resource: ../../../whale-erp-new-front/docs/mockup/system/terms.html
    title: 관리자 웹 목업 — 이용약관 관리(머리 주석 Q1 ~ Q6 결정)
    last_modified: 2026-12-01T00:00:00Z
---

# Status

관리자 웹 목업 `docs/mockup/system/terms.html`(front 저장소, F-OFBCVL)을 받아 만든 플랫폼 화면의 API 와 전환 배치(매시)다.
목업 머리 주석의 결정 Q1 · Q2 · Q3 · Q5 · Q6 을 따른다(Q4 불리한 변경 메일은 빠졌다). 로그인 전 화면이 읽는 약관은 여전히
[Public 약관 API](/api/terms-versions.md) 이고, 이 화면이 그 API 가 고르는 버전을 바꾸는 유일한 길이다.

메뉴는 마이그레이션 `20261203144259_team1_terms_version_management` 이 넣는다 — 플랫폼 시스템관리(MN000212) 아래 「이용약관 관리」,
url `/terms-versions`, 메뉴 코드는 그때 가장 큰 코드의 다음 값(환경마다 다를 수 있다), 플랫폼 마스터(PM000001)에 네 권한. 경로는 모두
`@MenuPermission(action, { platformOnly: true })` — 플랫폼 BP 의 사용 중 PM · PA 만.[^terms-management-migration][^terms-management-controller]

| 경로 | 권한 | 하는 일 |
|---|---|---|
| `GET /terms-versions/types` | read | 왼쪽 유형 목록 — 공통코드 `TERMS_TYPE` 순서, 유형마다 `activeVersion` · `scheduledVersion`(가장 이른 시행 예정) · `versionCount` · `nextVersion`(지운 번호까지 포함한 가장 높은 번호의 다음, 없으면 v1.0 — 목록은 지운 버전을 주지 않아 화면이 셈하면 지운 번호와 겹친다, front 리뷰 반영) |
| `GET /terms-versions?termsTypeCode=` | read | 한 유형의 버전 목록 — 버전 번호가 높은 것부터(v1.10 > v1.9), 페이지 없음, `state` · 재동의 · 등록자 · 최종수정자 이름 |
| `GET /terms-versions/:id` | read | 상세 — 목록 한 줄 + `content`(Markdown) |
| `GET /terms-versions/:id/agreements` | read | 동의 이력 — `page` · `pageSize`(기본 20) · `keyword` · `channel`, `{ items, total }`, 늦게 동의한 것부터 |
| `POST /terms-versions` | create | 새 버전 — 201 `{ termsVersionId }` |
| `PUT /terms-versions/:id` | update | 시행 예정 버전 수정(제목 · 시행일 · 본문 · 재동의) — 204 |
| `DELETE /terms-versions/:id` | delete | 시행 예정 버전 삭제(`is_deleted`) — 204 |

# The state is computed, not stored

`state`(`GET /enums/TermsVersionState`)는 저장값이 아니다. **적용 중**은 공개 약관 API · 가입 · 직원 앱 동의가 쓰는 규칙과 같은
하나 — 사용 중(`is_active`)이고 시행일 ≤ 오늘(KST)인 버전 가운데 시행일이 가장 늦은 것(같으면 id 가 큰 것). **시행 예정**은 시행일이
오늘 뒤, 나머지는 **지난 버전**.[^terms-version-rules] 시행일이 오늘인데 전환 배치(매시)가 아직 켜지 않은 몇 분 동안 그 버전은 지난 버전으로
보인다 — 시행 예정으로 보이면 고칠 수 있게 되기 때문이다. 손으로 끈 옛 버전(LOCATION v1.0)도 지난 버전이다.

# Writing rules

- **새 버전은 꺼진 채로(`is_active = false`) 들어간다.** 켜는 것은 전환 배치(매시)뿐이라 등록한 순간 공개 약관 · 가입이 바뀌지 않는다.
- **시행일은 내일(KST) 이후, 그 유형의 다른 (지우지 않은) 버전 가운데 번호가 낮은 것들보다 뒤 · 높은 것들보다 앞**(목업 ④) —
  「시행일은 v1.1 시행일(2026-12-15) 뒤로 선택해 주세요.」 · 「시행일은 v1.3 시행일(2027-01-15) 앞으로 선택해 주세요.」. 번호가 높은
  버전이 먼저 지난 버전이 되는 일을 막는다. 등록은 늘 가장 높은 번호라 「뒤」만 걸리고, 시행 예정이 둘 이상일 때 앞 버전을 고치면 「앞」도
  걸린다 — 예전에는 자기를 뺀 모든 버전보다 뒤여야 해서 앞 버전은 제목만 고쳐도 400 이었고, 반대로 시행일을 뒤 버전보다 늦추는 것은
  통과했다(리뷰 반영). 오늘은 한국 날짜다. 7일 미만 경고는 화면만 한다.
- **동의 이력을 남길 곳이 정해지지 않은 유형은 등록하지 않는다**(400 「동의 이력을 남길 곳이 정해지지 않은 약관 유형입니다.」). 공통코드
  `TERMS_TYPE` 에 유형을 더해도 `agreementSourceOf` 에 없으면 간주 동의 · 동의 이력이 조용히 비므로, 코드에 그 자리를 먼저 만든다.
- **버전 번호는 `v숫자.숫자`, 유형마다 고유하고 지운 번호도 다시 쓰지 않는다** — `(terms_type_code, version)` 고유 인덱스가 삭제 행까지
  본다(409 「이미 있는 버전입니다.」). **그 유형의 (지운 것을 포함한) 가장 높은 번호보다 높아야 한다**(400 「버전은 v1.2 보다 높게
  입력해 주세요.」, 숫자로 견줘 v1.10 > v1.9) — 시행일 순서와 함께 번호 순서 = 시행 순서를 지켜, 목록(번호순)과 다음 번호 미리 채움이
  어긋나지 않는다(리뷰 반영). 마이그레이션이 모양 CHECK(`terms_versions_version_format`, 각 숫자 4자리까지)와 제목 길이
  CHECK(`terms_versions_title_length`, 1~100)를 더했다.
- **위치정보(`LOCATION`) 약관은 재동의를 끈 채 받지 않는다**(400). 동의를 버전 글자로 들고 있어 새 버전이면 직원 앱이 늘 다시
  묻고, 그동안 GPS 출퇴근이 `LOCATION_CONSENT_REQUIRED` 로 막힌다 — 끈 채 받으면 화면은 「간주 동의」인데 실제로는 모두 다시 동의해야
  한다(리뷰 반영).
- **시행 예정 버전만 고치고 지운다**(409). 적용 중 · 지난 버전은 동의 이력이 가리키므로 문구를 바꾸려면 새 버전을 등록한다 —
  2026-10-19 출시 전 예외 UPDATE([Team 1 physical schema](/domain/team1-physical-schema.md))는 다시 없다. 수정은 버전 번호 · 유형을
  받지 않는다.
- **쓰는 경로는 유형마다 `pg_advisory_xact_lock(hashtext('terms_versions:<유형>'))`** 를 잡고, 전환 배치(매시)도 같은 키를 잡는다. 수정 ·
  삭제는 잠근 뒤 다시 읽어 시행 예정인지 본다 — 잠그기 전에 배치가 켰을 수 있고, 그사이 다른 운영자가 지웠으면 404.[^terms-management-service]
- **등록자 · 최종수정자는 이름으로 준다.** 등록 때 `updated_by` 를 비워 두고, 그것이 있어야 「고친 적 있음」이다 — `updated_at` 은 등록
  때도 찍히므로 `updatedAt` 은 고친 적이 없으면 null 로 내린다. 마이그레이션이 넣은 버전은 등록자도 null.

# Agreement history lives in three places

`GET /terms-versions/:id/agreements` 는 유형에 따라 다른 표를 읽는다(`agreementSourceOf`).[^terms-agreement-history]

| 유형 | 표 | 줄 |
|---|---|---|
| `TERMS_SERVICE` · `PRIVACY_COLLECT` | `terms_agreement_logs` | 아이디 · 이름 · 권한(`ROLE_TYPE` 이름) · BP 상호명 · 경로 · 접속 IP |
| `STAFF_TERMS_SERVICE` · `STAFF_PRIVACY` · `MARKETING` | `account_terms_agreement_logs`(3팀, WHALEERP-774) | 로그인 이메일 · 이름 · 근무지(점포 이름들) · 그 BP 상호명 · 경로 · 접속 IP |
| `LOCATION` | `location_consents` 의 `consent_version` 글자 | 로그인 이메일 · 이름 · 근무지 · BP — 경로 · IP 없음(`channel` 을 주면 빈 목록) |

동의한 줄(`is_agreed`)만 센다 — 마케팅을 거부한 줄은 동의 이력이 아니다. 탈퇴 · 삭제 계정의 줄도 기록이라 빼지 않는다. 위치정보는 철회 ·
일시 중지한 줄도 그 버전에 동의한 기록이라 보인다. `agreementId` 는 표마다 따로 매긴 값이다. 직원의 근무지는 `staff_members.store_id` 가
1팀 표와 Prisma 관계가 없어 점포를 따로 읽는다.

# The activation batch

`terms-version-activate`(**매시 정각** KST, `BatchLockService.runExclusive`)가 유형마다 아래를 한다. 0시에 켜는 것이 목적이지만 매시
돈다 — 바꿀 것이 없으면 읽기 한 번으로 끝나고, 0시에 서버가 내려가 있었거나 실패해도 한 시간 안에 따라잡는다(리뷰 반영):[^terms-activation]

1. **켠다** — 시행일이 온 꺼진 버전 가운데 지금 적용 중보다 시행일이 늦은 마지막 것을 켜고, 같은 유형의 다른 사용 중 버전을 끈다
   (`dueVersion`). 며칠 못 돌았어도 마지막 것 하나로 따라잡고, 다시 돌아도 바뀌는 것이 없다. 적용 중보다 앞선 꺼진 버전은 되살리지 않는다.
2. **간주 동의**(목업 Q1) — 켠 버전이 재동의가 **아니고**, 따라잡느라 건너뛴 버전 가운데 재동의 버전도 **없고**(하나라도 있으면 재동의로
   본다 — 건너뛴 재동의 버전의 변경을 간주 동의로 덮지 않는다, 사용자 결정 2026-12-03), 이전 적용 버전이 있으면, 이전 버전에 동의해 있던 계정을 새 버전에 동의한 것으로
   본다. 경로 `TERMS_CHANGED`(약관변경), 접속 IP 없음, 동의 일시는 배치 시각.
   - 관리자: 동의 버전 칸(`terms_of_use_version_id` · `privacy_version_id`)이 이전 버전인 계정 — 칸 쌍(버전 · 동의 일시
     `*_agreed_at` = 배치 시각)을 옮기고 **옮긴 계정에만** 이력을 남긴다. `UPDATE … RETURNING` 을 `INSERT` 로 잇는 한 문장이라, 두 문장일 때
     자정의 최초 로그인 동의와 겹쳐 칸만 옮기고 이력이 빠지던 틈이 없다(리뷰 반영). `updated_at` · 약관 최근 동의 일시(`terms_agreed_at`)는 건드리지 않는다. **사용(`ACTIVE`) 계정만** 넣는다 — 미사용 · 탈퇴 · 삭제는 뺀다(사용자 결정, 2026-12-03). 간주 동의는 공지를 볼 수 있었던
     계정에만 성립하고, 미사용 계정은 로그인할 수 없어 공지를 못 본다. 그런 계정은 다시 사용으로 바뀌어 로그인할 때 아래 재동의로 받는다.
   - 관리자 동의를 처음 남기는 두 경로 — 회원가입(`AdminSignupService`)과 최초 로그인 동의(강제 비밀번호 변경,
     `AdminPasswordChangeService`) — 도 같은 유형 잠금(관리자 약관 둘, 유형 코드 순)을 **계정 행보다 먼저** 잡고 그 뒤에 적용 중 버전을
     읽는다(적대적 리뷰 반영, 2026-12-03). 강제 비밀번호 변경은 약관 동의를 같이 받는 계정(플랫폼등록 · 미동의)일 때만 잡는다 — 행을
     잠그기 전에 잠금 없이 읽어 정하고(가입경로는 안 바뀌고 동의 일시는 채워지기만 해 판정이 뒤집히지 않는다), 나머지 대부분의 변경은 전역
     유형 잠금에 줄 서지 않는다(회원가입 · 배치가 쥔 동안 5초를 넘겨 500 이 나지 않게, 2026-12-07 리뷰 반영). 회원가입이 트랜잭션 밖에서 버전을 미리 읽던 때는 시행 정각에 배치가 간주 동의를 마친 뒤 직전
     버전으로 가입해, 재동의가 아닌 버전인데도 첫 login-info 가 재동의를 물었다. 행보다 먼저인 것은 배치가 유형 → 관리자 행 순서라서다.
     **직원 쪽(직원 가입 · 홈 약관 동의, 3팀)은 아직 유형 잠금을 잡지 않는다** — 정각에 겹치면 그 직원의 새 버전 간주 동의가 빠지고, 직원
     재동의 흐름이 없어 바로잡히지 않는다. 3팀에 넘긴다(사용자 결정, 2026-12-03).
   - 직원: 이전 버전의 **마지막 이력이 동의**인 계정, 탈퇴(`WITHDRAWN`) 제외, 새 버전 이력이 이미 있으면 건너뛴다. 대상 계정 행을
     `FOR SHARE` 로 잠가 정각에 겹친 직원 회원 탈퇴(계정 행 `FOR UPDATE` → 동의 이력 파기)를 기다리고, 잠근 행의 새 상태로 탈퇴를 다시
     거른다 — 상태를 문장 시작 때 한 번만 보던 때는 탈퇴로 지운 계정에 「약관변경」 한 줄이 다시 남을 수 있었다(적대적 리뷰, 2026-12-07).
     잠금은 `account_id` 순이다 — 점포 폐점 퇴직 처리가 같은 순서로 `FOR UPDATE` 한다. 마케팅을 거부한 계정은 거부한 채로 둔다.
   - 잠금 순서: 관리자 간주 동의도 대상 행을 `admin_account_id` 순으로 `FOR UPDATE` 로 먼저 잠근 뒤 그 행만 옮긴다. `UPDATE` 만으로는 스캔
     순서로 잠가, 정각에 BP 마스터 탈퇴(본인 행 → 하위 관리자)와 겹치면 서로 기다리다 멈출 수 있었다(적대적 리뷰, 2026-12-07).
     **순서는 한 문장 안에서만 지켜진다.** 한 실행에서 여러 유형을 켜면 앞 유형의 행 잠금이 커밋까지 남아, 정각에 겹친 점포 폐점이나
     BP 마스터 탈퇴와 여전히 교착할 수 있다. 배치가 지면 그 유형만 되돌리고 다음 정각에 다시 하고, 폐점은 교착을 다시 시도하므로
     받아들였다 — 실행 첫머리에 모든 유형의 대상 행을 테이블마다 id 순으로 한꺼번에 잠그면 막히지만 그만큼 코드가 는다(2026-12-07).
   - 위치정보: 간주 동의가 없다 — `location_consents` 는 버전 글자만 들고 있고, 글자가 바뀌면 직원 앱이 다시 묻는다
     (`needsLocationReconsent`). 그래서 LOCATION 새 버전은 늘 재동의이고, API 도 재동의를 끈 LOCATION 버전을 받지 않는다(위).

**유형마다 SAVEPOINT** 로 묶는다(리뷰 반영). 배치 잠금이 트랜잭션 하나를 쥐고 있어, 예전에는 한 유형이 실패하면 모든 유형이 되돌려지고 매시 같은
실패를 되풀이했다. 이제 실패한 유형만 `ROLLBACK TO SAVEPOINT` 하고 다음 유형으로 넘어간다. 결과 로그(유형마다 켠 버전과 간주 동의 건수 · 재동의 ·
위치정보 · 이전 버전 없음, 실패는 error)는 **커밋된 뒤** 스케줄러가 남긴다 — 트랜잭션 안에서 남기면 되돌려진 전환도 성공으로 보였다. 동의 이력이
있는 곳을 모르는 유형(`agreementSourceOf` 가 null)은 등록에서 400 으로 막고, 손으로 넣은 행이면 켜기만 하고 warn 을 남긴다.

# 관리자 재동의 (다음 로그인)

관리자 웹은 「동의한 버전이 적용 중 버전과 같은가」로 다시 묻는다(목업 Q6, 2026-12-03). 재동의 버전이 시행됐을 때와, 미사용이던 계정이
간주 동의에서 빠졌다가 다시 쓰게 됐을 때가 같은 판정이다.[^admin-terms]

- `GET /auth/admin/login-info` 의 `account.reagreementTerms` — 동의 버전 칸(`terms_of_use_version_id` · `privacy_version_id`)이 적용
  중 버전과 다른 약관(`termsVersionId` · `termsTypeCode` · `version` · `title`, 이용약관 → 개인정보 순). 적용 중 버전은 공개 약관 API 와
  같은 규칙이다. **동의한 적이 없는 계정(`terms_agreed_at` 이 빔)은 늘 빈 목록** — 그 계정은 첫 로그인 동의
  (`isTermsAgreementRequired`, 강제 비밀번호 변경)가 받는다. 적용 중 버전이 없는 유형은 묻지 않는다.
- `POST /auth/admin/me/terms-reagreements` `{ termsVersionIds }` — 204. 전환 배치와 같은 유형 잠금(관리자 약관 둘, 유형 코드 순 —
  배치도 이 순서로 잠근다)을 먼저, 그다음 계정 행을 `FOR UPDATE` 로 잠그고, 보인 id 들이 다시 동의할
  약관과 **정확히 같아야** 칸 쌍(버전 · 동의 일시)과 약관 최근 동의 일시(`terms_agreed_at`, BP 마스터 조회의 「약관 동의 일시」)를 옮기고
  경로 `REAGREEMENT` · 접속 IP 로 이력을 남긴다. `terms_agreed_at` 은 본인이 직접 동의한 마지막 시각이라 회원가입 · 최초 로그인 동의 ·
  재동의만 쓰고, 간주 동의(배치)는 두고 이력 · 유형별 칸에만 남긴다(사용자 결정, 2026-12-07). 다르면 409
  `TERMS_CHANGED`(그사이 또 바뀜 — login-info 를 다시 받는다), 다시 동의할 것이 없으면 409 `TERMS_ALREADY_AGREED`(다시 보낸 요청), 동의한 적이 없는 계정은 409
  `TERMS_AGREEMENT_REQUIRED`(첫 로그인 동의가 받는다 — 「이미 동의함」으로 감추지 않는다, 리뷰 반영),
  삭제 · 미사용 · 탈퇴 계정 403. **강제 비밀번호 변경 중에도 열려 있다**(`@AllowPasswordChangePending`) — 미사용이던 계정은 임시
  비밀번호로 돌아오기 쉬워, 강제 변경 팝업과 재동의 팝업이 어느 순서로 떠도 막히지 않게 했다(리뷰 반영).
- **서버는 다른 경로를 막지 않는다.** 강제 비밀번호 변경처럼 가드가 403 을 내지 않으므로, 팝업을 띄우고 동의 전까지 화면을 쓰지 못하게
  하는 것은 관리자 웹의 몫이다. 로그인 정보 버전(`me/login-info-version`)은 다시 동의할 약관 id 목록도 담아, 로그인한 채 재동의 버전이
  시행되면 그다음 버전 확인(새로고침 · 메뉴 이동 · 창 포커스) 때 바뀌고 관리자 웹이 login-info 를 다시 받아 팝업을 띄운다. 처음에는 버전에 약관을
  넣지 않아 다시 로그인할 때까지 묻지 않았는데, 관리자 세션은 쓰는 동안 계속 늘어나 그때가 오지 않을 수 있었다(front 리뷰, 2026-12-07).
  간주 동의로 시행된 버전은 계정 칸도 함께 옮겨 목록이 그대로라 버전을 바꾸지 않는다.

# Not built yet

- **직원 앱의 재동의 흐름이 없다.** 직원 앱은 아직 `terms_agreed_at` 이 비었을 때만 묻는다 — 재동의 버전이 켜져도 직원에게 다시 묻지
  않는다. `GET /me/profile` 이 「적용 중 버전에 동의했는가」를 보고 `REAGREEMENT` 로 남기는 일이 남았다(위치정보는 이미 버전 글자로 다시 묻는다).
- 시행 예정 버전의 동의 이력은 늘 비어 있다(화면은 「시행 전」으로 막는다).

[^admin-terms]: 관리자 재동의 판정 · POST /auth/admin/me/terms-reagreements
[^terms-management-controller]: /terms-versions 경로(경로 방식 @MenuPermission, platformOnly)
[^terms-management-service]: 등록 · 수정 · 삭제와 유형별 잠금
[^terms-version-rules]: 버전 상태 · 시행일 순서 · 배치가 켤 버전
[^terms-agreement-history]: 관리자 · 직원 · 위치정보 동의 이력
[^terms-activation]: 전환(매시) · 유형별 SAVEPOINT · 간주 동의 SQL
[^terms-management-migration]: is_reagreement_required · CHECK 둘 · 메뉴 · PM000001 권한
