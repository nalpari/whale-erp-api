---
type: API
title: Admin authentication
description: 관리자 웹 login (1팀 admin_accounts) — login · refresh · logout over admin_sessions, temporary-password login, 아이디 찾기 (masked login id), GET /auth/admin/login-info for the screen, the per-request menu-permission guard, the public 공통코드 API (platform BP only), a platform user's stores and 공통코드 of a picked BP, the store list version (`stores-version`, `me/stores`) the header store picker refreshes by, and the login info version (`me/login-info-version`) the screen re-reads login-info by.
tags: [auth, jwt, security, session, admin, codes]
status: stable
generated: { by: claude-code/opus-5.5, at: 2026-12-28T02:30:00Z }
sources:
  - id: access-messages
    resource: ../../src/auth/access-messages.ts
    title: 관리자 403 문구 네 가지
    last_modified: 2026-10-21T09:08:15Z
  - id: menu-permission-urls-spec
    resource: ../../src/auth/menu-permission-urls.spec.ts
    title: 컨트롤러 경로 ↔ 메뉴 URL 대응표
    last_modified: 2026-12-28T02:30:00Z
  - id: admin-auth-service
    resource: ../../src/auth/admin-auth.service.ts
    title: 관리자 웹 login · refresh · logout · signup-session
    last_modified: 2026-12-23T09:40:00Z
  - id: password
    resource: ../../src/auth/password.ts
    title: verifyPassword — scrypt 형식이 아닌 저장값('!')도 더미 해시로 한 번 대조
    last_modified: 2026-10-22T04:31:00Z
  - id: admin-auth-controller
    resource: ../../src/auth/admin-auth.controller.ts
    title: POST /auth/admin/login · refresh · logout · signup-session · login-id-find-attempts · me/password-change · me/password-verifications · me/terms-reagreements, GET /auth/admin/login-info · me · me/bp · me/email-availability · me/stores · me/login-info-version, PATCH /auth/admin/me · me/bp, POST /auth/admin/me/bp/business-verification
    last_modified: 2026-12-03T08:00:00Z
  - id: admin-profile-service
    resource: ../../src/auth/admin-profile.service.ts
    title: 마이페이지 내 정보(F-AMTDCK > S-JXKHCM) — get(사용 중이 아니면 403) · update(동시 수정 검사 · 임시 비밀번호 무효화, 이메일을 바꿔도 지금 비밀번호는 보지 않음) · checkEmailAvailable, 로그인한 관리자 자신만
    last_modified: 2026-11-02T08:10:00Z
  - id: bp-profile-service
    resource: ../../src/auth/bp-profile.service.ts
    title: BpProfileService — 마이페이지 사업자정보(S-UOJVUR) 조회 · 수정(토큰 반영 · 지우기) · 사업자 번호 검사
    last_modified: 2026-11-18T01:30:00Z
  - id: admin-login-id-find-service
    resource: ../../src/auth/admin-login-id-find.service.ts
    title: POST /auth/admin/login-id-find-attempts — 아이디 찾기(가린 아이디)
    last_modified: 2026-10-19T00:00:00Z
  - id: admin-session-service
    resource: ../../src/admin-session/admin-session.service.ts
    title: admin_sessions (issue · find · extend · isActive · revoke)
    last_modified: 2026-10-29T05:17:36Z
  - id: admin-login-info-service
    resource: ../../src/auth/admin-login-info.service.ts
    title: Login info — account, menu tree with CRUD, managed stores, codes; its version (account · role group · group menus · menus · BP rows · 약관 to re-agree)
    last_modified: 2026-12-07T05:00:00Z
  - id: menu-permission-guard
    resource: ../../src/auth/menu-permission.guard.ts
    title: '@MenuPermission(action | action[], { platformOnly }) — menu by the controller path, per-request check, target BP (X-Bp-Code-Id → @TargetBp())'
    last_modified: 2026-10-29T05:17:36Z
  - id: codes-service
    resource: ../../src/codes/codes.service.ts
    title: 공통코드 per BP, for login-info, GET /public-code-items and GET /bp-codes/{bpCodeId}/code-items
    last_modified: 2026-12-09T01:01:26Z
  - id: admin-temporary-password-service
    resource: ../../src/auth/admin-temporary-password.service.ts
    title: POST /auth/admin/temporary-passwords — 비밀번호 찾기 임시 비밀번호
    last_modified: 2026-11-13T07:05:00Z
  - id: admin-password-change-service
    resource: ../../src/auth/admin-password-change.service.ts
    title: POST /auth/admin/password-change — 강제 비밀번호 변경 + 약관 동의
    last_modified: 2026-12-23T09:40:00Z
  - id: admin-my-password-service
    resource: ../../src/auth/admin-my-password.service.ts
    title: POST /auth/admin/me/password-change · me/password-verifications — 마이페이지 내 비밀번호 변경 · 현재 비밀번호 확인
    last_modified: 2026-12-23T09:40:00Z
  - id: admin-password-policy
    resource: ../../src/auth/admin-password-policy.ts
    title: 1팀 비밀번호 정책(PL-QSBSYY) 검사와 문구
    last_modified: 2026-10-29T05:17:36Z
  - id: bp-codes-controller
    resource: ../../src/bp-codes/bp-codes.controller.ts
    title: GET /bp-codes · /bp-codes/{bpCodeId}/stores · stores-version · code-items — 플랫폼 사용자의 BP 선택과 진입
    last_modified: 2026-11-17T06:50:00Z
  - id: admin-scope
    resource: ../../src/admin-scope/admin-scope.service.ts
    title: AdminScopeService — 직원 · 점포 판정의 탭 BP 인자(scopeAdmin), 본사 점포 범위(hqScope)
    last_modified: 2026-11-17T08:19:43Z
  - id: store-scope-type
    resource: ../../src/stores/store-scope-type.ts
    title: StoreScopeType(DIRECT · FRANCHISE · HQ) · matchesStoreScope · canSeeHq(가맹 마스터 · 가맹 관리자만 본사 제외)
    last_modified: 2026-11-17T08:19:43Z
---

# Routes

