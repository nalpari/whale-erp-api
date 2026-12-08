---
type: API
title: My profile (staff app)
description: 직원 근무 앱 마이페이지 (WHALEERP-188) — GET /me/profile(계정 칸 · 계정의 본사 제공 동의 · 위치정보 동의 · 비밀번호 변경 시각), GET /me/memberships(재직 직원 기준 소속 근무지, includeRetired 로 퇴직한 소속도), GET · PUT /me/memberships/:staffMemberId/tax-profile(소속별 신고 정보 조회 · 작성 · 수정, WHALEERP-334), 주소 수정(189) · 이메일 아이디 변경(191) · 비밀번호 변경(192) · 위치정보 · 본사 제공 동의 쓰기(193), 회원 탈퇴(GET withdrawal-eligibility · POST withdrawal, WHALEERP-770), 그리고 개인정보 칸의 AES-256-GCM 암호화 형식.
tags: [staff-app, account, personal-data, encryption]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-08T05:02:52Z }
sources:
  - id: my-profile-service
    resource: ../../src/my-profile/my-profile.service.ts
    title: MyProfileService — 내 정보(계정 칸 · 동의 · 비밀번호 변경 시각)
    last_modified: 2026-12-08T04:31:44Z
  - id: my-address-service
    resource: ../../src/my-profile/my-address.service.ts
    title: MyAddressService — 주소 수정과 이력(WHALEERP-189)
    last_modified: 2026-10-20T07:10:00Z
  - id: my-password-service
    resource: ../../src/my-profile/my-password.service.ts
    title: MyPasswordService — 지금 비밀번호 확인 뒤 변경(WHALEERP-192)
    last_modified: 2026-10-29T05:17:36Z
  - id: my-consent-service
    resource: ../../src/my-profile/my-consent.service.ts
    title: MyConsentService — 위치정보 동의 · 본사 제공 동의 쓰기
    last_modified: 2026-12-08T05:02:52Z
  - id: my-profile-controller
    resource: ../../src/my-profile/my-profile.controller.ts
    title: 내 정보 경로 · 상태 코드 · 요청 한도(주소 · 이메일 · 비밀번호)
    last_modified: 2026-10-21T01:22:19Z
  - id: my-withdrawal-service
    resource: ../../src/my-profile/my-withdrawal.service.ts
    title: MyWithdrawalService — 직원 앱 회원 탈퇴(WHALEERP-770)
    last_modified: 2026-11-24T02:30:00Z
  - id: my-withdrawal-controller
    resource: ../../src/my-profile/my-withdrawal.controller.ts
    title: 회원 탈퇴 경로 · 상태 코드 · 요청 한도
    last_modified: 2026-11-24T02:30:00Z
  - id: staff-withdrawal-migration
    resource: ../../prisma/migrations/20261124122247_team3_staff_withdrawal/migration.sql
    title: accounts 개인정보 칸 NULL 허용 · 탈퇴 아니면 있어야 한다는 CHECK · 탈퇴 알림 · 메일 템플릿(임시 문구)
    last_modified: 2026-11-24T02:30:00Z
  - id: my-consent-controller
    resource: ../../src/my-profile/my-consent.controller.ts
    title: 위치정보 · 본사 제공 동의 경로
    last_modified: 2026-10-29T09:00:43Z
  - id: my-email-change-service
    resource: ../../src/my-profile/my-email-change.service.ts
    title: MyEmailChangeService — 이메일 변경 핀 요청 · 확인(WHALEERP-191)
    last_modified: 2026-10-29T05:17:36Z
  - id: close-unverified-email-change-pins
    resource: ../../prisma/migrations/20261021110054_team3_close_unverified_email_change_pins/migration.sql
    title: 비밀번호 확인 없이 낸 이메일 변경 핀을 배포 때 닫기(WHALEERP-607)
    last_modified: 2026-10-21T02:02:06Z
  - id: email-change-pin-sender
    resource: ../../src/my-profile/email-change-pin-sender.ts
    title: 이메일 변경 핀 메일(EMAIL_CHANGE_PIN), MAIL_* 없으면 503
    last_modified: 2026-10-20T08:30:00Z
  - id: my-memberships-service
    resource: ../../src/my-profile/my-memberships.service.ts
    title: MyMembershipsService — 소속 근무지 · 소속별 신고 정보
    last_modified: 2026-11-27T04:22:43Z
  - id: my-memberships-controller
    resource: ../../src/my-profile/my-memberships.controller.ts
    title: 소속 · 신고 정보 경로, 신고 정보 저장의 요청 한도
    last_modified: 2026-11-24T01:33:00Z
  - id: my-membership-list-query-dto
    resource: ../../src/my-profile/dto/my-membership-list.query.dto.ts
    title: 소속 근무지 목록 조건(includeRetired)
    last_modified: 2026-10-28T05:30:00Z
  - id: save-my-tax-profile-dto
    resource: ../../src/my-profile/dto/save-my-tax-profile.dto.ts
    title: 신고 정보 저장 본문(rrn · bankCode · payrollAccountNumber · currentPassword)
    last_modified: 2026-10-29T05:17:36Z
  - id: location-consent-state
    resource: ../../src/my-profile/location-consent-state.ts
    title: 위치정보 동의 상태 판정(API 전용 enum LocationConsentState)
    last_modified: 2026-10-20T05:01:41Z
  - id: personal-data-cipher
    resource: ../../src/common/personal-data-cipher.ts
    title: 개인정보 칸 암호화 · 복호화, 신고 정보 AAD
    last_modified: 2026-10-20T05:01:41Z
  - id: personal-data-key
    resource: ../../src/common/personal-data-key.provider.ts
    title: PERSONAL_DATA_ENCRYPTION_KEY 읽기와 빈 키 로그
    last_modified: 2026-10-20T05:01:41Z
  - id: active-staff
    resource: ../../src/todos/todo-rules.ts
    title: ACTIVE_STAFF — 재직 직원 기준(소속 판정)
    last_modified: 2026-10-20T03:47:38Z
  - id: personal-data-mask
    resource: ../../src/common/personal-data-mask.ts
    title: 주민등록번호 · 계좌번호 가림
    last_modified: 2026-10-20T05:01:41Z
  - id: retiree-purge
    resource: ../../src/staff-members/retiree-purge.ts
    title: 신고 정보 · 계정 변경 이력 보존 기간 파기(WHALEERP-645)
    last_modified: 2026-11-03T05:30:00Z
---

# What it is

The 직원 근무 앱's 마이페이지 (193) is three reads, all `@UserTypes('account')`
(an admin token is 403) and all keyed by the token's account — no account id is
ever taken from the path.

