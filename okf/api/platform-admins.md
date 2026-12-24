---
type: API
title: Platform admins
description: 관리자 웹 「플랫폼 관리자 관리」 — list, register, edit, delete and password reset of 플랫폼 마스터 · 플랫폼 관리자 accounts, judged by the menu's CRUD permission plus master and self protection; the first password only ever travels by mail.
tags: [admin, account, permission, mail]
status: draft
generated: { by: claude-code/sonnet-5.6, at: 2026-12-23T09:40:00Z }
sources:
  - id: platform-admins-service
    resource: ../../src/platform-admins/platform-admins.service.ts
    title: PlatformAdminsService (list · roleGroups · detail · histories · create · update · remove · resetPassword)
    last_modified: 2026-12-23T09:40:00Z
  - id: admin-password
    resource: ../../src/platform-admins/admin-password.ts
    title: temporary password issue · mail · unsent-flag clear — moved out of the service, shared with BP admins
    last_modified: 2026-11-13T07:05:00Z
  - id: platform-admin-mail
    resource: ../../src/platform-admins/platform-admin-mail.ts
    title: createPlatformAdminMail — the password-mail sender, or none without MAIL_* · ADMIN_WEB_URL
    last_modified: 2026-10-14T01:20:18Z
  - id: platform-admins-controller
    resource: ../../src/platform-admins/platform-admins.controller.ts
    title: /platform-admins routes, the menu permission per action (`/platform-admins`, MN000213 today) and the platform-account check
    last_modified: 2026-10-29T08:38:01Z
  - id: platform-admins-menu-url
    resource: ../../prisma/migrations/20261019144438_team1_menu_single_level_urls/migration.sql
    title: 1팀 메뉴 10개 url 을 한 단계로 (MN000213 /platform/system/admins → /platform-admins 등)
    last_modified: 2026-10-19T05:57:25Z
  - id: platform-admins-e2e
    resource: ../../test/platform-admins.e2e-spec.ts
    title: e2e on a real database — 401 · 403 (menu, BP, customer-BP PM, forced change) · list · detail · 409 · role group delete race
    last_modified: 2026-10-27T05:08:14Z
  - id: menu-permissions
    resource: ../../src/menu-permissions/menu-permissions.service.ts
    title: MenuPermissionsService.caller — the active caller's role type and role group (menu rights are the guard's)
    last_modified: 2026-10-21T01:46:17Z
  - id: menu-permission-guard
    resource: ../../src/auth/menu-permission.guard.ts
    title: '@MenuPermission(action, { platformOnly }) — 경로로 찾은 메뉴의 권한 · 플랫폼 계정 가드'
    last_modified: 2026-10-29T05:17:36Z
  - id: admin-web-url
    resource: ../../src/common/admin-web-url.ts
    title: ADMIN_WEB_URL — 관리자 웹 주소, the mail button target (one rule for every mail)
    last_modified: 2026-10-14T08:07:15Z
---

# What it covers

The 관리자 웹 menu MN000213 「플랫폼 관리자 관리」 (`/platform-admins` — the seed's
`/platform/system/admins` until `20261019144438_team1_menu_single_level_urls`, which moved it with
the front route; 관리자 웹 draws the menu and judges the screen by this url, so the two change together):
list S-YTKWGG, register S-FOJJKB, detail S-BRSPGB, edit S-CZGHBS, 계정 삭제
S-NLVXWJ and 비밀번호 초기화 S-XKYOND. It manages 1팀's `admin_accounts` rows
whose `role_type_code` is `PM` or `PA` **and whose BP is the platform BP**
(`bp_codes.is_platform`) — never BP-side accounts, and not a `PM` or `PA` role
wrongly given to a customer-BP account either — and a deleted
row (`is_deleted`) is gone from every route, detail included (404). So is a
`WITHDRAWN` one: this screen has no 탈퇴, and letting it reach a withdrawn row
would have an edit revive it as 사용 and write a history with no label for the old
status.[^platform-admins-service]