| Route | Public | Does |
|---|---|---|
| `POST /auth/admin/login` | yes | `{ loginId, password, deviceInformation? }` → `{ accessToken, refreshToken, refreshTokenExpiresAt, account }` — the 직원 앱 shape; `account.bp` carries `bpCodeId` |
| `POST /auth/admin/refresh` | yes | refresh token → new access token and the session's new expiry |
| `POST /auth/admin/signup-session` | yes | `{ signupToken, deviceInformation? }` → the same shape as `login`. Trades the 10-minute `signupToken` the front signup flow receives for a real session, with no password |
| `POST /auth/admin/logout` | admin | ends this browser's session only |
| `POST /auth/admin/temporary-passwords` | yes | `{ name, loginId, email }` → 202 once a 1-hour temporary password is mailed; no match 404 (아이디 찾기's wording), mail not sent 503 `TEMPORARY_PASSWORD_SEND_FAILED` |
| `POST /auth/admin/login-id-find-attempts` | yes | `{ name, email }` → `{ maskedLoginId }` for an active match, else the same 404 |
| `POST /auth/admin/password-change` | admin | `{ newPassword, newPasswordConfirm, isTermsAgreed? }` → 204. 강제 변경 — no current password asked |
| `GET /auth/admin/login-info` | admin | `{ account, menus, stores, codes }` as of the call. Deleted account 401, 미사용 · 탈퇴 403 `ACCOUNT_UNAVAILABLE_MESSAGE` (2026-11-02) |
| `POST /auth/admin/me/terms-reagreements` | admin | 약관 재동의 — `{ termsVersionIds }` must equal login-info's `account.reagreementTerms` ids (the agreed version column differs from the one in force: a 재동의 version took effect, or an account that was 미사용 missed the deemed agreement). 204, 409 `TERMS_CHANGED` / `TERMS_ALREADY_AGREED` / `TERMS_AGREEMENT_REQUIRED` (never agreed — the first-login agreement takes it), 403 unusable account. Open during a forced password change too (a returning account often comes back on a temporary password). Not enforced by the guard — the screen blocks until agreed ([이용약관 관리](/api/terms-version-management.md), 2026-12-03) |
| `GET /auth/admin/me/login-info-version` | admin | `{ version }` — compare only. Changes when the account, its role group, that group's menu permissions, any menu or the account's BP changes, or when the 약관 to re-agree (`reagreementTerms`) change. Missing, deleted, 미사용 or 탈퇴 account 403 `ACCOUNT_UNAVAILABLE_MESSAGE`; 403 during a forced password change like `me/stores`; not throttled (an authenticated read polled on focus) |
| `GET /auth/admin/me/stores` | admin | only login-info's `stores`, as `{ items, total }` — same rule (platform `[]`, deleted account 401; an unused or withdrawn one gets `[]` with 200 — `listStores` finds only an `ACTIVE` account — while login-info and both version routes answer it 403), 403 during a forced password change like the version route (only the popup is open then), not throttled. 관리자 웹 calls it when the stores version below changes, instead of re-reading menus and codes |
| `GET /auth/admin/me` | admin | 마이페이지(S-JXKHCM) — `{ loginId, name, phone, email, roleTypeCode, createdAt, lastLoginAt }` for the signed-in admin's own account only (`CurrentUser().id`, never a BP/customer context). Deleted 404, 미사용 · 탈퇴 403 `ACCOUNT_UNAVAILABLE_MESSAGE` (2026-11-02) |
| `PATCH /auth/admin/me` | admin | `{ name, phone, email, updatedAt }` → 204. Changing `email` does **not** check the current password (S-JXKHCM, user decision 2026-10-22 · confirmed 2026-10-23). The check added by the 2026-10-21 adversarial review was removed knowingly — a stolen access token alone can again change the login email and intercept a mailed temp-password via `POST /auth/admin/temporary-passwords`; the user was told and accepted it. With the check gone, a token-only caller can also learn whether an email is taken from the 409 (the same is already possible through `GET /auth/admin/me/email-availability`). `currentPassword` was kept for a while as an ignored optional field so the old front build didn't hit `forbidNonWhitelisted` 400; front #125 stopped sending it and the field is now gone (2026-10-26) — sending it now gets 400. my-profile(직원 앱)'s email-change keeps its own current-password check. `updatedAt` is the optimistic-lock token from `GET /me` — `updateMany` with `sameMillisecond(updatedAt)`, 409 if another admin (e.g. via platform-admins) saved first (same review round — the original diff had no concurrency check and silently overwrote concurrent edits). Re-checks email uniqueness (excluding `WITHDRAWN`) inside the same transaction, 409 on conflict; if email changed, invalidates every live `temporary_passwords` row for the account (used ones too) (an account-takeover path via the mailed temp-password flow otherwise survives an email change) and re-arms `isInitialPasswordUnsent` if any were invalidated and the account has no usable password (`'!'`) — the shared `voidTempPasswordsForEmailChange`, so a signed-in admin (who has one) never gets it; logs changed fields to `admin_change_histories` with `updatedBy` set to the signed-in admin. Account axis throttled on the signed-in user, not the request's own `email` field (the default account tracker keys on `body.email`, which this route's caller controls) |
| `GET /auth/admin/me/email-availability?email=` | admin | `{ available }` for 마이페이지's blur/Enter check — DTO-validated (400 on missing/malformed `email`, fixed from a prior 500). No `@SkipThrottle` (아이디 · 이메일 중복 확인은 기본 한도를 둔다는 결정, api #37 과 같다) |
| `POST /auth/admin/me/password-change` | admin | `{ currentPassword, newPassword, newPasswordConfirm }` → 204. 마이페이지 자기 비밀번호 변경(S-PTWREE) — 강제 변경(위)과 달리 현재 비밀번호를 먼저 본다. 자세한 순서·임시 비밀번호 처리는 아래 「Self-service password change」 |
| `POST /auth/admin/me/password-verifications` | admin | `{ currentPassword }` → 204, 틀리면 400 `현재 비밀번호가 올바르지 않습니다.`. 회원 탈퇴 1단계(S-JHQQNR) — 맞아야 front 가 탈퇴 화면을 연다. 아래 「Self-service password change」 |
| `GET /auth/admin/me/bp` | admin, BP 마스터만 | 마이페이지 사업자정보 탭(S-UOJVUR) — 그 밖의 권한은 403 |
| `PATCH /auth/admin/me/bp` | admin, BP 마스터만 | 상호명 · 대표자 연락처 · 대표자 이메일 · 사업장주소 · 업태 · 종목 저장. `updatedAt` 필수(동시 수정 409) |
| `POST /auth/admin/me/bp/business-verification` | admin, BP 마스터만 | 사업자등록번호 · 대표자명 · 개업일자 재인증 — 성공하면 세 값과 인증일시를 바로 반영 |
| `GET /public-code-items?groups=A,B` | yes | the platform BP's 공통코드 — only the named groups when `groups` is given — `{ codes: { GROUP: [{ value, label, order }] } }` |
| `GET /bp-codes?keyword=&withMaster=&page=&pageSize=` | PM · PA only | customer BPs to pick from, `{ items: [{ bpCodeId, bpCode, tradeName, accountStatusCode }], total }` (below) |
| `GET /bp-codes/{bpCodeId}/stores` | any signed-in user, by BP | every undeleted store of a customer BP, `{ items, total }`. PM · PA see any customer BP; everyone else only their own (below) |
| `GET /bp-codes/{bpCodeId}/stores-version` | any signed-in user, by BP | `{ version }` — compare only. Same access and errors as the stores above (below) |
| `GET /bp-codes/{bpCodeId}/code-items?groups=A,B` | any signed-in user, by BP | the same `codes` for a BP the caller may see — PM · PA any undeleted BP (the platform BP included); BP · 가맹 관리자 their own; 직원 앱 a BP with a joined, employed staff record; else 404 (below) |

Access tokens last 1 hour and carry `type: 'admin'`, `loginId` and `sid`; the
refresh token lasts 1 hour after its last use and is not rotated (front okf
`auth.md`, `S-QCNVFC`). On a fresh database the platform master signs in for the first time through
`temporary-passwords` — the mail goes to the address in the migration.

# Login order and what each rejection looks like

Lock → id · password → account status → forced change (front `auth.md`).

- Unknown id, wrong password, wrong temporary password, 탈퇴 and deleted
  accounts all answer **the same 401 message**, and every attempt runs scrypt
  **twice** — once against the account's password, once against its live
  temporary password or a dummy. Running it once when there is no temporary
  password would let response time tell whether one was issued.
  A stored value that is not a scrypt hash (`'!'`, an account waiting for its
  initial or reset password) costs a derivation too. Until WHALEERP-392
  (2026-10-22) `verifyPassword` returned false at once, so such an account ran
  scrypt once instead of twice and showed that the id exists — "twice" was not
  true for it before then.
- Five wrong attempts lock for five minutes (429), counted under
  `SELECT … FOR UPDATE` on the `admin_accounts` row, as in the 직원 앱 login.
  While locked the password is not even checked, and the attempt is not counted.
  **The lock tells that the id exists, and that is accepted** (WHALEERP-392,
  2026-10-22): an unknown, 탈퇴 or deleted id never reaches 429, so five wrong attempts
  are enough to tell. Locking unknown ids too would need a per-login-id counter
  with no row to lock; the IP and login-id rate limits slow the probing instead.
- 미사용 is told (403) only when the password was right.
- Success re-reads the row under the lock and refuses if, meanwhile, the
  account was locked, deactivated, withdrawn, its password changed or the
  temporary password invalidated — the user typed a correct value, so these do
  not count as failures.
- `admin_login_logs` keeps every attempt with the client IP. An unknown id has
  no account to point at and is logged as `PASSWORD_MISMATCH` with a null id.
- **Logging in is not editing the account.** Success (`last_login_at`, cleared
  failures, the forced-change flag), a counted failure and the lock cleared by
  비밀번호 찾기 write `admin_accounts` back with the `updated_at` they read under
  the lock. Without that, Prisma's `@updatedAt` sets it on every `update()`: the
  수정일시 on the account screens showed the login time next to an unchanged
  수정자, and an edit screen opened before the owner logged in failed its
  `updatedAt` check with 409 (2026-10-27). Only a real database shows Prisma
  leaving the column alone, so the e2e suites (`test/admin-auth.e2e-spec.ts`,
  `test/admin-temporary-password.e2e-spec.ts`) pin it; mocks only see the payload.

매장 프로그램의 웨일ERP 계정 로그인([POS authentication](/api/pos-auth.md))이 이 판정을 `verifyCredentials` ·
`confirmUnderLock` 으로 같이 쓴다. 여기를 바꾸면 그쪽도 바뀌고, 실패 횟수 · 잠금 · 로그인 이력을 함께 쓴다. 비밀번호 본인 변경 · 강제 변경 · 초기화는 **관리자 웹 접속은 유지하고**
그 계정의 `pos_sessions`(ERP)만 같은 트랜잭션에서 끝낸다 — 매장 PC 에 남은 접속을 막는다. 회원 탈퇴는 둘 다 끝낸다
(`revokeErpPosSessions`).

# Signup auto-login (「웨일ERP 시작하기」)

`POST /auth/admin/signup-session` is the front signup-done screen's 「웨일ERP
시작하기」 button. `AdminSignupService.signup` ends a successful sign-up by
signing a JWT (`typ: 'signup'`, 10 minutes, `signup.response.dto.ts`'s
`signupToken`) instead of a session; this route redeems it so the just-signed-up
admin does not retype a password they chose seconds ago.

- The token is verified like any JWT (signature, expiry) and its `typ` must be
  `'signup'` — an access or refresh token, or anything malformed, is 401 with
  the same generic message as a bad login (`INVALID_SIGNUP_TOKEN_MESSAGE`), so
  the front cannot distinguish "expired" from "forged" from "wrong token kind".