| 호출 | 내용 |
|---|---|
| `GET /me/profile` | 계정 칸, 본사 제공 동의, 위치정보 동의, 약관 동의 필요(`needsTermsAgreement`), 다시 동의할 약관 유형(`reagreementTermsTypeCodes`, WHALEERP-818 — 동의한 적이 있는 계정에서 유형마다 마지막 동의 이력의 버전이 시행 중인 것과 다른 약관. 필수 둘은 이력이 없어도 싣고, `MARKETING` 은 마지막 이력이 「동의」이고 버전이 다를 때만 싣는다)[^my-profile-service] |
| `GET /me/memberships` | 소속 근무지 `{ items, total }`, `?includeRetired=true` 면 퇴직한 소속도[^my-memberships-service] |
| `GET /me/memberships/:staffMemberId/tax-profile` | 그 소속의 신고 정보 |
| `PUT /me/memberships/:staffMemberId/tax-profile` | 신고 정보 작성 · 수정 (WHALEERP-334) |

The screen decides the split (2026-10-20): tapping a 소속 근무지 shows 근로계약서 ·
급여명세서 · 신고정보 buttons, each opening its own page. A 소속 is one staff
record, so those pages open by `staffMemberId`. The 근로계약서 · 급여명세서 pages
have no account-token API yet; when they get one it should take the same
`staffMemberId` and the same "is this my membership" check.

It also contains failure: one 신고 정보 row that cannot be decrypted, or a missing
key, used to fail the whole 내 정보 screen. Now it fails only that page.

Editing is below (189 주소 · 191 이메일 · 192 비밀번호 · 193 동의). 이름 · 성별 · 외국인 여부 are never editable in the staff app, and 생년월일 can be changed only by an 관리자 correction (WHALEERP-602) — 성별 · 외국인 여부
are not on the account and not in this response (they live on `contract_parties`) — and 휴대전화번호 is
read-only in 1차 (2026-10-19).
`GET /auth/account/me` stays the light status check the app makes on every open.

# Editing

All writes are `@UserTypes('account')`, take no account id, take the account row
lock (`SELECT … FOR UPDATE`) for the write — the password and e-mail routes verify
outside it and re-check under it — answer 401 for a withdrawn account and 204 on
success. The screen refetches `GET /me/profile`
after each one.

| 호출 | 내용 |
|---|---|
| `PUT /me/profile/address` | `{ zipCode, address, addressDetail? }` — 189[^my-address-service] |
| `POST /me/profile/password-change` | `{ currentPassword, newPassword }` — 192[^my-password-service] |
| `POST /me/profile/email-change-pins` | `{ newEmail, currentPassword }` — 191, 지금 비밀번호가 맞으면 새 이메일로 핀[^my-email-change-service] |
| `POST /me/profile/email-change` | `{ pin }` — 191, 맞으면 이메일을 바꿈 |
| `POST /me/location-consent` · `/pause` · `/resume` · `/withdraw` | 위치정보 동의 · 잠시 멈춤 · 다시 켜기 · 철회. 동의는 본문에 화면이 보여 준 약관 버전 `{ termsVersion }`(필수, 보인 약관이 없었으면 null)을 싣고, 시행 중인 버전과 다르면 409 — 시트를 연 사이 약관이 바뀌어도 보인 고지와 남는 버전이 어긋나지 않게(WHALEERP-628). 빼면 400[^my-consent-service] |
| `POST /me/terms-agreement` | 약관 동의(ACC-23, WHALEERP-774) — 약관 동의를 받기 전에 가입한 직원(`accounts.terms_agreed_at` 이 빔 → 내 정보 `needsTermsAgreement: true`)이 홈 팝업에서 한다. 본문 `{ termsServiceVersion, privacyVersion, marketingVersion, marketingAgreed? }` — 동의 시트가 보인 약관 버전 셋(필수, 비지 않은 64자 이하 — `marketingVersion` 만 보인 마케팅 약관이 없었으면 null, 선택 약관이라 시행 중인 것이 없을 수 있다)과 마케팅 정보 수신(빼면 동의 안 함). 요청 자체가 필수 둘에 동의하는 것이다. 계정 행을 잠그고 이미 동의했으면 409 `code: TERMS_ALREADY_AGREED`(앱은 팝업을 내린다 — 버전 비교보다 먼저라 응답을 잃고 다시 보낸 사이 약관이 바뀌어도 이것이다), 시행 중인 버전(`currentStaffTerms`, `staff-terms.ts` — 공개 약관 API 처럼 플랫폼 공통코드 `TERMS_TYPE` 에서 쓰는 유형만)과 다르면 409 `code: TERMS_CHANGED` 「그사이 약관이 바뀌었습니다 …」, 시행 중인 필수 약관이 없으면 500. 맞으면 `account_terms_agreement_logs` 세 줄(시행 중인 마케팅 약관이 없으면 두 줄, `channel: FIRST_LOGIN`, 접속 IP)과 `terms_agreed_at` 을 같은 시각으로 남기고 204. **다시 동의(WHALEERP-818)**: 동의한 적이 있는 계정은 같은 경로 · 같은 본문으로 다시 동의할 약관(`outdatedStaffTerms`, 내 정보 `reagreementTermsTypeCodes` 와 같은 계산)만 `channel: REAGREEMENT` · 접속 IP 로 남긴다 — 마케팅은 고른 대로(동의 안 함도 한 줄), 필수 약관이 들어 있으면 `terms_agreed_at` 도 옮긴다. 다시 동의할 것이 없으면 409 `TERMS_ALREADY_AGREED`, 보인 버전 셋(다시 동의할 약관이 아닌 것도 포함)이 시행 중인 것과 다르면 409 `TERMS_CHANGED`. 본문의 선택 칸 `reagreementTermsTypeCodes`(팝업이 보인 약관 유형)가 오면 저장하는 순간의 다시 동의할 약관과 같아야 하고, 다르면 409 `TERMS_CHANGED` 다 — 앱이 내 정보와 약관을 따로 받는 사이 다른 약관이 시행돼도 보지 않은 약관에 이력이 남지 않는다. 빼면 견주지 않는다(옛 앱). 「마지막 이력」은 id 순이다 — 앱 줄은 앱 서버 시계, 간주 동의 줄은 DB `now()`(트랜잭션 시작)라 동의 일시로 가르면 겹친 순간 순서가 뒤집힌다. 재동의를 켠 버전은 전환 배치가 버전만 켜고 이력을 남기지 않아 여기에 걸리고, 재동의가 아닌 버전은 배치의 간주 동의(「약관변경」 한 줄)로 걸리지 않는다. 전환 배치와 약관 유형 잠금을 나누지 않는다 — 간주 동의 문장과 겹친 드문 경우 그 직원은 새 버전을 한 번 더 묻게 될 뿐이다[^my-consent-service] |
| `POST /me/hq-sharing-consent` · `/withdraw` | 본사 제공 동의(다시 동의) · 철회. 동의는 본문에 화면이 보여 준 문구 버전 `{ consentVersion }`(필수, null 아님 — 문구는 앱에 묶여 늘 있다)을 싣고, 지금 버전과 다르면 「이미 동의함」보다 먼저 409 「사업자 제공 동의 내용이 바뀌었습니다. 화면을 새로 고쳐 …」 — 앱 문구가 번들이라 새로 고쳐야 새 문구가 보인다(ATT-30 v252). 빼면 400[^my-consent-controller] |