| Route | Menu permission |
|---|---|
| `GET /platform-admins` | 조회 — `{ items, total, inactiveCount }`, newest first. `inactiveCount` ignores the status filter (keyword and role still apply), so 「미사용 N」 shows even while only 사용 is selected |
| `GET /platform-admins/role-groups` | 조회 — the 사용자 권한 choices of 등록 · 수정 (a `PA` gets no `PM` group). `?purpose=filter` is the 목록 필터 「권한명」 list: every platform `PM` · `PA` group whoever calls, so a `PA` can filter the master accounts the list already shows (재영 2026-10-29). Any other `purpose` is 400 |
| `GET /platform-admins/:id`, `GET /platform-admins/:id/histories` | 조회 |
| `GET /platform-admins/login-id-availability?loginId=` | 등록 — `{ available }`. 등록 화면이 아이디 칸을 벗어나거나 Enter 를 칠 때 묻는다. 삭제한 계정의 아이디도 쓸 수 없다고 답한다. `:id` 보다 앞에 둔다 |
| `GET /platform-admins/email-availability?email=` | 등록 — `{ available }`, 이메일 칸을 벗어날 때 묻는다(BP 마스터 · BP 관리자와 같은 모양, 재영 2026-10-29). 소문자로 맞춰, 등록 409 와 같은 판정 — 지우지 않은 사용 · 미사용 관리자 계정(BP 쪽 포함)과 겹치면 false. 400 은 email 없음 · 이메일 형식 · 100자 초과. `:id` 보다 앞에 둔다 |
| `POST /platform-admins` | 등록 |
| `PUT /platform-admins/:id` | 수정 |
| `POST /platform-admins/:id/password-reset` | 수정 — `{ isMailSent, updatedAt }`. The reset moves `updatedAt`, so the detail screen saves its next edit with this value. It is always present |
| `DELETE /platform-admins/:id` | 삭제 |

# Three checks, in this order

Before any of them, the global guard has checked the admin session
(`admin_sessions`: not revoked, not expired) and the forced-change flag — an
account that has not yet changed an initial or temporary password gets 403
「서비스 이용을 위해 비밀번호를 변경해 주세요.」 here like everywhere else. The guard
does **not** read the account status: a 미사용, deleted or withdrawn account keeps
its session until `refresh` refuses it, at most an hour
([admin authentication](/api/admin-auth.md)).

**Menu permission first.** Every route carries
`@MenuPermission(action, { platformOnly: true })`
([admin authentication](/api/admin-auth.md)) — the menu is found by the controller path,
`/platform-admins`, which is MN000213's URL — whose guard reads the caller's role
group's `role_group_menus` row on every request, so a permission change applies
from the next request without a re-login.[^menu-permission-guard] It also refuses a
caller that is deleted or not `ACTIVE` (403 「사용할 수 없는 계정입니다…」) — the
session guard does not, so this is what stops a 미사용 admin inside that hour. Until
2026-10-20 the handlers called `MenuPermissionsService.assert` themselves, because
master protection needs the caller's role type back; now the controller hands the
service only `user.id`, and the service reads the role type with
`MenuPermissionsService.caller` — an active account, or the same 「사용할 수 없는
계정」 403 if it stopped between the guard and that read.[^menu-permissions]

**And the caller must be a platform account** — an active `PM` or `PA` **of the
platform BP** (`platformOnly`, judged by `isPlatformRole`, the rule
`AdminScopeService.isPlatformAdmin` applies for the other platform-only screens —
공지 · 문의 · 도입문의 · 알림 템플릿). Otherwise 403 「접근 권한이 없습니다…」. It
comes after the menu right, as it did in the handler. Nothing in the data stops a
권한 그룹 of a BP from being given the MN000213 row, and master protection reads
"not `PM`" as `PA` — without this, a BP account holding that row would manage
platform admins with PA's powers. Until 2026-10-15 the check looked at
`role_type_code` only, so a customer-BP account carrying `PM` and the `PM000001`
group passed it; now its BP must be the platform BP too.

**Both run before validation.** A guard runs ahead of pipes and the handler, so a
caller without the right — or a BP account — now gets 403 even for a malformed
body or query or an out-of-range id, where it used to get 400 or 404. A row that
does not exist was already 403 for it: that 404 comes from the service, which ran
after the old in-handler check as well. A caller with the right sees the same responses as before.

**Then master protection.** A `PM` account is edited, deleted and reset only by
a `PM`, and a `PA` can neither register a `PM` nor hand out a `PM` role group —
`GET /role-groups` already leaves `PM` groups out for a `PA` (only `?purpose=filter`, which no form submits from, lists them), and the server
refuses them anyway.