- The account must still exist and not be deleted or 탈퇴 (401, same message —
  the token outlived the account). An existing but 미사용 account is 403, the
  same `INACTIVE_MESSAGE` as a login attempt — 「사용이 제한된 계정입니다. 관리자에게
  문의해 주세요.」. It says 관리자, not 플랫폼 운영자: who turns an account 미사용
  differs per account (플랫폼 운영자 · BP 마스터 · 가맹 마스터, 2026-10-28 재영).
- On success it issues a session exactly like `login`'s success path
  (`AdminSessionService.issue`, same response shape, `account.isPasswordChangeRequired`
  read as-is — signup never sets it) and writes one `admin_login_logs` row with
  no failure reason. There is no password check, no lock counter and no scrypt
  call: the signup flow already proved the password once, and spending another
  round-trip here would only slow down a screen whose whole point is skipping one.
- The front treats both 401 and 403 the same way — back to `/login` — since by
  the time this call can fail, the signup itself already succeeded; there is no
  form left on screen to show the error in.

# Issuing a temporary password

`POST /auth/admin/temporary-passwords` is 비밀번호 찾기 (front okf `auth.md`,
「계정 찾기」), ported from a parallel implementation on `squirtle`:

- Name, login id and e-mail must all match an active, undeleted account (the
  name trimmed and NFC-normalized, the same rule as 아이디 찾기 on the same screen —
  otherwise a padded name matched one form and silently missed the other). No
  match — including a match only with an unused, withdrawn or deleted account —
  is a **404** with 아이디 찾기's message 「입력하신 정보와 일치하는 계정을 찾을 수
  없습니다.」. Five per account per hour (429, Korean message); the route also
  takes 아이디 찾기's request limit, 30 a minute per IP and 10 per 10 minutes
  per e-mail.
- Until 2026-10-20 a mismatch and a failed mail both answered the same 202, so
  the response would not tell a guesser that name, id and e-mail matched (PR #30
  review). The front asked for 404 and 503 instead (the spec's 「일치하는 계정을
  찾을 수 없습니다」 · 「보내지 못했습니다」 screens), and that reasoning no longer
  held: 아이디 찾기 already confirms a name and e-mail pair, which leaves only the
  login id to the triple, and the IP limit now slows the guessing.
- The mail is sent **before** anything is stored. If Gmail fails — or no
  sender is configured — nothing is stored and the answer is **503** with
  `code: TEMPORARY_PASSWORD_SEND_FAILED`. Never `Cannot …` — the front reads a message starting that way
  as an api not yet deployed.
- **Only an SMTP failure is that 503.** A failure before SMTP — the template
  missing or switched off by an operator, a stored address `MailService`
  rejects, the database — is rethrown as a 500 with an `error` log, because
  retrying cannot fix it and 「잠시 후 다시」 would have every admin retry forever.
  `MailService` marks what it rethrows from the SMTP step
  (`isMailTransportError`) and has already logged the masked reason; this route
  logs only the account id, never the SMTP text, which can carry addresses.
  A missing sender is logged at `error` too.
- A timeout is not proof that nothing went out: Gmail may have accepted the mail
  before the connection dropped. Then the user is told 503 and later receives a
  password that was never stored; asking again issues a working one. The api
  cannot tell this from a mail that really failed, so **the screen does not say
  「보내지 못했습니다」** for this 503: it says that if no mail arrives within a
  few minutes, ask again (2026-10-20). Storing before sending would make every
  mailed password valid, but a mail that never left would then leave a live
  password nobody received — the reason PR #30 stores only after sending.
- After the mail, under the account row lock, the account is **read again with
  the same conditions**. If its e-mail, name, status or deletion changed while
  SMTP ran (up to tens of seconds), nothing is stored — otherwise a password
  mailed to an old address would live for an hour (the race PR #29's review
  caught for 플랫폼 관리자 resets). The answer is still 202, since the mail has
  gone; the value in it is unusable.
- Then every live 찾기 (`TEMPORARY`) password is invalidated (used ones too,
  since they stay usable until expiry), the new one is stored for one hour and
  the login lock is cleared. An initial or reset password an administrator
  issued (`INITIAL` · `RESET`) is left alone: this route is public, and ending
  it would turn that account's forced-change session into 401. Login only
  accepts the latest temporary password, so it no longer signs in anyway.
