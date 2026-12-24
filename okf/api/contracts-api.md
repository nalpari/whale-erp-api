---
type: API Endpoint
title: Contracts API
description: GET /contracts (list), POST /contracts (근로계약서 초안 저장), GET /contracts/minimum-wage (지금 최저임금), GET /contracts/tax-free-limits (식대 · 자가운전보조금 비과세 상한), GET · PUT /contracts/:contractId (상세 · 임시저장 이어 쓰기), DELETE /contracts/:contractId (임시저장 삭제), plus GET /contracts/store-options for the 근무지 choice and /contracts/templates (작성 템플릿 저장 · 불러오기); admin tokens only, filtered by the admin scope. Status changes go through one transition table (contract-status).
tags: [api, contracts, nestjs, prisma]
status: draft
generated: { by: claude-code/opus-5.6, at: 2026-12-24T07:17:00Z }
sources:
  - id: contract-status-labels
    resource: ../../prisma/migrations/20261109165622_team3_contract_status_labels/migration.sql
    title: 근로계약 상태 표시 이름 · 문서 종류 한글(SIGNED_COPY 서명 완료본) · 서명 완료 · 서명 거절 알림 문구 (WHALEERP-659)
    last_modified: 2026-11-09T07:55:00Z
  - id: contracts-controller
    resource: ../../src/contracts/contracts.controller.ts
    title: ContractsController
    last_modified: 2026-12-09T01:35:04Z
  - id: contracts-service
    resource: ../../src/contracts/contracts.service.ts
    title: ContractsService
    last_modified: 2026-12-09T01:35:04Z
  - id: minimum-wage
    resource: ../../src/contracts/minimum-wage.ts
    title: 최저임금 공통코드 · 수습 중 시급 검사
    last_modified: 2026-10-30T07:40:00Z
  - id: minimum-wage-migration
    resource: ../../prisma/migrations/20261030145813_team3_minimum_wage_code/migration.sql
    title: 최저임금 공통코드 데이터 마이그레이션
    last_modified: 2026-10-30T07:40:00Z
  - id: tax-free-limit
    resource: ../../src/contracts/tax-free-limit.ts
    title: 비과세 상한 공통코드 · 식대 · 자가운전보조금 상한 검사 (WHALEERP-817)
    last_modified: 2026-12-09T01:35:04Z
  - id: tax-free-limit-migration
    resource: ../../prisma/migrations/20261209103219_team3_tax_free_limit_code/migration.sql
    title: 비과세 상한 공통코드 데이터 마이그레이션
    last_modified: 2026-12-09T01:35:04Z
  - id: contract-duplicates
    resource: ../../src/contracts/contract-duplicates.ts
    title: 계약 중복 검사 (WHALEERP-129)
    last_modified: 2026-12-04T07:46:37Z
  - id: contract-status
    resource: ../../src/contracts/contract-status.ts
    title: 계약 상태 전환 (WHALEERP-151)
    last_modified: 2026-12-07T01:35:11Z
  - id: contract-send
    resource: ../../src/contracts/contract-send.service.ts
    title: 근로계약 재발송 (WHALEERP-136 · 611)
    last_modified: 2026-12-07T06:02:44Z
  - id: contract-delivery
    resource: ../../src/contracts/contract-delivery.service.ts
    title: 근로계약 보내기 (WHALEERP-136)
    last_modified: 2026-12-07T06:02:44Z
  - id: contract-template
    resource: ../../src/contracts/contract-template.ts
    title: 근로계약서 조항 템플릿 (WHALEERP-131)
    last_modified: 2026-12-09T04:38:17Z
  - id: contract-files
    resource: ../../src/contracts/contract-files.service.ts
    title: 보낸 원본 · 처리 완료본 만들기 · 채우기 배치 (WHALEERP-131)
    last_modified: 2026-11-18T05:47:36Z
  - id: contract-response-dto
    resource: ../../src/contracts/dto/contract.response.dto.ts
    title: 근로계약 응답 DTO — 목록 statusCounts · staffJoinState · staffRetired · endReason, 상세 칸 · histories endReason
    last_modified: 2026-12-08T05:29:57Z
  - id: list-query
    resource: ../../src/contracts/dto/list-contracts-query.dto.ts
    title: ListContractsQueryDto
    last_modified: 2026-11-17T08:19:43Z
  - id: create-dto
    resource: ../../src/contracts/dto/create-contract.dto.ts
    title: CreateContractDto
    last_modified: 2026-12-08T05:31:56Z
  - id: admin-scope
    resource: ../../src/admin-scope/admin-scope.service.ts
    title: AdminScopeService
    last_modified: 2026-11-17T08:19:43Z
  - id: contract-store-open
    resource: ../../src/contracts/contract-store-open.ts
    title: OPERATING_STORE_WHERE · isOperatingStore · storeOperating · readSignStore — 운영 근무지 판정(운영 · 지움 아님 · 사업주 정보)과 409 STORE_NOT_OPERATING
    last_modified: 2026-11-18T07:58:05Z
  - id: my-contract-views
    resource: ../../src/contracts/my-contract-views.service.ts
    title: 직원 앱 근로계약 목록 · 상세 (WHALEERP-610)
    last_modified: 2026-12-08T07:18:14Z
  - id: contracts-menu
    resource: ../../src/contracts/contracts-menu.ts
    title: 근로계약 관리 메뉴 상수(CONTRACTS_MENU) — 서비스의 권한 재확인과 직원 목록 · 상세의 workDays 판정이 같이 쓴다
    last_modified: 2026-10-27T07:26:42Z
  - id: contract-terms
    resource: ../../src/contracts/contract-terms.ts
    title: 계약서 근무 조건 칸 · 변환 (관리자 · 직원 상세 공용)
    last_modified: 2026-10-27T07:06:44Z
  - id: my-contract-scope
    resource: ../../src/contracts/my-contract-scope.ts
    title: 직원 앱 「내 계약」 기준 (145 · 610 공용)
    last_modified: 2026-12-07T01:35:11Z
  - id: my-contract-documents
    resource: ../../src/contracts/my-contract-documents.service.ts
    title: 직원 앱 근로계약 파일 내려받기 주소 (WHALEERP-146 · 149)
    last_modified: 2026-12-07T01:35:11Z
  - id: contract-purge
    resource: ../../src/contracts/contract-purge.ts
    title: 퇴직자 근로계약 파기 contract-purge (WHALEERP-645)
    last_modified: 2026-11-03T07:54:27Z
  - id: contract-templates-service
    resource: ../../src/contracts/contract-templates.service.ts
    title: 근로계약서 작성 템플릿 저장 · 불러오기 (WHALEERP-816)
    last_modified: 2026-12-09T01:35:04Z
  - id: contract-templates-controller
    resource: ../../src/contracts/contract-templates.controller.ts
    title: ContractTemplatesController — /contracts/templates
    last_modified: 2026-12-08T02:26:54Z
  - id: contract-templates-migration
    resource: ../../prisma/migrations/20261208110641_team3_contract_templates/migration.sql
    title: contract_templates · contract_template_work_days (WHALEERP-816)
    last_modified: 2026-12-08T02:26:54Z
---

# What it is

`GET /contracts` returns `{ items, total, statusCounts }` per the list rules in
[Naming conventions](/conventions/naming.md): `page` (from 1), `pageSize`
(default 20, max 200), newest `created_at` first with `contract_id` as the
tie-breaker. Filters: `status` (repeatable — `?status=SIGNED&status=REJECTED`),
`storeName` and `staffMemberName` (case-insensitive substring), `storeIds` (picked stores — comma-separated, up
to 1000; a repeated key also works for a few, but the query parser reads only 1000 keys and drops the rest without a
400, so many ids go comma-separated as the 관리자웹 does — api #132 review; ids outside the scope drop silently) and `storeTypes` (`DIRECT` · `FRANCHISE` · `HQ` — API enum `StoreScopeType` since 2026-11-17: `DIRECT` means 직영 *other
than* the 본사 점포, which is also `DIRECT` in the database, and `HQ` the 본사 only; `matchesStoreScope`), all
ANDed and always inside the admin scope below. `storeIds` · `storeTypes` are what the 관리자웹 list's store filter
and the header store scope send (WHALEERP-326 · 133, 2026-10-22 — same shape as 점포 정보 관리 `GET /stores`).
An empty `storeIds=` (or an empty piece such as `storeIds=3,`) is 400, like `GET /stores`, so the 관리자웹 leaves the
parameter out for 「전체」 instead of sending it empty. Narrowing by `storeIds` · `storeTypes` never skips the ATT-30
consent condition — 본사 역할 still sees a 가맹 store's contracts only for 본사 제공 동의 staff, and none at a closed 가맹 store
(가맹 관계가 끝난 레코드에는 동의를 적용하지 않는다, ATT-30 v227 — [Staff members](/api/staff-members.md)). The condition is `hqVisibleWhere` in `src/admin-scope/hq-visible.ts`, shared with 로그인 후 홈 so both screens count the same contracts.[^contracts-service]

It also returns `statusCounts` — contracts per status (all eight, zeros included; WHALEERP-133, 2026-10-23): the same
conditions as the list with only the `status` filter dropped, so the store · store name · staff name filters apply and
the 가맹 contracts hidden from 본사 역할 (no 본사 제공 동의) are **not** counted. Counting them let a 본사 역할 narrow
to one 가맹 store with a single non-consenting 직원 and read that person's contract status from the counts, the first
leak of contracts that are otherwise treated as absent (list excluded, detail 404) — api #146 review. Whether ATT-30
(「hidden staff are counted, not listed」) allows store-level counts is waiting on 기획; if allowed, the hidden ones
come back into the counts. A contract whose status is empty (old rows) is not counted, so the counts can add up to
less than `total`. Each row also carries the 직원's current `staffJoinState` (`joinStateOf`,
the 직원 목록 rule — `draftAction` is what was decided at save and stays after the invitation expires or is
rejected) and `staffRetired` (재직 상태 퇴직; a 퇴직 예정 is false). The 관리자웹 status cell shows 「가입 대기 중」 ·
「소속 확인 중」 · 「퇴직」 from them. `renewalDate` is the 갱신 예정일 — for a 체결 완료 whose end date is today or later,
30 days before it, else null (`renewalDateOf` in `contract-renewal.ts`, the same rule as the 직원 상세 요약,
WHALEERP-156) — also null once it has a live 재계약, like the 갱신 예정 notice. `previousContractId` marks a 재계약 row.
`endReason` (WHALEERP-786) is the reason on the contract's latest 종료 history row, only while its status is `ENDED`:
`REPLACED` when a new contract replaced it (the cell shows 「계약 종료 · 새 계약으로 대체」), else null — other endings (퇴직 ·
관리자 종료 · 재계약 시작 · 탈퇴) and endings from before the column carry no reason yet. 잘못 올린 계약 **바로잡기** closes a 체결
완료 through the same 대체, so it is `REPLACED` too (2026-12-03 김민식 — the new contract takes its place); its row tells
itself apart by `fromStatus = SIGNED`. Labels:
`GET /enums/ContractEndReason`.

It is the first domain module after the samples were removed, so it is the
worked example `okf/index.md` used to lack.

# Traps

- **Admin tokens only.** The controller carries `@UserTypes('admin')`; 직원 근무 앱
  tokens get 403. Tokens come from 관리자 웹 login ([Admin authentication](/api/admin-auth.md));
  `test/contracts.e2e-spec.ts` stubs the session check instead.[^contracts-controller]
  403 texts are the shared ones in `src/auth/access-messages.ts` — an account that is not
  in use gets 「사용할 수 없는 계정입니다. 관리자에게 문의해 주세요.」.