**The address lives on the account, so "every 소속" is free.** `accounts`
holds 우편번호 · 도로명 주소 · 상세 주소 and staff records have no address of
their own, so one write shows on every 소속. 「이미 체결된 근로계약서에는 반영하지
않음」 holds because a contract keeps its own copy in `contract_parties`
(`zip_code` · `address` · `address_detail`) — nothing writes that copy yet; the
signing flow that fills it must copy the account's address at that moment and
never read it live. A save writes one `account_change_histories` row (`ADDRESS`,
`SELF`, before and after as `(우편번호) 주소 상세`); saving the same value writes
nothing. The PUT replaces all three columns, so leaving 상세 주소 out (or empty)
stores null. 우편번호 must be 5 digits; the road address is whatever the app's 주소
검색 (카카오 우편번호, ME-2) returned — the api does not check it against anything.

**The password change reuses the reset's rules and its write.** The current
password is checked first, then `validateNewPassword` (the same function as signup
and reset), then the hash is made outside the lock. Under the lock the stored
hash is compared with the one just verified — if a reset finished in between, the
verified password is no longer current and the answer is 400. The write is
`applyNewPassword` with channel `SELF` and `keepSessionId`: open reset PINs and
links and open 이메일 변경 PINs are closed, **every other device is signed out, this one stays**
(2026-10-20 노영주). A wrong current password does **not** count toward the
login lock — only a request limit (10 per 10 minutes per account,
`signedInUserTracker`) slows guessing with a stolen token (2026-10-20 노영주).
400 bodies carry the reason as `message`. `passwordChangedAt` in `GET
/me/profile` is the last `PASSWORD` history row (any channel), or `createdAt`
when there is none; the app decides what "오래" means for the 194 suggestion.