- **Issuing does not set `is_password_change_required`.** The route is public,
  so setting the flag here let anyone who knows a name, login id and e-mail
  turn every live session of a signed-in admin into 403 (PR #30 review). The
  flag is set by the login that actually uses a temporary password; that is
  what raises the forced-change popup and caps the session at its expiry.
- The own password is left alone — `password_hash` is not replaced with `'!'`
  for 찾기, so someone who remembers it can still use it.
- `mail_send_logs` keeps the body with `#{임시비밀번호}` masked.
- The button links to `ADMIN_WEB_URL` + `/login`.

The api boots without `MAIL_*` or `ADMIN_WEB_URL`: `AuthModule` gets this mail
sender (`ADMIN_MAIL`) from `createPlatformAdminMail`, the same factory as the
플랫폼 관리자 initial-password mail (api #29), instead of importing `MailModule`,
which would stop the boot. **Either one missing means no sender** — nothing is
stored and the answer is the same 503. Half the mail settings, or an
`ADMIN_WEB_URL` that is not an http(s) address, stop the boot. `MAIL_PASSWORD` is
a Gmail **app** password; the account password is refused (534-5.7.9).

# Finding a login id

`POST /auth/admin/login-id-find-attempts` is 아이디 찾기 (front okf `auth.md`
「계정 찾기」, mockup `auth/find.html`), shaped like 직원 앱's
`email-find-attempts`:

- `{ name, email }` — both trimmed, the name NFC-normalized as 비밀번호 찾기's is,
  e-mail lowercased — must match an active,
  undeleted account. Among those the e-mail is unique, so the answer is one value,
  `{ maskedLoginId }`, not a list.
- **The api masks; the full id never leaves it.** First two and last character
  stay, the rest becomes `*` at full length (`hanwhale1` → `ha******1`, the
  four-character minimum → `ab*d`, which shows three of four characters — that
  follows the requested rule, not an oversight). Nothing is mailed.
- No match, or a match only with an unused, withdrawn or deleted account, is the
  same 404 「입력하신 정보와 일치하는 계정을 찾을 수 없습니다.」, so the route does
  not tell which accounts exist.
- Rate limit is **30 a minute per IP and 10 per 10 minutes per e-mail**, with no
  consecutive-failure lock (WHALEERP-398, 2026-10-20 — this replaced the spec's
  「횟수 제한 없음」, F-FQKGEE). The IP limit shares `EMAIL_FIND_IP_LIMIT`'s value;
  the e-mail limit is the default account axis, which keys on the body's e-mail. That axis opens a new bucket for every
  e-mail typed, so guessing names across e-mails is slowed by the IP axis alone.
  Unlike e-mail find there is no 5-miss lock (`email_find_attempts` is per phone).

# Forced password change

`POST /auth/admin/password-change` is the popup of 1팀 `S-VFGQLI` for an account
signed in with an initial or temporary password (`isPasswordChangeRequired`).

- **Until it is done, the guard answers 403 「서비스 이용을 위해 비밀번호를
  변경해 주세요.」 to every admin route** except `login-info`, `logout` and this one
  (`@AllowPasswordChangePending()`). The flag rides on the session lookup the
  guard already does (`AdminSessionService.findActive`), so it costs no read.
  Skipping the popup and calling an API directly is therefore not possible.
- The rules are 1팀's `PL-QSBSYY`, not 3팀's `password-policy.ts`: letters,
  digits and one of `! @ # $ % ^ & * ( ) - _ = + [ ] { } ?` each at least once,
  8–20 characters, nothing else. Violations are 400 with **the policy's own
  sentence, one at a time in the policy's order** — combination/length → login
  id → character → current password → issued password → confirmation — so the
  screen shows `message` as is.
- An account that is 플랫폼등록 and has not agreed (`isTermsAgreementRequired`)
  must send `isTermsAgreed: true`, or nothing is saved (400). The versions of
  `TERMS_SERVICE` and `PRIVACY_COLLECT` in force are recorded as
  `FIRST_LOGIN` agreements and on the account, in the same transaction as the
  password — picked by the same rule as signup and the
  [public 약관 API](/api/terms-versions.md): active, not deleted, 시행일 by
  **KST** today, latest first. Until 2026-10-19 this path skipped the 시행일, so a
  version registered ahead of its date would have been agreed to early.
- On success, under the account row lock: new hash, flag off, every temporary
  password invalidated, `admin_change_histories` gets 「비밀번호 · 강제 변경」
  (no value), and **every live session of the account is stretched to one hour
  from now** — the ones capped at the temporary password's expiry would
  otherwise die with it, and the spec keeps all devices signed in.
- Not the target (flag off) is 409. If the password the session signed in with
  is gone — expired, ended by a re-issue, or never there because an
  administrator reset the account while it was signed in — the answer is 401
  「로그인한 비밀번호가 더 이상 유효하지 않습니다. 다시 로그인해 주세요.」 and the
  user signs in again with the password just mailed.

The temporary-password generator was tightened at the same time: the policy
asks for an upper- **and** a lower-case letter, which a mixed-case pool alone
did not guarantee.

# Self-service password change

`POST /auth/admin/me/password-change` is 마이페이지's own 1팀 `S-PTWREE` — the
signed-in admin already knows the current password and types it, unlike the
forced popup above. `AdminMyPasswordService.change` (`admin-my-password.service.ts`).

- Checked in order, same as the spec's action slot: **current password first**,
  then the new password through the same `PL-QSBSYY` chain as the forced
  path (combination/length → login id → character → same-as-current →
  confirmation) — there is no issued-password step here, nothing was issued.
  A wrong current password is 400 `현재 비밀번호가 올바르지 않습니다.`, a
  wording 1팀 picked for 마이페이지 (비밀번호 변경 · 현재 비밀번호 확인 · 회원 탈퇴);
  it is not the 3팀 직원 앱 string (`지금 비밀번호가 맞지 않습니다.`) despite
  meaning the same thing.
- On success: new hash, `admin_change_histories` gets 「비밀번호 · 변경」 (no
  value, same no-value rule as the forced path). **No 관리자 웹 session is touched**
  (the account's ERP POS sessions are revoked, [POS authentication](/api/pos-auth.md)) —
  this spec's outcome keeps every 관리자 웹 device signed in (the forced path *does*
  stretch `admin_sessions` by the temporary password's expiry when one was
  used to sign in; this path has no such step to run, not "the same thing").
- Any unused 찾기용 `TEMPORARY` temporary password for this account is
  invalidated (`temporaryPassword.updateMany`, same rule as a normal own-password
  login in `completeSuccess` — 코드 리뷰로 찾음, 2026-10-26). Changing the
  password is itself a reason to kill a still-live reset code.
- Not `AllowPasswordChangePending()` — a forced-change account gets 403 here
  too, same as `PATCH me`.
- Does not touch terms agreement or `isPasswordChangeRequired` at all; those
  two only exist on the forced path's account state.

`POST /auth/admin/me/password-verifications` (`AdminMyPasswordService.verify`,
2026-10-29 재영) only checks the current password: 204 when it matches, 400 with the
same `현재 비밀번호가 올바르지 않습니다.` otherwise, 404 for a deleted account, and
it writes nothing. It exists for 회원 탈퇴's first step (S-JHQQNR): the screen showing
account and store counts opens only after the password matches, where before the
front had no way to check and opened it for any password. `POST me/withdraw` still
checks the password itself — the first check is a gate for the screen, not a token
the withdrawal trusts. Any signed-in admin may call it, not only a BP 마스터, so
another screen can reuse it. A wrong password is **not** counted toward the login
lock; guessing is held by the route's account-axis limit instead (10 per 10 minutes
per signed-in account, the same as `me/password-change` and `me/withdraw`). Like
`me/password-change` it is not `AllowPasswordChangePending()`, so a forced-change
account gets 403.

# Temporary passwords live only in `temporary_passwords`

Login accepts the account's own password **or** the latest live temporary
password (not invalidated, not deleted, not expired), whatever its purpose.
The model the issuing code must follow: a temporary password is never written
into `admin_accounts.password_hash`; where the old password must die (초기화),
the issuer replaces that hash with `'!'`.

- A temporary password may be used again until it expires — `used_at` records
  the first use only. Burning it on first use would strand a user who closed the
  tab before the forced change.
- A session opened with one ends at that temporary password's expiry, and
  `refresh` will not push past it while the account still has the forced-change
  flag. The cap is recomputed from `temporary_passwords`; `admin_sessions` has
  no column for it.
- **A forced-change session with no live temporary password ends at `refresh`.**
  The two cases above (a re-issue, or a reset while signed in) leave the flag on
  with nothing to change against: every route is 403 and `password-change` 401.
  Extending such a session would keep it alive forever, so `refresh` revokes it
  and answers 401 instead, which sends 관리자 웹 to the login screen (PR #30
  review).
- Signing in with a temporary password sets the forced-change flag. Signing in
  with the own password invalidates unused 찾기 (`TEMPORARY`) passwords and
  clears the flag — set, perhaps, by a temporary-password sign-in in another
  browser. Accounts registered or reset by an administrator keep it: their
  password is `'!'`, so they cannot sign in with an own password.

# Sessions: the refresh token names its row

`admin_sessions.refresh_token_hash` has no index, so the refresh token is
`<sessionId>.<random>` and lookup is by primary key, then a constant-time hash
comparison. The access token is signed after the row exists (it carries the
id), and both hashes are written in the same transaction.

The guard checks `admin_sessions` on every request — not revoked, not deleted,
not expired, owned by the token's subject — but **not the account status**:
미사용 · 삭제 · 탈퇴 do not cut a signed-in session; `refresh` refuses them, so
the session ends within the hour (front `auth.md`, 2026-10-07).

# Screen info is fetched at login and on a version change; permission is checked every time

Policy (front `auth.md` · `system.md` `PL-AMTMVC`, 2026-10-13): 관리자 웹 calls
`login-info` right after login and draws menus, buttons and the store selector
from it; changed roles, menus or store mappings reached the screen only at the
next login until 2026-11-02 (see below for the versions that now carry them). The API does not snapshot anything — `login-info` returns current values,
and "next login" held only because the web called it once.

Since 2026-11-02 the web also asks the login info version below and calls
`login-info` again when it moved, so a changed role group, menu or account status
reaches an open screen at the next refresh, menu change or window focus instead
(front 요청). `login-info` itself answers a 미사용 or 탈퇴 account 403 now — before,
it checked deletion only and gave such a session its screen.

Business routes instead check **current** values on every request:
`@MenuPermission('update')` adds `@UserTypes('admin')` and a guard
that reads the caller's role group from the database, and store scope stays
with `AdminScopeService.canManageStore`. A screen may therefore still show a
button its user has lost; the 403 is the access message below. The guard denies
when it finds no menu marker, a marker with an empty action list or a value that
is not one of the four actions (`isMenuAction`, derived from the guard's own
column map), or a marker that has a `menuCode` key with an empty or `undefined`
value — that one does not fall through to the path, which would judge it by
another menu. A restriction-shaped guard must not open up when used wrong.

## The menu is found by the controller path

Since 2026-10-21 (1팀 결정) the marker names no menu. The guard takes the first
segment of the controller's `@Controller` path and looks for the active,
undeleted menu whose `menus.url` is `'/' + segment` — `@Controller('stores')`
is judged by the menu at `/stores`, in the same single `role_group_menus` read (a `findFirst`
that also returns the menu's `serviceCode`, used for the target BP below).
This rests on the policy that a 관리자 웹 screen address and its API resource are
the same one-segment path (`/stores` screen ↔ `/stores` API ↔ menu url `/stores`).
It reads the path from the controller metadata, not `req.url`, which a query
string, a trailing slash or a global prefix would shift. A controller with no
path, an empty or `/` path (`@Controller()`), or an array of paths is 403 — a
guard that cannot name its menu does not fall back to "any menu". **That 403 comes
per request, not at boot**: the decorator cannot know which controller it will sit
on, so a path-form marker on a pathless controller boots fine and denies everyone.

When the guard denies for lack of a permission row, it asks once more whether an
active menu with that URL (or code) exists at all, and if none does it logs an
error naming the controller and the URL or code — a missing menu is a broken
setting, not a missing right. The response stays the same 403, the extra query
happens only on the deny path, and a failure of that query is logged rather than
turned into a 500.

Three things follow, and they are the trap:

- **The menu URL is the permission key.** Changing a menu's URL would change
  which right opens that API at once — another menu's right (moving 공지사항's URL
  to `/platform-admins` would open 플랫폼 관리자 to 공지사항 rights, an escalation),
  or nobody's (moving MN000215's URL makes `/platform-menus` 403 for everyone,
  recoverable only in the database). So 메뉴 관리's 수정 right would in effect be
  the right to grant rights. Since 2026-10-21 (사용자 결정) URLs bound to an API
  path are fixed: [platform menus](/api/platform-menus.md) refuses (409) to change
  such a menu's URL or to let another menu take it. The 409 platform menus already
  had for overlapping URLs now also keeps the permission key unique, with a partial
  unique index (`menus_url_active_key`) behind it. Moving an address means changing
  the controller path and the menu URL together, in a migration.
- **Every sub-path belongs to the first segment's menu.** `/stores/:id/image`
  and `/staff-members/:id/password-reset-links` are judged by `/stores` and
  `/staff-members`; a controller cannot split one path between two menus.