**The role group being given is locked, not just read.** Registration, and an edit that
changes the role group, take `SELECT … FOR SHARE` on that `role_groups` row inside their
transaction and only then check it is an undeleted platform `PM` · `PA` group. Deleting a
role group holds the row `FOR UPDATE` ([platform role groups](/api/platform-role-groups.md)),
so the two wait for each other: if the delete is first, the check runs after its commit and
answers 400 「플랫폼 관리자에게 줄 수 있는 권한이 아닙니다.」; if registration is first, the delete
waits and then reads the new admin too — moving it to the replacement with its 「사용자 권한」
history when one was chosen, or answering 400 「연결 사용자가 있어 대체 권한을 골라야 합니다.」 when
none was (the screen showed no linked users). Since 2026-10-27 registration runs the group,
아이디 and 이메일 checks inside its transaction (the password is hashed before it, to keep
scrypt out of the lock). The group is locked before any `admin_accounts` row — the delete
takes them in the same order.

The group an edit **leaves** is not locked. The delete of that group reads its linked admins
with `FOR NO KEY UPDATE` on their rows, so it waits for an uncommitted edit moving one away and then
leaves that admin out, instead of overwriting the chosen group with the replacement. An edit
that keeps the group locks nothing: a delete that moved the admin meanwhile raised its
`updatedAt`, so the edit's save answers 409 rather than putting it back in the deleted group.

Delete and reset judge a row they read earlier, so their write is an
`updateMany` that also requires the row to be undeleted and to still have the
`role_type_code` that was judged — a reset also the `email` it read, so a password
never goes to an address that was replaced meanwhile. If a PM promoted the target
or someone deleted it in between, zero rows match and the answer is 409 with nothing written — no
second `계정 → 삭제` history, no temporary password issued for an account that has
since become a master.

**Then self protection.** On your own account you edit basic information only:
role group and status are refused (403), and you cannot delete yourself or reset
your own password here (내 정보 does that).

# One active master must remain

Making a `PM` 미사용, demoting it to a `PA` group, or deleting it first locks
every active platform-BP `PM` row (`SELECT … FOR NO KEY UPDATE`) and counts the
others. A `PM` of a customer BP is not counted: it cannot use this screen, so it
is no master to fall back on (the `bp_codes` filter is a sub-select, so only
`admin_accounts` rows are locked). Two
masters demoting each other at once queue on the lock, and the later one re-reads
the first's change through its `WHERE`, so the count never reaches zero. The check
is 409, not a disabled button — the screen does not pre-empt it.

**`FOR NO KEY UPDATE`, not `FOR UPDATE`.** `admin_accounts.updated_by` is a
foreign key into the same table, so any edit that names a PM as its editor takes
`FOR KEY SHARE` on that PM's row. `FOR UPDATE` conflicts with it, and a count
waiting on one PM while that edit waits on another deadlocks (40P01, a 500).
`FOR NO KEY UPDATE` lets the key check through and still serialises the counts
against each other.

# Edits are compared, not overwritten

`PUT` carries the `updatedAt` the detail returned, and the update is one
`updateMany` that requires `updated_at` to fall in **that millisecond**
(`gte t, lt t + 1ms`). Zero rows means someone saved in between, and the answer
is 409 with nothing written. Do not "simplify" it to equality: the column keeps
microseconds and a JS `Date` only milliseconds, so a row written by an SQL default
— the seeded `whaleadmin` among them — would never match and every save would be
409. Writes through Prisma land on whole milliseconds and match either way. Each changed field becomes
one `admin_change_histories` row (이름, 연락처, 이메일, 소속 부서, 직책, 주소,
사용자 권한 as `name code`, 계정 상태 as 사용/미사용); unchanged fields write
nothing. Creation writes `계정 → 사용 · 권한`, deletion `계정 → 삭제`, a reset
`초기 비밀번호 → 초기화`. Every one of them is written in the same transaction as
the change it records — a reset is a security event kept five years, and an audit
row written after the commit could be lost to one failed write. Whether the mail
went out is not history: the unsent flag and `mail_send_logs` carry it. Passwords
are never written there.

# The first password only travels by mail