- **「근로계약 관리」 menu permission comes first** (WHALEERP-592, 2026-10-21): every route carries
  `@MenuPermission`, path style — the menu is `/contracts` (MN000006). Reads (`GET` list · detail ·
  document URL) need read; `POST` · `POST /paper` need create; `PUT /:id` · `PUT /:id/paper` pass the
  guard with create **or** update, and the service asks again once it has read the status
  (`adminHasMenuAction`, 2026-10-21 김민식): finishing a 임시저장 needs create, re-sending a 수정 요청
  contract needs update. A save that **replaces** (closes) other contracts of the same 직원 needs update
  as well, on `POST` too — it changes existing contracts — and delete when one of them is a 임시저장,
  since 대체 deletes that row (`PATCH /:id/worker` as well; api #97 review, 2026-10-21 김민식). Without it
  대체 would be a way round `DELETE`. Replacing only 임시저장 closes nothing, so it needs delete alone — the
  same as `DELETE` then save (code-review). These are asked before the 409 `CONTRACT_IN_PROGRESS`, so an admin
  who could not replace never sees the other contracts' names · periods. Their 403 says why instead of the shared
  text — 「…기존 계약을 대체하려면 근로계약 관리 수정 권한이 필요합니다.」(「서명 완료되었거나 진행 중인」 when a 종이 계약
  등록 would end a 체결 완료, as the 409 says), and for a 임시저장 「…삭제 권한이 필요합니다 — 기존 작성 중 근로계약서를
  이어 써 주세요」(`PUT` · `PATCH /:id/worker`: 「삭제 권한이 있는 관리자에게 맡겨 주세요.」 — they are already editing another contract) —
  since the 관리자 웹 shows the 작성 button to them. All are 403 before anything is written;
  `PATCH /:id/worker` and `POST /:id/send` (재발송) need update; `DELETE` needs delete. No permission is
  403 before the service runs. The 관리자 웹 hides the same buttons (`ContractPermission`), mapping in
  `src/contracts/contracts-menu-permission.spec.ts`. On the shared DB (2026-10-21) 플랫폼 마스터 · BP 마스터
  have all four, 가맹 마스터 all but delete (so it cannot delete a 임시저장 any more). Being a path-form
  guard also makes `/contracts` an API permission address: 플랫폼 메뉴 관리 can no longer change
  MN000006's URL or give `/contracts` to another menu (409, [Platform menus](/api/platform-menus.md)) —
  moving it takes the controller path and a migration together. `src/auth/menu-permission-urls.spec.ts`
  pins both contract controllers to `/contracts`.
- **Every call is inside the 관리자 업무 범위** (PR #19 blocker, 2026-10-13 재영),
  through `AdminScopeService` — the same rules as the 직원 목록 and 퇴직 처리.
  A contract counts as out of scope when the admin does not manage its store,
  **or** the admin is 본사 역할 (BM · BA), the store is not 직영, and — for an
  existing contract — its 직원 has not given 본사 제공 동의: a contract is 직원
  개인 정보 (이름 · 번호 · 생년월일 · 임금), so it follows `hidesPersonalData`
  like the staff-level APIs (운영 정책 ATT-30). **A contract whose 직원 is known
  is judged by that 직원's consent; a store with no 직원 yet is judged per store**
(the consent is the 직원's account value — one per person since 2026-10-20 — and
a 직원 not yet joined has no account, so counts as not consented)
  (api #21 review, 2026-10-13 재영) — so the `contract.contractId` the staff list
  hands out on a consented 직원's row opens instead of answering 404. Out of
  scope means: the list leaves those contracts out (at a masked store it keeps
  only consented 직원's contracts, ANDed with the name and status filters),
  `GET` · `PUT` · `DELETE` of such a contract is 404 (as if it did not exist),
  and `POST` to such a store is the same 404 as a missing store — even when a
  consented 직원 works there, since a new contract has no 직원 to consent yet.
  `PUT` checks the current contract by its 직원's consent and, only when the
  store changes, the new store per store. Changing the phone also needs the
  store per store — otherwise an admin who sees the draft only by consent could
  send other numbers and read, from the 409 list (name · period), contracts of
  직원 who did not consent, or close them by 대체; that is 403 「휴대전화번호를
  바꾸려면 점포 직원 관리 권한이 있어야 합니다. 번호를 바꾸지 않았다면 다른 요청이
  먼저 고친 것이니 다시 열어 주세요.」 before anything is read (the wording covers a
  number another admin changed after the draft was opened, which looks the same
  here), and a phone changed between that check and the write is 409 (api #49 4th
  review). Even with the phone unchanged, such an admin cannot see or replace a
  contract of **another** staff record at the same store and phone: when the
  duplicate list holds one, it is 403 「이 점포에 같은 번호로 다른 직원의 근로계약이
  있습니다 …」 before the 409 that would show names (5th review — this path opens
  once 본사 제공 동의 is saved). Whether the store still exists and is
  not 폐점 is checked either way — a draft whose store closed after it was saved
  is 404 「근무지 점포를 찾을 수 없습니다.」 even when kept at the same store, so
  it cannot move on to 발송 대기 (api #21 재리뷰). A **new** 근무지 must also be
  운영 중 (WHALEERP-722; since 2026-11-18 the shared 운영 기준 `OPERATING_STORE_WHERE` — `OPERATING`, not deleted,
  with 대표자 · 사업자등록번호, see below): a new contract or a move to another store that is not 운영 중 is 400 「운영 중이고 사업자 정보(대표자 · 사업자등록번호)가 있는 점포만 근무지로 고를 수 있습니다.」, told only after the scope check so a store
  outside the scope stays 404. A contract already at a 미운영 store is left as
  it is — kept at the same store it is still saved (2026-11-17 김민식), but since 2026-11-18 it is not sent (409
  `STORE_NOT_OPERATING`, below).
  `GET /contracts/store-options` lists 운영 중 stores only (the same `OPERATING_STORE_WHERE`). An account that is deleted, inactive or unknown gets 403
  on the list (`getManageableStores` is null).[^admin-scope]
- **The BP is the tab's, not the account's** (WHALEERP-618, 2026-10-29). Every
  관리자 웹 route here (`ContractsController` and `ContractSendController`'s
  send · end) takes `@TargetBp()` — the guard reads `X-Bp-Code-Id`, which front
  puts on from `/bp/{bpCodeId}/contracts…` — and passes it to every
  `AdminScopeService` call (`getManageableStores` · `canManageStaffAt`). A BP or
  가맹 account gets its own BP (another BP in the header is the guard's 403), so
  nothing changes for it. A platform account (PM · PA) works on every store of the
  chosen customer BP. A platform account **without** the header lands on its own
  platform BP, which has no stores — `ContractsService.checkTargetBp` answers 400
  「근로계약을 볼 BP 를 골라 주세요.」 before any scope check (one `bp_codes` read,
  platform callers only; a platform BP in the header is already the guard's 404, so
  a platform target means the header was missing). It runs first on each route, so a
  body that would fail the service's own checks still gets the 400; DTO validation
  comes before it. The service methods take `bp` as an optional last argument
  (absent = the account's own BP, the pre-618 behaviour), so callers and unit specs
  kept their shape. The 근무지 dropdown moved here for the same reason
  (`GET /contracts/store-options`, WHALEERP-638): as `GET /stores/options` it had
  no menu permission, so the guard set no tab BP and a platform account saw no
  근무지 and could not write a contract.
- **Store names cost a second query.** `stores` is 1팀's table and has no
  Prisma relation to `contracts`, so `include` cannot reach it. A `storeName`
  filter first looks up matching `store_id`s (no match → `storeId: { in: [] }`,
  an empty page, not an error); names for the page are read in one
  `store.findMany` over the page's ids. Each row also carries `storeIsHq` (the 본사 점포, `stores.is_hq`) so the
  screen shows 「[본사] 상호」 like the 근무지 선택칸 (WHALEERP-726 · 750, 2026-11-19); a missing store is false.
  The `storeName` search follows what is shown (`storeNameWhere`): 「[본사] 도레미」 finds 본사 점포 whose name holds
  「도레미」 (and any store literally named so), 「[본사]」 alone every 본사 점포, 「본사」 alone both names holding 본사 and every 본사 점포; anything else is a
  case-insensitive name part as before.
- **`status` arrives as a string when there is one.** The query parser only
  makes an array for repeated keys; the DTO's `@Transform` wraps a single value
  so `@IsEnum({ each: true })` sees an array.[^list-query]
- **`wageAmount` is always 시급**, whatever the `employmentType` (decided
  2026-10-12 재영). 월급 is computed from hours — see
  [Team 3 physical schema](/domain/team3-physical-schema.md).
- Dates (`startDate`, `endDate`) go out as `YYYY-MM-DD`; timestamps as ISO 8601.

# Saving a draft: POST /contracts

**성별 · 외국인 여부** (WHALEERP-125 「본인 대조」, 2026-10-16). `gender` (`MALE` · `FEMALE`)
is required from 초안 저장 on (임시저장 may leave it out) and `isForeigner` is a
boolean that defaults to `false` (내국인). They are kept in
`contract_parties.entered_gender` · `is_foreigner` (migration
`20261016133630_team3_contract_party_gender_foreigner`; rows made before it are
내국인 with no 성별 — only a 임시저장 can be edited today, so 발송 대기 · 서명 대기 contracts
keep that until the 「날인 전 근로자 정보 수정」 route (WHALEERP-125 · 126) lets the admin fill
them; 본인 대조 is not wired before that). With name · phone · 생년월일 they are what the 직원's own
sign-up values are compared with before 날인 — there is no 본인인증, and a
mismatch never rewrites the contract (ACC-22's 「본인인증 값을 쓴다」 is dropped).

It writes the contract (in its sent status — see Sending: `PENDING_SEND` for a 가입 초대,
`PENDING_SIGNATURE` when the number has an account), `contract_parties` (entered name ·
phone · birth date · `gender` 남 · 여 · `isForeigner`), one `contract_work_days` row per weekday and the first
`contract_status_histories` row (`actor = ADMIN`), hung on a 직원 레코드: the
newest **not-joined** record at that store with that phone **and the same
name** (trimmed, NFC — `name` is normalized on input) if there is one (its job · 고용 형태 are overwritten with the form's),
otherwise a new
미가입 record (`join_status = DRAFT`) made in the same nested write. Reusing
keeps one record per person per store — before, every draft made another one,
and a later 가입 연결 could have tied one account to two 재직 records. A
different name means the number may have passed to someone else, so that
record is left alone — rewriting it would rename the earlier person and file
their past contracts under the new one. A record that has retired or is due to retire is never reused either — someone who comes back after leaving gets a new record and a new 근로계약서, whatever the old record and its contracts hold (2026-10-19 김민식, api #65 review). A record that lost its contracts to the
대체 is deleted either way, whether the new contract reuses a record or makes one. With `isTemporarySave: true`
the contract and that first row are 임시저장 (`DRAFT`) and nothing is sent.

**재계약** (WHALEERP-156, 2026-10-26 김민식): `POST /contracts` with `previousContractId` — the contract it follows,
in the 관리자's scope (404 · 403), 체결 완료 or 종료 by the daily batch from 체결 완료 (`SIGNED_ONCE` — not one closed by 대체; else 409), with no 재계약 that went through 체결 yet
(else 409, so one contract never gets two signed successors — a 재계약 still in progress is asked about by the
duplicate check like any other in-progress contract, `CONTRACT_IN_PROGRESS` with `replaceContractIds`), at the same store and phone
(else 400). It is stored in `contracts.previous_contract_id`. The previous contract's 직원 row is locked before its
재직 is read, so a 퇴직 확정 cannot slip in between.
- **연장** — the 직원 is 재직 (not 퇴직, no 퇴직일 set): the new contract goes on **that same record**, even a 가입 완료
  재직 직원 (the 재직 직원 409 below skips that record). A 가입 완료 record is not
  run through 초대 유형 판별 (it would always be 「이미 재직 중」) and its name and phone are not overwritten — only
  직무 · 고용 형태 follow the contract, like 이어 쓰기; 초안 저장 sends it to the app (서명 대기). Continuing such a 임시저장
  (`PUT`) skips 판별 the same way.
- **The previous contract must be the record's latest 체결** — a 체결 완료 on that record starting after it is 409
  (「더 최근에 체결한 근로계약」): otherwise the batch would close only the old one and the current 체결 완료 would stay
  beside the new contract (api #157 self-review). When the previous contract has no 시작일 (old row), only a 체결 완료
  that has one counts as later — two old rows without dates do not block each other (api #157 review).
- **Without `previousContractId`** — sending a new contract to a 가입 완료 재직 직원 at that store is itself a 재계약
  (WHALEERP-130, 2026-10-26 재영): the save picks the latest contract that went through 체결 (`SIGNED_ONCE`, latest
  시작일 · id, an empty 시작일 last — `employedRenewalOf`) of the 재직 record at that store and phone — a 가입 완료 one,
  or a 가입 전 one with the same name (a 종이 계약 signed before 가입; the name rule of reusing a 가입 전 record) — and
  continues as above. A record with a 퇴직일 set is not linked this way (api #157 review). A 가입 완료 record with no such contract but an in-progress one stays 409 — the 재직 직원 409. A 가입 완료 재직
  record with **no contract left at all** (and the only 가입 재직 record on that number) — every one ended before signing (the admin's [종료], WHALEERP-800, 거부, 만료,
  대체) — takes the new contract on that record instead (WHALEERP-801, 2026-12-07 김민식 결정): not a 재계약
  (`previousContractId` null), sent to the app (서명 대기) like any 가입 완료 직원. Without this there was no way to write
  a new contract for them — no 체결 to renew, nothing to continue. A record with a 퇴직일 set is not used. `checkNotEmployed`
  decides it from the same lookup (`attachIdle`, create only — not 바로잡기 or 다시 올리기).
- **The 재직 직원 409 says whose number it is and what to do** (WHALEERP-801, 2026-12-04 협의, `checkNotEmployed`).
  Before it was one sentence for every path, 「이 점포에 같은 번호로 재직 중인 직원이 있습니다.」, and the admin could not
  tell which 직원 or what next. Now 「이 번호는 이 점포 재직 직원 {이름}의 번호입니다.」 plus what to do, chosen by the path
  **and that 직원's contracts** so following it never ends in the same 409 (2026-12-07, code-review #344):
  수정 요청 고쳐 쓰기 and 근로자 정보 수정 (`PUT` on 수정 요청, `PATCH …/worker`) 「다른 직원의 번호로 바꿀 수 없으니 번호를
  확인해 주세요.」; otherwise, if that 직원 has an in-progress contract, 「그 직원에게 진행 중인 근로계약이 있으니 그 계약
  상세에서 이어 쓰거나 종료해 주세요.」 (the item's 「상세에서 [새 계약]으로 작성」 for 새로 작성 was dropped — [새 계약] needs a
  체결 contract; 2026-12-07 김민식); otherwise 임시저장 이어 쓰기 (`PUT` on 임시저장) of a 직원 with no 퇴직일 「이 임시저장을
  삭제하고 [근로계약서 작성]에서 새로 작성해 주세요.」 (a new save then renews or takes the empty record); anything else
  (a 직원 with a 퇴직일, 바로잡기, 다시 올리기, two 가입 재직 records on the number) 「그 직원의 근로계약 상세를 확인해 주세요.」.
  The name is shown only when the admin can see that 직원 — 점포 단위 범위, or the 직원 agreed to 본사 제공; otherwise 「이 번호는 이 점포 재직 직원의 번호입니다.」
  (ATT-30). Still 409, no code.
- **재입사** — the 직원 is 퇴직 (or a 가입 전 직원 with a 퇴직일 set): a new record as below, linked to the old one, and
  the contract still stores `previousContractId`. A 가입 완료 직원 who is only 퇴직 예정 is still 재직 on that record, so
  it stays 409 until the 퇴직 is final.
- A 재계약 keeps its phone on `PATCH …/worker` too (400), like `PUT`.
- A 재계약 임시저장 keeps its store and phone on `PUT` (400 otherwise — the link would point at someone else's
  contract), and sending it is 409 once the 직원 has a 퇴직일 (임시저장 is still allowed).
- The detail carries `renewedBy` (the 재계약 of this contract that went through 체결, else null — the screen hides 「새
  계약」; a 재계약 still in progress is not counted, a new one asks to replace it on save) and
  `staffJoined` (whether a 거부 · 만료 재발송 goes to the app or as a 가입 초대).
- **직무 · 고용 형태 move when the contract starts** (2026-10-27 김민식). Each contract keeps its own 직무
  (`contracts.job_title`, migration `20261027153411_team3_contract_job_title` — existing rows filled from the record)
  and 고용 형태 (`employment_type`); the 직원 레코드 holds the current ones. Saving a 재계약 (임시저장 · 발송, `POST` or
  `PUT`) does not touch them on the record (a 가입 전 record still gets name and phone) — before, the 직원 목록 · 상세
  switched to the next contract's values at once and kept them after a 거부 · 만료. Saving any other contract writes
them only to a record with no contract that went through 체결 (`recordTermsFree` — otherwise the daily batch would put
the effective contract's values back every night; api #157 code-review). When a contract becomes 체결 완료
  (날인 · 종이 계약 등록) and has already started, `applyStartedTerms` copies them to the record — unless a 체결 완료
  that started later is already in force (an old 종이 계약 uploaded late does not overwrite current terms). The daily
  batch keeps the record on the latest started contract of that record that went through 체결 (`SIGNED`, or `ENDED` by
  the batch — any contract, not only 재계약; a tie on 시작일 goes to the larger id, the same rule as
  `applyStartedTerms`), so a 재계약
  signed ahead of its 시작일 is copied on that day. The detail and the 직원 앱 contract show the contract's own 직무 ·
  고용 형태 (the record's only for old rows with an empty column).
- The 직원 목록 · 상세 「latest contract」 skips an extension 재계약 (previous contract on a 재직 record with no 퇴직일)
  that is 임시저장, 거부, 만료 or 종료 without 체결 (`NOT_IDLE_RENEWAL`), so the running previous contract and its 갱신
  예정일 stay visible (api #157 review). A 재입사 재계약 (previous contract on a retired record) is never skipped — it is
  the new record's only contract.
- The previous contract is not replaced (it is left out of the duplicate check, also when a 재계약 임시저장 is
  registered as a 종이 계약 through `PUT`) and not changed: once the new
  contract is 체결 완료 and its 시작일 has come, the daily batch moves the previous one to 종료 — its end date is kept
  ([Employment contract batch](/api/employment-contract-batch.md)).
- **시작일** (2026-10-26 김민식 · 재영 확인): a 재계약's 시작일 must be at least a day after the previous contract's
  시작일 (400 「재계약 시작일은 직전 계약 시작일(…) 다음 날부터입니다.」, on `POST` and on `PUT` of a 재계약 임시저장; not
  checked while 시작일 is empty). Past that it may overlap the previous contract — a 기간의 정함이 없는 contract whose
  시급 changes, or a mid-term change — since the batch closes the previous one on the new 시작일. This is what tells a
  재계약 apart from the same contract sent again. Without `previousContractId`, a **종이 계약** for a **가입 전**
  record that does not start after the contract `employedRenewalOf` found is not taken as a 재계약 but as the same
  paper uploaded again: it falls through to the 체결 완료 overlap check below (a 가입 완료 record only gets new
  contracts as 재계약, so it is 400).

**A 재입사 record points at the one before it** (WHALEERP-615, 2026-10-22 김민식). Every save that writes a
가입 전 record — `POST`, `PUT` (이어 쓰기 · 종이 계약 등록), `PATCH …/worker` — sets
`staff_members.previous_staff_member_id` (`previousRecordOf`) to the same person's latest-retired record at
this store: one with `retired_date` set (퇴직 or 퇴직 예정) and **the same name** that is either the account's record
when the number has an account (looked up here the same way as 초대 유형 판별 — a 임시저장 does not run 판별) or a
가입 전 record with the same number. A different name may be someone who took over the number, so it is not linked —
the same rule as reusing a 가입 전 record (api #136 review). None found → null. A record being re-saved never links to
itself or to any record that already leads back to it (`linkedRecords`, one recursive query), and a record that is
itself 퇴직 or 퇴직 예정 keeps its link (it is a past 재직 기간). It is looked up again on every save because 이어 쓰기 and
근로자 정보 수정 change name and phone; a 가입 완료 record is left alone (its name and phone are account values). The
old record keeps its own 입사일 · 퇴직일 · contracts · 명세서 — each 재직 기간 stays on its own record, and the
직원 상세 walks the link ([Staff members](/api/staff-members.md)). A 계약 기간 end without 퇴직 is a 연장 on the same
record; to treat a gap as 재입사 the admin retires the record first — the system does not judge gaps. Records made
before the column are not back-filled.
A 퇴직 예정 record counts as a previous record. If its 퇴직 is later cancelled, the new record still points at it
— left as is (2026-10-23 김민식): it only happens to a 가입 전 직원 (a joined one cannot get a new contract while still
재직), and the admin has to clean up the second record anyway.

**임시저장 needs only the 직원 레코드 칸 and the store.** `contractMethod` may be
left out too. `contracts` keeps NOT
NULL on its keys only, so with `isTemporarySave` every contract field may be
left out and is stored as NULL; a value that *is* sent is validated the same
way (a 만 19세 check runs once both dates are present). `name` · `phone` ·
`jobTitle` · `employmentType` · `storeId` stay required because
`staff_members` still has NOT NULL on them — and the 요건 itself (운영 정책
CTR-02, 재영 2026-10-13) lists 이름 · 휴대전화번호 · 근무지 · 직무 · 고용 형태
as the fields a 임시저장 needs, since 고용 형태 is a value of the 직원 레코드
the save creates. The list response types the
contract fields as nullable for the same reason. `workLocation` (근무 장소,
≤ 200 chars — 관리자 웹 fills it with the 근무지명 when a 근무지 is picked and the
관리자 may edit it; omitted (null) means that day's 점포명 at 발송 · 날인 — an empty string is kept as is, front #250) is optional on both, and so are the api #12 칸 — 식대 ·
자가운전보조금 · 육아수당 (원, 0 이상), 월 기본시간 · 월 고정 연장근로 · 기본시간 중 야간근로 ·
휴일근무 · 월간 추가 휴일근무 (시간, 0.5 단위, ≤ 9999.5 for `numeric(5,1)`;
the two 휴일근무 칸: 화면(front #15)에서는 받지 않는다. 칸은 남아 있다 —
2026-10-14 재영) and
연차휴가 · 퇴직금 조항 (≤ 1000 chars); `GET` returns them, hours as numbers.
**월 기본시간 (`baseHours`) is the exception for 정직원**: a `FULL_TIME` save
that is not a 임시저장 must send it, and any value sent — whatever the
employment type, 임시저장 included — must be ≥ 1 and in 30-minute steps; a
missing or wrong value is a 400 with the single message 「월 기본시간은 1 이상,
30분(0.5시간) 단위의 시간입니다.」 (2026-11-10 사용자 지정). 관리자 웹 fills 209 by
default. Only create and update check it: a 정직원 contract already saved
without it is sent again as it is — the resend of 서명 요청 전 · 직원 서명 대기
and of 서명 거절 · 계약 기간 만료, and the 근로자 정보 수정 (`PATCH
/contracts/:id/worker`, whose DTO has no `baseHours`) that re-sends it.
The 재직 확인, the duplicate checks, 초대 유형 판별 and the writes run in one
transaction under a transaction-scoped advisory lock on `contracts:{phone}`
(`lockPeople`) — per person, not per store, because 초대 유형 판별 looks at the
number's account whatever the store — so a double click or two overlapping requests
for the same person cannot both pass the checks before either writes; a
failure leaves nothing behind. `PUT` takes the same lock. `created_by` is the
token's `sub`. Returns `201 { contractId, staffMemberId, status, draftAction }` — the status after saving and what
the system actually did, so the 관리자웹 can say it (WHALEERP-132): `null` when nothing was sent (임시저장, 종이 계약
등록 of a 가입 완료 직원). A 종이 계약 등록 of a 가입 전 직원 sends the 가입 초대 · 소속 추가 확인 요청 (WHALEERP-803 —
see the paper section) and answers it like a send. When it sent, the channel is the same `channelOf` the send used: the 가입 초대 알림톡 is `SIGNUP_INVITE`; the
app path is `IMMEDIATE_SEND` for a joined 직원 (app notice, whatever 초대 유형 the contract was first sent with),
otherwise 소속 추가 확인 · 복귀 확인 (the 소속 추가 확인 요청 went out; the contract waits in 발송 대기 until the 직원
accepts — see below) — or `null` for an old contract with
no 초대 유형 and a 가입 전 직원 (no account to notify, nothing went out). If `dispatch` reports it sent nothing (another request —
발송 대기 종료, 재발송 — expired the invitation between the commit and the send), the save reads the contract's
status again and answers it with `null`; when it sent, nothing is read again. If that re-read fails it answers 502
`SEND_UNCONFIRMED` (the save is done — the screen reads the 상세 again instead of saving again; answering the
computed status could call an 종료 contract 서명 대기, api #146 re-review). It can differ from the `draftAction` stored on the contract (a 종이 계약 keeps its 판별 value; a joined
직원 keeps the first one). `PUT` (이어 쓰기) and `PATCH …/worker` answer the same shape.[^create-dto]

What it refuses, before writing:

- **400** — 만 19세 미만 on the contract start date (운영 정책 ACC-22; birthday
  counts), end before start, the same weekday twice, a shift that ends before
  it starts, a break given on one side only or outside the shift, a
  주휴일 that does not fit the week or 수습 that breaks its rules (both below),
  times off the 30-minute grid, `contractMethod: PAPER` outside 임시저장 (종이 계약 has its own route, below), a date
  that is not a real `YYYY-MM-DD` (`IsDateOnly` — `2026-W01` used to pass
  and turn the age check into NaN, a 500), an integer above 2147483647
  (`storeId`, `wageAmount`, 수당 — the column would 500).
- **404** — the store is missing, deleted, `CLOSED`, or outside the admin scope.
- **400** — the store is not 운영 중 (미운영, or 운영 without 대표자 · 사업자등록번호 — `OPERATING_STORE_WHERE`, WHALEERP-722): 「운영 중이고 사업자 정보(대표자 · 사업자등록번호)가 있는 점포만 근무지로 고를 수 있습니다.」
- **409** — someone with the same phone has **joined** (`join_status = JOINED`)
  and is `EMPLOYED` at that store (the mockup's 「이 점포 재직 중 → 차단」,
  decided from records alone). Records not joined yet are ignored: they are
  created with the schema default `EMPLOYED`, and one left behind by a rejected
  or expired contract would otherwise block that person at that store for good.
- **409 `CONTRACT_IN_PROGRESS`** — the same phone already has a contract in
  progress (임시저장 · 발송 대기 · 서명 대기) at that store. The body carries
  `code` and `contracts: [{ contractId, status, name, startDate, endDate }]` (the
  staff member's name and the period, so the 화면 shows whose contract it is); the 화면 asks 「기존 근로계약을
  대체하시겠습니까?」 and resends with `replaceContractIds` naming **all** of them (up to
  200 — 체결 완료 pile up when the same number is rehired). Then a
  임시저장 is deleted (rows, as in DELETE) and 발송 대기 · 서명 대기 are closed as
  `ENDED` with an `ADMIN` history row carrying **`end_reason = REPLACED`** and **`replaced_by_contract_id`** — the
  contract that replaced it (WHALEERP-786). `PUT` and `PATCH /:id/worker` know it already (the contract being
  edited); `POST` closes the old ones before it creates the new contract, so it writes the reason first and fills
  the id right after the create (`linkReplacement`). The FK is `ON DELETE SET NULL`: when the replacing contract is
  deleted later (a 임시저장 deleted, replaced in turn, or purged with its record), the reason stays and only the link
  goes. Likewise when the replacing 임시저장 later moves to another 근무지 or 번호 (`PUT`, `PATCH /:id/worker`), the links to it
  are cleared before that save's own 대체 (`unlinkReplacement`) — 「새 계약 보기」 must not lead to another store's or
  person's contract; a list that changed meanwhile is asked
  again. The `SENT` invitations of the replaced contracts' records become `EXPIRED` — a link
  must not lead to an ended contract, and a retiring or differently named record is not
  reused, so the next send would not close them (api #65 re-review). Each contract is row-locked (`FOR UPDATE`, before its child rows —
  the order `DELETE` uses, so the two cannot deadlock) and read again; if its
  status, store or phone changed after the list was made (a `PUT` moved it to
  another number, a `DELETE`), or the conditional delete · close touches 0
  rows, it is a 409 and nothing is written. Records left with no contract are
  deleted.[^contract-duplicates]
- **No cross-store 근무 시간 check** (WHALEERP-797, 2026-12-04 김민식 결정). Until then a 초안 저장 was 409
  `WORK_TIME_OVERLAP` when a contract of the same phone at another store (발송 대기 · 서명 대기 · 체결 완료) worked the
  same weekday at overlapping times (운영 정책 CTR-26, 2026-10-13; the overlapping 요일 · 시간 in the body since
  WHALEERP-744). It is gone everywhere — 저장, 이어 쓰기, 근로자 정보 수정, 거부 · 만료 재발송 and the detail's
  `canResend` — with no exception for stores of the same 사업자. Nothing else relied on it: the 근무스케줄 overlap
  exclusion and the 출퇴근 overlap check are per 직원 레코드 (one per store), 급여 is per store and contract, and the
  직원 앱's open 출근 is per account, so one person still cannot be checked in at two stores at once. What it no longer
  catches is an entry mistake, or two contracts of the same 사업주 whose hours the law adds up. It also closes the
  probing leak the 409 had (entering 월~일 00:00~23:30 for any phone returned that person's 근무 at other stores).
  Manyfast(CTR-26) was not asked to change (2026-12-04 지시).

**주휴일 is chosen by the admin** (노무사 확인 2026-10-14, 질문 4 — 주휴일은 특정
요일로 정해야 한다; until then it was always NULL, 2026-10-08). `weeklyHoliday` is
one weekday. When 주 소정근로시간 — end − start − break, summed
(`weeklyMinutesOf`) — is 15 hours or more it is required (400 「주휴일을 골라야
합니다.」, not on 임시저장) and must be a day that is not worked (400); under 15
hours 주휴 does not apply (운영 정책 PAY-02) and sending one is a 400. Working all
seven days with 15 hours or more therefore cannot be saved as 초안 — no day is
left for it.

**급여 지급 방식 and 수습** (데모 확인 2026-10-15). `payMethod` is `ACCOUNT`
(계좌) or `CASH` (현금), required unless 임시저장. `probationMonths` (1–3) and
`probationWageReductionRate` (%, 0–10) go together or not at all (the DB CHECK
`contracts_probation_pair` too). 수습 is only for 정직원 whose contract runs a
year or more (end ≥ start + 1 year − 1 day) or has no end date (노무사 확인
2026-10-14, 질문 19). `GET` returns all three.

**최저임금 90%** (WHALEERP-595, 2026-10-30 김민식 — 최저임금은 공통코드 하나로, 별도 테이블 없음,
시행일마다 행을 늘리지 않고 값을 매년 고친다). With 수습 and 시급, `POST` · `PUT` (임시저장 too) check
that 수습 중 시급 — `round(wageAmount × (100 − rate) / 100)` — is at least 90% (원 미만 올림) of the
**current** minimum wage: 공통코드 `MINIMUM_WAGE` · 상세 `HOURLY` (플랫폼고정, BP000000 원본), 코드명 =
시급 in 원, digits only (`10320`; `src/contracts/minimum-wage.ts`). The contract's `startDate` does
not matter — a contract that started earlier (e.g. a late 종이 계약) is checked against today's value,
and until the value is updated in January the previous year's applies (accepted by 김민식). Below it →
400 「수습 중 시급은 최저임금의 90%(9,288원) 이상이어야 합니다.」 (the 원 amount is that floor). If the
code is missing (or deleted), 사용 중지 (상세 or 그룹), or its 코드명 is not a number ≥ 1, saving such a
contract is 400 with that cause (임시저장 is still saved — a setting problem should not lose a draft; 초안 저장 checks again) — 「최저임금 공통코드(MINIMUM_WAGE · HOURLY)가 없어 / 사용 중지되어 /
의 코드명이 숫자가 아니어서 수습 중 시급을 확인할 수 없습니다. 플랫폼 관리자에게 문의해 주세요.」 — so the
check never turns off silently. Without 수습 or 시급 the code is not read; it is read after the 범위 checks (403 · 404). The 계약서 본문 (`contract-template.ts`) prints 수습 중 시급 with the same integer formula. Migration
`20261030145813_team3_minimum_wage_code` seeds 10,320원; update the 코드명 in 공통코드 관리 after the 고시
(August) and before 1 January. `GET /contracts/minimum-wage` (작성 or 수정 권한) returns
`{ hourlyWage, problem }` — the current value, or `hourlyWage: null` with the 400 sentence — for the
작성 화면's 시급 help and 수습 check.

**비과세 상한** (WHALEERP-817, 2026-12-09 김민식 — 최저임금처럼 공통코드 값 하나, 시행일별 이력 없음). `mealAllowanceAmount`
(식대) and `carAllowanceAmount` (자가운전보조금) are each at most the **current** 월 상한: 공통코드 `TAX_FREE_LIMIT` · 상세
`MEAL_ALLOWANCE` · `CAR_ALLOWANCE` (플랫폼고정, BP000000 원본, 상세 코드 = 급여 항목 코드), 코드명 = 원, digits only (`200000`;
`src/contracts/tax-free-limit.ts`). 육아수당 has no 상한 — it is 자녀 1명당, so the 작성 화면 only explains it in a help tip.
`POST` · `PUT` (임시저장 too) answer 400 「식대는 월 200,000원 이하로 입력하세요.」 / 「자가운전보조금은 …」 above it; the
관리자 웹 does not accept a larger value, so this is the last line. Each item is judged on its own (code-review): a missing / 사용 중지 / non-numeric code blocks only a save that puts a value in **that** item, with that cause
(「비과세 상한 공통코드(TAX_FREE_LIMIT · MEAL_ALLOWANCE)가 없어 / 사용 중지되어 / 의 코드명이 숫자가 아니어서 비과세 금액을 확인할 수
없습니다. 플랫폼 관리자에게 문의해 주세요.」) — 임시저장 is still saved, as for 최저임금. With neither amount (0 or empty) the code is
not read. Template saves (`/contracts/templates`) check the same 상한 so a loaded template never fills more than the form accepts;
a broken code does not block them. Contracts already above the 상한 are not migrated (2026-12-09 김민식 — 무시); saving one again
needs the value lowered. Migration `20261209103219_team3_tax_free_limit_code` seeds 200,000원 each. `GET /contracts/tax-free-limits`
(작성 or 수정 권한) returns `{ mealAllowanceAmount, carAllowanceAmount, problem }` — an item whose code cannot be used is null, and
`problem` joins those items' 400 sentences — for the 작성 화면's input limit. 급여명세서 has its own `GET /payslips/tax-free-limits` ([Payslips](/api/payslips.md)).

**초대 유형 is decided, not sent.** On 초안 저장 (a new `POST`, or a `PUT` that
leaves 임시저장) the newest account with that phone decides it: none → 가입 초대
(`SIGNUP_INVITE`); one with no record at this store → 소속 추가 확인; one with a
retired record there → 복귀 확인 — both put the account in
`staff_members.candidate_account_id`; one still employed there → 409. The result
is `contracts.draft_action` (also in the list response). It also decides how the 직원 receives
the contract — a 가입 초대 for `SIGNUP_INVITE`, the 앱 for an account — and the save sends it
right away (Sending, below): the `invitations` row, token and `join_status = INVITED` are written
then, never for a 임시저장.

**종이 계약** (CTR-23, 2026-10-15). `POST /contracts/paper` is multipart: `data` is
the same body as `POST /contracts` as a JSON string (validated by the same
`ValidationPipe` rules — an unknown field is a 400, and a `data` that is not a
JSON object is 400 「data 칸에 …」), `employmentContract` is the 근로계약서 that
both parties signed (required) and `wageContract` a separately signed 임금계약서
(optional), one file each, PDF · JPG · PNG by content, 10MB
(`AttachmentFieldsInterceptor` · `assertUpload`). `contractMethod` must be
`PAPER`; the contract is saved straight to 체결 완료 (`SIGNED`) with an `ADMIN`
history row — no 발송, no 날인 기한 — after every check 초안 저장 does
(대체 · 초대 유형 판별: 종이 계약 직원에게도 가입 초대를 보낸다).
**The 가입 초대 goes out on 등록** (WHALEERP-803, CTR-23 — before, nothing was sent and a 가입 전 종이 계약 직원 had no way to
the app). If the 직원 is 가입 전 (`POST /contracts/paper`, or `PUT …/paper` of an 임시저장), `prepare` runs in **paper
mode** (`DeliveryInput.paper`): it creates the invitation exactly as a send would — 계정 없는 번호 the 가입 초대 알림톡
(`TALK_STAFF_INVITATION` as registered, 2026-12-07 김민식: its 「근로계약서를 보내려고 합니다」 is kept rather than
registering a new Kakao template), 계정 있는 번호 the 소속 추가 확인 · 복귀 확인 요청 — but writes **nothing on the
contract** (`sentAt`, `signDeadlineAt`, `resendCount` stay empty, the status stays `SIGNED`). If the 알림톡 is not sent,
the undo removes the invitation, brings back the expired earlier one and the 직원's 가입 상태, and leaves the contract
체결 완료; the save answers 502 `SEND_FAILED` with `status: SIGNED` and 「… — 종이 계약은 등록했습니다」 (a failed resend says
「… — 근로계약서는 서명 완료 그대로입니다」; the contract is saved —
the 관리자웹 opens the 상세 and sends again from there). When the invite cannot be sent at all — a 유선번호 (409
`SEND_PHONE_NOT_MOBILE`), no `STAFF_APP_URL` · `BIZPPURIO_SMS_FROM`, the template off (503), or an 임시저장 whose 근무지 is
no longer 운영 (409 `STORE_NOT_OPERATING` on `PUT …/paper` — sending is blocked there) — **the 등록 itself is refused and
rolls back** (2026-12-07 김민식 결정: fix the number or the settings first, so no 가입 전 종이 계약 직원 is left without an
invite; before this a 유선번호 종이 계약 could be registered). On a failed resend the earlier invitation comes back only if the
number and its 판별 (가입 초대 / 소속 추가 확인 · 복귀 확인) are unchanged; with no live invitation left the 직원 goes back
to 초안 (as the non-paper undo). A 직원 with a 퇴직일 gets no invite on 등록 either (same rule as the resend). A
가입 완료 직원 (재계약) gets nothing, as before. Joining or accepting moves only 발송 대기 contracts, so the 체결 완료 stays
as it is and the 직원 goes to 신고 정보 입력 without 날인 (staff side WHALEERP-775).
`POST /contracts/:contractId/invitation` (수정 권한, WHALEERP-803 2026-12-07 김민식) sends that invitation again — when it
expired (30일) or did not go out. Only for a 종이 계약 · 체결 완료 whose 직원 is 가입 전 and 재직 without a 퇴직일
(`invitationResendable`; otherwise 409 `INVITATION_NOT_RESENDABLE`), and also 409 `INVITATION_NOT_RESENDABLE` while the same
직원 record has a sent 전자계약 (발송 대기 · 서명 대기 — the invitation is one per record, so resend from that contract).
If the 직원 answered the request before the 알림톡 went out it is 409 too (nothing was sent). It judges the number again
(`decideInvitation`, and stores the new 초대 유형 on the contract),
expires the earlier invitation and sends a new one in paper mode; 502 · 503 · 409 as `POST …/send`. Answers
`{ contractId, draftAction, sentAt }`. The detail's `canResendInvitation` is the same rule.
**A 종이 계약 does not replace 체결 완료** (WHALEERP-156, 2026-10-26 김민식 · 재영 확인 — it used to, api #49, which
left a gap when a 재계약 was registered early: a 1/1 contract uploaded on 12/10 closed the one running to 12/31 that
day). The previous contract of a 재계약 is closed by the batch on the new 시작일 instead. To keep 등록 pressed twice
from making two signed contracts, a 종이 계약 whose period overlaps a 체결 완료 at the same store and phone — other
than the 재계약's previous contract and the contract being continued — is 409 **`SIGNED_CONTRACT_OVERLAP`**
(`hasOverlappingSigned`; an empty 시작일 counts from the beginning, an empty 종료일 runs on). Nothing is uploaded.
Its `contracts` list is what 바로잡기 would replace — contracts in progress and only the 체결 완료 whose period overlaps
the new one (`overlappingReplaceable`, api #157 review: closing a non-overlapping 체결 완료 such as a running previous
contract by 대체 drops it from 「signed」 counts for the rest of its term); the 대체 권한 is asked first (403 without
it), and a 동의로만 보는 관리자 gets the 403 for another record's contract, as with `CONTRACT_IN_PROGRESS`. When the 종이 계약 is a **재계약** (`previousContractId`, or one `employedRenewalOf` found), the overlap is with a 체결 완료 that is not its previous contract and 바로잡기 cannot be used with a 재계약, so it is 409 **`RENEWAL_SIGNED_OVERLAP`** instead — blocked, no 바로잡기 offered and no 대체 권한 asked (nothing is
replaced) (offering it led a 가입 완료 직원 to 「재직 중」 409 and closed a 가입 전 직원's previous contract by 대체, api #157 self-review).
**잘못 올린 계약 바로잡기** — the only way a 체결 완료 is closed at once: send the 종이 계약 again with
`correctSignedContracts: true` and every id of that list in `replaceContractIds`. The duplicate check then counts
the 체결 완료 at the same store and phone whose period overlaps (409 `CONTRACT_IN_PROGRESS`, the list may hold
`SIGNED`), and closes it as `ENDED` like 발송 대기 (수정 권한 — WHALEERP-592) — whatever its name or 재직, so a
re-registration that fixes a typo in the name still replaces it (api #49 3rd review). The 409 body's name and period let the admin see whose contract would be closed. No reason is taken (재영
suggested one; 2026-10-26 김민식 declined it) — the `ADMIN` 체결 완료 → 종료 history row and the contract registered
right after it tell what happened. **A wrongly uploaded 재계약 is corrected the same way** (2026-10-27 김민식, api #157
review): the 재계약 being replaced is closed, but its previous contract is left out of the list (`correctionTargets` — a
재계약 starts inside its previous contract's term, so it always overlaps it) and the contract uploaded again takes over
that previous contract (`correctedRenewalOf` — the batch closes it on the new 시작일). In a chain C1 → C2 → C3 only the
end of the chain is replaced (`replacedRenewals` — a 재계약 that another overlapping 재계약 continues is the one in force),
every earlier contract of the chain stays — the list is decided on the whole candidate set before the inherited previous
contract is taken out, so a C2 that started inside C1's term still keeps C1 (api #157 re-review 5); the same rule
makes the 종이 재계약 overlap 409 ignore those earlier contracts of the chain — a 재계약 of an early C2 is not blocked
by C1 — and the contract
uploaded again continues C2 (api #157 re-review 3 · 4). This
works for a 가입 완료 재직 직원 too: re-uploading the same 계약서 without `previousContractId` is treated as a re-upload
(409 `SIGNED_CONTRACT_OVERLAP`, checked before the 「재직 중」 409), so 바로잡기 can be offered; a 바로잡기 that is not a
재계약 (their first contract) goes onto the same 가입 record when every replaced 체결 완료 is that record's
(`correctedJoinedRecordOf` — before, it stopped at the 「재직 중」 409; also for a 재입사 재계약 whose previous record is
retired). When 바로잡기 closes a 체결 완료, every record that
had one is resynced (`resyncClosedRecords`; another record only when a contract in force remains): the 직무 · 고용 형태 go back to the contract in force — or, when none is left, to the contract being
uploaded (`resyncAfterCorrection`, the batch's rule) — so the closed contract's values do not stay until the next batch,
and a 입사일 that came from a closed contract is set, after the uploaded contract is registered, to the **earliest 시작일**
among the record's remaining contracts that went through 체결 (`SIGNED_ONCE` — contracts closed by an earlier 바로잡기 do
not count) and the uploaded one (`refixHiredDate`, api #157 re-review 7) — so pay calculation does not drop the days
before a wrong 시작일. A record with nothing left to take it from (a retired old record) keeps its 입사일. Two replaced 재계약 continuing different contracts are
409. Continuing a 임시저장 as 바로잡기 (`PUT`) checks the inherited previous contract like `POST`, after the permission checks: same 직원 레코드 for an 연장
(409 otherwise; a 재입사 재계약 whose previous record is retired is allowed; either way the replaced 재계약 must be on the
record being continued), 시작일 after the previous contract's, no
later 체결 (api #157 code-review). `previousContractId` itself
still cannot be sent with 바로잡기 (400), nor on a `PUT` of a 재계약 임시저장, and 바로잡기
outside a 종이 계약 등록 is 400. 전자계약 saves do not
count 체결 완료 (a 재계약 is a new contract beside it).
**입사일** (WHALEERP-613): whenever a contract becomes 체결 완료 — 날인, `POST /contracts/paper`, or
`PUT /contracts/:contractId/paper` — `fillHiredDate` (`contract-status.ts`) copies its 시작일 into the 직원
record's `hired_date` **only when that is empty**. A 직원 record is per store, so the store's first 체결 완료
sets it and a 갱신 · 재계약 on the same record leaves it (2026-10-21 재영); a 재입사 after 퇴직 is a new record,
so it gets the new contract's 시작일. 임시저장 · 발송 · 거부 · 만료 never touch it — an empty 입사일 still means
"not hired yet". Records signed before this were filled once by migration
`20261022142048_team3_staff_hired_date_backfill` (the 시작일 of each record's earliest `SIGNED` history row).
Every caller already holds the 직원 row for writing: `PUT …/paper` through `lockStaffMember`, a
`POST /contracts/paper` that reuses a 가입 전 record through the `UPDATE` it runs on that record just
before (a new record is the transaction's own row), 날인 through the lock above.
A record whose 퇴직일 is before the contract's 시작일 is **not** filled (a 퇴직 scheduled before a later-starting
contract is signed — the work ends before it starts, and filling it would make 퇴직일 < 입사일 so the 퇴직일
could no longer be changed); the backfill skips the same contracts — before picking each record's first one, so
the next signed contract is taken instead (api #124 review) — and its `DO` block only raises a NOTICE for
any 퇴직일 < 입사일 left (hand-entered 입사일), so it never blocks a deploy (api #124 code-review). Such a record
gets its 입사일 later if the 퇴직 is cancelled or moved on or after a skipped contract's 시작일: 퇴직 취소 ·
퇴직일 변경 call `refillHiredDate` (the first signed contract starting no later than the new 퇴직일), so the
record does not stay without an 입사일 (api #124 review).
Decided 2026-10-22 (김민식): a 직원 who leaves **before the 입사일** may be retired with an earlier 퇴직일 —
퇴직's 「퇴직일은 입사일보다 앞설 수 없다」 (`retirement.service`) only applies once the 입사일 has come, since it
protects days actually worked ([Staff retirement](/api/staff-retirement.md)). A wrong 시작일 is fixed **before**
체결 완료 — the 직원 asks for a 수정 요청 before signing and the 관리자 corrects the contract — so no API rewrites
`hired_date` afterwards. **Known limit**: a 종이 계약 has no such step (it is 체결 완료 on registration), so a
wrong 시작일 on the first one stays in the 입사일 even if it is replaced (the backfill likewise takes a replaced,
now 종료 contract if it was signed first).
`PUT /contracts/:contractId/paper` does the same from a 임시저장
(`DRAFT → SIGNED`, a transition in the table). Through the JSON routes a
`PAPER` contract can only be 임시저장 (400 「…근로계약서 파일과 함께 등록합니다.」), and
files with an 전자계약 or a 임시저장 are a 400.

Each file goes to the bucket as `contracts/{contractId}/{uuid}.{ext}` and a
`contract_documents` row keeps the kind (`PAPER_EMPLOYMENT_CONTRACT` ·
`WAGE_CONTRACT`), `storage_key`, a sha256 `checksum` and the original
`file_name`. The upload happens inside the write transaction, after the
contract row exists; if anything later fails, the uploaded keys are deleted
— originals only (날인본 have no thumbnail) and all at once, so a stalled S3
waits one delete deadline — before the error is returned (a failed delete is a
warning in the log). A storage
error on upload is logged and answered 503 「서명본을 저장하지 못했습니다 …」 —
the SDK message never reaches the client. The upload stays inside the
transaction because the key needs the `contractId`; with documents the
transaction gets 60 seconds (`PAPER_TRANSACTION_TIMEOUT_MS`) instead of the
default 5. Writes of the same phone queue on its advisory lock meanwhile; a write
transaction that runs out of time (P2028, the upload itself or one waiting behind
it) is a 503 「저장이 몰렸습니다. 잠시 뒤 다시 저장해 주세요.」 instead of a 500. Without
`AWS_S3_*` the paper routes are a 503 and nothing is written; 전자계약 saves never
touch the storage. `GET /contracts/:contractId` lists `documents` (`contractDocumentId`,
`kind`, `fileName`), and `GET /contracts/:contractId/documents/:contractDocumentId/download-url`
returns a 300-second signed URL under the original name, after the same scope
check as the detail — a document of another contract is a 404, decided before
the storage check (so a missing `AWS_S3_*` does not hide it behind a 503). The 직원's handwritten
signature (`SIGNATURE`, WHALEERP-145) is left out of both.

초안 저장 sends right away (2026-10-19 재영) — see Sending below. `POST /contracts/:contractId/send`
is the 재발송 only.

**Dates and times cross as UTC.** `start_date` · `birth_date` are sent as UTC
midnight and `time` columns as `1970-01-01T HH:mm Z`; a local-time `Date`
would shift them by the server's offset. Checked against PostgreSQL (PGlite
with every migration): rows come back `09:00:00`, `1998-07-12`.

# Resuming a 임시저장: GET · PUT /contracts/:contractId

`GET` returns what the 작성 form needs to reopen — name · phone from `contract_parties` (the
contract's own values, which 본인 대조 compares; a joined 직원's record holds account values, and
old contracts without a party row fall back to the record), the rest of the 직원 칸 from `staff_members`
(고용 형태 included: the record is the source, the contract holds a copy),
생년월일 · 성별 · 외국인 여부 from `contract_parties`, the contract fields, and the work days as
`HH:mm` in weekday order. `PUT` takes the same body as `POST` and replaces the
whole form: contract fields not sent become NULL, work days are deleted and
re-created, the party row is upserted. **Only `DRAFT` and `CORRECTION_REQUESTED`
(수정 요청) can be edited**; anything else is 409 「작성 중 · 직원 수정 요청 근로계약서만 고칠 수
있습니다.」. A 수정 요청 must be saved as a full 초안 (임시저장 and 종이 계약 are 400) and is
sent again right away (2026-10-19 재영): **서명 대기** with a new 30-day deadline, never through
발송 대기 — unless the new phone has no account, which makes it a 가입 초대 (발송 대기). A 수정
요청 was already sent, so (api #58 review, 2026-10-16) it keeps its 근무지 (another store is 400 —
write a new contract) and its 초대 유형 (`draft_action` · `candidate_account_id` are not
re-decided while the phone stays: a joined 직원's own record is 재직, so 판별 would always say
「이미 재직 중」). A new phone — only possible before 가입 — is decided again for that number,
as in `PATCH /worker`, so the old number's candidate account is not left behind. For a
가입 완료 (`JOINED`) 직원 the record's name · phone · 생년월일 stay account values — only 직무 ·
고용 형태 follow — and a different phone is 400 (the account's number is the identity). The write is one transaction and the contract update is
conditional on `status = 'DRAFT'`, so a draft submitted by someone else between
the read and the write is not overwritten (zero rows → 409). Out of scope
(current or new store) is 404. The same duplicate checks run, leaving the
contract itself out (`replaceContractIds` works the same way).

**Scope is checked before the transaction.** `AdminScopeService` queries on
its own connection; inside a transaction every 이어 쓰기 · 삭제 would hold two
connections and a burst could drain the pool. The transaction then locks the
row (`FOR UPDATE`, after the person lock — the order 저장 · 대체 use too) and
re-reads it: gone → 404, moved to another store meanwhile → 409. The row lock
also ends the deadlock (a 500) when 삭제 and 이어 쓰기 hit the same 임시저장 at
once: the later one waits and reads the new state. Saving without
`isTemporarySave` moves it to its sent status (발송 대기 or 서명 대기) with an `ADMIN` history
row and sends, as `POST` does. The path id goes through `ContractIdPipe`: anything but 1..2147483647 is a
404 before the database is asked.

`GET` also feeds the 상세 screen: `storeName` (read from `stores` separately —
it is a 1팀 table with no Prisma relation; a deleted store still shows its
name) with `storeIsHq` (본사 점포 → 「[본사] 상호」 on screen, WHALEERP-750), `draftAction`, and `histories` (newest first, ties broken by the later
row id, `changedAt` as ISO 8601). Each row carries `endReason` and `replacedByContractId` (WHALEERP-786) — set only on a
종료 row closed by 대체(`REPLACED` and the new contract, which may be null if it was deleted since); the 상세 shows
「직원 서명 대기 → 계약 종료(새 계약으로 대체)」 and a 「새 계약 보기 ›」 link from them.

It also carries the 발송 · 처리 정보 the 상세 shows (WHALEERP-328, 2026-10-23), all ISO 8601 or null:
- `firstSentAt` — the first history row into 발송 대기 or 서명 대기 (its DB time, so a few ms off the request time);
  `lastSentAt` — `contracts.sent_at`, rewritten on every send; `signDeadlineAt`; `lastProcessedAt` — the newest
  history row.
- `correctionReason` — the 수정 요청 사유 the 직원 wrote (1–100 chars, WHALEERP-635, 2026-10-30), only while the contract is
  수정 요청 (null otherwise, and for a request made before reasons were taken). The column outlives a 관리자 fix-and-resend
  and a second request overwrites it, but the detail hides it on other statuses so an old reason is not read as current
  (as `rejectReason` used to be gated on 거부). There is no 거부 사유 any more (`contracts.reject_reason`
  dropped in `20261030120000_team3_contract_correction_reason`, old values not moved).
- `resendCount` — `contracts.resend_count`, counted in `ContractDeliveryService.prepare` when a contract that had
  been sent is sent again (재발송, 수정 요청 고침, 근로자 정보 수정) and taken back by `undo` when the 알림톡 did not go
  out. A resend that only set a new deadline with no notice (joined 직원 with a switched-off template or a withdrawn
  account) is counted too. A failed send that overlapped another request, or a send `dispatch` skipped because another
  request expired its invitation, is not taken back, so the count can be higher than real in those rare cases. Resends before this column
  was counted are not in it. Use `resendCount`, not `firstSentAt !== lastSentAt`, to tell whether it was resent — the
  two times come from different clocks.
- `previousContractId` — the 재계약 link (WHALEERP-156, set by `POST /contracts` with `previousContractId`); null
  for a contract that is not a 재계약.
- 종이 계약 only: `registeredAt` — when it became 체결 완료 (a 임시저장 can be registered later, so not `created_at`),
  `registeredBy` — the creating admin's name (login id if no name), read from `admin_accounts` separately (1팀 table).
  Both null for a 종이 임시저장 not registered yet, or one ended (대체 · 퇴직) before it was. Only an old 체결 완료 ·
  종료 contract with no history rows at all falls back to `created_at`.
  A 임시저장 continued by another admin still shows the creator — history rows do not record which admin.
- `modifiedAt` · `modifiedBy` — 최종수정 (WHALEERP-699, 2026-11-13): when, and which 관리자 (name, login id if no
  name — same rule as `registeredBy`), last changed or sent the contract, for 전자 and 종이 alike. Stored in
  `contracts.modified_at` · `modified_by` (FK → `admin_accounts`, migration `20261113164726_team3_contract_modified`,
  existing rows approximated — see below). `updated_at` cannot serve: Prisma `@updatedAt` moves on
  every write, including the 직원's 날인 · 거부 · 수정 요청 · 소속 확인 응답 and the batches. Only the admin entry points
  write it, in the same transaction: `POST /contracts` (+ `/paper`), `PUT /contracts/:id` (+ `/paper`),
  `PATCH …/worker` (writes the contract row explicitly — the rest of that save touches party and staff rows),
  `POST …/send` and `POST …/end`. Contracts closed as a side effect (대체 by another save, 바로잡기, 퇴직 처리) keep
  theirs — that status change shows in `lastProcessedAt`. When a 재발송's 알림톡 did not go out, `undo` puts back the
  values carried in `before.modified` (the resend did not happen) — only if the row's `modified_at` is still this
  send's time, so another admin's edit in between is not overwritten; a save that failed to send keeps its new value
  (the edit itself stands).
  Rows that existed before the migration are approximated from what was recorded, since admin writes were never
  stored on their own: `modified_at` is the latest of `created_at`, `sent_at` and the last `ADMIN` status-history
  `changed_at` other than `ENDED` (a save that kept the status — 임시저장 이어 쓰기, a 근로자 정보 수정 without a status
  change — left no trace, so the real time can be later). `ADMIN` 종료 rows are left out because 대체 종료 by another
  save and 퇴직 처리 also write them, and those side-effect closes are not 최종수정 at runtime either; the price is that a
  발송 대기 종료 an admin did before the deploy is approximated by an earlier time. `modified_by` is `created_by` only when
  that time is within 10 seconds of `created_at` — creation writes `sent_at` and the first history row moments apart,
  but `created_at` is the DB clock (`DEFAULT now()`) and the other two the app clock (JS `new Date()`), so the bound
  allows for clock skew; a wider one would put the creator's name on a row another admin edited right after creation,
  and a blank name is better than a wrong one. It is also null when the contract has an `ADMIN` 종료 row — it may be a
  발송 대기 종료 by another admin (종료 is final, so that row is always the last). History cannot tell it from 대체 종료
  or 퇴직 처리, so those rows are blanked too, although at runtime such side-effect closes keep the last admin.
  Otherwise the 관리자 is unknown and it is null, so the detail shows `modifiedAt` with `modifiedBy: null`.
- `canResendInvitation` — whether policy allows `POST …/invitation` (WHALEERP-803): 종이 계약 · 체결 완료 · 직원 가입 전 ·
  재직 without a 퇴직일. Policy only — a 유선번호 or missing send settings still fail on send.
- `canResend` — whether policy allows `POST …/send`: 발송 대기 · 서명 대기, or 거부 · 만료 that can be reopened
  (`reopenBlockOf`, WHALEERP-153). A 가입 완료 직원 gets the app notice, a 가입 전 직원 the 가입 초대,
  or the 소속 추가 확인 요청 when the number has an account (WHALEERP-130 — it stays 발송 대기 until the 직원 accepts).
  The staff list's `contract.canResend` covers only 발송 대기 · 서명 대기 (`INVITE_RESENDABLE` — 거부 · 만료 is resent
  from the 상세) and adds its 가입·인증 column policy for a 가입 전 직원 (a joined 직원 is false there, true here — the
  app notice).
  Policy only: a landline (409 `SEND_PHONE_NOT_MOBILE`), missing send settings (503), the account being 재직 at this
  store already (409) or a 근무지 not 운영 (409 `STORE_NOT_OPERATING`, below) still fail when sent.
- **Only a 운영 근무지 sends and takes 날인** (2026-11-18 김민식, replaces api #300's 사업주 칸 check). 「사업주 정보가 없는
  점포는 미운영으로 본다」(사용자 결정): a 근무지 counts as 운영 only when it is `OPERATING`, not deleted, **and** has the
  대표자 · 사업자등록번호 that 날인 freezes into the 사업주 칸 (empty = null or `''`; whitespace-only cannot be stored —
  the 진위확인 대표자명 is trimmed to 1~50 chars and the number is 10 digits) — `isOperatingStore` in
  `contract-store-open.ts`; `OPERATING_STORE_WHERE` is the same condition as a Prisma where, used by the 근무지
  선택지 and the new-근무지 check of 722 too, so a store that can be chosen can also be sent. A store becomes 운영 only
  with 사업자 인증 · 좌표 · BP 사용 (`missingForOperation`) and the 본사
  drops to 미운영 when its 사업자 인증 is cleared, but stores that were 운영 before that rule without 인증 remain, so the
  사업주 칸 is checked too. Every send — 저장하면 곧바로 보내기, `PUT` 고쳐 다시 보내기, `PATCH …/worker`, `POST …/send` —
  passes `ContractDeliveryService.prepare`, which checks it first (`storeOperating`) and answers 409
  `STORE_NOT_OPERATING` otherwise (nothing written, the save rolls back). Saving a 작성 중 계약 at its own 미운영 근무지 is
  still allowed (722) — only sending is blocked. 날인 (`POST /me/contracts/:id/sign`) checks it before uploading the
  signature (no storage round trip for a request that must fail) and again inside the 날인 transaction, after the 직원 ·
  계약 row locks: `readSignStore` reads the store and its 사업자정보 in **one SQL statement** (LEFT JOIN), so the judgement
  and the 사업주 칸 it freezes come from one committed state — a 본사 사업자 인증 해제 (empties the 사업주 칸 and sets
  미운영 in one transaction) cannot slip in between. The store row is not locked, so 날인 adds no lock-order conflict
  with 점포 폐점 · 재발송; a missing row is a 500. The uploaded signature is deleted when it fails. The 직원 앱 상세
  (`GET /me/contracts/:id`) reports `storeNotOperating: true` and `signable: false` while such a contract awaits 날인
  (always false otherwise) — the app shows why instead of the 본인 대조 notice. A 본사 whose 좌표 is removed also drops to
  미운영 and so blocks its contracts (운영 기준 그대로).
- `taxProfile` — the 직원's 신고 정보, read-only (WHALEERP-155, 2026-10-29 김민식): `{ status, rrnMasked, bankName,
  accountNumber }`. It hangs on the 직원 record (`StaffTaxProfile` is 1:1 by `staffMemberId`), not the contract, so an
  old contract shows the 직원's **current** values. The visibility check (`canManageStaffAccount`) uses the same target
  BP as the detail (`@TargetBp()`, WHALEERP-618) — without it a platform account viewing a customer BP always got `HIDDEN`. `status`:
  - `OK` — `rrnMasked` is 앞 6자리 + 뒷자리 첫 자 (`900101-1******`, `maskRrn` — masked **here**, the raw number never
    leaves the API), `bankName` the BANK 공통코드 label (`bankNameOf`, `src/common/bank-name.ts`, shared with the 직원
    상세 급여 계좌; the code itself when missing), `accountNumber` the full number (no hyphen, not masked — same as
    WHALEERP-183).
  - `NONE` — the 직원 has not entered it, whatever the contract's status or method.
  - `HIDDEN` — 본사 역할(BM · BA) looking at a 가맹 점포 직원's contract (they can open it with 본사 제공 동의). Judged
    by `AdminScopeService.canManageStaffAccount`, the same rule as the 직원 상세 급여 계좌 (재영 2026-10-29, TAX-07 ·
    TAX-08); the row is neither read nor decrypted. It is judged on the 직원 record's store, not the contract's — the 신고
    정보 belongs to the record (the two can differ when a 가입한 직원's 임시저장 moves to another 근무지).
  - `UNAVAILABLE` — no `PERSONAL_DATA_ENCRYPTION_KEY`, or a column will not decrypt / the decrypted 주민번호 is malformed.
    Like the 직원 상세 요약 (`payrollAccountUnavailable`, WHALEERP-758), **the detail still returns 200** — only this field fails.
    The log names the record and column, never the value.

  Every value field is null unless `status` is `OK`. The 관리자웹 shows `NONE` and `HIDDEN` alike as 「-」.

# 소속 추가 확인 요청 (WHALEERP-130 · 144, 2026-10-26 재영)

A number that already has an account but no record linked at this store (판별 `AFFILIATION_CONFIRM`, or
`RETURN_CONFIRM` for someone who 퇴직 from this store) used to go straight to 서명 대기 with nothing reaching the 직원 —
the app shows no contract to a 후보 계정. Now the missing 「점포 연결」 step is filled in (`channelOf` → `AFFILIATION`):

- **On save · 재발송 · 근로자 정보 수정** the contract stays **발송 대기** (`deliveredStatusOf`). `prepare` expires earlier
  `SENT` invitations, writes one `AFFILIATION_CONFIRM` / `RETURN_CONFIRM` invitation (channel `ALIMTALK`, 30 days, no code,
  no token — the request hangs on the record's `candidate_account_id`, which the save's 판별 already wrote and `prepare`
  leaves alone) and sets the record's `join_status` to `INVITED` (the list's 가입 상태 shows 소속 승인 대기 · 복귀 확인). `sent_at` is set; **`sign_deadline_at` stays null** — the 30-day 날인 기한
  starts at acceptance (재영). 발송 대기 is never expired by the daily batch (it only expires 서명 대기); the invitation
  expires after 30 days and the contract stays 발송 대기, so 재발송 continues it.
- **After commit** `dispatch` sends alimtalk `TALK_STAFF_AFFILIATION_REQUEST` (근무지 · 고용형태 · 링크 — the first line is
  the store name only, WHALEERP-745; the 「요청 확인하기」 button opens 직원 앱 `/affiliations`, the same link as the mail,
  WHALEERP-738). It is registered with Kakao under the code `TALK_STAFF_AFFILIATION_V2` (2026-11-24 김민식 등록 · 같은 날 승인;
  the first registration `TALK_STAFF_AFFILIATION_REQUEST` of 2026-11-03 had 사업자 in the first line and no button,
  [Notification templates](/api/notification-templates.md) · [Kakao Alimtalk](/api/alimtalk.md)). Before writing the
  same checks as the 가입 초대 apply (app URL present and https — the button link, SMS sender · mobile number · template
  on and its button setup — 503 · 409): sent without the button it would differ from the registration and go as the
  대체 문자. Failure handling is the
  가입 초대's: surely not sent → undo (invitation deleted, previous one revived, status back, 502 `SEND_FAILED`); unknown
  → 502 `SEND_UNCONFIRMED`. Undo leaves `candidate_account_id` as the save wrote it. The request shows in the 직원 app
  right after commit, so the 직원 may answer before the alimtalk: if the invitation is already `ACCEPTED` /
  `REJECTED` when `dispatch` checks it, or when a failed send's undo reads it, nothing is sent, deleted or reverted;
  `dispatch` returns `'ANSWERED'` and the save · 재발송 re-read the contract and answer its current status (and
  재발송 its current `sentAt` · `signDeadlineAt`) instead of the precomputed 발송 대기 · null. When a failed send is undone
  after a 판별 that changed the 초대 유형 (same phone included), the new 판별 stays (`draftAction`, `candidate_account_id`)
  and earlier invitations are not revived — the old channel no longer fits the number. An old-flow 서명 대기
  소속 확인 contract with no request row goes back to 서명 대기 with its old `sentAt` · deadline. Then mail
  `EMAIL_STAFF_AFFILIATION_REQUEST` goes to the account's email with the 링크 button (`STAFF_APP_URL` + `/affiliations`,
  no token) — its failure, or no `MAIL_*`, is logged only (a missing or non-https `STAFF_APP_URL` is already 503 before
  anything is written, below). The mail is
  sent only when the staff record's name (as entered — save, 이어 쓰기 and 근로자 정보 수정 write it first) matches
  that account's `realName` (`nameKey`, the 본인 대조 rule, also used by the 직원 앱 list through `sameName`): the mail goes to the
  account found by the phone, not to the entered number, so on a recycled number it would tell someone else the store and
  고용형태. The alimtalk still goes to the entered number, the request is made as entered, and there is no warning before
  sending — a 직원 who got nothing is checked by phone and the admin fixes the name in 근로자 정보 (WHALEERP-140,
  2026-10-29 김민식).
- **근로자 정보 수정** runs the 판별 again for a 가입 전 직원 even when the phone is unchanged (as 재발송 does), so a
  number whose account was created — or withdrawn and re-created — since the save gets the request on the current
  account, and an old contract with no 초대 유형 gets a 가입 초대.
- **Old data:** contracts saved before this change for such numbers sit in 서명 대기 with a 30-day deadline and
  nothing reached the 직원; they expire on that deadline like any 서명 대기 unless an admin resends (재발송 moves them
  back to 발송 대기 with a request). No data migration was run.
- **The 직원 answers** in the app (`/me/affiliation-requests`, [Staff signup](/api/staff-signup.md)): accepting links the
  record and moves its 발송 대기 contracts to 서명 대기 with `sign_deadline_at = now + 30 days` and the
  `PUSH_CONTRACT_SENT` notice; rejecting closes them as 거부 (`PENDING_SEND → REJECTED`, `STAFF`) with the same reason.

# Sending: on save, and POST /contracts/:contractId/send (재발송)

WHALEERP-136. **Saving sends** (2026-10-19 재영 정정 — the admin no longer presses 「발송」):
초안 저장 (`POST` · `PUT` from 임시저장), a 수정 요청 fixed with `PUT`, and every
`PATCH /worker` send the contract in the same request. `POST /contracts/:contractId/send` is
only the 재발송. All of them go through `ContractDeliveryService`.[^contract-delivery]

**거부 · 만료 재발송** (WHALEERP-153, 운영 정책 CTR-10 · 2026-10-26 재영): `POST …/send` also takes a 거부 or 만료
contract and sends **the same terms** again — no interval limit. It goes back to the status a send gives (앱 직원 →
서명 대기, 가입 초대 · 소속 추가 확인 요청 → 발송 대기 — a number with an account gets a new 소속 추가 확인 요청,
WHALEERP-130) with a history row from 거부 · 만료, a new 30-day deadline and `resend_count + 1`. Before reopening it is refused (409) when the store is closed or deleted (a store whose
only contracts are 거부 · 만료 can be closed), when the 직원 is 퇴직 or has any 퇴직일 set — past or future, the same
rule as sending a 재계약 임시저장 (CTR-25 — write a new contract when they come back; api #158 review), when another contract is in progress at the same store and phone (two
would come alive), when its 계약 기간 has already ended (it would end the day it is signed — write a new contract; api #158 code-review),
when another contract that went through 체결 (`SIGNED_ONCE` — also one the batch closed, the same basis as 입사일 · 직무 ·
the batch; api #158 re-review) — other than the earlier contracts of its own 재계약 chain (its previous contract and those
before it, as the 종이 재계약 overlap 409 ignores them) — overlaps its period or starts after it
(`hasOverlappingSigned` with an open end — one that ended before it does not block; a contract without 시작일 is
blocked by any other 체결 완료 — its period is unknown; api #158 review · code-review) — old terms must not
be signed next to or ahead of a newer contract; a 재계약 does that — or, for a 재계약, when the same previous contract already has
another live 재계약 (WHALEERP-156). These are 409 `REOPEN_BLOCKED` with the reason as `message` (a code so the screen shows the reason instead of reloading as stale), the 재발송 reads the store `FOR SHARE` so a 폐점 cannot slip in between (the detail reads it without a lock — it is outside a transaction). The body may carry `expectedStatus` and `expectedSentAt` (`SendContractDto`, the status and last 발송 시각 the screen
showed): when either differs from the contract the 재발송 is 409 `CONTRACT_STATUS_CONFLICT` — a 서명 대기 screen left
open must not revive a contract the 직원 has just rejected (status), and two tabs must not each resend the same 발송 대기 ·
서명 대기 contract, whose status stays the same (발송 시각, changed by every 재발송; front #136 re-review). Both are
optional — an older screen without them is sent as before (the 직원 목록 sends only the status). One function decides it (`reopenBlockOf`, `contract-reopen.ts`); the detail's
`canResend` is false in those cases too. The 직원 목록's invitation `canResend` stays 발송 대기 · 서명 대기 only — a
거부 · 만료 재발송 is done from the contract detail.
It does not look at other stores' 근무 시간 (WHALEERP-797 — until then it ran the cross-store check here too). If the 가입 초대 then fails to go out, it rolls back to 거부 · 만료, not to 임시저장 (`restoredStatusOf`). 종료 is never
resent — a new contract instead.

- **How the 직원 receives it** (`channelOf`): not 가입 완료 and no account for the number
  (`draft_action = SIGNUP_INVITE`) → a **가입 초대** 알림톡 `TALK_STAFF_INVITATION` (근무지 · 초대코드 · 링크)
  and the contract is **발송 대기** — "the invitation went out, waiting for 가입". 가입 완료, or an
  account for the number (소속 추가 · 복귀) → the **앱**, and the contract is **서명 대기** at once.
  For a 가입 완료 직원 this writes the `PUSH_CONTRACT_SENT` 알림함 row and, after commit, the **근로계약서 발송
  알림톡** `TALK_STAFF_CONTRACT_SENT` (WHALEERP-619, below). The app push goes out from the same row ([Notifications API](/api/notifications-api.md), WHALEERP-261).
- **근로계약서 발송 알림톡** (WHALEERP-619, 2026-11-02 김민식 — registered with Kakao): whenever a 가입 완료 직원 gets
  a contract through the app — save, 재발송, a 수정 요청 contract fixed and sent again — at the same moment as the
  `PUSH_CONTRACT_SENT` 알림함 row. Body = the Kakao registration, word for word (「#{근무지}에서 근로계약서를 보냈습니다.」,
  a blank line, 「- 서명 기한: #{날인기한}」, a blank line, 「계약 내용을 확인하고 서명해 주세요.」), variables 근무지 · 날인기한
  (「10월 30일」, the same values as the 알림함 row), **no button** — the registration has none, so there is no
  button-link variable and the SMS fallback carries the body only. Its **Kakao code is `PUSH_CONTRACT_SENT`** — the
  same text as the 알림함 template's code, but a different template; our code stays `TALK_STAFF_CONTRACT_SENT` and
  only `kakao_template_code` holds that value (migration `20261102114500`).
  - It follows the 알림함 row's 수신 설정 decision (`noticeStaff` → `QUEUED`): a 직원 who switched off the 근로계약서
    묶음 keeps the 알림함 row and gets no 알림톡; no account / withdrawn / unusable `PUSH_CONTRACT_SENT` template → no
    알림함 row and no 알림톡 (like the 근무스케줄 변경 mail — an 알림톡 template cannot carry a 묶음).
  - `prepare` returns it (`PendingContractNotice`) and `dispatch` sends it after commit. A failure never fails the
    save — the save and the 알림함 row are done; the result is in `alimtalk_send_logs` (related `contract`), a
    pre-send failure (template off, …) is logged, a landline is skipped with a warning. It is in the 직원 상세
    발송 이력 as 「서명 요청」 (`CONTRACT_SENT`, WHALEERP-675 — it was left out at first).
  - It goes to the **account's** phone (the one whose 수신 설정 was read), not the record's.
  - Just before sending, `dispatch` re-reads the contract and sends only if it is still this send — 서명 대기 with the
    deadline this send set. If another request sent it again meanwhile (it sends with its own new deadline) or it was
    signed · replaced · ended, the old 「서명해 주세요」 is skipped with a warning. Two concurrent 재발송 usually still send
    two — the later one writes only after the earlier one's lock is released, so the earlier re-read mostly comes first;
    two tabs re-sending the same contract are stopped by the `expectedSentAt` check (409). The short gap between that
    read and the send remains, as for the 가입 초대. A failed re-read is logged and swallowed like any pre-send failure.
  - **For operators:** switching off (or breaking) the 알림함 template `PUSH_CONTRACT_SENT` also stops this 알림톡 —
    the 알림톡 follows that template's 수신 설정 decision, and no app push goes out either, so the 직원 then hears nothing
    outside the app; nothing is written to `alimtalk_send_logs` either, only a warning or error log.
  - Not sent when the 직원 accepts a 소속 추가 확인 요청 in the app (that path writes `PUSH_CONTRACT_SENT` too, but the
    직원 has just acted in the app themself).
- **Every send** sets `sent_at = now` and `sign_deadline_at = now + 30 days` and makes every
  earlier `SENT` invitation of the record `EXPIRED` — only the newest 초대 코드 · 링크 is live, and
  after a number is fixed the old number's code and link are dead. A 가입 초대 adds an `invitations` row: `SIGNUP`
  the first time for that 직원 레코드, `REINVITE` after; channel `ALIMTALK`, `expires_at` 30 days,
  status `SENT`. Each 가입 초대 carries **two keys** (JOIN-7, 2026-10-19 재영 — 진입 · 가입 화면 가이드):
  - **초대 링크 토큰** — 32 random bytes (base64url, 43 characters, `newInvitationToken`); only its
    sha256 is stored in `invitation_token`, like the refresh token and the reset link.
  - **초대 코드** — **8 characters of upper-case letters and digits without 0 · O · 1 · I**
    (`newInvitationCode` — `crypto.randomInt`), typed together with the phone by a 직원 who opens
    the app directly. Only its **HMAC-SHA256 with `JWT_SECRET`** is stored in
    `invitation_code_hash` (`hashInvitationCode`, input upper-cased, indexed): 32⁸ ≈ 1.1 trillion is
    small enough that a plain hash would fall to brute force once a row leaks, and nobody — the admin
    included — needs to read the code back. Invitations sent before the column have no code.

  The record goes 초안 → 가입 대기 (`join_status = INVITED`).
- The link is `STAFF_APP_URL`'s origin + `/invite#token=…` (`inviteLinkOf` — the token in the
  fragment never reaches a server log, like the reset link); opening it skips the code. The code is
  in the 알림톡 **body**. Both are masked in the send log (`maskedVariables: ['초대코드', '링크']`).
  How the 직원 앱 checks them (phone + code with a 5-wrong-tries lock, or the token) is [Staff signup](/api/staff-signup.md), WHALEERP-141 ·
  601. For a 가입 초대 or a 소속 추가 확인 요청, missing `STAFF_APP_URL` or a missing ·
  switched-off template is 503, and a phone that is not a mobile number
  (the contract takes 유선번호 too) is 409 `SEND_PHONE_NOT_MOBILE` — checked inside the save's
  transaction, so **the save itself is refused** and nothing is written.
- **Writes commit first, the 알림톡 goes after** (it cannot be rolled back). When it surely did
  not go out — Bizppurio rejected it with a code, the token step failed (`path /v1/token`), or
  the common module threw before any request — the send is undone: the new invitation and this
  save's history row are deleted, the earlier invitations come back to `SENT` (unless the phone
  changed), and the contract · record return to just before the send. The edits themselves
  (name · phone · contract fields) stay. It is 502 `SEND_FAILED` with `retryable: true` and the
  body carries `contractId` and the `status` it went back to. If the message request went out and
  the answer is lost, nothing is undone and it is 502 `SEND_UNCONFIRMED`, `retryable: false`,
  with `contractId`: sending again could deliver twice. A failed undo is `SEND_UNCONFIRMED` too.
- **Where the undo lands** (`restoredStatusOf`): a new contract or one coming from 임시저장 →
  임시저장 (the creation history row is turned into 임시저장); 수정 요청 → 수정 요청. 발송 대기 · 서명
  대기 go back only while the phone is the same and the 직원 can still be reached — a live
  invitation, or an 앱 직원 in 서명 대기 — otherwise 임시저장 with a `SYSTEM` history row:
  발송 대기 · 서명 대기 mean "it went out", so they are not left behind with nothing out (api #59
  re-review A).
- **What the undo does not bring back** (api #65 review): after a save that changed the phone, the
  old number's invitations, 초대 유형 and candidate account stay gone — the contract keeps what was
  decided for the new number, so the next save does not skip 판별 and land in 서명 대기 with nothing
  sent. After a save that replaced (ended) another contract, the invitations it made `EXPIRED` stay
  expired — some went out for the ended contract.
- Right before sending, `dispatch` reads its invitation again and sends nothing if it is no longer `SENT` — a 발송
  대기 종료 or another send expired it between the commit and the 알림톡, so the code and link would not work (that
  request decided the status). It still runs `undo` for its own unsent invitation (deleted with its unlock row) —
  left behind, a later failed send's undo would revive it as an 「앞 초대」 that never went out (api #144 review).
  `dispatch` then returns false and 재발송 answers 409 (no code) so the screen reads the
  contract again; a save that skipped it already lands on the 상세. The short gap between that read and the send stays.
- The undo only acts while this request's send is still the latest: its invitation still
  `SENT` and the contract's `sent_at` its own. If another request sent or changed the contract
  meanwhile, it deletes only its own (never delivered) invitation and leaves the rest.
- **재발송** (`POST …/send`)[^contract-send]: from 발송 대기 or 서명 대기, with a new 30-day deadline.
  - 가입 전 and no live account for the number: the 가입 초대 again — the status stays, a new code.
  - **가입 완료 (JOINED)**: the same 앱 알림 as the first send (WHALEERP-611) — `prepare` with
    `joined: true` writes the new `sent_at` · `sign_deadline_at` and one `PUSH_CONTRACT_SENT`
    notice (알림함 row + 푸시 대기 row) plus, after commit, the 근로계약서 발송
    알림톡 (above — nothing to undo; a failed 알림톡 is still 200). No 판별: the 직원's own record is 재직, so `decideInvitation`
    would say 「이미 재직 중」; `draftAction` stays what it was sent with. A 발송 대기 contract of a
    joined 직원 (signup moves them all to 서명 대기, so only odd data) is moved to 서명 대기 with an
    `ADMIN` history row first — the app does not show 발송 대기 contracts. A withdrawn account (no
    path writes `WITHDRAWN` yet) or a JOINED record without `account_id` (signup sets both at once)
    gets the new deadline and no notice, as on the first send (NTF-25) — the missing account is
    logged as an error (broken data), the withdrawn one as a warning. A switched-off or unusable
    `PUSH_CONTRACT_SENT` template also means 200 with no notice (`noticeStaff` skips). The notice is
    an 알림함 row; the app push goes out from that row. 502 · 503 only come from the 가입 초대 알림톡. The 직원 app's
    open sign screen then answers 409 `CONTRACT_RESENT` (its `sentAt` is old) — on purpose.
  - An account but not 가입 at this 점포 (소속 추가 확인 · 복귀 확인): a new 소속 추가 확인 요청 (below) — the record's
    `candidate_account_id` is set again from the fresh 판별 (the number's account may have changed), and an old
    contract left in 서명 대기 by the earlier flow is moved back to 발송 대기 (`ADMIN` history row) since it is not
    accepted yet. The answer's `signDeadlineAt` is `null` — the deadline starts at acceptance.
  - Other statuses are 409 `CONTRACT_STATUS_CONFLICT`. Locks stay 번호 (`lockPeople`) → 직원 행 →
    계약 행 (`lockContractWithStaff`).
  - 직원 목록 `contract.canResend` (and the deprecated `invitation.canResend`) mirrors this for a 가입 전 직원 — see
    [Staff members](/api/staff-members.md) (발송 대기 · 서명 대기 only).
- The 가입 초대 알림톡 carries the 초대 링크 as a web-link button (WHALEERP-636, name in
  `ALIMTALK_BUTTONS` — see [Kakao Alimtalk](/api/alimtalk.md)); the 소속 추가 확인 요청 알림톡 carries 직원 앱 `/affiliations` as its
  「요청 확인하기」 button (WHALEERP-738, re-registered 2026-11-24 — the 2026-11-03 registration had none). The button carries the full link, `https://`
  included (the registered button link is `https://#{가입링크}`; the address without its scheme was rejected by Kakao
  as 7101, 2026-11-02), so **for either a `STAFF_APP_URL` that is not
  https is 503 「직원 앱 주소(STAFF_APP_URL)가 https 가 아니라 가입 초대(소속 추가 확인 요청) 알림톡 버튼 링크를 보낼 수 없습니다.」 before anything is
  written** — production already refuses it at startup. Both are registered with Kakao (가입 초대 2026-10-30, 소속 추가
  확인 요청 again 2026-11-24 as `TALK_STAFF_AFFILIATION_V2`, the DB bodies match them). The 소속 추가 확인 요청 has been seen arriving as an 알림톡 with its full `https://` button
  address opening (2026-11-24, dev contract 90); the 가입 초대 has not yet. A rejected 알림톡 is only seen in the result report — so
  **a 가입 초대 or 소속 추가 확인 요청 without `BIZPPURIO_SMS_FROM` is 503 before anything is written** until the 가입 초대 is seen too
  (api #74 review; the fallback carries the body — for the 가입 초대 with the code and the link, for the 소속 추가 확인
  요청 the body with the `/affiliations` link). The https check looks at the link the send will build
  (same origin), not the raw `STAFF_APP_URL` text, so the two never disagree.
  The same pre-check is also 503 「… 알림톡 버튼 설정이 맞지 않아 보낼 수 없습니다.」 when the template's button setup
  would make every send throw after the commit (`alimtalkButtonProblem` — the button-link mark is not on the `링크` variable alone, or no button name; api #219).
- Template `TALK_STAFF_INVITATION` moved to 근무지 · 초대코드 · 링크 (초대 링크),
  `invitations.invitation_code_hash` was added, and every `SENT` 가입 초대 without a code (sent
  before; the old `/invite/{token}` link) was made `EXPIRED` — the 관리자 sends again — with migration
  `20261020144028_team3_staff_invitation_code` — deploy right after the merge (the code passes `초대코드`; before the
  migration every 가입 초대 fails as an unknown variable and the save is undone). The Kakao
  template text has to be re-approved to match (registered 2026-10-30 under `TALK_STAFF_INVITATION` —
  `20261030174743_team3_staff_invitation_kakao_registered`).
- `ContractsModule` imports `AlimtalkModule`, so **the api does not start without
  `BIZPPURIO_*`** (2026-10-16 김민식 결정: required). e2e (`test/e2e-env.ts`) and
  `openapi:export` fill format-only values when they are empty.
- 발송 대기 does **not** expire: an unanswered 가입 초대 past its 30 days only has its invitation made `EXPIRED` by the
  daily batch, and the contract stays 발송 대기 so 직원 목록 「초대 만료 → 재발송」 still works (api #150 review — see
  [Employment contract batch](/api/employment-contract-batch.md)). A 만료 서명 대기 can be resent too (WHALEERP-153).

# Telling the 사업자 관리자: 날인 · 거부 · 만료 · 갱신 예정

WHALEERP-154 · 152. `ContractNoticeService` sends an 운영 알림 (`notify`) and a mail (`MailService.send`) separately
to the 관리자 who run the 직원's store (`storeManagers` — a 가맹 store's 본사 역할 only for 본사 제공 동의 staff); one
failing does not stop the other, and the 운영 알림 carries no mail (NTF-03). Templates are `NTF_CONTRACT_*` /
`EMAIL_CONTRACT_*` (SIGNED · REJECTED · EXPIRED · RENEWAL_DUE). The mail button goes straight to the 계약 상세
(`ADMIN_WEB_URL` + `/contracts/:id`), so reading the mail does not mark the 알림함 row read. Mail results go to
`mail_send_logs` (MailService); 관리자 without an email are skipped, and no `MAIL_*` or `ADMIN_WEB_URL` skips the
mail only (`optionalMailServiceProvider`, like 문의 답변).

- **날인 · 거부** (직원 앱): after the commit, keyed by that 상태 이력 ID — the response does not wait for it (an SMTP
  stall must not look like a failed 날인).
- **만료**: the daily batch, after its commit, keyed by the 만료 이력 ID (`transitionManyWithHistory`).
- **갱신 예정**: the daily batch picks 체결 완료 contracts ending within 30 days that have no `renewal_notified_at`,
  skipping those where 「make a new contract」 is not needed — judged against **that contract's own end date**: the
  직원 is 퇴직 or has a 퇴직일 on or before it (a later 퇴직일 still counts: they keep working after the contract ends),
  or the same 직원 already has a contract in progress or a 체결 완료 one that ends after it (or has no end date) —
  even if that one also ends inside the 30 days (`needsRenewal`, api #150 review),
  stamps it in the same transaction, and notifies after the commit, keyed by the contract ID — once per contract,
  even if sending then fails (mail logs have no contract column to dedupe on).
- 날인 · 거부 · 만료 all pass 직원이름 · 근무지 to both templates. The 거부 templates lost 거부사유 in
  `20261030120100_team3_reject_notices_without_reason` (WHALEERP-635), on top of the same day's wording pass
  `20261030093710`: the 운영 알림's 「- 거부 사유: #{거부사유}」 line became 「- 근무지: #{근무지}」 like 날인 · 만료 (김민식)
  and the 메일 lost that line. The same migration drops 「- 거절 사유: #{거절사유}」 from the two 소속 추가 거절
  templates (the code never passed it). Operator edits were overwritten (none on the dev DB, 2026-10-30). Passing a
  variable the template lacks throws in the renderer, so that migration and this code ship together. Nothing here
  throws — failures are logged.

# Fixing the 근로자 before 날인: PATCH /contracts/:contractId/worker

WHALEERP-125 「본인 대조」 · 126 (2026-10-16). For a contract in 발송 대기, 서명 대기 or
수정 요청 it replaces name · phone · 생년월일 · 성별 · 외국인 여부 (`UpdateWorkerDto`, the same
field rules as `POST` — all required, `isForeigner` defaults to false). Other statuses are
409 `CONTRACT_STATUS_CONFLICT`. It is how the admin fixes a number after a phone call
(「링크를 못 받았어요」) or answers a 수정 요청. A 가입 완료 직원's phone cannot change here
either (400, as in `PUT`).

- **Saving sends again** (2026-10-19 재영): a new 30-day deadline and the earlier links dead. A
  가입 초대 stays 발송 대기 (a new invitation goes out), an 앱 직원 stays or becomes **서명 대기** — a
  수정 요청 goes straight to 서명 대기 (`ADMIN` history), never through 발송 대기. A new phone with
  no account turns 서명 대기 into a 가입 초대 (발송 대기).
- A **new phone** re-runs, for the new number: 재직 확인, the same-store duplicate check
  (409 `CONTRACT_IN_PROGRESS`, confirmed with `replaceContractIds`) and 초대 유형 판별 (`draft_action`, `candidate_account_id`). Both numbers are
  locked. Changing the phone needs the store per store (403 otherwise), as in `PUT`.
- `contract_parties` gets the new values; the 직원 레코드's name and phone follow unless it
  is 가입 완료 (`JOINED`) — then the record carries account values and is left alone.
- 만 19세 미만 on the contract's start date is 400.

# Ending a sent contract: POST /contracts/:contractId/end

WHALEERP-327 · 155, 2026-10-21 재영 A안 (운영 정책 CTR-19); WHALEERP-800 (2026-12-04 · 07). When hiring is called off or a
contract went out by mistake the admin closes it as 종료 — 발송 대기, and since WHALEERP-800 also 서명 대기 and 수정 요청
(`ENDABLE_STATUSES`: an already-joined 직원 — 재계약, 알바 → 정직원 — gets a contract straight into 서명 대기, which could not
be taken back before). It writes an `ADMIN` history row, and every `SENT` invitation of that 직원 레코드 becomes `EXPIRED` so the code
and link stop working — otherwise a later 가입 would move the contract on to 서명 대기. The row stays (it was sent, so
there is a record to keep; a 임시저장 is deleted instead). The leftover 가입 전 직원 레코드 is cleaned up with 퇴직
처리 (CTR-25). Any other status is 409 `CONTRACT_STATUS_CONFLICT` with the current status — 임시저장 is deleted
instead, 체결 완료 is closed by 대체 or 퇴직. 수정 permission (`@MenuPermission('update')`), same scope and locks as 재발송
(`ContractSendService.end`). The body may carry `expectedStatus` and `expectedSentAt` (`EndContractDto`, what the screen
saw — both optional, `null` counts as absent, an older screen closes any endable status). With three endable statuses a
screen left open could otherwise close a contract that moved on meanwhile — joined and became 서명 대기, a 수정 요청 fixed
and sent back, or re-sent by another admin in the same status (only the 발송 시각 changes) — under a dialog that described
something else, so either differing is 409, the same check as 재발송's (WHALEERP-800 review).

After a 서명 대기 · 수정 요청 종료 the 직원 cannot act on it: 날인 · 거부 · 수정 요청 check the status first, so a signing
screen left open gets 409 `CONTRACT_STATUS_CONFLICT` (`status: ENDED`, 「이미 종료된 근로계약입니다」), not 404. The 홈
cards and popup list only 서명 대기 · 수정 요청, so it drops out there, and the expiry batch only looks at 서명 대기. In
the 직원 앱's 내 계약 it disappears too — see 「Staff app: 내 계약 목록 · 상세」. No notice is sent to the 직원; the 서명
요청 알림 they already got no longer links to it (the 알림함 drops the link).

Ending a 가입한 직원's contract leaves the 직원 레코드 as it is — 재직, 가입 완료 — which is right for a 재계약. When it was a
new hire being called off, the record stays in the store's 직원 목록 with no contract (출근 is refused as `NO_CONTRACT`)
until the admin closes it with 퇴직 처리, as with the 가입 전 record after a 서명 요청 전 종료.

# Deleting a 임시저장: DELETE /contracts/:contractId

Hard delete, decided 2026-10-12: a 임시저장 was never sent, so there is no
record worth keeping. One transaction removes the work days, the party row, the
status history and the contract, then the staff record **only if** no other
contract points at it and it is still `join_status = DRAFT`. Only `DRAFT` can be
deleted (409 otherwise); the contract delete is conditional on `status =
'DRAFT'`, so a draft submitted between the read and the delete rolls the whole
transaction back as 409. 204 on success, 404 for an unknown id or one outside
the admin scope.

# Status transitions (WHALEERP-151)

Every status change of a contract goes through `contract-status.ts`: a
table of allowed moves, a conditional `UPDATE` and a history row
(`from_status` · `to_status` · `actor` · `changed_at`) in the same
transaction.[^contract-status]

**Status names on screen** come from `GET /enums` (the type comment on `contract_status`), not from this file.
Since `20261109165622_team3_contract_status_labels` (WHALEERP-659) they are 작성 중 · 서명 요청 전 · 직원 서명 대기 ·
직원 수정 요청 · 서명 완료 · 서명 거절 · 계약 기간 만료 · 계약 종료, and screens say 「서명」 where the specification says
「날인」(서명 기한 · 서명본; `SIGNED_COPY` is 서명 완료본). The values did not change. The physical model
(`docs/erd-physical/_model.py`), its generated copies in `docs/raw` and `schema.prisma`'s comments carry the same names, as do the
`contracts.status` · `contract_documents.kind` column comments — a regenerated DDL would otherwise bring the old names back. `EXPIRED` is still a missed 서명 기한,
not an ended contract period — its error text and the 만료 notice keep saying so (「서명 기한이 지나 만료된…」). The
error texts here use the same names (`contract-status.spec` asserts one `NOW_STATUS` text, SIGNED's),
and the 직원 앱 overrides three names on its own screens (서명 대기 · 수정 요청 · 거절).

| from | to |
|---|---|
| 임시저장 `DRAFT` | 발송 대기 (초안 저장 — 가입 초대 · 소속 추가 확인 요청, WHALEERP-130) · 서명 대기 (초안 저장 — 가입한 직원) · 체결 완료 (종이 계약 등록) · 종료 (대체 · 퇴직) |
| 발송 대기 `PENDING_SEND` | 서명 대기 (가입 · 소속 추가 확인 요청 수락 · 당사자 정보 수정으로 앱 직원이 됨) · 거부 (직원이 소속 추가 확인 요청을 거절, WHALEERP-130) · 종료 (대체 · 퇴직 · 관리자 종료 `POST …/end`) — never 만료: only the 초대 · 요청 expires, so it can be resent |
| 서명 대기 `PENDING_SIGNATURE` | 체결 완료 (날인) · 거부 · 수정 요청 (직원) · 발송 대기 (계정 없는 번호로 고침, 또는 #164 전 요청 없이 서명 대기가 된 옛 소속 확인 계약을 재발송) · 만료 · 종료 (대체 · 퇴직 · 관리자 종료 `POST …/end`, WHALEERP-800) |
| 수정 요청 `CORRECTION_REQUESTED` | 서명 대기 (관리자가 고침) · 발송 대기 (계정 없는 번호로 고침) · 종료 (대체 · 퇴직 · 관리자 종료 `POST …/end`, WHALEERP-800) — never 만료: the deadline does not run |
| 체결 완료 `SIGNED` | 종료 (계약 기간 끝 · 재계약으로 이어지는 계약의 시작일 — 하루 배치, 대체 · 퇴직) |
| 거부 `REJECTED` · 만료 `EXPIRED` | 서명 대기 · 발송 대기 (재발송 `POST …/send`, WHALEERP-153 — 같은 조건, 새 기한) |
| 종료 `ENDED` | — (다시 보내지 않는다 — 새 계약) |

A contract's first status (임시저장, 발송 대기 · 서명 대기 when saved, or 체결 완료 for a 종이 계약)
is set when it is created, and deleting a 임시저장 removes rows — neither is a
transition. 체결 완료 contracts are never edited (`PUT` takes `DRAFT` only);
a change means a new contract that replaces it.

- `transition(tx, contractId, to, actor, { from?, data? })` locks the
  contract row (`FOR UPDATE`, the same lock as `PUT` · `DELETE` · 대체),
  reads the status, and refuses a move the table does not allow — or one
  outside `from` — with **409 `CONTRACT_STATUS_CONFLICT`** carrying the
  current `status` and 「…입니다. 화면을 새로 고쳐 지금 상태를 확인해 주세요.」.
  Nothing is written, so the previous status stays. `data` is written with
  the status (수정 요청 사유 · 발송 일시 …).
- `transitionMany(tx, where, from, to, actor)` is the batch form
  (`updateManyAndReturn` + one history row each); the 서명 기한 만료 batch
  uses it.
- `signContract` — 서명 대기 → 체결 완료 (`STAFF`). An already 체결 완료
  contract is not touched and answers 409 with `status: SIGNED`. Past
  `sign_deadline_at` it answers **409 `SIGN_DEADLINE_PASSED`** even before the
  만료 batch runs; turning it into 만료 stays the batch's job.
- `requestCorrection` — 서명 대기 → 수정 요청 (`STAFF`), writing `correction_reason` in the same UPDATE (WHALEERP-635 —
  the DTO's trimmed 1–100 chars). A later request overwrites it; a 관리자 fix-and-resend never clears it.
  Past `sign_deadline_at` it is **409 `SIGN_DEADLINE_PASSED`**, like 날인 — an expired
  invitation is not revived by a 수정 요청 before the batch runs (api #58 review).
- `rejectContract` — 서명 대기 → 거부 (`STAFF`), nothing else carried — no reason since WHALEERP-635 (2026-10-30;
  it was optional, WHALEERP-145). Past `sign_deadline_at` it is 409 `SIGN_DEADLINE_PASSED` like the other two.
- The 직원 앱 routes are [Staff app: 날인 · 거부 · 수정 요청](#staff-app-날인--거부--수정-요청) below.
- Moved onto it: `PUT` 임시저장 → 발송 대기 · 서명 대기, 대체 (발송 대기 · 서명 대기 →
  종료), the 만료 batch. 퇴직 처리 (`staff-members/retirement.service.ts`)
  still writes the same rule (진행 중 → 종료 + history) itself.

# Staff app: 날인 · 거부 · 수정 요청

WHALEERP-145 (2026-10-21). `MyContractsController`, `me/contracts`, account tokens only (admin 403),
20 calls per account per 10 minutes **per route**. Reading the contract for the app is WHALEERP-610 — see
「Staff app: 내 계약 목록 · 상세」 below.

- **Mine** (`my-contract-scope.ts`, shared with the read API below) means the contract's 직원 레코드 is
  linked to this account (`staff_members.account_id`) and the contract is in 서명 대기 or later — a
  임시저장 or 발송 대기 is not the 직원's yet. Someone else's contract and one waiting for 소속 추가 확인 ·
  복귀 확인 (only `candidate_account_id` points at the account) are the same 404 「근로계약을 찾을 수
  없습니다.」 (before api #115 a 발송 대기 got 409 here while the read API said 404, which leaked that it
  existed).
- All three need 서명 대기 within `sign_deadline_at`: otherwise 409 `CONTRACT_STATUS_CONFLICT` with the
  current `status` (a double tap gets `status: SIGNED` — the app treats that as done) or 409
  `SIGN_DEADLINE_PASSED`. A 직원 who is 퇴직 or past the 퇴직일 (from the day after, before the
  `retireDue` batch closes the contract) gets 409 `STAFF_RETIRED` (CTR-25 — no 날인 after 퇴직).
- **Locks**: each write locks the 직원 row — `FOR SHARE` for 거부 · 수정 요청, `FOR NO KEY UPDATE` for 날인 because it
  writes the 입사일 (below; taking `FOR SHARE` and then writing could deadlock with another `FOR SHARE` holder, both
  waiting to upgrade) — then the contract row `FOR UPDATE`, then reads
  again — the same order as 퇴직 확정 (직원 row `FOR UPDATE`, then it closes the pending contracts). With
  only the contract row locked, a 날인 could commit first and 퇴직 확정's `UPDATE … WHERE status` would
  skip it, leaving a 퇴직 직원 with a 체결 완료 contract (api #101 review). **Every writer of a 가입
  직원's row takes it before any contract row** (`lockStaffMember` in `contract-status.ts`): 이어 쓰기
  (`PUT`, it writes `employmentType` · `jobTitle`) locks the 직원 row `FOR NO KEY UPDATE` right after the
  phone lock and before its own contract and the contracts it replaces, and 409s if the contract's 직원
  changed in between (api #104 — before, contract → 직원 row deadlocked with 날인 · 거부 · 수정 요청,
  40P01 → 500). `FOR NO KEY UPDATE`, not `FOR UPDATE`: it still waits for 날인 · 거부 · 수정 요청 and 퇴직's
  `FOR UPDATE`, but does not block rows that reference the 직원 (초대 · 근무스케줄 · TO-DO 배정).
  Among the 관리자 근로계약 paths only 이어 쓰기 writes a 가입 직원 row; 퇴직 처리 and 가입 also write
  직원 rows but take the 직원 row first.
  The other 관리자 paths that write or delete a 직원 row while changing a contract take the same order
  through `lockContractWithStaff` (read the contract's 직원, lock it `FOR NO KEY UPDATE`, then the contract):
  근로자 정보 수정, 삭제, 재발송, 대체 (`replaceContracts` — it may delete the replaced contract's 가입 전
  record), and 발송 되돌리기 (`undo`, it already knows the 직원). With some still contract-first, 이어 쓰기 ×
  삭제 or 이어 쓰기 × 발송 되돌리기 deadlocked, and a lost 발송 되돌리기 left an un-sent contract looking
  sent (api #104 re-review).
  **Several 직원 rows go in id order, all at once.** A save that may replace contracts (저장, 이어 쓰기, 근로자
  정보 수정) locks, right after the phone lock, its own 직원 row together with every 직원 row holding a contract at
  that store under that phone — `lockStaffForReplace` (`contract-duplicates.ts`), one `ORDER BY staff_member_id
  FOR NO KEY UPDATE`. Taking its own row and then the replaced ones one by one in contract id order deadlocked with
  the daily batch, which locks its 직원 rows in id order (api #150 review). The phone lock keeps the set from growing
  meanwhile; `replaceContracts` then finds those rows already held.
  **Known limit**: 종이 계약 이어 쓰기 uploads inside its transaction (up to 60s) while holding the 직원 row,
  so anything that locks that 직원 row waits and may time out (P2028 → 500) during a slow upload — the
  직원's app actions, 근무스케줄 저장, and TO-DO 생성 for the whole store (`todos.service` locks the store's
  직원 rows `FOR SHARE`). Moving the upload out of the transaction is left for later.
  Deadline and 퇴직일 are checked against the time after the locks, not the request time.
- **`POST /me/contracts/:contractId/sign`** — multipart: `signature` (PNG by content, ≤ 1MB, must decode),
  **required** `sentAt` (the 발송 일시 the 직원 saw, as the app received it; missing · not a date · no time
  zone offset → 400 — without it a re-sent contract could be signed unseen, and an offset-less value would be
  read in the server's zone and turn the same 발송 into 409, 2026-10-21 김민식). The PNG must be at most 4096px each
  side and **decode in full** (`sharp` `stats`, not only the header) — the 처리 완료본 merge (131) runs after
  체결 완료 and could not undo a bad image. Checks before any upload: mine · status · deadline ·
  `sentAt` (differs → 409 `CONTRACT_RESENT`, the 관리자 fixed and re-sent meanwhile) · **본인 대조**
  (`identity-match.ts`): 이름 (spaces removed, upper-cased), 휴대전화번호 (digits), 생년월일, 성별, 외국인
  여부 of the contract party against the account — any difference is 409 `IDENTITY_MISMATCH` with
  `mismatches` and the 직원 sends a 수정 요청. The items' Korean names come from `GET /enums` →
  `IdentityField` (`IDENTITY_FIELD_LABELS`, registered in `API_ENUMS` for the 직원 앱 날인 화면,
  WHALEERP-147). An empty contract value is a mismatch, and so is an empty
  account 성별 — signup requires 성별 (api #107, 운영 정책 ACC-23 · JOI-10, 2026-10-21 재영), so all five are
  always compared. An account made before that (signup with 성별 optional, migration
  `20261021103042_team3_staff_signup` added the column with no default) has none and **cannot sign** — there
  is no API to fill it: 성별 is an identity value, read-only after signup (내 정보 has no 성별, 2026-10-19), and
  관리자 APIs never write `accounts.gender`. This is acceptable only because such accounts exist **only in the
  shared dev DB** (2026-10-21: one, `test.staff01`, no contract yet; the 운영 DB starts with 성별 required) — fill
  them in the DB directly (재영 owns that test data). Do not add a skip for an empty account 성별 (재영 2026-10-21
  rejected it). The check reads inside a transaction only so Prisma sends the relation queries one after another on one
  connection (no lock); consistency comes from the re-check after the lock. Then the PNG is uploaded outside
  the transaction (`contracts/{id}/…png`, no thumbnail; storage not configured → 503), and one
  transaction takes the locks above, reads again and re-checks everything (a 관리자 may have changed the
  근로자 or finished a 퇴직 meanwhile), runs `signContract` (which also fills the 입사일, below), adds a `contract_documents` row
  `kind = SIGNATURE` (`서명-{id}.png`, sha256) and **copies the account's address into
  `contract_parties` (`zip_code` · `address` · `address_detail`, `filled_at` now)** so the signed contract
  does not change with later address edits (`filled_at` is set here — the column note 「가입 완료 시」 is
  the logical ERD's older wording). The same update **fixes the 사업주 칸 at signing time** — `employer_name`
  (상호, else 점포명) · `employer_ceo_name` · `employer_registration_number` · `employer_address` ·
  `employer_address_detail` (사업자 주소) · `employer_phone` (점포 연락처) · `employer_fixed_at` from the store and its
  `store_business_profiles` (`employerOf` in `contract-files.service.ts`), and **제2조 too** — `fixed_work_location`
  (근무 장소, or the 점포명 when it is null — an empty string is fixed as is) · `fixed_job_title` (the contract's 직무, or the 직원 레코드's when an old contract
  has none; 2026-10-30 김민식, api #211 review) — so a later store rename or 직무 change does not alter the signed text
  (WHALEERP-131, 2026-10-29 김민식: the 처리 완료본
  uses 날인 시점 값 — the app showed the live store values when the 직원 signed, and a later edit cannot be traced
  back). On a failure the uploaded key is deleted only when no
  `contract_documents` row points at it (the commit may have gone through with only the reply lost —
  deleting would leave a 체결 완료 contract whose 처리 완료본 can never be made); if that lookup fails
  too, the key is kept and logged. A failed upload also tries a delete (a timeout may have stored it). 200
  `{ contractId, status: SIGNED, signedAt }` — `signedAt` is the history row's `changed_at` (DB clock).
- The `SIGNATURE` document is **not shown to the 관리자**: `GET /contracts/:id` leaves it out of
  `documents` and its download URL is 404 — it is the material the 처리 완료본 (131) merges.
- **`POST …/reject`** — no body read (no `@Body`, WHALEERP-635), so an old 직원 앱 still sending `{ reason }` is not a
  `forbidNonWhitelisted` 400 — that check only runs on a `@Body` DTO. 200 `{ contractId, status: REJECTED }`.
- **`POST …/correction-request`** — JSON `{ reason }`, required (`RequestMyContractCorrectionDto`, WHALEERP-635):
  NFC, trimmed, then 1–100 chars (`CORRECTION_REASON_MAX`). One check, so a 400 carries exactly one message —
  「수정 요청 사유를 입력해 주세요.」 (missing · not a string · empty) or 「수정 요청 사유는 100자 이하로 입력해 주세요.」
  (the 직원 앱 joins array messages). Taken whatever the 대조 says (a wrong wage is a reason too — WHALEERP-125
  「계약서가 틀렸으면」). 200 `{ contractId, status: CORRECTION_REQUESTED }`.
- After the commit the 처리 완료본 (`SIGNED_COPY`, below) is made without waiting (`ContractFilesService.afterSigned`);
  날인 · 거부 알림 is WHALEERP-154. The 처리 시각 and actor are the history row (`STAFF`); the 직원 is the account linked to
  the record (1:1), so no extra column.

# Staff app: 내 계약 목록 · 상세

WHALEERP-610 (2026-10-21). `MyContractViewsController`, `me/contracts`, account tokens only (admin 403). Same
path as 날인 · 거부 · 수정 요청 but a separate controller so the per-account request limit there does not
apply to reading.

- **Visible**: the same 「내 계약」 as 날인 (`myContractWhere`): contracts of the 직원 레코드 linked to this
  account (`staff_members.account_id`) in 서명 대기 or later (`PENDING_SIGNATURE` · `CORRECTION_REQUESTED` · `SIGNED` · `REJECTED` · `EXPIRED` · `ENDED`).
  임시저장 and 발송 대기 are not the 직원's yet (mockup: 발송 대기 is not in the list); someone else's
  contract and one waiting for 소속 추가 확인 (only `candidate_account_id`) are absent too — the detail
  is the same 404 「근로계약을 찾을 수 없습니다.」 for all of them. A 퇴직 직원 still sees their contracts.
- **Not shown: a 종료 that was never signed** (WHALEERP-800, 2026-12-07 김민식 결정). List, detail, files and the 알림함's
  contract links use `myVisibleContractWhere` — `myContractWhere` minus `ENDED` contracts whose 종료 row did not come from
  `SIGNED` (`some: { toStatus: ENDED, fromStatus: null or not SIGNED }` — 종료 is final, so a contract has one such row):
  closed by the admin's [종료], 대체 or 퇴직 before the 직원 signed. To the 직원 it is as if it never came (shown, it read
  「계약 기간이 종료된 근로계약서입니다.」 for a contract that never ran). A 체결 완료 later closed — by the batch, 대체 or 퇴직
  — has a `SIGNED → ENDED` row and stays, and so does an old 종료 with no history at all (taken as executed, like the
  처리 완료본 download's `executed()`). 날인 · 거부 · 수정 요청 keep `myContractWhere`, so acting on
  such a contract is 409 (status 종료), not 404.
- **`GET /me/contracts`** — all of them, not paged (a 직원 has a handful): `{ items, total }`. A row is
  `contractId` · `status` · `staffMemberId` (the 직원 레코드 — the same id as `GET /me/memberships`, where a 퇴직 record appears only with
  `includeRetired=true`; a 퇴직 뒤 재입사 makes a new record, so two rows of one 근무지 can differ, WHALEERP-775) · `storeId` · `storeName` (근무지 — the app groups by it) · `employmentType`
  (the contract's copy; the 직원 레코드's when empty, as in the 관리자 detail) · `contractMethod` · `startDate` · `endDate` · `sentAt` · `signDeadlineAt` ·
  `processedAt` · `awaitingSignature` · `workEndDate`. `processedAt` is the last status-history row's `changed_at` when it
  is the current status (날인 일자, a 종이 계약's 등록일, 거부 · 만료 · 종료 일자), else null; for 서명 대기
  it is `sentAt` (re-sending while still 서명 대기 adds no history row, only a new `sent_at`).
  `awaitingSignature` = 서명 대기 · before `sign_deadline_at` · 재직 중 (the same checks 날인 makes, not the
  본인 대조) — the 날인 요청 팝업 (WHALEERP-148) picks these. Order (user decision 2026-12-04), in four groups:
  awaiting by nearest deadline; 수정 요청; 서명 완료 (근무 중); then every finished row — 거부 · 만료 · 종료, a
  서명 대기 that can no longer be signed (deadline passed or 퇴직) and a 퇴직 record's 서명 완료 (not 재직 중 by
  `employedOn`; left only before 퇴직 확정 or on legacy data, since 퇴직 확정 ends it — WHALEERP-820) — latest first by `workEndDate` when set, else
  `endDate`, else the KST day of `processedAt` (`sentAt`). Ties, and the 수정 요청 · 서명 완료 groups, go by
  `processedAt` newest, then `contractId` desc.
  `workEndDate` (근무 종료일, WHALEERP-798) is set for contracts whose work ended — 종료 closed from 서명 완료 (the
  last history row's `fromStatus`; with no 종료 row, any history row into or out of 서명 완료, as `SIGNED_ONCE`
  reads a legacy contract) and the 서명 완료 of a record that retired after the contract started — and is not
  null there unless even `startDate` is missing, so the app never shows 「기간 정함 없음」 for them: the earliest of `endDate`, the day before the start of the contract that
  renewed it (`contractsAsPrevious` that reached 서명 완료 — still signed, or 종료 with any history row into or out
  of 서명 완료, by any actor:
  unlike `SIGNED_ONCE`, a renewal replaced after signing still counts, since the old contract ran up to its start), the record's `retiredDate` when it is not before
  `startDate` (a 재입사 renewal on a new record links the old record's contract), and the KST day it was ended;
  with none of those, the `sentAt` day, then `startDate`. A 종료 closed before it was ever signed (퇴직 · 폐점 ·
  탈퇴 closing pending contracts, 대체) never ran, so it gets null and sorts by `endDate` or its closing day — its
  closing day can be before `startDate`.
  A record that retired before its 서명 완료 started never worked it: null, still in the finished group — also once
  that contract is 종료 (퇴직 확정 closes it, WHALEERP-820; before, a 종료 there fell back to its other dates). Likewise
  any computed date before `startDate` (signed, then ended or renewed before it started) gives null, so the app
  never shows an end before the start.
  `workEndDate` is on the list only — the detail keeps showing the agreed period (`endDate`). It is computed for the list, not stored: `endDate` is the
  signed agreement and stays as it was — the same reason 퇴직 never rewrites it ([staff retirement](/api/staff-retirement.md)).
  A 기간 정함 없는 contract ended by its renewal therefore ends the day before the renewal starts.
  A 날인 대기 with no deadline goes after the dated ones; a row with no `processedAt` (state restored without
  history) sorts by `sentAt`. 직원 앱 still splits 진행 중 (서명 대기 · 수정 요청) from the rest and keeps this order
  inside each part.
- **`GET /me/contracts/:contractId`** — the list row plus the contract terms (`ContractTermsDto`, the same
  fields and conversion as the 관리자 detail via `contract-terms.ts`: dates, 근무장소, 주휴일, 시급 · 수당,
  hours, 연차 · 퇴직금 문구, 지급, 수습, 4대보험 두 칸, `workDays`), and:
  - `worker` — the contract's 근로자 칸 (관리자 entered 이름 · 번호 · 생년월일 · 성별 · 외국인 여부, the
    직원 레코드's 직무, and the address fixed at 날인 — empty before). An old contract with no party row
    shows the 직원 레코드's 이름 · 번호 like the 관리자 detail; the 대조 still uses an empty contract.
  - `employer` — the 사업주 칸: the store's name · phone · address and its `store_business_profiles` 상호 ·
    사업자등록번호 · 대표자 · 사업장 주소 (null until registered). A missing store row is broken data → 500. Once
    the party row holds the 사업주 칸 (fixed at 날인, or written by the backfill), `tradeName` · `ceoName` · `registrationNumber` · `bizAddress` ·
    `bizAddressDetail` · `storePhone` are the fixed values (the 처리 완료본's), `tradeName` holding the 점포명 when the
    store had no 상호; `storeName`, the store address and `bizZipCode` stay live.
  - `account` — 「본인인증으로 확인된 정보」: the account's 이름 · 번호 · 생년월일 · 성별 · 외국인 여부 ·
    주소.
  - `mismatches` — `identityMismatches` against the account, exactly what 날인 would 409 with
    (`EMPTY_CONTRACT_IDENTITY` when there is no party row); `signable` = `awaitingSignature` and no
    mismatches.
  - `documents` — `{ contractDocumentId, kind, fileName }`, only the kinds the app uses (`myDocumentWhere` allow-list
    `MY_DOCUMENT_KINDS`: 처리 완료본 · 종이 계약 근로계약서 · 임금계약서) — so no 직원 필기 서명, and no 보낸 원본: one made before the 관리자 corrected the 근로자 and re-sent — or one that
    becomes 「current」 again when a failed re-send is undone and `sent_at` goes back — can carry another person's
    이름 · 생년월일 · 번호 (api #211 review, twice). The app only uses the 처리 완료본 and 종이 계약 files. The 관리자
    detail keeps listing every send's 보낸 원본 as the record.
    Each one downloads through the route below.
  - `sentAt` is what the app sends back on 날인 (a different value is 409 `CONTRACT_RESENT`).
- **`articles`** — 제1~10조 from the clause template (`contract-template.ts`, WHALEERP-131), the same one the
  보낸 원본 · 처리 완료본 PDFs use: `{ title, blocks }`, a block being `TEXT` (`text`), `TABLE` (제3조 요일 표:
  `header`, `tableRows[{ cells, off }]`) or `VALUES` (`values[{ label, value }]`, empty values left out). The first
  `TEXT` follows the title on the same line. The wording is the 직원 앱's 원안 moved here as is (휴일 · 연차 · 가산
  조항 wait for the 노무사 review, PAY-5); a change re-renders signed contracts in the app but not their PDFs.
  제9조 names the 사업주 as the one who hands over the contract — 「사업주는 계약을 체결하면 곧바로 계약서를 근로자에게
  교부한다」 (2026-11-19, the same term as the PDF 사업주 칸; it was 「사용자는 …」). One
  addition: an old contract with no 주휴일 but 주 15시간 이상 says 「주휴일이 정해지지 않았다.」 instead of the 15시간 미만
  sentence, which would contradict its own 제3조. 제3조's hours use `weeklyMinutesOf` / `dayMinutesOf`
  (`contract-terms.ts`), the same calculation as the save check. 제5조 of a 정직원 contract with a 시급 adds
  「월급(세전)」 right after 시급 — 「2,626,811원(기본급 … + 고정 연장근로수당 … + 야간근로 가산수당 … + 비과세 …)」
  (WHALEERP-817, 2026-12-09 김민식). It is the 관리자 작성 화면's `fullTimePay` again: 시간 × 시급 × 배율 (기본 1 · 연장 1.5 ·
  야간 가산 0.5) rounded per line, plus the three 비과세 칸. Nothing is stored (CTR-20) — a signed contract's values do not
  change, so neither does the amount; but a change to this formula would re-render signed contracts in the app (not their
  PDFs), like any wording change. Zero parts are left out, 기본급 always shown; 파트타이머 (hours vary) and contracts without
  시급 or 월 기본시간 (old ones from before the 2026-11-10 required check) get no 월급 line.
- Reads run in one transaction only so Prisma sends the relation queries one after another (PGlite e2e).
- **`GET /me/contracts/:contractId/documents/:contractDocumentId/download-url`** (WHALEERP-146 종이 계약
  날인본 · 임금계약서, 149 처리 완료본 내보내기; `MyContractDocumentsController`, its own controller so the 날인
  request limit does not apply) — `{ url }` (`DownloadUrlResponseDto`), the same 300-second signed URL as the
  관리자 `…/download-url`; it saves under the original `fileName` (`Content-Disposition: attachment;
  filename*=UTF-8''…` is set on the S3 response, not by this API). The app hands that file to the share sheet.
  The path ends in `/download-url` like every other download route here, because the reply is a URL, not the file.
  - Not mine (same `myContractWhere`) → the detail's 404 body. Then the file must belong to that contract and be
    one `documents` lists (same `myDocumentWhere`) → else 404 「파일을 찾을 수 없습니다.」 — so another contract's
    file id under my contract is 404 too.
  - **처리 완료본 (`SIGNED_COPY`) only for executed contracts** — `SIGNED`, or `ENDED` with a `SIGNED → ENDED`
    status history row (any actor: the nightly end or an admin replacement), or an old `ENDED` with no history at
    all (the same fallback as the admin detail's paper registration date). `ENDED` also comes from 임시저장 · 발송
    대기 · 서명 대기 · 수정 요청, so the status alone is not enough. Otherwise **409 `CONTRACT_STATUS_CONFLICT`**
    with the current `status` — the same code and fields as a refused transition, with its own message (「처리 완료본은
    체결이 끝난 근로계약에서만 받을 수 있습니다.」, not 「새로 고쳐 상태를 확인」). 409 rather than 404 because the detail
    does list the file; it is the state that refuses. The detail still lists a `SIGNED_COPY` whatever the status; the
    app should offer it only for executed contracts. This is a third
    "executed" rule next to `SIGNED_ONCE` and `contractCovers`; unifying them waits for the open contracts PRs. `SENT_ORIGINAL` · `PAPER_EMPLOYMENT_CONTRACT` · `WAGE_CONTRACT` have no state gate.
  - 404 · 409 come before the storage check; storage not configured → 503 (as 날인). A failure building the URL
    propagates (500), as in the 관리자 route.
  - `SIGNED_COPY` rows come from `ContractFilesService` (below); the gate is tested with rows written directly, and
    `my-contracts.e2e-spec.ts` downloads a real one after 날인.

# 근로계약서 파일: 보낸 원본 · 처리 완료본

WHALEERP-131 (2026-10-29). `ContractFilesService` renders A4 PDFs (`contract-pdf.ts`, pdfkit, the payslip PDF's
Pretendard fonts) from the clause template above plus the 사업주 · 근로자 칸 and a 서명 칸. Electronic contracts
only — a 종이 계약 has no body. The employer block is headed 「사업주」 with 사업체명 · 대표자 · 사업자등록번호 · 주소 ·
전화번호, as in the 고용노동부 표준근로계약서 (WHALEERP-752, 2026-11-19 — 「사용자」 read like an app user). 전화번호 is
the 근무지 점포's 연락처; it is optional, so when there is none the row is left out instead of 「-」 (WHALEERP-753 — not
filled from the 대표자 or BP 연락처).

- **보낸 원본 (`SENT_ORIGINAL`)** — one per 발송: `contract_documents.sent_at` = the contract's `sent_at`. Made after
  a send that went out (or that the 직원 answered first) — `ContractsService.settledResult` (저장 · 고쳐 보냄 · 근로자
  정보 수정) and `ContractSendService.send` (재발송) call `afterSent` without waiting. 사업주 칸 = the store now;
  근로자 주소 is always empty (it is fixed at 날인, so it was not on the contract when sent — even when the batch
  makes the file after the 직원 signed); the 서명 칸 is empty and a note says it is the pre-signature copy.
  A re-send makes a new one; earlier ones stay. File `근로계약서-서명요청본-{id}-{KST yyyymmddHHMM}.pdf` (2026-12-02 — was `보낸원본`; the enum label of `SENT_ORIGINAL` is now 「서명 요청본」, migration `20261203093241_team3_contract_document_labels`). Its note reads 「근로자가 서명하기 전에 발송한 계약서입니다. 서명을 마친 계약서는 서명 완료본으로 따로 보관됩니다.」
- **처리 완료본 (`SIGNED_COPY`)** — one per contract, needs the `SIGNATURE` row; the PNG is read back from storage
  and drawn in the 서명 칸. 사업주 칸 = the values on the party row (`employer_*`, fixed at 날인). A contract signed
  before those columns existed is made with the store's current values, logged, and those values are written to
  `employer_*` · `fixed_work_location` · `fixed_job_title` in the same transaction as the file row so the app detail
  shows what the PDF shows; `employer_fixed_at`
  stays NULL — that NULL is the record that they are not 날인 시점 값. `employer_fixed_at` is the `→ SIGNED` history
  row's time (DB clock), the same as `signedAt`.
  계약 체결일 = the latest `→ SIGNED` history row (KST date). File `근로계약서-서명완료본-{id}.pdf` (2026-12-02 — was `처리완료본`).
- **One copy each**: partial unique index `(contract_id, kind, sent_at) WHERE kind IN ('SENT_ORIGINAL', 'SIGNED_COPY')`
  plus a CHECK that those kinds carry `sent_at`. `make` reads under REPEATABLE READ (the terms and `sent_at` of one
  moment), uploads, then inserts; the loser of a race gets P2002, deletes its upload and answers `EXISTS`. A failed
  insert keeps the file only if a row points at it (commit may have gone through), like 날인.
- **채우기 배치** (`ContractFilesScheduler`, `contract-files`, every 10 minutes, `waitForCompletion`, no batch lock —
  the PDFs must not sit in the 60-second lock transaction; the unique index keeps one copy): up to 50 체결 계약 with a
  `SIGNATURE` but no `SIGNED_COPY` (the **백필** for contracts signed before this shipped, and retries of a failed
  `afterSigned`), and up to 50 contracts sent **5 minutes to 24 hours ago** with no 보낸 원본 for that `sent_at`. The
  lower bound skips sends still being dispatched or undone; older sends are not filled — the store values of that
  moment are unknown, and a 보낸 원본 the batch makes late carries the store values of the batch run. A contract whose
  make throws is left out of the next runs for an hour (in process memory, `FILL_RETRY_AFTER_MS`) so a few contracts
  that always fail (a lost signature object, an image pdfkit cannot read) cannot hold the first 50 places forever.
  Storage not configured → nothing.
- **제2조 of a signed contract** (app `articles`, `worker.jobTitle` and the 처리 완료본) uses the fixed 근무 장소 · 직무
  when the party row has them; unsigned contracts and 보낸 원본 use the live values.
- **Known limits**: Before running the migration on a database, check that no `SENT_ORIGINAL` · `SIGNED_COPY`
  row exists (nothing wrote them before; the new CHECK would refuse such rows without `sent_at`).
- Admins see both kinds in `GET /contracts/:id` `documents` and download them through the existing route.

# 퇴직자 근로계약 파기: contract-purge (WHALEERP-645)

`ContractPurgeScheduler` runs `contract-purge` every day at 05:00 한국 시각 inside `runExclusive`
(RET-01 · RET-07, 파기 기준은 노무사 · 법무 검토로 확정 2026-11-03 재영).[^contract-purge]

- **Who**: staff records that are 퇴직 확정 (`employment_status = 'RETIRED'`) with `retired_date` more than
  3 years ago in 한국 날짜 — the record stays through 퇴직일 + 3년 and goes the next day (`retiredBefore`;
  2월 29일 퇴직은 3년 뒤 2월 28일까지). 퇴직 예정 (still `EMPLOYED` with a date) and 재직 records keep their
  contracts. A withdrawn account changes nothing (RET-07). The staff record itself stays.
- **Unit is the staff record**: all of its contracts go together, so a 재계약 chain is never half cut.
  At most 100 records are deleted per run (`CONTRACT_PURGE_BATCH_SIZE`, smaller than the other purges' 5000
  because files are deleted inside the 60-second transaction); the rest go the next day.
- **급여명세서 blocks a record** (2026-11-03 김민식): `payslips.contract_id` is NOT NULL · RESTRICT and
  payslips are another area (생성일 + 3년, RET-02), so a record with any contract a payslip points at is
  skipped whole, every day, until the payslips are gone. Such records are left out of the pick (they
  never fill the 100) and counted in the log `contract purge SKIPPED_PAYSLIP staff=N`. The payslip purge
  (`payslip-purge`, 04:50, WHALEERP-649) deletes payslips 3 years after creation; once a record's last payslip is purged (and its 퇴직일 + 3
  years has passed), the record becomes a target from this batch's run that same morning — the per-run limits and the
  file conditions above can still push it later. The last payslip usually comes after the 퇴직일, so such a record
  goes days to about a month after 퇴직일 + 3 years.
- **Pick without locks, then lock once in id order** (api #238 리뷰): `pickTargets` reads candidates oldest
  퇴직일 first, 500 at a time (`CONTRACT_PURGE_SCAN_SIZE`, keyset on `(retired_date, staff_member_id)`), without a
  lock, until 100 are chosen, reading at most 10 pages (`CONTRACT_PURGE_MAX_SCAN_PAGES`, 5000 records) so the
  re-reading never eats the file-deletion time. The cursor's 퇴직일 travels as text (`retired_date::text`), not
  as a JS `Date`. A record whose files cannot be deleted — a `storage_key` that is not a stored key
  (`StorageService.isStoredKey`), or files while no storage is configured — is left out and counted by reason
  (`contract purge SKIPPED_FILES staff=N (이번에 본 것): <까닭>`, an error that needs a person; N counts only the
  records this run read), so such records do not hold the window; records without files are deleted even
  with no storage. More than 5000 of them in front would push the rest back — the log shows it every day. The chosen staff
  rows are then locked **once**, `FOR NO KEY UPDATE` in `staff_member_id` order — the order
  `lockStaffForReplace` and the daily contract batch use, so it cannot deadlock with a contract save — and
  퇴직 · the date are checked again under the lock. Then the contract rows `FOR UPDATE`, then payslips are read
  again: a payslip committed before the lock drops that record instead of failing the batch with 23503
  (`SKIPPED_PAYSLIP_AFTER_LOCK staff=N`). The rows that point at the contracts (work schedules, retirement
  logs, other contracts' `previous_contract_id`) are locked too — every lock is taken before any file is
  deleted, so nothing after the files waits on someone else's transaction except the notification rows
  (short writes such as 읽음 only). The four columns that point at a contract are indexed
  (`20261103061553_team3_contract_reference_indexes`), so neither the RESTRICT checks nor these locks scan
  whole tables.
- **Files first**: the locked contracts' `contract_documents.storage_key`s are deleted from storage
  (`{ thumbnail: false }`) record by record, in 퇴직일 order, before any row.
  - Keys are checked again (a file added after the pick): a record with a key that cannot be deleted is
    deferred with **no** file deleted (`contract purge FILES_DEFERRED staff=…`), so no record sits with part
    of its files gone for a reason that never goes away.
  - A delete that fails (S3 trouble) defers that record and the next goes on. Some of its files may already be
    gone while the rows remain, so 내려받기 of those files fails until the next successful run deletes the rest
    (S3 treats a missing key as success) — a transient failure heals the next day.
  - Once 25 seconds have passed since the run started (`FILE_DELETE_BUDGET_MS`), records with files wait for
    the next day (records without files are still deleted), so a slow or stuck S3 (25-second deadline per
    delete) still leaves time to delete the rows and commit inside the 60 seconds. A rollback after files are
    gone leaves rows whose files are missing; the next run deletes them again.
- **What else goes, in order** (2026-11-03 김민식): work schedules made from those contracts
  (`work_schedules.source_contract_id` — already past their own 생성일 + 3년) with their history and
  `WORK_SCHEDULE` notifications (`deleteWorkSchedules`, the same order as `work-schedule-purge`, after
  locking them `FOR UPDATE`); every `related_type = 'CONTRACT'` notification — 관리자 운영 알림 and 직원 앱
  알림 such as 근로계약서 발송 — with recipients and deliveries; then
  `contract_documents` · `contract_status_histories` · `contract_parties` · `contract_work_days` · `contracts`.
- **Unlinked, kept**: `staff_member_retirement_logs.contract_id` → NULL, together with its
  `previous_contract_end_date` (the CHECK `…_end_date_needs_contract` refuses a date without a contract); any contract whose
  `previous_contract_id` points at a deleted one → NULL (also inside the record, since RESTRICT checks each
  row at once). **Untouched**: 알림톡 발송 기록 (`alimtalk_send_logs.related_id`, no foreign key) and mail logs.
- The log line `contract-purge RAN processed=N` counts deleted contracts. 신고 정보 · 계정 변경 이력 go in
  their own jobs ([My profile](/api/my-profile.md)).

# GET /contracts/store-options

The 근무지 dropdown's source: `{ items: [{ storeId, name, storeTypeCode, isHq }], total }`,
undeleted and not `CLOSED`, by name, and only the stores the admin may write
contracts for — managed, and for 본사 역할 (the BM · BA roles, not the 본사 점포) 직영 only (the per-store half of the
contract rule above: a new contract has no 직원 whose consent could open it).
`storeTypeCode` and `isHq` were added on 2026-11-17 so the screen can mark the 본사 점포 (`stores.is_hq`), which
is `DIRECT` too, so it counts as 직영 here; it does not appear for FM · FA, whose scope drops it; the others see it by permission and mapping
([admin authentication](/api/admin-auth.md)).
403 for an account that is not in use. It moved from `GET /stores` on 2026-10-14,
when that path became the 점포 정보 관리 list ([Store management](/api/stores.md));
the two answer different questions — this one is "where may I write a contract",
that one is "what may I manage" — so they stay separate. On 2026-10-30 it moved
again from `GET /stores/options` to here (WHALEERP-638): only a `@MenuPermission`
route gets the tab BP from the guard, so it now needs 근로계약 작성 or 수정 permission
(the screens that call it need the same) and follows the tab BP — a platform account
gets the chosen BP's stores, and without the header the same 400 as the other
contract routes. Front's `contracts/new/load-form-data.ts` follows. The old path is
gone, so the two must ship back to back: api alone breaks the old front's 작성 ·
이어 쓰기 screens (its 404 is not caught, the error screen shows) until front
follows.[^contracts-service]

# 작성 템플릿: /contracts/templates (WHALEERP-816)

The 작성 화면 saves a named set of 근로 조건 and loads it back (2026-12-08 김민식). `GET /contracts/templates` lists them
grouped by 근무지 — `{ groups: [{ storeId, storeName, items: [{ contractTemplateId, name, storeId, storeName, employmentType,
wageAmount, modifiedAt, modifiedBy }] }] }`, the group without a 근무지 (`storeId: null`) first, then by store name (store id on a
tie), each group's items by name (the 팝업 shows them 점포별로 묶어, 2026-12-08 김민식);
`GET /contracts/templates/:id` adds every field plus `workDays` (HH:mm, same shape as the contract detail); `POST` saves,
`PUT /:id` overwrites (every field takes the body's value — a field left out is cleared — and the 근무 요일 are replaced),
`DELETE /:id` removes the row (204; `contract_template_work_days` go with it by `ON DELETE CASCADE`). All five take 근로계약
작성 **or** 수정 permission, the tab BP, admin tokens only.[^contract-templates-controller]

What a template holds is the contract's 근로 조건 — 근무지 (`store_id`, may be empty) · 근무 장소 · 고용 형태 · 직무 · 근무 요일과
시간 · 주휴일 · 시급 · 비과세 수당 · 월 고정 연장근로 · 기본시간 중 야간근로 · 지급 월 · 지급일 · 지급 방식 · 수습 · 연차 · 퇴직금 조항 ·
4대보험. Not the 당사자 (이름 · 번호 · 생년월일 · 성별 · 외국인), not the 계약 기간, not 월 기본시간 (the screen recomputes it from the
근무, a read-only field since WHALEERP-804), not 계약 방식. This is unrelated to `contract-template.ts` (WHALEERP-131), which is
the 조항 wording every contract is drawn with.[^contract-templates-migration]

Traps:

- **Registration order is the route.** `ContractTemplatesController` (`@Controller('contracts/templates')`) must come
  before `ContractsController` in `ContractsModule.controllers`: Nest matches in registration order, and
  `GET /contracts/:contractId` would read `templates` as a contract id and 404 through `ContractIdPipe`. A controller spec
  pins the order; the DB e2e fails with 404 if it is swapped (checked).
- **Who sees a template**: the tab BP's templates whose 근무지 is empty or one of the admin's 근무지 choices — the same
  per-store rule as `GET /contracts/store-options` (managed, and for 본사 역할 직영 only) but **without** the 운영 중 filter, so a
  template keeps working while its store is 미운영 and the screen drops a 근무지 that is not in its choices. A template
  outside that set is 404 for read, overwrite and delete; saving one with such a 근무지 is 404 `근무지 점포를 찾을 수 없습니다.`.
- **Deleting a store deletes its templates** (2026-12-08 김민식): 점포 관리 `DELETE /stores/:id` `deleteMany`s the store's
  `contract_templates` in the same transaction, the 근무 요일 going by cascade; a BP 삭제 deletes **all** of the BP's templates,
  근무지 or not (nobody can pick a deleted BP). Save and overwrite lock the tab BP row and then the 근무지 store row `FOR SHARE`
  first (`lockLiveScope`; 근무지 left out or `null` locks only the BP) and 404 if either was deleted meanwhile, so a save racing
  a BP or store delete either waits and 404s or is seen and deleted by it. A deleted store drops out
  of every scope (manageable stores exclude deleted ones), so a template left behind could be neither seen nor removed and its
  name would hold the BP's unique index for good — every save of that name a 409 with `null`. 폐점 (`CLOSED`, not deleted)
  keeps them.
- **Checks are the 임시저장's**: formats and ranges (30분 단위 · 정수 범위 · 1000자; no NUL in the text fields — `NO_NUL`,
  PostgreSQL refuses it; `workDays` items must be objects — `ValidateNested({ each })` walks into a nested array and passes
  it, so `[[]]` was a 500), plus the same-weekday / 시업 · 종업 · 휴게
  checks (`checkWorkDay`, exported from the contract service) and 수습 기간 · 감액률 together. 최저임금, 주휴일 (15시간) and 수습
  (정직원 · 1년) are checked when a contract is saved with those values — a template outlives the 최저임금 it was saved under.
  The DB repeats the ranges as CHECKs (contracts' own, prefixed `contract_templates_`).
- **Name clash is checked before writing.** The name is unique per BP (`contract_templates_bp_code_id_name_key`, names
  trimmed · NFC by the DTO). Save and overwrite look the name up first and answer 409 `CONTRACT_TEMPLATE_NAME_TAKEN`
  with `contractTemplateId` = that template when the caller can see it (the screen offers to overwrite it with `PUT`) or
  `null` when it cannot (another 점포's template — pick another name). A save that loses a race to the unique index gets the
  same 409 with `null` and does not re-read: on the PGlite e2e database a read right after the failed insert came back
  empty, and re-reading only to fill an id is not worth that. Only a P2002 on `contract_templates_bp_code_id_name_key`
  (the pg adapter's `driverAdapterError.cause.constraint.index`, as `bp-admins` reads its email key) becomes that 409.
- **Overwrite locks the template row before the 근무 요일**: BP · store `FOR SHARE` → `contract_templates … FOR UPDATE` →
  re-read it under the caller's scope (moved out of scope meanwhile → 404) → delete and re-insert the days. Delete likewise
  deletes by id **and** the scope, so a template moved out of scope meanwhile is a 404, not deleted. Two overwrites of one template then queue on the row; deleting the days first let the second miss
  the first's new rows and hit the `(contract_template_id, weekday)` key.[^contract-templates-service]
- **`PayMethod`'s OpenAPI description** comes from the first DTO field that names the enum, and the template controller is
  now registered first — so the template DTOs carry the same `급여 지급 방식 — 계좌 · 현금` comment; without it the shared
  `PayMethod` schema lost its description.

[^contract-templates-service]: 근로계약서 작성 템플릿 저장 · 불러오기 (WHALEERP-816)
[^contract-templates-controller]: ContractTemplatesController — /contracts/templates
[^contract-templates-migration]: contract_templates · contract_template_work_days (WHALEERP-816)
[^create-dto]: CreateContractDto
[^contract-purge]: 퇴직자 근로계약 파기 contract-purge (WHALEERP-645)
[^contracts-controller]: ContractsController
[^contracts-service]: ContractsService
[^contract-duplicates]: 계약 중복 검사 (WHALEERP-129)
[^contract-status]: 계약 상태 전환 (WHALEERP-151)
[^contract-delivery]: 근로계약 보내기 (WHALEERP-136)
[^contract-send]: 근로계약 재발송 (WHALEERP-136 · 611)
[^list-query]: ListContractsQueryDto
[^admin-scope]: AdminScopeService