- **A route that must be judged by another menu names it.**
  `@MenuPermission('MN000010', 'update')` — the old form, kept as the exception —
  checks `menu_code` instead of the path, with the same boot-time checks (`MN` + 6
  digits, no empty action list, every element an action). Kept for exceptions by
  1팀's decision; no route uses it today. The first argument decides the form: an action
  (`read` · `create` · `update` · `delete`) or an action array is the path form,
  anything else is a menu code.

All `@MenuPermission` routes, 1팀's and 3팀's (점포 · 플랫폼 관리자 · 권한 · 메뉴 ·
공통코드, 직원 정보 · 퇴직 · 재설정 링크 · 직원 TO-DO, TO-DO, 문의하기 · 커뮤니티
문의사항 · 도입문의, 공지사항 · FAQ 관리와 고객지원) moved to the path form the same
day, each after checking that its controller path's first segment is its menu's
URL; no route uses a menu code now. `src/auth/menu-permission-urls.spec.ts` pins
that table — every controller class that uses `@MenuPermission` (근로계약 · 재발송 joined on 2026-10-21,
WHALEERP-592; 직원 상세 요약 the same day, WHALEERP-183; BP 공통코드 관리 on 2026-10-22; BP 권한 그룹 관리 on
2026-10-30 — it was merged after the switch with `MN000013` codes and missed it, so `/bp-role-groups` was
absent from the API 권한 주소 and its menu URL could be renamed; 점포 상품 관리 `/store-products` on 2026-12-28, missed the same way
until the PR #404 review) against the `menus.url` its
migration set — so renaming a controller path fails a unit test instead of
silently moving the API to another menu.

Two options cover what used to need a check inside the handler (2026-10-20, 1팀
결정 — 1팀's menu-permission screens (점포 · 플랫폼 관리자 · 권한 · 메뉴 · 공통코드) now
use the guard, as 고객지원 문의하기 (`/support-inquiries`, MN000036) · 직원 정보 ·
TO-DO already did; 커뮤니티 문의사항 · 도입문의 (`/platform-inquiries` ·
`/platform-leads`) use the path form too — see [inquiries](/api/inquiries.md)):

- **An action array is OR.** `@MenuPermission(['create', 'update'])`
  passes with either right — for a route that the 등록 and 수정 screens share
  (점포 사업자 진위확인).
- **`{ platformOnly: true }`** adds, after the menu right, "an active PM or PA
  **of the platform BP**" (`isPlatformRole` in `admin-scope.service.ts`, the same
  rule `AdminScopeService.isPlatformAdmin` uses). A menu row wrongly attached to a
  BP-side role group, or a PM · PA role wrongly given to a customer-BP account,
  then still cannot open a platform screen (플랫폼 관리자 · 권한 · 메뉴 ·
  공통코드).

The order is the old in-handler one: account unusable (ACCOUNT_UNAVAILABLE) →
menu right (ACCESS_DENIED) → platform account (ACCESS_DENIED) → target BP (below).
The marker is stored exactly as written — `{ action, platformOnly? }` for the path
form, `{ menuCode, action, platformOnly? }` for a named menu.

## The target BP comes from `X-Bp-Code-Id`

관리자 웹 puts a tab's BP in its address (`/bp/{bpCodeId}/...`) and sends it as
`X-Bp-Code-Id` (front 「탭 BP 경로 방식 전환 계획」 2단계, 1팀 결정 2026-10-21). The guard
judges it — there is no separate guard, so one `@MenuPermission` cannot be half
forgotten — and only when the judged menu's `serviceCode` is `WHALE_ERP`; a
`PLATFORM` menu ignores the header. The account row the guard already reads adds
`bpCodeId`, so no extra query except the platform caller's BP lookup.

| Caller | No header | Own BP | Another customer BP | Missing · deleted · platform BP · malformed |
|---|---|---|---|---|
| PM · PA of the platform BP | platform BP | — | that BP | 404 「BP 를 찾을 수 없습니다.」 |
| BM · BA · FM · FA | own BP | own BP | 403 「다른 BP 의 정보는 다룰 수 없습니다.」 | 403 (same) |

The own BP is `admin_accounts.bp_code_id` from the database, never a query, body
or cookie value. **No header means the own BP for everyone** during the move —
screens not yet moved send none; making it required (400) is a later step. The
menu right is judged first, so a caller without it cannot probe which BP ids exist.