A registered account is `ACTIVE`, `PLATFORM_REGISTERED`, and its
`password_hash` is `'!'` — no password logs in (the same convention as the seeded
master). A 12-character password (upper, lower and digit, no look-alike glyphs, so
it always passes the new-password rule) goes into `temporary_passwords` as
`INITIAL` for one hour, and only the mail carries it; `mail_send_logs` keeps it
masked. A reset does the same with `RESET`, invalidates any unused earlier one,
and sets `password_hash` back to `'!'` so the old password stops working at once.
The status does not change, but the login lock is cleared (`failed_login_count = 0`,
`lock_expires_at = NULL`, 2026-10-28 재영): otherwise a locked account would answer
「로그인이 잠겼습니다」 to the very password it was just sent, and a 비밀번호 찾기
issued meanwhile would void it. It also sets the forced-change flag
(`is_password_change_required`), so **every session of the target is 403 from its
next request** (the change popup's message), and its next `refresh` revokes it for
good (401) unless the new password has already been used to sign in somewhere —
there is no password the old session could change against. Even then that refresh
only extends a session that stays 403 until the change is made. The reset itself
touches no 관리자 웹 session row; it revokes the account's 매장 프로그램 ERP sessions in the same
transaction ([POS authentication](/api/pos-auth.md)).

**Unsent until proven sent.** Registration and reset both write
`is_initial_password_unsent = true` inside their transaction, and only a mail that
went out clears it afterwards. A failed mail therefore needs no further write: the
account (or the reset) stays and the list shows 「초기 비밀번호 미발송」 — the way
to resend is another reset. If clearing the flag itself fails, the account wrongly
shows 미발송, which costs one extra reset; the opposite order would have let a
failed mail look delivered.

**Only the password that was mailed may clear it.** The clear requires the
temporary password it issued to be still valid (`invalidated_at IS NULL`). Two
resets at once — or a reset right after registration — issue A, then B (which voids
A); if A's mail goes out and B's fails, an unconditional clear by A would show the
account as delivered while the only working password never left.

Changing an account's email voids its live temporary passwords — used ones too — in the same
transaction: a password mailed — or being mailed — to the old address must not
stay usable by whoever reads that inbox. A used one counts: login takes a used temporary
password again until it expires, and the forced change accepts it, so filtering on
`used_at IS NULL` (as `invalidateTempPasswords` did until PR #163's review) let a stranger who
had logged in once from a mistyped address come back after the address was fixed — or after
a reset, which voids through the same function. Voiding one also turns 미발송 back on —
but only when the account has no usable password (`password_hash = '!'`, registered
or reset and not changed yet), because then that password was the only way in; left
off, the account would look fine while nobody can sign in. An account with a working
password whose only voided row was a 비밀번호 찾기 temporary password is left alone: a
「미발송」 there would invite a reset that locks out the password it still uses
(PR #163 review, 2026-10-27). The rule lives in one shared function,
`voidTempPasswordsForEmailChange` (`admin-password.ts`), used by 플랫폼 관리자 · BP 관리자 ·
BP 마스터 edits and 마이페이지.

**The clear locks the row before it checks.** It is a small transaction: lock the
`admin_accounts` row (`FOR NO KEY UPDATE`), then — in a new statement — check the
temporary password, read `updated_at`, and clear the flag. Reset and email change
write that row before they void a password, so once the lock is granted the next
statement sees the void. A single `UPDATE … WHERE EXISTS (…)` does not work: the
`EXISTS` is judged on the snapshot taken when the statement began, and after waiting
on the lock it still sees the password as valid.

**The reset hands back a new `updatedAt` only if nobody saved in between.** The
clear reads `updated_at` just before it writes. If that equals the value the reset
transaction read, the response carries the time after the clear. If not, another
admin saved while the mail was going out; the response keeps the older time, so the
screen's next save is a 409 instead of silently overwriting that save.

**What runs after the commit cannot fail the request.** Clearing that flag is the
only write after the transaction and the mail. If it fails it is logged as an
error (name and code, never the message — Prisma messages carry the arguments) and
the response still reports the account or the mail result — a 500 there would send
the screen to register again (and meet the login-id 409) or to reset again (and
void the password just mailed). The reset's `updatedAt` is then the one read inside
the transaction, which is still correct because nothing else was written; when the
clear does go through, it is the time after the clear — unless someone saved in
between (above). The stack is logged without its
first line, which repeats the message.

A failed SMTP send (the error carries a `code`) is logged by template code, error
name and code only: the SMTP message names the recipient, and `MailService` has
already logged it with the address masked. A failure before SMTP — a missing or
disabled template, an undeclared variable, a bad link — has no `code`, is not
logged by `MailService` and leaves no `mail_send_logs` row, so its message and stack
are logged here; those messages carry no address.

Logging in with the initial or reset password goes through `POST
/auth/admin/login`, which accepts the latest live `temporary_passwords` row,
records `used_at`, sets the forced-change flag and caps the session at that
password's expiry; the popup's `password-change` then sets the real password
([admin authentication](/api/admin-auth.md)).

**The mails carry a 바로가기 button to 관리자 웹.** Both templates declare the
button link `#{링크}` required. The api fills it with `ADMIN_WEB_URL`, validated
by the one rule in `src/common/admin-web-url.ts` that BP 회원가입 (`admin-signup`) and the 문의 답변 mail also
use: an http(s) address, https only in production, trailing `/` dropped, a sub-path kept.[^admin-web-url]
`EMAIL_PLAT_ADMIN_CREATE` and `EMAIL_PASSWORD_RESET` both send `링크: ADMIN_WEB_URL`.
An earlier draft made the link optional by migration and sent no button; it was
dropped on 2026-10-13 to match BP 회원가입, so the templates stay as seeded.

**Mail settings are optional; the api boots without them.** `PlatformAdminsModule`
does not import `MailModule`, which stops the boot when `MAIL_*` is empty — main
decided (PR #28) that an environment without mail must still serve everything else.
`createPlatformAdminMail` reads `MAIL_*` with `readOptionalMailConfig` and builds a
`MailService` on `createMailTransport`, as `AuthModule` does for the reset link.[^platform-admin-mail]
If `MAIL_*` or `ADMIN_WEB_URL` is empty there is no sender. Registration still
succeeds, nothing is mailed, a warning is logged, and the account stays
「초기 비밀번호 미발송」 — the same state as a failed mail. **A reset is refused with
503 before writing anything**: it would void the current password while the new
one could reach no one, and two masters resetting each other would leave nobody
able to sign in until the database is edited by hand. Half a mail setting, or an
`ADMIN_WEB_URL` that is not an http(s) address (or not https in production), still stops the boot: those are
mistakes, not absences.

# Not done here

- e2e (`test/platform-admins.e2e-spec.ts`) covers 401 without a token; 403 for a
  platform account whose role group has MN000213 switched off, a BP account, a
  customer-BP `PM`, and a forced-change account; the list leaving a customer-BP
  `PM` out and its detail 404; and a save with a stale `updatedAt` answering 409.
  It also saves 12- and 9-digit phone numbers through the `admin_accounts_phone_format`
  CHECK. Run it on a throwaway database only. The role-group races are in the same file
  but skipped unless `E2E_REAL_POSTGRES=1`: delete first → registration 400 and an edit
  into that group 400 (both through the API); an edit leaving the group → the delete leaves
  that admin out; a delete moving the admin → an edit keeping the group 409. Registration
  first → the admin moved with history simulates the registration by hand, so it pins the
  delete's order, not the registration's lock (the delete-first case does that). The other row locks (two masters demoting each
  other, the unsent-flag clear) have no test at all: proving them needs two
  concurrent connections on a real PostgreSQL — PGlite serialises everything on one
  session — as `test/stores-db.e2e-spec.ts` does behind `E2E_REAL_POSTGRES=1`.
- 아이디 requires a letter (`LOGIN_ID_PATTERN`), stricter than the CHECK, which
  also accepts digits only. Names are 한글 · 영문 2–20 in the DTO; the database
  checks only the length.

[^platform-admins-service]: PlatformAdminsService
[^menu-permissions]: MenuPermissionsService
[^menu-permission-guard]: @MenuPermission(action, { platformOnly }) — 경로로 찾은 메뉴의 권한 · 플랫폼 계정 가드
[^admin-web-url]: ADMIN_WEB_URL — 관리자 웹 주소, the mail button target (one rule for every mail)
[^platform-admin-mail]: createPlatformAdminMail — the password-mail sender, or none without MAIL_* · ADMIN_WEB_URL