**The e-mail changes only after the current password and a PIN sent to the new
address are both right.** After the DTO's format checks (e-mail format, a
sendable address, `currentPassword` present — those 400s come first and reveal
nothing about accounts) and the service's own 503 (no `MAIL_*`) and 401
(withdrawn account), it checks `currentPassword` (WHALEERP-607, 운영 정책 ACC-13): a wrong one is 400 「지금 비밀번호가 맞지 않습니다.」, the same
`message` as the password change, nothing is stored or sent, and — as there — it
does **not** count toward the login lock; the route's 10-per-10-minutes limit is
what slows guessing. That limit is counted per route, so a stolen token gets 10
guesses here **and** 10 on `password-change` — 20 per 10 minutes per account
(per instance; the 1-minute and daily PIN caps come after the password and do not
slow guessing). Sharing one bucket between the two routes would halve it; not
done. The password is checked before the same-address and in-use checks, so without
it a token cannot learn whether an address is taken (409) or current (400). Under
the issuing lock the stored hash is compared with the one just verified, so a
reset or password change that finished in between makes it 400 too. Only the PIN
request asks for it; `email-change` stays `{ pin }`, since a PIN exists only for a
request whose password was right — and `applyNewPassword` closes open 이메일 변경
PINs, so a password change or reset after the PIN was sent ends it too. The DTO
rejects an address mail cannot be sent to (400 「메일을 보낼 수
없는 형식의 이메일입니다.」 — `@IsEmail` accepts a quoted local part such as
`"a"@example.com`, which `MailService` refuses, so it used to pass, lose its PIN and
end in 500; brackets and backslashes `@IsEmail` already rejects. The DTO now checks
the same rule as `MailService` through `IsSendableEmail`, which looks at the length
before the regex — `@Matches` would run the regex on the whole string even after
`@MaxLength` failed, and a 100 000-character input stalled the event loop for about
1.8 s; api #87 review). After the password, the service rejects the current
address (400) and one another account uses (409 이미 쓰고 있는 이메일입니다), then
stores a hashed 15-minute PIN with the
new address in `email_change_pins` ([Team 3 physical schema](/domain/team3-physical-schema.md))
and mails it through `EMAIL_CHANGE_PIN`, the PIN masked in `mail_send_logs`.[^email-change-pin-sender]
The send happens **after** the issuing transaction commits, in the reset link's
order: awaiting SMTP inside it would outlast Prisma's 5-second transaction limit
on a slow mail server — the mail goes out, the PIN rolls back, and the person
holds a PIN that does not exist (api review, 2026-10-20). If the send fails the new
PIN is deleted either way, so the person can ask again at once instead of waiting
out the 1-minute interval. An SMTP-stage failure (`isMailTransportError`) is 503
「지금은 인증 메일을 보낼 수 없습니다…」; a failure before sending (the
`EMAIL_CHANGE_PIN` template switched off, a missing title, a DB error) is 500
「메일 설정 문제로 인증 메일을 보내지 못했습니다. 관리자에게 문의해 주세요.」, since
asking again will not fix it. The log line names the account and, for the second
kind, only the error's name and Prisma code — never the SMTP text, which can carry
the address; `MailService` logs the masked cause. Without `MAIL_*` every PIN request
is 503 before anything is stored, and in production the service logs an `error`
at boot. Only after a successful send are earlier
open PINs closed (those issued before this one), whatever address they went to;
if that close fails the answer is still 204, since confirmation only looks at the
newest open PIN. `email-change` then checks the latest open PIN the way the reset does
(scrypt outside the lock, re-read under it, wrong tries counted even when
refused, five close it) and, if right, sets `accounts.email`, closes **every** open
e-mail change PIN of the account (not only this one — if the post-send close had
failed, a PIN sent to another address would otherwise change the e-mail a second
time) and writes `EMAIL` / `SELF` with both addresses. The same transaction closes every
open password-reset PIN and 관리자 reset link of the account — they went to the old
address, and leaving them would let whoever holds that mailbox set a new
password. Unlike the reset this route is behind
the person's own token, so nothing is hidden: duplicates are 409, the interval
and daily cap are 429, and a wrong or expired PIN is **400**, not 401 — a 401
would read as "signed out" to the app. An address taken between PIN and change is
409 (checked under the lock, and the unique index catches a race). Sessions are
not ended; the next login uses the new address, refresh reads the e-mail from the
row, and an access token's `email` claim can lag by up to its 15 minutes. Both
routes have a 10-per-10-minutes limit per account.[^my-profile-controller] Until the change, the old
address logs in (195).

**Re-authentication is the current password, asked on the PIN request.** Until
2026-10-21 the routes needed only the account token: someone holding a stolen
token — or a script on the same origin, such as the 카카오 우편번호 script on 내 정보
(staff PR #11 review) — could send the PIN to their own address, move the login
there, then reset the password through the new mailbox. 노영주 had left that gap on
2026-10-20 and closed it on 2026-10-21 by requiring `currentPassword` on
`email-change-pins`. Since `email-change` does not look at the password, a PIN
issued without one before the deploy would still work for its 15 minutes, so
`20261021110054_team3_close_unverified_email_change_pins` sets `used_at` on every
open PIN issued before it runs (rows stay, since the 1-minute and daily caps count
them).[^close-unverified-email-change-pins] It belongs after the new api is up — applied
first it does no harm, but the old api can still issue tokenless PINs until it
stops. The other candidate, mailing the old address that the login
e-mail changed, is not built. The duplicate check still lets a signed-in person
who knows their password learn whether an address is registered, up to the
route's 10 per 10 minutes — accepted, since rejecting duplicates is the
requirement.

**Consent writes are state transitions, and a mismatch is 409.** 위치정보:
동의 creates a row (only when none is unwithdrawn — the partial unique index
allows one; five parallel 동의 give one 204 and four 409, proven in e2e), with the
version of the `LOCATION` 약관 in force today (same pick as the public 약관 API,
`currentLocationTermsVersion` in `location-terms.ts`). When the unwithdrawn row is
for an older version, 동의 is accepted again (ATT-23 — a new version is agreed at
the next 출퇴근 등록): the old row is closed with `withdrawn_at` and a new row is
created at the same instant, carrying over `paused_at`, so each version keeps its
own evidence (2026-10-22, 효준). Agreeing to the version already held is 409. 동의 carries `{ termsVersion }` (required, null when the sheet showed
none), the version the screen showed in its sheet; if it differs from the one in force, 동의 is 409
「그사이 위치정보 약관이 바뀌었습니다 …」 and nothing is written (WHALEERP-628 — a sheet
left open across a 약관 change, e.g. a deploy or the KST midnight a new version takes
effect, would otherwise record a version the person never saw). The check runs in
the lock, after the 500 for no 약관 in force and before the already-agreed 409.
The field is required — omitting it is 400, so an app
loaded before #45 (an open tab or PWA) cannot turn a consent taken with the old
wording into the new version; `null` means the sheet showed no 약관 and is 409 when
one is in force.
Every 동의 · 철회 · 잠시 멈춤 · 다시 켜기 writes one `location_consent_histories` row
(`AGREE` · `WITHDRAW` · `PAUSE` · `RESUME`, same transaction and instant; a version
change writes 철회 on the old row and 동의 on the new one) — 운영 정책 ATT-26,
2026-10-23 재영. These four actions are not `location_access_logs` actions, which stay
수집 · 이용 · 제공. Migration `20261027145728_team3_location_consent_histories` backfills
동의 · 잠시 멈춤 · 철회 rows for existing consents from their stored times.
잠시 멈춤 needs an unpaused row, 다시 켜기 a paused one and clears `paused_at`
without a new agreement (ATT-26), 철회 any unwithdrawn row. If no `LOCATION` 약관
is active and in force (an operator switched or deleted them all), 동의 is 500
「지금은 위치정보 동의를 받을 수 없습니다. 관리자에게 문의해 주세요.」 with an `error`
log naming the account. 본사 제공: 동의
sets the four account columns with `HQ_SHARING_CONSENT_VERSION` (`v1.0`, an api
constant in `src/admin-scope/hq-sharing.ts` — the wording is in the app, and both change together, 2026-10-20
노영주), overwriting an earlier withdrawal (A안) or a consent to a version no longer
accepted; 철회 sets only the flag and
`hq_sharing_withdrawn_at`, keeping version and 동의 시각 as the CHECKs require.
The api does not check that the person has a 가맹 소속; the screen shows the row
only then. 409 (already consented to an accepted version) carries no code — the
app refetches.

# Memberships are the 재직 직원 rule, not every record

`memberships` lists the account's staff records that match `ACTIVE_STAFF`
(`src/todos/todo-rules.ts`) — a 체결 완료 contract, 가입 완료, not retired.[^active-staff]
TO-DO uses the same constant; payroll has no module yet but its policy (PAY-16 ·
CTR-29) is the same rule and should use it too, so the app never shows a 소속 that
the other screens ignore. If `ACTIVE_STAFF` changes, this page changes with it.
Consequences:

- a record with only a 임시저장 contract is not a 소속 (2026-10-19 decision);
- 퇴직 예정 is a 소속, with `retiredDate` set;
- retired records and records not yet joined are absent.

Ordered by 입사일 (missing last) then `staffMemberId`.

Each item also carries **`taxProfileSubmitted`** (2026-11-27, WHALEERP-775) — whether that 소속 has a
신고 정보, the same answer as the tax-profile route's `taxProfile !== null` (false once the retention
period has passed, same `retiredBefore` cut). The list reads only the row's key, never the ciphertext,
so it decrypts nothing; the 직원 앱 uses it to decide the 신고 정보 입력 prompt without opening each
소속's tax profile.

**`includeRetired=true` adds the retired ones** (2026-10-28, WHALEERP-603 follow-up — the
app's 근무지 list shows past 근무지 too). Only the `employmentStatus` part of `ACTIVE_STAFF`
is relaxed (`EMPLOYED` or `RETIRED`); a 체결 완료 contract and 가입 완료 are still required, so a
retired record with only a 임시저장 contract stays out. The current ones keep the order above
and come first; the retired ones follow, latest `retiredDate` first (ties keep the read order).
The response shape is unchanged — a `retiredDate` before today (KST) means 퇴직, today or later
means 퇴직 예정 (RETIRED is set by the midnight batch the day after the date, and the
`staff_members_retired_date_required` CHECK guarantees the date). Records of a deleted store (`stores.is_deleted`) are left out — a store can only be deleted with no contract in progress, so only retired ones could match. The grouping follows
`employmentStatus`, so on a day the batch is late a record past its `retiredDate` can still sit in
the current group while the app reads the date as 퇴직. `false` or absent is exactly
the old list — attendance, home and the 근무지 selector keep calling it that way; anything but
`true` · `false` is 400. The tax-profile route opens retired records too (read-only, below). An account with none — 연결
보류, or everything retired — gets `{ items: [], total: 0 }`. Deleted stores are
not filtered, and need not be: a store can be deleted only while 미운영 and with no
contract in progress, so no 소속 of this rule can point at one.

**The tax-profile route uses the `includeRetired` rule as its ownership check.** It looks up
`{ staffMemberId, accountId, joinStatus, contracts }` (`ANY_EMPLOYMENT_STAFF` — `ACTIVE_STAFF`
without `employmentStatus`), so someone else's id, and also one of your own draft-only or
not-yet-joined records, is 404 — even when that record has a 신고 정보 row. Every one of those 404s
(including an id that does not exist or is out of range) has the same body, so the response cannot
tell whether someone else's record exists.

**Retired records are read-only** (WHALEERP-765, 2026-11-24 — 명세 S-YWYTJY · RET-01 · S-DOVWAR: a
퇴직한 근무지's 근로계약서 · 급여명세서 · 신고 정보 stay viewable for 3 years, and the 급여 계좌 differs per
근무지, so the 직원 needs to see which one that store paid into). The read returns the same masked
values plus `editable: false`; `editable` is `employedOn` from `contract-status.ts` — the same test as
the contract signing's 409 `STAFF_RETIRED` — so a record whose `retiredDate` has passed counts as
retired even before the midnight batch sets `RETIRED`. That matches the app's `retiredDate < today`
grouping. The write (below) refuses both a change and a first save with 409 `STAFF_RETIRED`.
Retention: from the day after `retiredDate` + 3 years (same `retiredBefore` cut as the purge
batches, KST) the read does not decrypt the row and returns `taxProfile: null`, even before
`tax-profile-purge` (05:10) deletes it — so a late or failed batch does not show expired values
(PR #313). The response then also says `expired: true` — the same `retiredBefore` test, whether the row
is still there or the purge already deleted it — so the app can tell "never submitted" (`taxProfile: null`,
`expired: false`) from "deleted after retention" and stop calling the latter 「입력한 신고 정보가 없습니다」
(WHALEERP-772; the app shows 「신고 정보 보관 기간이 지났습니다」 — B안, 2026-11-24 재영. Because `expired` is decided by the
retirement date alone, it is also true for a record that never submitted one, which is why the copy says "not kept" rather than "deleted"). The save response is always `expired: false` (only an editable record gets there). From 05:00 that day the contract purge removes the signed contracts, so the record leaves
`ANY_EMPLOYMENT_STAFF` and the read becomes 404 (the card leaves the list too). A record of a **deleted store** is 404 here too (read and save look the store up — no Prisma relation — and refuse `isDeleted`, same as
the list — 2026-11-24 재영 결정).

`store` is read with a second query: `staff_members.store_id` points at 1팀's
`stores`, but 3팀's Prisma models hold it as a plain `Int` with no relation, so
`select: { store: … }` is a validation error at runtime that a mocked unit test
does not see. The e2e caught it.

# 본사 제공 동의 is the account's

`hqSharingConsent` (ATT-30) comes from `accounts` — one value per person, applied
to every 가맹 소속 ([Team 3 physical schema](/domain/team3-physical-schema.md),
api #78). The old four columns on `staff_members` were dropped by 민식
(`20261020140331_team3_drop_staff_member_hq_sharing`); nothing here ever read them. The
field is always present; the app shows it only when a membership's
`store.storeTypeCode` is `FRANCHISE`. Ending a 가맹 relationship does not end the
account's consent (ATT-30 v149), so whatever later writes this consent must not
end it per store record. That record just stops using it: 본사 역할 sees a closed
가맹 store's staff as not consented (ATT-30 v227, 2026-10-28 재영 — 폐점 and BP 회원
탈퇴 included, no withdrawal is written; [Staff members](/api/staff-members.md)).

**Wording versions** (ATT-30, 2026-10-15 재영 · WHALEERP-137): `HQ_SHARING_VALID_VERSIONS`
in `src/admin-scope/hq-sharing.ts` lists the versions still accepted. A wording-only
fix keeps the old version in the list; widening the items or purposes leaves only
the new one. A consent to a version not in the list counts as **not consented**
everywhere the masking reads it (`hqSharingConsentedOf` · `HQ_SHARING_CONSENTED`), and
`hqSharingConsent.needsReconsent` is true — the app asks again on entry and posts
`POST /me/hq-sharing-consent`, which then overwrites it with `HQ_SHARING_CONSENT_VERSION`.
`isConsented` stays the stored flag, like the location consent's `state` beside its
`needsReconsent`; 미동의 · 철회 are never `needsReconsent` (they are asked anyway).
`needsReconsent` does not look at memberships — like the consent row, the app asks
only when a membership's store is `FRANCHISE`, and shows the row as needing consent
again rather than 동의 while it is true.

Bumping the version: change `HQ_SHARING_CONSENT_VERSION` (and the app's wording)
and `HQ_SHARING_VALID_VERSIONS` in the same PR — the list starts with the current
version, so it cannot be left out — and say in the PR body whether the new wording
only rewords (add the old version after it) or widens the items or purposes (leave
the current one alone — every earlier consent is masked until given again). Ship a
widening only after the 직원 앱 reads `needsReconsent`; an app that reads only
`isConsented` would show 동의 while 본사 sees the person masked. Specs and e2e take the
version and the masking shape from these constants, so bumping changes no test.

**The app sends the version it showed** (ATT-30 v252, 2026-10-29 재영) — `consentVersion` here and
`hqSharingConsentVersion` at signup · 근무지 더하기 · 소속 추가 수락 ([Staff signup](/api/staff-signup.md)). A
tab or PWA left open across a bump otherwise records the new version for the old wording. Here a mismatch is
409 (`code: HQ_SHARING_TERMS_CHANGED`, checked before the account lock — a constant compare) and nothing is written; at signup and the two accepts it is not an error (본사 제공 동의 is optional, v253):
the account is linked, the consent is not written, and the response says `hqSharingConsentRecorded: false`.
Before a bump ships, the 직원 앱 must already send these fields. An app that sends none gets 400 here (내 정보
동의 only — joining is not blocked); at signup and the accepts a missing version is treated like a mismatch
(`hqSharingConsentRecorded: false`), so deploying the api before the app never blocks a signup or accept.

# 위치정보 동의 state is derived

`locationConsent.state` is the API-only enum `LocationConsentState` — 미동의 · 동의 ·
일시 중지 · 철회 — registered in `src/enums/api-enums.ts`, so the app gets the
labels from `GET /enums` and no migration is involved.[^location-consent-state]

The row that decides is the one not withdrawn — the partial unique index
`location_consents_account_id_key WHERE withdrawn_at IS NULL` allows at most one
per account. Only when every row is withdrawn does the latest (by `agreedAt`, then
id) decide, giving `WITHDRAWN`. No row is `NOT_AGREED`; `withdrawnAt` wins over
`pausedAt` (ATT-23 · ATT-26). A row paused and later withdrawn still holds its
`paused_at`, so the response sends `pausedAt` only when the state is `PAUSED` —
otherwise an app drawing a badge from `pausedAt` would show 일시 중지 to someone
who withdrew.

`needsReconsent` is true when the state is 동의 or 일시 중지 and `consentVersion`
differs from the `LOCATION` 약관 in force today (ATT-23); the app shows the 동의
sheet again before the next 출퇴근 등록. With no 약관 in force it stays false —
there is no version to agree to.

# Personal data is sealed per row

`staff_tax_profiles.rrn_encrypted` and `payroll_account_number_encrypted` are
bytea, and until this change nothing in the repository wrote them or said how.
The format was proposed here on 2026-10-19 and **decided by 노영주 on 2026-10-20**:[^personal-data-cipher]

- **AES-256-GCM**, stored as `version(1) | IV(12) | auth tag(16) | ciphertext`.
  The version byte names the storage format and is 1 today. It does not identify a
  key — if the key ever rotates, how to tell old values from new is decided then,
  with a new version.
- **AAD is `staff_tax_profiles.<column>:<staffMemberId>`**, built by
  `staffTaxProfileAad`. A ciphertext copied into another row, or into the other
  column, does not decrypt — it throws instead of showing someone else's
  주민등록번호 as yours. Whatever writes these columns (the 신고 정보 API) must
  build the AAD with that same function.
- **Key: `PERSONAL_DATA_ENCRYPTION_KEY`**, base64 of 32 bytes.[^personal-data-key]
  Empty means the api still boots and only reading an existing 신고 정보 is 503
  (a 소속 with none is still 200). An empty key logs at boot — `error` in
  production, `warn` elsewhere — and again at each such request, so a forgotten
  setting shows in the logs rather than only as a 503 on one page. The 503 body
  says only "지금 볼 수 없습니다"; the missing setting is in the log, not the
  response. A value of the
  wrong length refuses to boot, and the encrypt/decrypt functions check the length
  again for callers that bypass the reader. Changing the key makes every stored
  value unreadable — it is set once per environment and kept.

**Why two-way and not a salted hash.** A hash (with or without salt) cannot be
reversed, so the screen could not show even a masked 주민등록번호 from it. The
salt's job — the same value never producing the same stored bytes — is done here
by the per-value random IV. The decision also settled what is *not* built yet:

- **The key stays an environment variable.** Moving it to a key management
  service (AWS KMS or similar) for production is a later decision; it would come
  with a new version byte.
- **Only masked values leave the api today.** If 관리자 웹 신고 정보 조회 or an
  Excel export needs the full number, that feature alone gets a decrypt-and-return
  path, with its own permission check.
- **No search by 주민등록번호.** Ciphertext with a random IV cannot be compared, so
  a search or duplicate check would need an extra column holding a keyed hash
  (HMAC) of the value. Nothing asks for it yet, so it is not there.

The response carries masked values only — `980304-1******` and `********6789` —
plus 은행 코드, 수집 목적 and 수집 일시 (TAX-8).[^personal-data-mask] A decrypted
value that is not 13 digits (or not a plausible account number) throws rather
than being masked into something that looks right.

**A value that cannot be opened is a 500, and the log says which.** A different
key, a ciphertext moved from another row, a damaged value or a broken format all
end in `500 신고 정보를 읽을 수 없습니다.`, with an `error` log naming
`staffMemberId` and the column — enough to tell a key accident (every row fails)
from one damaged row. Neither the log nor the mask errors carry the plaintext.

A 소속 with no 신고 정보 yet is
200 with `taxProfile: null`, not 404 — "not submitted" is a normal state of the
page.

# Writing 신고 정보 (WHALEERP-334)

`PUT /me/memberships/:staffMemberId/tax-profile` with `{ rrn?, bankCode?, payrollAccountNumber?, currentPassword? }`
(hyphens and spaces are dropped; a field is skipped only when absent — `null` is 400, it used to reach
the cipher and 500, api #86 review). The same "is this my membership" check as the read — anything else
is 404, a retired one of yours is 409 `{ code: 'STAFF_RETIRED', message: '퇴직한 근무지의 신고 정보는 조회만 할 수 있습니다.' }`
(change and first save alike, WHALEERP-765) — and the account token only: an admin token is 403 at the guard.
The answer carries `editable: true`. The answer is the read's shape,
masked values only.

- **Changing an existing profile needs the current password** (`currentPassword`, string, 1–128 —
  the same shape as the e-mail change PIN request, WHALEERP-607; WHALEERP-333 · 334 follow-up, 2026-10-23
  노영주). A stolen token alone must not be able to point the 급여 계좌 at another account. Missing or
  wrong is the same 400 `{ code: 'CURRENT_PASSWORD_MISMATCH', message: '지금 비밀번호가 맞지 않습니다.' }`
  (607's message) — 607 tells them apart only because there the field is always required and the DTO
  rejects it; here it is optional, so the service answers both. The **first save does not take it** (the
  post-signing flow, 150) — sent anyway, the service does not compare it, but the DTO still checks its
  shape (string, non-empty, ≤ 128), so an empty or too-long value is 400 even on a first save. **Order**:
  my-membership 404 → retired 409 → password → everything else, with these exceptions in front: DTO validation, the
  request-shape 400s (empty body · one-sided account), and 503 when the server has no encryption key
  (`requireKey`, checked before the 404 and the password). Before the password nothing about the stored values is answered — otherwise the
  birth-date check, the bank check or "same value, nothing written" would let a token holder guess the
  주민등록번호 or account number. A wrong password does not count toward the login lock; the route is
  rate-limited instead — **10 per 10 minutes per signed-in account** (`signedInUserTracker`, plus the
  module's IP axis), the same as the e-mail change, counting first saves too; over it is 429. scrypt runs
  outside the transaction; under the staff-row lock the account row is taken `FOR SHARE` (staff row →
  account row, the same order signup linking uses) and the hash is compared with the one verified, so a
  password reset or change committed in between makes it 400 and nothing is written.
- **First time** needs all three — 400 `TAX_PROFILE_INCOMPLETE` otherwise. **After that** send the
  주민등록번호 alone, or the 급여 계좌 (bank and number together — one alone is 400
  `TAX_PROFILE_ACCOUNT_INCOMPLETE`); what is not sent stays. Nothing at all is 400 `TAX_PROFILE_EMPTY`.
- **주민등록번호**: 13 digits (외국인등록번호 included). The first seven digits must give the account's
  birth date — the 7th digit sets the century (1·2·5·6 → 1900s, 3·4·7·8 → 2000s, 9·0 → 1800s) —
  otherwise 400 `RRN_BIRTH_MISMATCH` telling the 직원 to ask the 관리자 for a correction (진입 · 가입 화면
  가이드). The check digit is not checked: numbers issued since 2020 and 외국인등록번호 do not follow it
  (2026-10-20 김민식). A new 주민등록번호 sets `collected_at` to now and **overwrites** the old one —
  nothing of the previous value is kept (until the 법무 검토 TAX-7 says otherwise).
- **급여 계좌**: `bankCode` must be an active `BANK` 공통코드 item (400 `BANK_CODE_UNKNOWN`), the number
  10–16 digits. A change applies **from the next pay**; payslips keep no account today, so saving is all
  there is to do. `collected_at` does not move.
- `purpose` is fixed (`취득 신고 · 원천징수 · 급여 이체`) and set on creation.
- Values are sealed with the same key and AAD as above, so the read opens them; no key is 503 before
  anything is read or written.
- **Only what actually changed is written** (2026-10-21 김민식, api #86 review): the stored values are
  opened and compared, since the ciphertext differs on every seal (random IV). The same 주민등록번호 again
  leaves it and `collected_at` alone; the same bank and number leave the 급여 계좌 alone (a new bank with
  the same number is a change). If nothing changed nothing is written and the current values come back.
  A stored value that cannot be opened (damaged, key changed) is 500 and **nothing is written — not even
  for a field being sent**: overwriting it would let a wrongly deployed key re-seal every re-entered value,
  which the right key could then no longer open (2026-10-21 김민식, api #95 code-review). The masked answer
  is built inside the same transaction, so a value that cannot be shown rolls the write back too.
- **Change history**: one `staff_tax_profile_histories` row per item that actually changed
  (`RRN` / `PAYROLL_ACCOUNT`) with the staff record, the account that saved and the time — never the
  values. The first save writes both; re-sending what is already there writes none, so the app may send
  the whole form. Same transaction as the write (logical ERD front #69, 2026-10-20 재영).
- **Two first saves at once**: the staff row is taken `FOR UPDATE` before the profile is read, so the
  second one sees the first one's profile instead of failing on the primary key (500 before, api #86
  review). Since 2026-10-23 that second one is an update whose password was never checked, so it is 400
  `CURRENT_PASSWORD_MISMATCH` and writes nothing — the app should treat it as "already saved" and reload. The membership check runs again under that lock — a 퇴직 확정
  committed in between makes it 409 `STAFF_RETIRED` (404 before WHALEERP-765) and nothing is written (api #86 re-review). The birth date for the
  RRN check is read in that same post-lock read. Checking existence first keeps the save from locking
  someone else's row.

# 회원 탈퇴 (WHALEERP-770)

`GET /me/profile/withdrawal-eligibility` · `POST /me/profile/withdrawal` — 직원 앱 계정 토큰만(관리자 토큰 403, 토큰 없음 · 접속 종료 ·
탈퇴 계정 401). 정책은 2026-11-24 노영주 확정 — 유예기간 없이 즉시, 재가입은 새 계정(해시 보관 없음). `MyWithdrawalController` ·
`MyWithdrawalService`.[^my-withdrawal-service]

| 호출 | 응답 |
|---|---|
| `GET /me/profile/withdrawal-eligibility` | `{ canWithdraw: boolean, employedStores: { storeName: string, retiredDate: string \| null }[], pendingContractCount: number }` — 아무것도 쓰지 않는다 |
| `POST /me/profile/withdrawal` `{ currentPassword }` | 204 · 400 비밀번호 틀림 · 409 재직 중 · 401 · 429 |

- **막는 것은 하나** — 이 계정에 이어진(`account_id`) 직원 레코드 가운데 가입 완료(`JOINED`) · 재직(`EMPLOYED`)이 하나라도 있으면 막는다.
  **퇴직 예정**(퇴직일이 있어도 재직)도 막고 `retiredDate` 에 그 날짜를 싣는다. `ACTIVE_STAFF`(체결 계약이 있는 재직)는 쓰지 않는다 —
  계약 없이 재직인 레코드도 막는다. 대기 계약 · 안 본 급여명세서는 막지 않는다.
- **409 본문** — 다른 409 와 같은 모양에 막는 근무지를 더한다: `{ statusCode: 409, error: 'Conflict', code: 'EMPLOYED_AFFILIATION',
  message: '근무지 관리자에게 퇴직 처리를 요청해 주세요.', employedStores: [{ storeName, retiredDate }] }`. 다른 처리와 교착이 두 번 겹쳤을
  때의 409(문구만 있고 `code` 없음 — 「다른 처리와 겹쳐 탈퇴하지 못했습니다. 바뀐 것은 없으니 …」)와 앱이 `code` 로 가른다.
- **재확인** — 지금 비밀번호가 틀리면 400 `지금 비밀번호가 맞지 않습니다.`(`CURRENT_PASSWORD_MISMATCH_MESSAGE`, 비밀번호 변경과 같은 문구).
  틀려도 로그인 실패 횟수는 세지 않고, 계정마다 10분에 10번 요청 한도(429)만 건다. 확인한 사이 비밀번호가 바뀌었으면 400.
- **한 트랜잭션** (재직이 아닐 때): ① 잠금 — 이 계정의 직원 레코드(`account_id` 또는 `candidate_account_id`) id 순 `FOR NO KEY UPDATE`
  → 계정 행 `FOR UPDATE` → 재직 다시 판정. 점포 → 직원 → 계정인 퇴직 · 폐점의 순서와 같아 관리자 퇴직 처리 · 점포 폐점과 교착하지
  않는다. 계정부터 잡는 직원 앱 경로(소속 추가 수락)와 같은 계정이 동시에 부딪쳐 교착하면 처음부터 한 번 다시 하고, 또 교착이면 409 로
  「바뀐 것 없음」을 알린다(`store-closings` 의 `retryOnDeadlock` 은 폐점 문구라 쓰지 않았다). ② 대기 계약 4종을 종료로 닫고 상태 이력
  actor `STAFF`(`endPendingContracts` — 퇴직 · 폐점과 같은 함수, 대상은 `account_id` 또는 `candidate_account_id` 가 이 계정인 레코드).
  ③ 발송(`SENT`) 초대 만료, `candidate_account_id` 비움, 열린 연결 보류(`link_holds`, 처리 결과 없음) 삭제(처리 결과가 승인 · 재초대
  둘뿐이라 「닫음」 값이 없다). ④ 위치정보 파기(위치정보법 제24조 제4항) — `location_access_logs`, 동의 이력, 동의. ⑤ 계정에 달린
  개인정보 — `login_histories`(계정, 또는 계정 없이 남은 이 이메일), `account_change_histories`, `identity_verifications`(이 계정에 귀속된 것만 — 계정 없이 남은 기록은 같은 번호로 가입하려는 다른 사람의 것일 수 있어 지우지 않는다),
  `notification_preferences`, `email_change_pins`, `password_reset_pins` · `password_reset_links`, 약관 동의 이력(`account_terms_agreement_logs` — 접속 IP 가 있다, WHALEERP-774). ⑥ 접속 전부 종료(`revokeAll`)하고
  `device_identifier` 를 비운다. ⑦ `accounts` 행은 지우지 않고 `status = WITHDRAWN`, 이메일 · 비밀번호 해시 · 실명 · 생년월일 · 휴대전화 ·
  성별 · 동일인 식별값 · 주소 세 칸을 NULL, 외국인 여부 false, 본사 제공 동의는 「동의한 적 없음」(false + 버전 · 일시 NULL)으로, 약관 동의 일시(`terms_agreed_at`)도 NULL.
- **남기는 것** — 직원 레코드 · 근로계약 · 급여명세서 · 출퇴근 · 근무스케줄 · 신고 정보(근무지 데이터, 보존 기간 배치가 지운다),
  `staff_tax_profile_histories`(값 없음), 알림함(`notification_recipients` · `notification_deliveries`), 메일 · 알림톡 발송 이력
  (`mail_send_logs` · `alimtalk_send_logs` 에 수신 주소 · 본문이 남는다 — 1년 보존, 별도 정리 일감 필요), `invitation_code_attempts` ·
  `email_find_attempts`(번호 HMAC 키뿐).
- **커밋 뒤** — 근무지 관리자 운영 알림 `NTF_STAFF_WITHDRAWN`(이 계정에 이어진(`account_id`) **모든** 직원 레코드의 근무지와, 대기 계약을 닫거나 초대를 만료시킨 후보 레코드의 근무지(같은 근무지는 한 번), 받는 사람은 `storeManagers`
  — 가맹 점포를 보는 본사 역할 관리자(`hidesPersonalData`, HQ_ROLES)는 본사 제공 동의가 없으면 가려져 받지 못하므로 동의를 지우기 **전에** 트랜잭션 안에서 정한다, related `STAFF_MEMBER`, 링크
  `/staff-members/:id`)와 직원 완료 메일 `EMAIL_STAFF_WITHDRAW_DONE`(지우기 전에 읽어 둔 이메일로). 알림 · 메일 실패는 탈퇴를 되돌리지
  않는다(메일 설정 `MAIL_*` 없으면 메일만 건너뛴다 — `optionalMailServiceProvider`). 두 템플릿의 **문구는 임시**다 — 기획 확인 뒤
  템플릿 관리 화면에서 고친다(메일 제목 「[WHALE ERP] 회원 탈퇴 완료」).
- **DB** — `20261124122247_team3_staff_withdrawal`: `accounts` 의 `email` · `password_hash` · `real_name` · `birth_date` · `phone` NOT NULL 을
  풀고 `accounts_personal_required_unless_withdrawn`(`status = 'WITHDRAWN'` 이거나 다섯 칸이 모두 있다) CHECK 를 건다. 기존 행은 모두
  이 CHECK 를 만족한다(`ADD CONSTRAINT` 가 기존 행을 검증한다). 롤백 주의: 탈퇴한 행이 생기면 `SET NOT NULL` 로 되돌릴 수 없다. `accounts_email_lower` · `accounts_phone_format` 은 NULL 이면 통과라
  고치지 않았다. 이메일 고유 인덱스는 NULL 끼리 겹치지 않아 탈퇴한 이메일로 다시 가입된다.
- **탈퇴 계정을 만나는 기존 경로** — 로그인(이메일 NULL 이라 없는 계정과 같다) · 이메일 찾기(번호 NULL 이라 안 걸린다) · 비밀번호 재설정 ·
  가입 번호 중복(`status <> WITHDRAWN` 으로 이미 제외) · 급여명세서 발송(`NO_EMAIL`) · 계약 발송(이메일 · 알림톡 번호 없음 → 안 보냄) ·
  근무스케줄 변경 알림(탈퇴 계정은 건너뜀)은 NULL 을 빈 값으로 숨기지 않고 의미대로 건너뛰거나 401/404 로 답한다. 직원 목록 · 상세는
  `isAccountWithdrawn`(탈퇴 계정만 true, 가린 줄 포함)과 이메일 · 생년월일 NULL(생년월일은 계약서 값으로 대체) — [Staff members](/api/staff-members.md).

# Retention: 신고 정보 and 계정 변경 이력 (WHALEERP-645)

Two daily jobs in `RetireePurgeScheduler`, each inside `runExclusive`, use the same date as
[퇴직자 근로계약 파기](/api/contracts-api.md) (`retiredBefore` — 퇴직일 + 3년 당일까지 남고 다음 날, 한국 날짜).[^retiree-purge]

- **`tax-profile-purge` (05:10, TAX-08)**: for 퇴직 확정 (`RETIRED`) records past the date, deletes
  `staff_tax_profile_histories` then `staff_tax_profiles`. Payslips do not hold it back. 퇴직 예정 · 재직
  records keep it; a withdrawn account follows the same rule (RET-07). Records are picked oldest 퇴직일 first and
  the staff rows are taken `FOR NO KEY UPDATE` (like the 신고 정보 save and 퇴직 취소) in `staff_member_id`
  order, the same order as a contract save (api #238 리뷰). The log counts staff records; at most 5000 per run.
- **`account-change-purge` (05:20, RET-04)**: 직원 앱 회원 탈퇴(아래 「회원 탈퇴」)는 계정 변경 이력을 보존 기간을 기다리지 않고 **탈퇴 때 모두 파기**한다(2026-11-24 노영주) — 탈퇴하지 않은 계정에 이 배치가 도는 규칙은 그대로다. Deletes an account's `PHONE` · `ADDRESS` rows of
  `account_change_histories` when the account has at least one staff record (`staff_members.account_id`)
  and every one of them is `RETIRED` with `retired_date` before the date — that is, the latest 퇴직일 + 3년
  has passed (2026-11-03 김민식). An account with a 재직 or 퇴직 예정 record, or with no record at all, keeps
  everything; `EMAIL` · `PASSWORD` · `BIRTH_DATE` rows always stay. The account row is taken `FOR UPDATE`
  (the 주소 수정 lock), and the delete checks the membership rule again — a join committed while it waited
  is seen by that later statement. The log counts deleted rows; at most 5000 accounts per run.

[^retiree-purge]: 신고 정보 · 계정 변경 이력 보존 기간 파기(WHALEERP-645)
[^my-profile-service]: MyProfileService — 내 정보(계정 칸 · 동의 · 비밀번호 변경 시각)
[^my-address-service]: MyAddressService — 주소 수정과 이력(WHALEERP-189)
[^my-password-service]: MyPasswordService — 지금 비밀번호 확인 뒤 변경(WHALEERP-192)
[^my-consent-service]: MyConsentService — 위치정보 동의 · 본사 제공 동의 쓰기
[^my-email-change-service]: MyEmailChangeService — 이메일 변경 핀 요청 · 확인(WHALEERP-191)
[^my-profile-controller]: 내 정보 경로 · 상태 코드 · 요청 한도(주소 · 이메일 · 비밀번호)
[^my-consent-controller]: 위치정보 · 본사 제공 동의 경로
[^close-unverified-email-change-pins]: 비밀번호 확인 없이 낸 이메일 변경 핀을 배포 때 닫기(WHALEERP-607)
[^email-change-pin-sender]: 이메일 변경 핀 메일(EMAIL_CHANGE_PIN), MAIL_* 없으면 503
[^my-withdrawal-service]: MyWithdrawalService — 직원 앱 회원 탈퇴(WHALEERP-770)
[^my-memberships-service]: MyMembershipsService — 소속 근무지 · 소속별 신고 정보
[^location-consent-state]: 위치정보 동의 상태 판정(API 전용 enum LocationConsentState)
[^personal-data-cipher]: 개인정보 칸 암호화 · 복호화, 신고 정보 AAD
[^personal-data-key]: PERSONAL_DATA_ENCRYPTION_KEY 읽기와 빈 키 로그
[^active-staff]: ACTIVE_STAFF — 재직 직원 기준(소속 판정)
[^personal-data-mask]: 주민등록번호 · 계좌번호 가림