The result is `request.bp = { bpCodeId, isPlatformCaller }`, read with the
`@TargetBp()` parameter decorator (same file). It is kept out of `request.user`:
the user is "who" on every signed-in route, the target BP is "which BP" on ERP
menu routes only. **`@TargetBp()` on a route where the guard set no BP — a
`PLATFORM` menu, or no `@MenuPermission` — is a 500**, so a missing guard shows up
in development instead of quietly falling back to the own BP. `@MenuPermission`
also adds `@ApiHeader({ name: 'X-Bp-Code-Id', required: false })`, so every
guarded route shows the header in `openapi.json`, platform ones included (the
decorator cannot know the menu's service).

Pass the BP to services as an argument. [BP role groups](/api/bp-role-groups.md) and
[store management](/api/stores.md) (2026-10-22) use `@TargetBp()` so far — both answer a
platform account without the header with a 400; 직원 · TO-DO · 근로계약 move when their
screens do.
**`AdminScopeService` takes the target BP as an optional last argument** (2026-10-26,
WHALEERP-618 — added ahead of its first caller so 직원 · TO-DO · 근로계약 · 급여 can move
without touching the shared service each time; this replaces the 2026-10-21 「no unused
argument」 rule). `canManageStaffMember` · `canManageStaffAccount` · `canManageStaffAt` ·
`canManageStore` · `getManageableStores` accept the `@TargetBp()` value. A platform account
given it manages all of that BP's stores, mappings ignored (1팀's decision: it reads and
writes by its menu rights, WHALEERP-301's BP-level scope); without the header that is the
platform BP, which has no stores, so the scope is empty. A BP or 가맹 account is unchanged —
`scopeAdmin` ignores `bp` unless `isPlatformCaller` is set **and** the account's own role is
PM · PA (the guard also answers another BP with 403). The role is re-checked because
`TargetBpContext` is a plain object: a hand-built `{ isPlatformCaller: true }` outside the
guard must not open another BP to a BP or 가맹 account. It is a column the lookup already
reads, so no extra query; whether the own BP is the platform BP (`isPlatformRole`) stays
the guard's check. `hidesPersonalData` stays BM · BA only: PM · PA see franchise staff
without HQ consent (재영 2026-10-26). Omitting the argument keeps the old
own-BP rule, which is what every caller does until it moves.

**The 본사 점포 is handled like any other store by permission and mapping** (`stores.is_hq`, 2026-11-17;
`canSeeHq` in `src/stores/store-scope-type.ts`: `isPlatform || role not FM · FA`). Platform accounts, BM and BA see it under the normal rule — 전체 점포 includes it, otherwise only if mapped to it. `hqScope` adds `isHq: false` only for FM · FA (their matching targets are 가맹 점포) in `getManageableStores`, `managedStore` (behind `canManageStore` · `canManageStaffAt`),
`listStores` (login-info · `me/stores`) and the admin call of `listBpStores`
(`GET /bp-codes/{id}/stores`); 직원 앱 callers of `listBpStores` still get every store. An FM or FA —
even with `is_all_stores` — therefore has no 본사 근무지 and no 본사 직원: every 3팀 list
and action that goes through this scope drops them, and naming the 본사 directly is the same
403 · 404 as any out-of-scope store. The platform judgement here is the role type (PM · PA),
as `scopeAdmin` opens the tab BP by role type. `AdminStoreDto` (login-info, `me/stores`,
`GET /bp-codes/{id}/stores`) carries `isHq` next to `storeTypeCode`; a 본사's `storeTypeCode` is
always `DIRECT` (CHECK `stores_is_hq_direct`), so a screen telling 직영 from 본사 must read
`isHq`. `GET /bp-codes` and the BP name everywhere now come from the 본사's profile
(`HQ_TRADE_NAME_SELECT` · `tradeNameOf`); its keyword matches the live 본사's 상호.

**A guard runs before pipes and the handler**, so a caller without the right —
or a non-platform caller on a platform screen — now gets 403 even for a
malformed body or query (400) or an id outside `1..2147483647` (404). A missing
row or a store out of scope was already 403 for them — the service that answers
that 404 ran after the old in-handler check too. Callers who
do have the right see the same responses as before. A service that still needs
the caller's role type or role group (master protection, self protection) reads
it with `MenuPermissionsService.caller(adminAccountId)`, which checks nothing but
"still an active account" and answers ACCOUNT_UNAVAILABLE if the account stopped
between the guard and that read. `caller` is all that service has left —
`MenuPermissionsService.assert`, which judged a menu right inside the handler, was
removed on 2026-10-21 once nothing called it. The posts controller (고객지원 공지사항 · FAQ, [posts](/api/posts.md)) was
the last: its list and detail picked the menu by the query or the post until the
paths were split per menu (2026-10-20). 공통코드 was the other case — its panel save added
a `create` check when the body carried new codes — until create and update became
separate routes (2026-10-20), so it now uses the guard alone
([whale-erp-api](/api/whale-erp-api.md)).

# 403 messages

Three sentences only, one per situation (재영, 2026-10-14), plus one for an area
of a screen (below). They live in
`src/auth/access-messages.ts`, and 관리자 웹 branches on them, so **a new 403 for
one of these situations uses the constant, never its own wording** — and a change
of wording is announced to front.

| Situation | `message` | 관리자 웹 |
|---|---|---|
| Forced password change not done (guard) | 「서비스 이용을 위해 비밀번호를 변경해 주세요.」 | reopen the change popup |
| No menu permission (`@MenuPermission`), a platform-only screen called by a non-platform account (`@MenuPermission(…, { platformOnly: true })`, other `isPlatformAdmin` callers), a token of the wrong kind (`@UserTypes`) | 「접근 권한이 없습니다. 관리자에게 문의해 주세요.」 | show it, go back (`history.back()`, home if none) |
| Deleted, 미사용 or 탈퇴 account still holding a live session | 「사용할 수 없는 계정입니다. 관리자에게 문의해 주세요.」 | show it, go back — but from `login-info` and `GET /auth/admin/me` (미사용 · 탈퇴 — deleted is 401 · 404 there) and the two version routes, show it and **sign out** (front 요청, 2026-11-02): those are asked on refresh and focus, so going back would repeat on every focus until the session ends |
| One area of a screen that shows another menu's data — 직원 상세 요약's 근로계약 · 근무스케줄 · 급여명세서 · TO-DO (`READ_DENIED_MESSAGE`, WHALEERP-183) — without that menu's read | 「조회 권한이 없습니다.」 | show it in that area only; the rest of the screen stays |

The fourth exists because the screen does not leave: the guard already let the
caller into 직원 정보 관리, and only one area is missing, so the 「go back」 sentence
would be wrong there (2026-10-21 노영주; 재영 confirmed it as the fourth sentence the
same day, 3팀 buzz — announced to front with the 직원 상세 work).

Situation-specific 403s stay as they are (본인 계정 삭제, 플랫폼 마스터 부여 and
the like in 플랫폼 관리자); they explain a rule, not a missing right. Login's
own 403 for 미사용 is unchanged too — it answers a sign-in, not a session.

Front tells the 403s apart by `message`. A machine-readable code was considered
and not taken: the naming rule keeps Nest's `{ statusCode, message, error }`.

What `login-info` contains:

- **menus** — active menus of active services (`SERVICE` codes), readable by
  the account's role group, as a tree of at most three levels. A parent the user
  cannot read is included only as the way to a readable child, with every
  permission false. A child of an inactive parent disappears with it. Each
  node carries its `serviceCode` (공통코드 `SERVICE`), so the screen can group
  or switch menus by service (front 요청, 2026-10-14).
- **stores** — `AdminScopeService.listStores`, the same rule as
  `canManageStore`. Platform accounts get `[]`: they pick a BP instead, and their
  reach into customer BPs is WHALEERP-301.
- **codes** — every active group for the account's BP (next section).
- **account** — includes `isPasswordChangeRequired`,
  `temporaryPasswordExpiresAt`, and `isTermsAgreementRequired` (플랫폼등록 and
  no agreement yet) for the forced-change popup, and `reagreementTerms` (약관 whose
  agreed version differs from the one in force — empty for an account that never
  agreed, which the first-login agreement takes; [이용약관 관리](/api/terms-version-management.md)).

# Store list version

The same account is used on several PCs, so a store registered, edited, closed or deleted on one — or a
manager's store mappings or 관리 점포 범위 changed — has to reach the others' header store picker and list
filters. 관리자 웹 asks `GET /bp-codes/{bpCodeId}/stores-version` on refresh, menu change and window focus,
and re-reads the stores (`GET /auth/admin/me/stores` for its own BP, `GET /bp-codes/{id}/stores` for a picked
one) only when the value changed (front 요청, 2026-10-29). Access and errors are the stores route's
(`bpStoresAccess`): PM · PA any customer BP, BP · 가맹 관리자 their own, 직원 앱 a BP holding a store of
their joined, employed staff record; another BP or the platform BP 404, an unusable account 403 — also when
it became unusable between that check and the version being built (the version reads the account again,
`ACTIVE` and undeleted, and answers 403 rather than a version without the mapping part).

`AdminScopeService.bpStoresVersion` hashes (SHA-256, base64url, 22 chars — ids and times are not exposed,
and the format may change):

- **every** `stores` row of the BP, **deleted rows included** — deletion is a flag, so it moves
  `updated_at` — as `(store_id, updated_at, is_deleted)` in `store_id` order;
- for a BP · 가맹 account only (their scope is mappings): every `admin_store_mappings` row of theirs, the
  same way (unassigning sets the flag), and their `admin_accounts.updated_at` — that catches 관리 점포 범위
  (`is_all_stores`) and status changes. Any other edit of the account moves it too, which only costs one
  extra re-read. PM · PA and 직원 앱 see the whole BP, so stores only.

**Why every row, not `max(updated_at)` and a count** (first version, changed after review on 2026-10-30):
`@updatedAt` is stamped when Prisma builds the query, not at commit, and the store transactions lock rows
and write history before committing. A 폐점 stamped t1 that commits after an edit stamped t2 > t1 leaves the
maximum at t2 and the count unchanged, so the version would never move and the other PCs would keep showing
the store as open until some later change. An edit in the same millisecond as the latest one, and a mapping
swapped for another (same count), were missed the same way. Per-row material moves whenever any row's
values do, whatever the commit order. Unit spec and e2e both cover the late-commit case.

The 대표 이미지 is not in it — the picker does not show it, and it does not touch the store row. Login does
not change it either: a login does not move `admin_accounts.updated_at` (admin-auth e2e). The reads are
`bp_codes` by primary key, the BP's stores on `stores_bp_code_id_idx` (one row per store, deleted ones
included, so the cost grows with the BP's store count), and for an admin the account by primary key; a
BP · 가맹 account adds its mappings on the mapping primary key's leading `admin_account_id`. With
`bpStoresAccess` that is four to six reads per call besides the session check.

**Ask the version before the list, never after.** Read the list first and a change landing in between is
inside the stored version but not in the list, so the picker keeps the old list until something else changes;
read the version first and the worst case is one extra re-read next time.

# Login info version

`GET /auth/admin/me/login-info-version` is the store list version's partner for
`login-info`: 관리자 웹 asks both at once on refresh, menu change and window focus,
and calls `login-info` again only when this one moved (front 요청, 2026-11-02).
`AdminLoginInfoService.version` reads the account first — undeleted and `ACTIVE`
in the same query, so the status it checked and the `updated_at` it hashes come from
one row; a status change committed after that read is a 403 on the next call — and
then, together, its role group, that group's `role_group_menus` and
`menus`, and its `bp_codes` row. Hashed the same way as the store version (SHA-256,
base64url, 22 chars), for the same reason per row rather than `max` and a count:

| Part | Rows | Catches |
|---|---|---|
| account | own `admin_accounts.updated_at` | name · e-mail · role group · 관리 점포 범위 (a status other than `ACTIVE` is a 403, not a new version) |
| group | own `role_groups` row, `updated_at` · `is_deleted` | the group itself |
| groupMenus | every `role_group_menus` row of the group, deleted included, `menu_id` order | 조회 · 등록 · 수정 · 삭제 per menu |
| menus | every `menus` row, deleted included, `menu_id` order, with `parent_menu_id` · `sort_order` · `depth` | name · URL · status · added · deleted, and moves — 플랫폼 메뉴 관리's move keeps `updated_at` (so an open edit form does not 409), so the position is hashed itself |
| bp | own `bp_codes.updated_at` | the BP's status |
| reagreement | the ids login-info's `reagreementTerms` would list (`currentAdminTerms` + `outdatedAdminTerms`) | a 재동의 약관 taking effect while logged in, and the re-agreement clearing it — the 전환 배치 touches neither the account nor a menu, and an admin session keeps extending while used, so without this the popup waited for a re-login (front review, 2026-12-07). The list, not the version in force: a deemed-agreement switch moves the account's column too and changes nothing |

Not in it: the 약관 switch batch (it leaves `updated_at` alone, so an admin who stays
signed in past a 시행일 is asked to agree again at the next `login-info`), 공통코드 `SERVICE` turned off (its menus drop out of `login-info`) and
other 공통코드 edits — those reach the screen at the next login at the latest, or
with the next re-read when something else moves the version. A permission-popup
save with no change still bumps `role_groups.updated_at` for its optimistic lock, and
so the version; the cost is one extra `login-info`, accepted. A login does not move
it (it keeps `admin_accounts.updated_at`, admin-auth e2e). `menus` is the whole
table (tens of rows, growing with 플랫폼 메뉴 관리), read on every call; that was
accepted as small.

**Ask the version before `login-info`, as with the stores.** Right after login the
web has no version to compare with: take the version first, then `login-info`. In the
other order a change landing between the two is inside the stored version but not on
the screen, and stays hidden until something else changes.

**A BP that is 미사용 or 탈퇴 is not refused here, only reported.** Login checks
only a 탈퇴 BP (below), not a 미사용 one — setting a BP 미사용 takes every live admin account
of the BP (BM · BA · FM · FA) down in the same transaction (`BpMastersService.changeStatus`;
re-activation raises only the master), and 탈퇴 withdraws the master and sets every live sub-admin
미사용 with name · phone · email erased (2026-11-04 user decision — before, sub-admins were 탈퇴 too),
so those accounts are already refused as accounts — and a
version that moves on the BP row lets the web re-read and see it.

**Login refuses every account of a 탈퇴 BP, whatever the account status (2026-11-04
user decision).** Password login, the post-signup token login and the
locked re-read before issuing a session (`canSignIn`) answer an account whose BP is
`WITHDRAWN` like a 미사용 account — 403 「사용이 제한된 계정입니다. 관리자에게 문의해
주세요.」 only after the password matches, logged `INACTIVE`. Refresh revokes the
session and answers 401 when the BP is 탈퇴. The response `bp` does not carry the
BP status. Withdrawal itself locks the `bp_codes` row (`FOR UPDATE`) before the
master's row, so a sub-admin register or edit (`lockBp`, `FOR SHARE`) racing it
either commits first and is then turned 미사용 by the withdrawal, or waits and
gets 409 — no sub-admin of a 탈퇴 BP stays 사용.

**Withdrawal closes the BP's stores through the same service as 점포 폐점 (2026-11-05).**
Only the stores not yet closed and not deleted are passed, all of them at once. `GET
me/withdraw-eligibility` answers `{ bpName, adminCount, storeCount, closing }`: `closing` is
`StoreClosingsService.check`'s result ([stores](/api/stores.md) 「Closing a store」) — `stores[]` holds
every such store with its `storeId` · `storeName` · `storeCode` and counts whether blocked or not,
so 관리자 웹 can pick a store and show its closing check the way 점포 관리 does; `total` and `isBlocked`
sum them. The only thing that blocks is a check-in without a check-out (`closing.isBlocked`).
`hasInProgressContract` is gone, and so is the 400 for in-progress contracts — a 체결 완료
contract had made a BP unable to withdraw for good; pending contracts are ended by the closing.
`POST me/withdraw` stays 204: inside one transaction (30 s, `STORE_CLOSING_TRANSACTION_TIMEOUT_MS`)
it locks the BP row, then the master's row, reads and locks the open stores in one query (a store
closed or deleted meanwhile drops out after the lock wait instead of failing the withdrawal), does
the withdrawal and calls `close` last — nothing before it locks `staff_members` or `accounts`, keeping 3팀's store → staff →
account order. `retryOnDeadlock` reopens the whole transaction once on a deadlock. The closing's
errors pass through unchanged and undo the whole withdrawal: 409 `OPEN_CHECK_IN` with `storeId`,
409 busy after a second deadlock, and 503 `STORE_CLOSING_TIMEOUT` when the transaction times out. The
closing's 「이미 폐점」 409 and store 404 cannot happen here: the stores are already locked and filtered. Mail is sent after commit, as before.

Sessions are not revoked when an account is set 미사용 (BP status change, admin
status change) yet — `admin_sessions.revoked_at`, a later piece of work — which is
why these 403s exist: such an account keeps a live session until it expires. 탈퇴
(`admin-withdrawal.service.ts`) does revoke them, so for it the 403 is a backstop.
`PATCH /auth/admin/me` and `me/email-availability` still do not check the status;
they close with the session revocation.

# Which BP's 공통코드 rows

Rows are stored per BP. A 플랫폼제공 group is always read from **the BP's own**
rows — copied at signup and by [BP에 적용], then renamed, reordered or extended
with BP전용 codes by the BP — whether or not the group is marked applied
(`is_bp_applied`, 2026-10-22; before that an unapplied group was read from the
platform originals). A BP that has no copy yet gets `[]` for that group, as on
[BP 공통코드 관리](/api/bp-code-groups.md). 플랫폼고정 groups are read from the platform
originals (`BP000000`), and so is every group when the BP is the platform BP.
Inactive or deleted groups and items are left out; order is `sort_order`, then code.

Three ways in, by who is asking (재영, 2026-10-13):

- **Before login** — `GET /public-code-items`, with **no BP at all**: the server
  always reads the platform BP (`BP000000`) (재영, 2026-10-14). It replaced
  `GET /public-bp-codes/{bpCode}/code-items`, whose callers all passed
  `BP000000` anyway, and which let anyone read any BP's codes without signing in
  (below). Before that it was `GET /code-items?bpCode=`, and before that
  `GET /code-items/platform-fixed`.
- **The account's own BP** — `login-info.codes`; re-read only with `login-info` (at login, or when its version moves).
- **Any BP the caller may see, after login** — `GET /bp-codes/{bpCodeId}/code-items`,
  by id like everything after login, with the stores route's rule
  (`AdminScopeService.bpStoresAccess`, 2026-10-21 — before that any signed-in
  user read any BP's BP전용 codes by walking ids): PM · PA any BP, BP · 가맹
  관리자 their own, a 직원 앱 token a BP where it has a joined, employed staff
  record. Any other BP — the platform BP included for a BP 관리자, who reads the
  platform codes through the public route — is 404 like a missing one; an admin
  account not in use is 403. A withdrawn BP still answers.

`groups` is optional on both routes: a comma list (or repeated parameter) of group codes, at
most 50, each in the `code_groups` format. Given, only those groups come back,
and a group that does not exist or is not in use comes back as `[]`, so a screen
can read `codes[GROUP]` without a check. An empty entry or a malformed code is
400. Without it, every group comes back, as before.

**The public route takes no BP on purpose.** When it took a BP code, anyone
could read any BP's renamed labels and BP전용 items without signing in, and BP
codes are sequential, so they could be enumerated. No pre-login screen needed
another BP, so the parameter went (재영, 2026-10-14). If one ever does — a
직원 앱 sign-up screen reached from an invitation, say — derive the BP from
something the caller holds (the invitation token), not from a code it types.

Both routes read the database on every call and send no cache header, and
관리자 웹 does not cache them either: a screen calls with `groups` when it opens
and gets current values (재영, 2026-10-13 — this replaced a 4-hour Next server
cache for the pre-login read).

# A platform user entering a BP

A platform account's `login-info.stores` is empty: it picks a BP, which 관리자 웹
opens in a new tab. `GET /bp-codes/{bpCodeId}/stores` gives that BP's store
selector and `GET /bp-codes/{bpCodeId}/code-items` its 공통코드; the tab of the
account's own BP copies what login gave instead. Browser data after login is
keyed by `bpCodeId`, which is why `login` and `login-info` both carry
`account.bp.bpCodeId`. The store list is every
undeleted store regardless of 운영 상태, name order, items shaped like
`login-info.stores`, unpaged (a selector, not a list screen). The BP is taken by
id, following the naming rule; the id comes from the BP list the screen picked it
from.

- **Who sees which BP's stores** (`AdminScopeService.bpStoresAccess`, 재영
  2026-10-14 — it is not a 플랫폼 관리자-only route any more):
  - an active PM or PA of the platform BP: any customer BP;
  - BP · 가맹 관리자: their own BP only — all its stores, not only the mapped ones;
  - 직원 앱: a BP where the account has a joined (`JOINED`), employed staff record.
  Any other BP answers **404, like a missing one**, so the route does not tell
  whether a BP exists. An admin account not in use gets 403 「사용할 수 없는
  계정입니다…」. This is reading a store list only — what a platform user may do
  inside a customer BP's stores will come from the target BP above once 점포
  moves to `@TargetBp()`; until then `canManageStore` still uses the own BP.
- An unknown or deleted BP, the platform BP itself, and an id outside
  `1..2147483647` are 404. A withdrawn BP still answers, since its records stay
  viewable.
- Both are current on every call; it is not part of the "next login" policy,
  because entering a BP is itself the moment the screen is drawn.

# 마이페이지 사업자정보 (S-UOJVUR)

BP 마스터(`roleTypeCode === 'BM'`) 전용 — `isBpMaster()`(`role-menu-rules.ts`)는 가맹 마스터(`FM`)도
포함해 여기 쓰면 안 된다. 그 밖의 권한은 모두 403. 2026-11-17 부터 상호명 · 사업자정보는 `bp_codes` 가
아니라 **그 BP 본사 점포(`stores.is_hq`)의 `store_business_profiles`** 에 있어, `BpProfileService` 는
본사 행을 읽고(`HQ_PROFILE_SELECT`) 저장은 `saveHqProfile`(`src/stores/hq-store.ts`)로 한다 — 플랫폼 BP
수정([BP masters](/api/bp-masters.md))과 같은 함수다. 응답 모양은 그대로(`tradeName` · `biz*`)이고,
본사 좌표 `latitude` · `longitude` · `isLocationApplied` 가 조회 응답과 저장 본문에 더해졌다(위도 · 경도는
함께; 하나만 보내면 400, 둘 다 생략하면 그대로, `null` 이면 지움. `isLocationApplied` 는 좌표 없이 혼자 보내도 반영되고, 생략하면 현재 값 그대로이며, 본사를 처음 만들 때만 사용으로 시작한다 — 2026-11-17 리뷰 반영). 이 세 칸은 「전체 치환」의 예외다 — 다른 선택 칸은 빼면 지워진다. 살아 있는 본사의 사업자정보가 없으면(BP 마다 본사가 있어야 하므로 불변식이 깨진 것) 조회는 빈 값으로 덮지 않고 500 이다. 저장하면 본사 점포명 · 주소 · 좌표도 같이 바뀌고 본사 운영
상태를 다시 정한다 — 운영 조건(사업자 인증 · 좌표 · BP 사용)을 잃으면 **묻지 않고 미운영으로 내려간다**
(2026-11-17 사용자 결정).

- **사업자등록번호 · 대표자명 · 개업일자는 검사만 먼저 하고, 실제 반영은 저장(`PATCH`)에서만 한다** — 점포
  사업자정보와 같은 두 단계(2026-10-22 사용자 결정, 「인증하자마자 바로 저장」하던 첫 버전을 고침).
  `POST .../business-verification`이 가입과 같은 `BusinessVerificationService.verify()`를 그대로
  불러 — 다른 BP · 점포의 중복 확인 → 국세청 진위확인 순서다. 중복이면 409, 불일치면 422, 국세청 장애면
  503. 성공해도 `bp_codes` 는 쓰지 않는다 — 10분짜리 토큰(`{verificationToken}`)만 돌려준다.
- `PATCH .../me/bp` 가 그 토큰을 `businessVerificationToken` 으로 받으면, `BusinessVerificationService
  .readToken()`으로 풀어(서명 · 만료 · 용도 중 하나라도 틀리면 400) 그 안의 세 값과 `bizVerifiedAt`을
  나머지 항목(상호명 · 대표자 연락처 · 대표자 이메일 · 사업장주소 · 업태 · 종목)과 **같은 트랜잭션**에 함께
  반영한다 — 화면이 보낸 `biz*` 값은 믿지 않는다(가입의 `signup()`과 같은 안전장치). 토큰 없이 보내면 그
  세 값과 `bizVerifiedAt`은 그대로 둔다. 상호명은 인증으로 바뀌지 않는다.
- 토큰을 받았으면 쓰기 직전 advisory lock(`pg_advisory_xact_lock(hashtext('stores:biz:<번호>'))`)으로
  번호별 줄을 세우고 중복을 한 번 더 본다 — 검사 시점과 저장 시점 사이에 다른 BP · 점포가 같은 번호로
  먼저 들어왔을 수 있어서다.
- **BP 자신의 번호와 그 BP 소속 점포(직영 · 가맹 가리지 않음)의 번호는 서로 중복으로 보지 않는다**
  (2026-10-22 사용자 결정, `PL-OCJOFP`). `isBizRegistrationNumberTaken()`/`verify()`의
  `excludeBpCodeId` 인자가 이 BP 의 본사와 소속 점포(`store.bpCodeId`)를 함께 뺀다 — 마이페이지
  재인증(`BpProfileService.requestVerification`)과 플랫폼 BP 수정이 넘긴다. BP 번호가 본사 사업자정보로
  옮겨져 검사는 `store_business_profiles` 한 번이다(살아 있는 점포, 플랫폼 BP 행 제외). 점포가 몇 개든 "그
  번호를 쓰는 살아 있는 점포는 전체에서 하나뿐" 규칙(`isNumberTaken`, 폐점 · 삭제 제외)은 그대로라, 다른 점포가
  같은 번호를 쓰려면 먼저 기존 점포를 삭제하거나 폐점해야 한다. 반대 방향(점포가 자기 BP 의 번호를 쓰는 것)은
  `isNumberTaken` 이 소속 BP 의 본사만 빼서 계속 된다. **DB 고유 인덱스(`bp_codes_biz_registration_number_key`)는
  칸과 함께 사라졌다** — 위 번호별 잠금 + 재검사가 유일한 보장이다.
- **그 밖의 항목(상호명 · 대표자 연락처 · 대표자 이메일 · 사업장주소 · 업태 · 종목)은 인증 여부와 관계없이
  `PATCH`로 바로 저장한다.**
- **`clearBusinessVerification: true`를 보내면 사업자등록번호 · 대표자명 · 개업일자 · `bizVerifiedAt`을
  전부 지운다**(2026-10-23 사용자 결정) — 점포는 저장 뒤 번호 · 개업일자가 고정이라 지울 수 없지만, BP
  자신의 사업자정보는 "다른 번호로 바꾸기"(재인증) 말고 "아예 지우기"도 된다. `businessVerificationToken`과
  함께 보내면 400(같은 저장에서 "새로 반영"과 "지우기"를 동시에 받을 수 없다). 구독 기록이 있으면 막아야
  하지만(사용자 결정) 구독 자체가 아직 없어(관련 테이블 없음, front `S-JHQQNR`「1차 범위 밖」과 같은 이유)
  지금은 검사하지 않는다 — 구독이 생기면 여기에 그 검사를 더한다. 플랫폼 BP 수정(`PUT /bp-masters/:id`)도
  2026-11-18 부터 같은 `clearBusinessVerification` 을 받아 똑같이 지운다([BP masters](/api/bp-masters.md)) —
  구독 검사도 그쪽에 함께 더한다.
- `updatedAt` 라운드트립으로 동시 수정을 가린다(`sameMillisecond`, `admin-profile.service.ts`와 같은
  패턴) — 그사이 다른 저장이 있었으면 409. **이 `updatedAt` 은 본사 사업자정보 행의 것이다**(2026-11-17,
  전엔 `bp_codes`) — 플랫폼 BP 수정이 같은 행을 고치면 마이페이지 저장이 409 가 된다. 저장은 `bp_codes` 의
  `updated_by` 도 올려 로그인 정보 버전(`me/login-info-version`)이 상호명 변경을 알린다. 검사만 하는
  `business-verification`은 저장이 아니라 `updatedAt`을 받지 않는다.
- 바뀐 항목마다 **본사 점포의 `store_change_histories`** 에 한 줄(`field` · `beforeValue` · `afterValue` ·
  `changedBy`, 5년 보존) — 값이 같으면 쓰지 않는다(설계 D5, 2026-11-17 사용자 확인. 전엔
  `bp_change_histories`). 좌표는 「위도 · 경도」 · 「위치 적용」, 상태가 바뀌면 「점포상태」 줄도 남는다. 예전의
  `note: '사업자 번호 인증'` · `'사업자 번호 인증 해제'` 구분은 점포 이력에 칸이 없어 없어졌다. 점포 관리는 본사를
  404 로 숨기므로 **이 이력을 읽는 화면 · 경로는 아직 없다**.
- `AuthModule`이 `BusinessVerificationService`를 직접 provider로 둔다(`AdminSignupModule`이 반대로
  `AuthModule`을 import 해 그 방향은 순환이 된다) — `NtsModule`도 같이 import 한다.

The BP to pick comes from `GET /bp-codes` (2026-10-19, 서비스 바로가기 「웨일ERP」의
BP 선택 팝업). Only an active PM or PA of the platform BP may call it
(`AdminScopeService.platformAdminAccess`): any other admin gets 403 「접근 권한이
없습니다…」, an account not in use 403 「사용할 수 없는 계정입니다…」, and a 직원 앱
token 403. It lists undeleted customer BPs — **사용 · 미사용 · 탈퇴 alike**, since
a withdrawn BP's records stay viewable and the stores · 공통코드 routes above answer
for it (200, proven by e2e) — newest first (`created_at` desc, then `bp_code_id` desc, the same order as
the BP 마스터 계정 list — 2026-10-29, was `bp_code` order), paged by the list rule. `withMaster=true`
keeps only BPs with an undeleted BM account (the BP 마스터 계정 list scope, so the popup count matches it);
absent or `false` filters nothing, because the front also calls this route to find the tab BP and the
current BP status, which must still open a BP without a master account. Any other value is 400. `keyword`
(trimmed, at most 50) matches 상호 or BP코드 as a case-insensitive substring,
with `%` and `_` taken literally (`containsText`).
`accountStatusCode` is the raw `ACCOUNT_STATUS` value; the screen labels it from
공통코드.
