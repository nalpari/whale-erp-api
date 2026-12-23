---
type: API
title: Store management
description: 관리자 웹 「점포 정보 관리」(MN000002) — list, register, edit, status change and delete of 1팀 stores with their floors, 사업자정보, 운영정보 (소개 · SNS URL · 영업시간 · 브레이크 타임 · 편의시설), 대표 이미지 (`PUT · DELETE /stores/:id/image`), 서브 이미지 9장 (`/stores/:id/sub-images`), 점포 공지 1건 (`PUT · DELETE /stores/:id/notice`), 엑셀 (`GET /stores/excel`, 공통 [엑셀](/api/excel-exports.md) 규칙) and change history; one-way status, operating needs 사업자 인증, coordinates, 주소 and 연락처, and the 국세청 check uses the same client as BP signup. Platform accounts work in the BP picked in the header (`X-Bp-Code-Id`).
tags: [admin, store, permission, storage]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-18T02:12:28Z }
sources:
  - id: store-management-service
    resource: ../../src/stores/store-management.service.ts
    title: StoreManagementService (list · detail · histories · transitionCheck · create · update · remove · verifyBusiness · putImage · removeImage · addSubImage · reorderSubImages · removeSubImage · putNotice · removeNotice · excelCount · excelFile · excelScopeKey)
    last_modified: 2026-12-18T01:24:00Z
  - id: store-operation-info
    resource: ../../src/stores/store-operation-info.ts
    title: 영업시간 · 브레이크 타임 · 편의시설 — planBusinessHours(검증 · 요일 행 · 24시간 · 익일 마감 · 전날 겹침), breakTimesOf, 이력 문구
    last_modified: 2026-12-10T07:00:00Z
  - id: store-operation-info-migration
    resource: ../../prisma/migrations/20261202001826_team1_store_operation_info/migration.sql
    title: stores.introduction · store_image_files 대표/서브 · store_business_hours · store_amenities
    last_modified: 2026-12-02T01:32:00Z
  - id: store-business-hours-overnight-migration
    resource: ../../prisma/migrations/20261210153925_team1_store_business_hours_overnight/migration.sql
    title: store_business_hours.is_open_24_hours · closes_next_day 와 CHECK(익일 마감의 끝 < 시작, 두 칸의 짝)
    last_modified: 2026-12-10T07:00:00Z
  - id: store-sns-url-notice-migration
    resource: ../../prisma/migrations/20261218102353_team1_store_sns_url_notice/migration.sql
    title: 점포 SNS URL · 점포 공지 — stores 칸 4개 · CHECK 4개
    last_modified: 2026-12-16T20:53:17Z
  - id: hq-store
    resource: ../../src/stores/hq-store.ts
    title: 본사 점포 — createHqStore · saveHqProfile · syncHqStatus · hqStatusOf(운영 조건 = missingForHqOperation, 주소 · 연락처 제외)
    last_modified: 2026-12-02T01:32:00Z
  - id: next-store-code
    resource: ../../src/stores/next-store-code.ts
    title: claimStoreCode — 점포코드 잠금 · 채번(점포 등록 · 본사 생성 공용)
    last_modified: 2026-11-17T06:50:00Z
  - id: store-closings-service
    resource: ../../src/store-closings/store-closings.service.ts
    title: StoreClosingsService — 폐점 확인 · 저장(점포 폐점 · 회원 탈퇴 · BP 탈퇴가 같이 씀), retryOnDeadlock
    last_modified: 2026-11-09T10:00:00Z
  - id: store-closing-response
    resource: ../../src/store-closings/dto/store-closing.response.dto.ts
    title: 폐점 확인 · 결과 응답(점포별 점포명 · 점포코드 + 합계)
    last_modified: 2026-11-09T08:00:00Z
  - id: store-closings-module
    resource: ../../src/store-closings/store-closings.module.ts
    title: StoreClosingsModule — 점포 관리 · 회원 탈퇴가 import 하고 BP 탈퇴가 import 할 진입점(StaffMembersModule 의 RetirementService 를 쓴다)
    last_modified: 2026-11-09T08:00:00Z
  - id: stores-controller
    resource: ../../src/stores/stores.controller.ts
    title: /stores routes and the menu permission per action (`/stores`, MN000002 today)
    last_modified: 2026-12-16T20:53:17Z
  - id: store-excel
    resource: ../../src/stores/store-excel.ts
    title: 점포 목록 엑셀 — 화면 [표] 보기와 같은 열 · 서식(정책은 공통 엑셀)
    last_modified: 2026-11-06T02:00:00Z
  - id: store-format
    resource: ../../src/stores/store-format.ts
    title: 상태 전환 · 운영 조건 · 진행 중 근로계약 · 이력 보존 기한 · 라벨
    last_modified: 2026-12-02T01:32:00Z
  - id: store-business-verifier
    resource: ../../src/stores/store-business-verifier.ts
    title: STORE_BUSINESS_VERIFIER — 국세청 진위확인 slot
    last_modified: 2026-10-15T05:28:40Z
  - id: nts-store-business-verifier
    resource: ../../src/stores/nts-store-business-verifier.ts
    title: NtsStoreBusinessVerifier — 점포 값을 국세청 클라이언트 모양으로
    last_modified: 2026-10-15T06:37:12Z
  - id: save-store-dto
    resource: ../../src/stores/dto/save-store.dto.ts
    title: CreateStoreDto · UpdateStoreDto · VerifyStoreBusinessDto · ReorderStoreSubImagesDto · SaveStoreNoticeDto
    last_modified: 2026-12-18T02:12:28Z
  - id: list-stores-query
    resource: ../../src/stores/dto/list-stores-query.dto.ts
    title: ListStoresQueryDto · StoreExcelQueryDto · StoreHistoryPageDto
    last_modified: 2026-10-29T05:17:36Z
  - id: store-response
    resource: ../../src/stores/dto/store.response.dto.ts
    title: 목록 · 상세 · 이력 · 이미지 · 서브 이미지 · 운영정보 · 인증 결과 · 수정 결과 응답
    last_modified: 2026-12-16T20:53:17Z
  - id: stores-module
    resource: ../../src/stores/stores.module.ts
    title: StoresModule — StorageModule, NtsModule verifier provider, StoreClosingsModule
    last_modified: 2026-11-04T07:00:00Z
  - id: api-enums
    resource: ../../src/enums/api-enums.ts
    title: API 전용 enum — StoreOperationRequirement · StoreBusinessVerificationResult · StoreScopeType(DIRECT · FRANCHISE · HQ, GET /enums 로 제공, 한글은 store-scope-type.ts)
    last_modified: 2026-12-16T08:20:33Z
  - id: stores-db-e2e
    resource: ../../test/stores-db.e2e-spec.ts
    title: 실제 DB e2e — 동시성은 E2E_REAL_POSTGRES=1 에서만
    last_modified: 2026-12-18T01:24:00Z
  - id: stores-e2e
    resource: ../../test/stores.e2e-spec.ts
    title: DB 없는 e2e — 쿼리 · 본문 변환, 가드 연동, 뺀 bpCodeId 쿼리의 400
    last_modified: 2026-11-04T07:00:00Z
  - id: store-excel-source
    resource: ../../src/stores/store-excel.source.ts
    title: StoreExcelSource — 공통 엑셀에 주는 건수 · 파일(/stores)
    last_modified: 2026-10-29T02:30:00Z
---

# What it covers

The 관리자 웹 menu MN000002 「점포 정보 관리」 (`/stores`): list S-BAYAJS, register,
detail S-AGGZZG, status change S-MNRZOM, edit S-JEPOMK and delete, plus the 대표
이미지 and the 엑셀 download. It manages 1팀's `stores` with `store_floors`,
`store_business_profiles`, `store_image_files` and
`store_change_histories`.[^store-management-service]

The source was the front repository's demo, mockups, flow chart and
`okf/stores.md` (which carries the STORE-1 – 4 decisions), plus the 1팀 physical
ERD. The Manyfast 기능명세서 itself could not be read (2026-10-14), so a rule that
exists only there is not here.

Out of the first cut, each for want of infrastructure rather than a decision:

- The 주소 검색 / 좌표 계산, which the screen does on its own.

(엑셀 예약 생성 for 10,000+ rows was on this list until 2026-10-28; it is now the common
[Excel exports](/api/excel-exports.md).)

# Who sees which stores

Every MN000002 route carries `@MenuPermission(action)` for its action
(read · create · update · delete; `auth/menu-permission.guard.ts`, which also adds
`@UserTypes('admin')`) — the guard finds the menu by the controller path `/stores`,
MN000002's URL, so sub-paths such as `/stores/:id/image` are judged by it too (since
2026-10-21; before that each route named `MN000002`) — then the service applies the scope.[^stores-controller] Until
2026-10-20 only the image upload used the guard and every other handler called
`MenuPermissionsService.assert` itself; 1팀 moved them all to the guard, like the other
관리자 웹 screens ([admin authentication](/api/admin-auth.md)).

**The permission now comes first on every route.** A guard runs before pipes and the
handler, so an admin without the right — or an account no longer in use — gets 403
even for a malformed request (which used to be the validation pipe's 400) or an id
outside `1..2147483647` (which used to be 404). An admin with the right sees the same
answers as before. For the upload this was already so, and it is why the upload used
the guard first: a Nest interceptor runs after the guards, so the 403 comes before
`AttachmentsInterceptor` buffers up to 5MB of multipart. The multipart size and count
(400) come after the guard, and the file kind is checked in the service.

**The controller hands the service `user.id` and the guard's target BP** (`@TargetBp()`,
from `X-Bp-Code-Id`; since 2026-10-22). `loadCaller` reads the account
once — role type, role group, 소속 BP, `is_all_stores`, `bpCode.isPlatform` — and
refuses (「사용할 수 없는 계정」 403) an account that stopped being usable after the
guard passed. It does **not** re-check the menu right: the upload's old second
in-handler check, which also caught a permission withdrawn while the multipart was
being read, is gone, so such an upload now completes. On `POST /stores` that read now
happens before the coordinate-pair check, so an unusable account gets its 403 ahead
of that 400.

- **플랫폼 계정** see only the stores of the BP picked in 관리자 웹's header
  「웨일ERP」 — the guard's target BP (`X-Bp-Code-Id`; an unknown, deleted or platform
  BP, or a malformed or repeated header, is the guard's 404) — on every route: list, excel, detail, histories, transition
  check, register, edit, delete, image and the verification preview. **Without the
  header every one of them is a 400 「점포를 볼 BP 를 골라 주세요.」**, before any store
  is read: the guard then names the account's own platform BP, which has no stores.
  This is the same rule as [BP role groups](/api/bp-role-groups.md) (2026-10-22);
  until then a platform account saw every BP's stores at once. Registering goes into
  the target BP. The body's `bpCodeId` is deprecated: front still sends it, so it is
  accepted when it equals the target BP and a 400 「다른 BP 에 점포를 등록할 수
  없습니다.」 otherwise — drop it once front stops sending it (the global pipe would
  400 an unknown key). The list and excel no longer take a `bpCodeId` query; the BP
  comes from the header only. A platform account is **PM or PA _and_
  belongs to the platform BP** (`bp_codes.is_platform`) — the same test as
  `AdminScopeService.isPlatformAdmin` and the guard's `platformOnly` (`isPlatformRole`),
  though this screen takes no `platformOnly`. `loadCaller` reads `bpCode.isPlatform` with
  the account and puts `isPlatform` on the caller; the role type alone is not
  enough: a PM · PA row filed under a customer BP would be read as a platform
  account — every route a 400 on its own BP, and the mapping limit skipped.
- **Every other account** sees its own BP's stores — all of them with
  `is_all_stores`, otherwise only the mapped ones. A header naming another BP is the
  guard's 403; registering with another `bpCodeId` in the body is a 400. **A PM · PA
  in a customer BP is treated exactly like this** — own BP, mapped stores when not
  전체 점포, registering without `bpCodeId` goes into its own BP — rather than being
  refused outright: the menu permission it holds is still honoured, and only the
  cross-BP reach is withheld. Such a row is a data mistake (platform roles belong to
  the platform BP), so the safe reading is the narrower scope, not a 403 that would
  also lock it out of its own stores.
- **가맹 역할 (FM · FA) cannot register**, whatever the permission flags say
  (F-MOQKGY). Status changes need only the update permission, for every role
  (STORE-1).
- An account with only some stores mapped is **mapped to the store it registers**;
  without that it could not see what it just made. 전체 점포 accounts need no row.
  The same transaction moves that account's `updated_by` (and through `@updatedAt` its
  `updated_at`): an edit form in [BP admins](/api/bp-admins.md) opened before the
  registration does not know the new store, and saving it would silently drop the
  mapping — with the bump the save is a 409 instead (2026-10-27). No history row is
  written for the added mapping.
- 403s use the shared admin wording (`auth/access-messages`) — the 관리자 웹 branches
  on it, so this module coins none of its own.

**The 본사 점포 is not on this screen at all** (`stores.is_hq`, 2026-11-17). `scopeOf` adds
`isHq: false`, so the 본사 is absent from the list, excel and count, and opening it by id —
detail, transition check, histories, edit, delete, image, verification — is the same 404 as a
store that does not exist. The 본사 is created by signup and platform BP registration, and edited
only through 마이페이지 BP 사업자정보 and platform BP edit ([admin authentication](/api/admin-auth.md),
[BP masters](/api/bp-masters.md)) via `saveHqProfile` in `src/stores/hq-store.ts`. **Its status
is never chosen**: `hqStatusOf` uses `missingForHqOperation` — 사업자 인증, coordinates,
BP 사용; the 주소 · 연락처 conditions of ordinary stores are left out (user decision 2026-12-02 — the 본사
has no 연락처 input at all) — so it is 운영 exactly when all three hold and drops back
to 미운영 the moment one is lost, even from 운영 (user decision); only BP withdrawal or deletion
closes it. Those writes record into the 본사's `store_change_histories` (design D5), which this
screen's history route will not show because it 404s the 본사 — **no route reads 본사 history
today**. Its code comes from the same `claimStoreCode` (`src/stores/next-store-code.ts`), so 본사
and ordinary stores share one `ST` sequence and one lock. `StoreScopeType` (DIRECT 직영 · FRANCHISE 가맹 · HQ 본사) is an API enum served by `GET /enums`. In the 본사 coordinate block (`HqLocationDto`) `isLocationApplied` left out keeps the current value, sent alone it is applied, and only creation defaults it to 사용; latitude · longitude go together (one alone is a 400, `null` clears). `syncHqStatus` locks the live 본사 row (`SELECT … FOR NO KEY UPDATE`, as 폐점 does, so 본사 attendance, contract and facility inserts — whose foreign-key check takes `KEY SHARE` — are not held up; only BP 삭제 takes `FOR UPDATE`, because it must queue behind exactly those inserts) before reading the conditions — a BP status change and a coordinate or number save that overlap would otherwise each read the other's pre-commit values and leave, say, a 운영 본사 under a 미사용 BP. Every path that writes a 본사 locks the `bp_codes` row first and the 본사 row second — 플랫폼 BP 상태 변경 updates `bp_codes` then syncs, and 플랫폼 BP 수정 · 마이페이지 BP 사업자정보 now bump `bp_codes.updated_by` before touching the 본사 — so two concurrent requests on one BP queue instead of deadlocking (40P01). Only the live 본사 is written; a BP whose 본사 is missing (an invariant break) gets an error log from `tradeNameOf` · `hqBizOf` and a 500 from 마이페이지 BP 사업자정보 rather than a silent empty profile. The duplicate-number check here matches `BusinessVerificationService.isBizRegistrationNumberTaken` on live stores and on skipping the platform BP's 본사, and differs only in what it excludes: here the owner BP's 본사, there (re-verification, `excludeBpCodeId`) every store of that BP.

This scope is the store screen's own. `AdminScopeService` keeps platform
accounts out of customer stores unless the caller passes the tab BP, and its `hidesPersonalData` is for
staff personal data — a BM manages franchise stores even though it may not see
their staff.

The 근로계약서 근무지 dropdown is a different question ("where may I write a
contract") with its own rules. It was `GET /stores/options` until 2026-10-30 and is
now `GET /contracts/store-options` under the 근로계약 menu permission (WHALEERP-638)
— see [Contracts API](/api/contracts-api.md).

# Status moves one way

`NOT_OPERATING` (미운영) → `OPERATING` (운영) → `CLOSED` (폐점), and 미운영 may go
straight to 폐점. Nothing goes back; reopening is a new store. Registration always
creates 미운영. The status travels in the same `PUT` as the rest of the form, so a
status change and other edits commit together.[^store-format]

- **운영 needs** a 사업자등록번호 (having one *is* being verified — there is no
  separate flag), both coordinates, a 점포 주소, a 점포 연락처 (both since 2026-12-02, front request;
  blank after trim counts as missing), and an active BP. **It is checked only on the move
  into 운영**, not on every save of a store that is already 운영: such stores exist
  without a number (11 on the shared development DB, 2026-10-15, entered before this
  API, with no verification behind them), so
  checking every save would leave them editable only by closing them. The one thing
  refused on an operating store is removing what it has: coordinates (400 — attendance
  checks location against them), and since 2026-12-02 the address (「운영 중인 점포의 주소는 지울 수 없습니다.」)
  and the phone (「운영 중인 점포의 연락처는 지울 수 없습니다.」). **An operating store that never had an address or
  phone stays savable without them** (user decision 2026-12-02, same as coordinates — 7 of 20 operating stores
  on the shared DB lacked one); the screen shows them in `missingForOperation` all the same. This applies to a
  `PUT` that closes the store too — send the values back. A verification sent in the same `PUT` counts.
  휴업 · 폐업 is not looked at (STORE-2). What is missing is listed in the detail's
  `transitions` and in `transition-check` as the API enum `StoreOperationRequirement`
  (Korean in `GET /enums`); the `PUT` that falls short is a 400 naming the same items
  in Korean — an inactive BP is a 409 before that.
- **삭제 needs no contract in progress**: `DRAFT`, `PENDING_SEND`,
  `PENDING_SIGNATURE`, `CORRECTION_REQUESTED` (3팀 수정 요청, 2026-10-16) or `SIGNED` at that store. 구독 · 정산 are outside the first
  phase and reported as unchecked (`isSubscriptionChecked: false`).
- **Of the closing checks, only an open check-in blocks 폐점** (2026-11-04, see 「Closing a store」 below; an
  inactive BP or an already closed store is still a 409, as for any edit). Until then it
  also needed no contract in progress; now the pending contracts are ended by the closing itself and a
  `SIGNED` one stays. 폐점 sets `closed_date` to today in Korea and takes no reason; admin mappings stay.
- **삭제** is 미운영 only and a flag (`is_deleted`). A 폐점 store is kept, read-only. The same transaction deletes the
  store's 근로계약서 작성 템플릿 (`contract_templates`, WHALEERP-816 — a deleted store leaves every scope, so they could no
  longer be seen or removed; [Contracts API](/api/contracts-api.md)).
- **A 소속 BP that is not `ACTIVE`** leaves the store readable and nothing else:
  register, edit, status change, delete and the image routes are 409, and the
  store's status stays as it was (STORE-3). The 사업자 인증 preview
  (`POST /stores/business-verifications`) does not look at the BP — it only answers.

The detail carries `transitions` (what 운영 still needs, the in-progress contract
count, `canClose`, `canDelete`, and `closing` — the closing check) so the screen can enable its buttons, and
`GET /stores/:id/transition-check` answers the same when the edit screen picks 폐점.
The save checks again; the screen's answer is advice.

# Closing a store

One service closes stores for three callers — 점포 폐점 here, 회원 탈퇴 ([admin auth](/api/admin-auth.md), 2026-11-05) and later BP 탈퇴, which close
every not-yet-closed store of a BP at once (`StoreClosingsService`, module `StoreClosingsModule`, no route
of its own). It wraps 3팀's multi-store `storeClosingCheck` and `RetirementService.retireStores`
([staff retirement](/api/staff-retirement.md)) and takes only store ids: scope, permission and BP status are
the caller's. Both results carry `storeName` · `storeCode` per store, so a caller sends them on as they
are.[^store-closings-service][^store-closing-response]

- **`check(client, storeIds)`** — read only, no lock. Per store and in total: open check-ins
  (`count` of staff 본사 roles can see, `hiddenCount` of those hidden from them), staff that will retire,
  pending contracts that will end by status, unconfirmed payslips. **Open check-ins are counts only** —
  3팀's result also carries the earliest one with the staff name and time (`first`), which this service drops
  (2026-11-04): the response is visible with the store menu's read permission alone and the screen only shows
  the count. Which check-in it is, 출퇴근 현황 shows — except that a staff member hidden from 본사 roles
  (BM · BA) has no row there either, only a `hiddenCount`. The save's 409 `OPEN_CHECK_IN` keeps `code`
  and `storeId` but **not 3팀's time-bearing message**: 3팀 picks the earliest open check-in of the whole store,
  which can belong to a staff member hidden from 본사 roles, so `close` rewrites the message to
  「퇴근 기록이 없는 출근이 있어 폐점할 수 없습니다.」 — the same name front's closing popup uses for the block,
  and no "correct it in 출퇴근 현황" instruction, since a hidden staff member's check-in is not shown there either
  (front requests, 2026-11-04 and 2026-11-05 — front PR #222; 3팀's single-staff retire keeps its message).
  `isBlocked` is `count + hiddenCount > 0`; everything else is only reported. An unknown or deleted id is a 404
  naming the ids. A store missing from the name lookup is a 500, not an empty name — it cannot happen after
  that 404, so it means a broken contract.
- **`close(tx, storeIds, adminAccountId)`** — inside the caller's transaction: lock every store row in
  ascending id `FOR NO KEY UPDATE` (404 if one is gone, naming the store ids because a missing row has no name; 409 「이미 폐점한 점포입니다.」
  if one is closed, naming the store names because the screen shows the message as it is),
  then `retireStores` (it locks staff then accounts, re-checks open check-ins and refuses with 409
  `OPEN_CHECK_IN` + `storeId`, sets retirement dates, ends pending contracts, expires invitations), then
  `CLOSED` · `closed_date` (Korean today) and one 점포상태 history row per store. A 3팀 exception is not
  caught — the whole transaction rolls back.
- **Locks and time — the 「1팀이 정할 것」 items of the retirement doc, answered 2026-11-04.**
  `FOR NO KEY UPDATE` instead of the `FOR UPDATE` of `lockStore`, so attendance, work-schedule and TO-DO
  inserts (foreign-key `FOR KEY SHARE`) do not deadlock against a closing. The caller runs the transaction
  with `STORE_CLOSING_TRANSACTION_TIMEOUT_MS` (30 s; Prisma's 5 s is too short for a store with many
  staff) and wraps it in `retryOnDeadlock`. Paths that lock in the opposite order still exist and can
  deadlock with a closing — contract resend (staff, then store `FOR SHARE`), and adding a workplace or
  accepting an affiliation request (account, then staff). A deadlock (`P2034` — adapter-pg maps both
  `40P01` and `40001` to it, and under READ COMMITTED it is a deadlock — or `P2010` whose message carries
  ``Code: `40P01` ``) is logged as a warning and retried once from the start; the rolled-back attempt
  left nothing. A second deadlock is a **409** 「다른 처리와 겹쳐 폐점하지 못했습니다. 바뀐 것은 없으니 잠시 뒤
  다시 시도해 주세요.」 rather than a bare 500. A transaction timeout (`P2028`) is not retried: it is logged and
  answered **503** with `code: 'STORE_CLOSING_TIMEOUT'`. A gateway 503 leaves the outcome unknown; this code says
  everything was rolled back. Several stores are always locked in ascending id.
- **Neither lock keeps new rows out of a closing store.** `FOR UPDATE` only made a foreign-key insert
  (`FOR KEY SHARE`) wait until the closing committed — then the store row was still there and the insert
  succeeded. So a staff record or contract whose transaction checked the store before the closing committed
  can land in the closed store either way, with no retirement date (or a pending contract left open);
  `ContractsService.checkStoreOpen` reads the status without a lock. `FOR NO KEY UPDATE` lets such an insert
  through earlier, so one committed before `retireStores` locks the staff is retired with the rest. 3팀
  recorded the gap as an accepted risk ([staff retirement](/api/staff-retirement.md), 2026-11-03 노영주); it
  is one transaction long, while the deadlock the lock change removes can hit any check-out that overlaps
  the closing — common on a closing day. The real fix is on the inserting side: take `FOR SHARE` on the
  store and re-check its status, as contract resend does (`contract-reopen.ts`). Until then such a record is
  found the way any other is: the store shows it, and 퇴직 처리 closes it by hand.

**점포 폐점 (`PUT /stores/:id` with `storeStatus: CLOSED`).** The same transaction first saves the other
fields with the `updatedAt` check — that `UPDATE` is what locks the row first — leaving the status as it
was, then calls `close`, which writes the status, the date and the 점포상태 history (the edit itself does
not, so there is one row). The `PUT` now answers **200** with `{ closing }`: the closing's per-store and
total counts, or `null` when the save was not a closing (it was 204 with no body before 2026-11-04).
`canClose` is 「BP 사용 중 · 폐점 아님 · `closing.isBlocked` false」; `closing` is `null` on a closed
store. 회원 탈퇴 is wired to it the same way (2026-11-05, [admin auth](/api/admin-auth.md)); BP 탈퇴 is not yet.

# 재직 직원 수

The list, the detail and the 엑셀 「재직직원」 column all read one count
(`staffCount`): staff records at that store that are not yet `RETIRED` and have a
체결 완료 (`SIGNED`) contract now (WHALEERP-138, 2026-10-21 노영주) — or one the
daily batch ended when its term ran out (`SIGNED_ONCE`, below). A record with no such
contract — only a 초안, 발송 대기, 서명 대기, 수정 요청, 거부, 만료, a 종료 that was
never signed, or a 체결 완료 closed by 대체 — is not counted. Before this it was every `EMPLOYED` record, so drafts
inflated the number.[^store-management-service] The counted and uncounted shapes
below are pinned by the DB e2e.[^stores-db-e2e]

- **종이 계약** counts before the 직원 signs up — registering it makes the
  contract `SIGNED` at once. TO-DO's 「재직 직원」 (`ACTIVE_STAFF`,
  `src/todos/todo-rules.ts`) additionally requires 가입 완료 because it must reach
  the app; this headcount does not.
- **A new contract on top of a 체결 완료** counts once. A 가입 완료 재직 직원
  cannot get a second contract at the same store (409 「이 점포에 같은 번호로 재직
  중인 직원이 있습니다.」, `checkNotEmployed`), so today this happens only on a
  가입 전 record holding a 종이 계약: a later 전자계약 draft reuses that record when
  the name matches and does not close the `SIGNED` one (only a 종이 계약 replaces a
  `SIGNED`). A different name gets a new record, which has no `SIGNED` and is not
  counted either.
- **A contract past its 종료일** still counts. The daily batch turns it `ENDED`
  (WHALEERP-152), so the rule reads `SIGNED_ONCE`
  (`src/contracts/signed-contract.ts`): `SIGNED`, or `ENDED` by the batch (history
  `SIGNED → ENDED`, actor `SYSTEM` — also old 체결 완료 rows that have no `SIGNED`
  history) — a 직원 whose contract ran out but who has not retired keeps working
  until a new contract or 퇴직 (api #150 review). A 체결 완료 closed by 대체 (actor
  `ADMIN`) keeps its old end date and is not counted — its record would otherwise
  count next to the new one (api #152 review).
- **퇴직** drops out once the record becomes `RETIRED`; a scheduled 퇴직 counts
  until the retirement batch runs. **재입사** is a new record with a new contract
  ([Contracts API](/api/contracts-api.md)), so it counts again once that contract
  is signed.

Since the period-expiry batch the rule is 「signed now, or ended by its term」
(`SIGNED_ONCE`). A record whose `SIGNED` contract was replaced on another record (a
different name, or a 가입 완료 record that is not reused) is not counted — the
replacement closed it as `ADMIN` (api #152 review).

**The count is by the record's store, not the contract's.** A 가입 전 record can
move: continuing a 임시저장 at another store rewrites `staff_members.store_id`
(`staffMemberFields`), while a `SIGNED` 종이 계약 on the same record keeps its old
`store_id`. That 직원 then counts at the new store with no contract there. It is a
contracts-side inconsistency (TO-DO's 「재직 직원」 assumes the same), not
something this count corrects.

# 엑셀 다운로드

`GET /stores/excel` takes the list's filters without paging and returns every
matching store as one xlsx sheet, in the list's order, named
`점포목록_YYYYMMDD.xlsx` (Korean date). It needs the **read** permission — the menu
has no separate download action.[^store-excel]

- **The file holds only what the list's [표] view shows, in its column order** (2026-11-06, 사용자 지정 via
  front — front `src/app/stores/store-table.tsx`): 순번 · 점포코드 · 점포명 · 점포유형 · 점포상태 ·
  사업자등록번호 (3-2-5, 「미인증」 before verification) · 점포 연락처 (hyphenated, 「-」 when empty) ·
  점포주소 (the list's `region`, 시 · 구 only — not the full address; 「-」 when empty) · 재직직원 · 등록일
  (Korean date only). 순번 counts down like the table: the first line is the total, the last is 1, in the
  list's order. Until then the file added the whole 사업자정보 (소속 BP, 사업자 인증, 상호명, 대표자명,
  대표자 연락처, 개업일자, 사업자주소, 업태, 종목) after the list items, with 대표자 연락처 masked; those
  columns are gone, so nothing in this file is masked any more. The image is not in the file. Cells are
  plain strings and numbers, so a name starting with `=` stays text.
- **Format** (shared with the BP master excel, `styleListSheet` in `src/excel-exports/excel-sheet-style.ts`):
  every cell 9pt (the user's 「9px」, Excel sizes being in pt), the header row bold on gray `F2F2F2`
  (「흰색, 배경 1, 5% 더 어둡게」) and centered both ways; body alignment untouched; row 1 frozen. A
  예약 생성 file is built by the same function, so it has the same columns and format.
- **The rest is the common [Excel exports](/api/excel-exports.md)** (2026-10-28): 10,000
  rows or more is 예약 생성 (202, a link to the registered e-mail, 24 hours, the requester
  only), the same admin's 점포 export is 409 while one is being made and once a minute
  otherwise, and every request is logged in `excel_download_logs` for two years.
  `StoreExcelSource` supplies `excelCount` (the list's `where`), `excelFile` and `excelScopeKey` (the scope fingerprint — a scheduled file is refused at download if the requester's store scope changed since it was built);
  the old in-memory minute map and the 400 for 10,000 rows are gone.
- The query takes the list's filters only. `page` · `pageSize` are a 400 (the global
  validation pipe forbids unknown keys), so the screen must not forward the list's
  query string as is.

# 대표 이미지

One per store, optional, JPG · PNG up to 5MB (the DB CHECK says the same). It goes
through the shared [attachment storage](/api/storage.md), not the store form.[^store-management-service]

- `PUT /stores/:id/image` takes multipart field `file` (one file) and answers 200
  with `{ fileId, fileName, fileType, sizeBytes, url }`. `DELETE /stores/:id/image`
  is 204, also when there is no image. Both need the **update** permission and follow
  the edit rules: 폐점 or 소속 BP 미사용 is 409. **Registering with an image is two
  calls** — `POST /stores`, then `PUT /stores/:id/image` — so a role with 등록 but
  not 수정 cannot attach one.
- The kind is read from the content (`StoreImageFileType` is the allowed list) and
  the key is `stores/{storeId}/{uuid}.{ext}`. The file name loses control characters
  and is cut to 255 characters (a display limit — the column is `TEXT`).
- **Every store image is put with a thumbnail** (`STORE_IMAGE_THUMBNAIL`, the
  storage default of 320px on the long side), always — `thumbnailUrl` signs the
  `.thumb.jpg` key without checking it exists, so the option must not vary. An image
  the thumbnail step cannot read, or one over the pixel limit, is the storage's 400
  (`이미지를 읽을 수 없습니다.` · `이미지가 너무 큽니다.`), passed through rather than
  turned into a 503. A missing storage is a 503 only after the input, scope and state
  checks, so it never hides a 404 or 409.
- The object is put first; then, with the `stores` row locked `FOR UPDATE`, the live
  image row is flagged deleted and the new one inserted, so two replacements queue
  and the last one stays (the partial unique index allows one live image). If the
  store was deleted or closed meanwhile, or the DB write fails, the object just put is
  deleted again (original and thumbnail) — unless a row already points at it, which
  happens when the connection drops after the commit. If that delete fails, its key
  is logged so it can be found.
- A replaced or removed image keeps its object in S3 — the row is flagged, not
  removed, and the file stays with it. Each change is a 「대표 이미지」 history row
  with the old and new file names. It does not touch `stores.updated_at`, so
  uploading on the edit screen does not make that screen's save a 409.
- The list's `imageUrl` is the **thumbnail**'s 5-minute signed URL, so a 100-row page
  does not pull 100 originals of up to 5MB; the detail's `image.url` and the upload
  response sign the original. Without `AWS_S3_*`, or when signing fails, they are null
  and the read still succeeds; only an upload is 503. A signing failure is logged as a
  warning — one line per list page with the count and the first cause, since broken
  credentials fail every row — and a missing storage is warned about at boot.

# 서브 이미지

Up to nine per store beside the one 대표 이미지, same file rules, same storage and thumbnail
(2026-12-02). They live in `store_image_files` with `image_kind = 'SUB'` and `display_order` 1–9;
the 대표 is `MAIN` with no order, and every older row became `MAIN`. The detail's `image` stays the
대표 and `subImages` lists the rest in order with `displayOrder`.

- `POST /stores/:id/sub-images` (multipart `file`) appends at the end, 201 with the image. A tenth
  is 409 「서브 이미지는 9장까지 올릴 수 있습니다.」 — counted before the upload and again under the
  `stores` row lock, so two uploads on the eighth slot cannot both land. No file is 400
  「서브 이미지 파일을 골라 주세요.」.
- `PUT /stores/:id/sub-images/order` takes `{ fileIds }` — **every** live sub image, in the new
  order — and returns the reordered list. A list that is not exactly the current set (someone added
  or removed meanwhile) is 409 「서브 이미지가 그 사이 바뀌었습니다. 다시 불러온 뒤 순서를 정해 주세요.」;
  the same order is a no-op without history.
- `DELETE /stores/:id/sub-images/:fileId` flags the row and pulls the later ones up a place; 204
  also when this store's sub image is gone already (a second click). A `fileId` that is not one of this
  store's sub images — the 대표 이미지, another store's, or none — is 404 「서브 이미지를 찾을 수 없습니다」, since a 204
  would tell the screen something was removed when nothing was.
- All three need the **update** permission and follow the edit rules (폐점 · BP 미사용 409), and like
  the 대표 they do not touch `stores.updated_at`. Each is one 「서브 이미지」 history row whose
  before · after list the images in order as `1. 이름 / 2. 이름`, with ` (#fileId)` on names that repeat — phone
  photos share names (`image.jpg`), and without it a reorder would read the same before and after and be dropped.
  An upload first renumbers from 1 if the orders have a gap (a hand-edited DB), so 「count + 1」 cannot collide.
- **The order is unique through an `EXCLUDE … DEFERRABLE` constraint, not a unique index** — the
  reorder writes all orders in one `UPDATE … FROM (VALUES …)`, and a row-by-row unique index would
  refuse the moment two orders swap. The deferred check runs at the end of the statement. **The DB caps it at
  nine too** — the order CHECK (1–9) with the order uniqueness — but that violation is a 500, so the app
  counts first for the 409; raising the cap needs a migration for the CHECK as well. A `CHECK` ties MAIN ↔ no order and SUB ↔ 1–9 (with an explicit
  `IS NOT NULL` — `BETWEEN` on NULL is NULL, which a CHECK lets through; PGlite caught that).

# 운영정보 — 소개 · 영업시간 · 브레이크 타임 · 편의시설

Part of the same `PUT` (and `POST`), so left out means cleared (2026-12-02, front request).

- `introduction` — up to 500 characters, line breaks kept (`stores.introduction`, CHECK too).
- `snsUrl` — one address, `http://` or `https://`, up to 2048 characters, not an operating need (2026-12-16,
  S-STRINF). Left out means **cleared** like the rest of the form, so a 관리자 웹 that does not send it yet wipes
  a saved one on every 수정. The DTO pattern also refuses control characters: the CHECK
  (`stores_sns_url_format`) says `[:space:]`, which by locale covers more than JS `\s`, and the difference would be a 500.
- `businessHours` — either empty or **all seven days** `MON`…`SUN` once each, as
  `{ dayOfWeek, isRegularHoliday, openTime, closeTime, isOpen24Hours?, closesNextDay? }`. Times are
  10-minute `HH:MM` (00:00~23:50); open and close go together, and close must be after open on the same
  day. A 정기 휴무 day may still carry hours. One row per day in `store_business_hours`, TIME columns.
  - **24시간 영업 · 익일 마감** (2026-12-10, front request): `isOpen24Hours: true` with both times `null`
    is a 24-hour day; `closesNextDay: true` takes a close **earlier** than the open (18:00 ~ 익일 02:00).
    Both left out mean `false`, and the detail always returns both. Both `true`, a 24-hour day with times,
    a next-day close without times, a next-day close equal to the open (「시작과 끝이 같습니다. 24시간
    영업이면 00:00 ~ 00:00 으로 입력해 주세요.」 — front's screen has no checkbox: it types 00:00 ~ 00:00 for
    24 hours and a close earlier than the open for 익일, and maps them to these flags) or later than the open
    (more than a day) are 400. Without `closesNextDay` a close at or before the open is 400 「영업 끝 시각은
    시작보다 뒤여야 합니다. 다음 날 새벽에 마감하면 익일 마감으로 보냅니다.」.
  - **The previous day's next-day close may not pass today's open** — 「금요일 마감(익일 02:00)이 토요일
    영업 시작보다 늦습니다.」, Sunday → Monday included; equal is allowed, and a 24-hour day or a day without
    hours is not checked. This is a rule across rows, so only the app enforces it; the database's CHECKs
    are per row (`store_business_hours_open_close_pair` re-added to accept close < open with `closes_next_day`, `store_business_hours_break_pair` re-added as end ≠ start,
    `…_is_open_24_hours_fields`, `…_closes_next_day_fields`).
- `breakTimes` — `{ weekday, weekend }` (월~금 · 토 · 일), each `{ startTime, endTime }` or null. The
  group value is written into every row of the group, so it must fall inside the hours of every day in
  that group that has hours (a 24-hour day counts and takes any break), and a group with no day of hours
  cannot have one (400s, e.g. 「주말 브레이크 타임은 그 요일 영업시간 안이어야 합니다.」). On a next-day-close day
  the hours are two pieces, open ~ midnight and midnight ~ close, so a break inside either one fits
  (18:00 ~ 익일 03:00 takes 01:00 ~ 01:30). **A break may cross midnight** (user decision 2026-12-10): an end
  earlier than the start means 익일 (23:30 ~ 익일 00:30), with no extra field, and is taken only when every
  open day of the group is a 24-hour or next-day-close day — on a next-day-close day its start must be in the
  evening piece and its end in the after-midnight piece; on a 24-hour day its end falls on the next day's early hours,
  so the next day (Sunday → Monday) must be 24-hour or open at 00:00 until that end (a break ending exactly at 00:00
  stops at midnight and is not checked — 23:50 is the last slot, so 00:00 is the only way to rest until the day ends) — else 400 「주말 브레이크 타임의 끝
  (익일 00:30)이 다음 날 영업시간 밖입니다.」. The group value also lands on days without hours, so such rows can hold a
  crossing break too. Otherwise 400 「평일 브레이크 타임의 끝은 시작보다 뒤여야
  합니다. 자정을 넘는 브레이크 타임은 익일 마감 · 24시간 영업 요일에만 넣습니다.」; start = end is 400
  「… 브레이크 타임의 시작과 끝이 같습니다.」. The history writes it `주말 23:30~익일 00:30`. The detail rebuilds `breakTimes` from the rows
  (a group whose rows disagree reads as null) and also shows each day's `breakStartTime` · `breakEndTime`
  — **draw the group values**: a day without hours still carries its group's break. A group whose rows
  disagree (only a hand-edited DB) is written per day in the history, so saving it as null keeps what was lost.
- `amenities` — distinct values of the DB enum `store_amenity` (17; `StoreAmenity` in `GET /enums` and
  Swagger, `StoreAmenityValue` in Prisma, whose model took the plain name); the detail
  returns them in enum order. Stored as `store_amenities` rows, replaced as a set when changed.
- Hours and amenities are rewritten only when they differ, and each changed item is one history row —
  「점포 소개」, 「영업시간」 (`월 09:00~18:00 / … / 금 18:00~익일 02:00 / 토 24시간 / 일 정기휴무`), 「브레이크 타임」 (`평일 15:00~16:00 / 주말 -`),
  「편의시설」 (`주차 · 무선 인터넷`).

# 점포 공지

One notice per store (2026-12-16, S-STRINF), in three columns of `stores`, not a table. It is saved apart
from the store form: `PUT /stores/:id/notice` `{ content, startDate, endDate }` creates or replaces and returns
it, `DELETE` is 204 even when there is none, and the detail carries `notice` (null when there is none).[^store-sns-url-notice-migration]

- All three are required — 1–200 characters after trimming, line breaks kept; an end on the start day is fine,
  before it is 400. CRLF is turned into LF **before** counting: a form post rewrites line breaks, and a text
  that was 200 on the screen would otherwise be refused.
- Each wrong input yields **one** message — 관리자 웹 joins the `message` array, so two failed decorators
  would read as a doubled sentence.
- **게시 예정 · 중 · 종료 is not stored**, and the detail returns the notice whatever its dates. Anything that shows
  stores to customers must filter by the Korean date itself.
- Same permission (**update**) and refusals as the images (폐점 · BP 미사용 409, out of scope 404), and like them it does
  not touch `stores.updated_at` · `updated_by` — an open 수정 screen stays valid, and 최종수정 does not move. It is written in raw
  SQL for that reason: a Prisma `update` always moves `@updatedAt`.
- Read again under the row lock, so the 「점포 공지」 history row (`2026-12-16 ~ 2026-12-31`, then the text on the next
  line) has the true previous value. An identical save writes nothing.

# 사업자등록번호

Unique **among undeleted 미운영 · 운영 stores**, across all BPs; a 폐점 or deleted
store's number is free again. It also may not be the number of **another customer BP**
— the store's own BP's number is allowed (PL-OCJOFP, 2026-10-22). Since 2026-11-17 a BP's
number lives in its 본사 점포's `store_business_profiles`, so this is **one query**
(`isNumberTaken`): live stores of customer BPs, the 본사 included, excluding the owner BP's 본사
and every platform-BP row. A withdrawn BP's 본사 is 폐점 and a deleted BP's is deleted, so their
numbers come free by the same store rule — the old `bp_codes` 사용 · 미사용 condition is no longer
separate. The condition must stay equal to signup · 마이페이지
(`BusinessVerificationService.isBizRegistrationNumberTaken`). The owner BP is the
store's BP on edit and the target BP otherwise (`targetBpCodeId` — the tab BP for the
platform, the caller's own BP for BP-side callers). The save always re-checks duplicates
with the owner BP before it uses a remembered verification (one 국세청 call per store, #51).
Every duplicate is the same 409 「이미 등록된 사업자등록번호입니다.」, naming neither store
nor BP. The rule cannot be a partial unique index — the status
lives in `stores`, the number in `store_business_profiles` — so the save takes
`pg_advisory_xact_lock` on the number and counts again inside the transaction. Two
stores verifying the same number at once leave one.

The number, 대표자명 and 개업일자 are written **only from a verification the server
itself made during the save**; `businessVerification` in the body is re-checked with
국세청, never trusted from the screen. The duplicate check runs before 국세청 is asked,
and a duplicate does not say who holds the number. Once saved, the number and
개업일자 are fixed: re-verification sends the same two (400 otherwise) and changes
only the 대표자명 and 인증일시. A failed re-verification changes nothing.

The check is `NtsStoreBusinessVerifier` over the same `NtsBusinessClient` that BP
signup uses (`NtsModule`), so the key, the 5-second timeout and the rule that only
`valid` 01 / 02 count as an answer are shared. The adapter only reshapes the values —
`ceoName` → `bizCeoName`, `openDate` (UTC midnight) → `YYYY-MM-DD`. Without
`NTS_SERVICE_KEY` (and without the dev bypass below) the api still boots (in production too — it logs an error at boot), but the verifier is `null`
rather than the client: every check is the 503 「연동이 아직 없어」 and the service
warns once at boot, instead of a 「잠시 뒤 다시」 503 with an error stack on every
click that would read as an outage.[^store-business-verifier][^nts-store-business-verifier]
On a dev server `NTS_VERIFICATION_BYPASS=true` makes the shared client answer MATCH for any value
without calling 국세청, so the verifier is not `null` even without the key; production ignores it —
see [BP signup](/api/admin-signup.md). The per-admin count and the 10-minute reuse below still apply in
that mode: each bypassed MATCH counts as a call (the 11th in an hour is a 429) and is remembered as if
국세청 had answered.

`POST /stores/business-verifications` is the screen's preview of that check (API
enum `StoreBusinessVerificationResult`: `VERIFIED` · `UNVERIFIABLE` · `DUPLICATE`,
503 when 국세청 cannot answer); it needs the create **or** the update permission —
`@MenuPermission(['create', 'update'])`, one guard query that passes on
either (the 등록 and 수정 screens share the route). It replaced a handler that asked
for create and, only on a denial, asked again for update; an unusable account was and
is a 「사용할 수 없는 계정」 403, not a second try. An integration failure is logged with the number, never the 대표자명.
**It takes 10 an hour per IP and per signed-in account** (`signedInUserTracker`, 429
past that) — the same bar as signup's verification, since both spend one 국세청 key and
its daily quota: an admin calling it in a loop would otherwise turn every BP's signup
and store verification into 503 for the rest of the day. On top of that,
**every actual 국세청 call is counted per admin, 10 an hour, across this route and the
verification inside a store save** (`POST` · `PUT /stores`, `countNtsCall`) — otherwise a
`PUT` that re-verifies a store, changing only the 대표자명, would call 국세청 every time
with no duplicate check in the way. Only calls that reach 국세청 count: a duplicate number,
a refused permission or a missing key does not, and an ordinary save without a
verification is never limited. Past it the request is a 429 before anything is written.
The screen asks once with 「인증하기」 and the save would ask again, which would make a
verified store cost two calls (five stores an hour). So **a save does not ask 국세청 again
for the same three values the same admin got a match for in the last 10 minutes**
(`VERIFIED_REUSE_MS`) — the server remembers only results it received from 국세청 itself,
never the screen's word, and a mismatch is never remembered (2026-10-15).
The count lives in process memory, so each instance counts on its own. Separately,
without `TRUST_PROXY` naming 관리자 웹's server (or behind one office NAT) the admins
share the verification route's IP bucket.

The 상호명, 대표자 연락처, 사업자주소, 업태 and 종목 are typed by hand and saved whether
or not the store is verified. Numbers are compared and stored as digits only, so a
hyphenated search matches.

# Saving

`PUT` is the whole form: an optional field left out is cleared — except the verified
번호 · 대표자명 · 개업일자, which only a verification changes. `null` on a field with a
default (`floors`, `isLocationApplied`, `business`) is a 400, not a reset; leave the
key out to get the default. Latitude and longitude come together or not at all
(400). It carries the `updatedAt` from the detail and is a 409 if anyone saved in
between (compared within the millisecond, `sameMillisecond`). Floors are replaced as
a set when they differ — old rows flagged deleted, new rows inserted; a floor row
with every field empty is dropped.

**점포 연락처 is 9–12 digits** (`SaveStoreDto.phone`, 2026-10-23): 12 digits is a 050X
평생번호 such as `0507-2033-1334`. The database's `stores_phone_format` CHECK was widened in
the same change (`20261023103403_team1_stores_phone_twelve_digits`) — widening only the
DTO would let a 12-digit number through validation and fail at the CHECK as a 500. 대표자
연락처 followed on 2026-10-27 (`StoreBusinessInputDto.ceoPhone`, 「대표자 연락처는 숫자 9~12자리입니다.」,
CHECK `store_business_profiles_biz_ceo_phone_format` widened by
`20261027131104_team1_phone_twelve_digits`) — every 1팀 연락처 now takes the same range. The 엑셀 cuts
a 12-digit number after the first four digits (`0507-2033-1334`; the BP master excel masks its 연락처 the
same way, `0507-****-1334`), the others as before.

Every changed item becomes one `store_change_histories` row with the Korean label
the demo shows (점포명, 점포 연락처, 주소, 위도 · 경도, 위치 적용 여부, 점포상태, 층별 정보,
상호명, 대표자 연락처, 사업자주소, 업태, 종목, 사업자등록번호, 대표자명, 개업일자, 점포 소개, SNS URL, 영업시간,
브레이크 타임, 편의시설), plus 등록, 삭제, 대표 이미지 and 서브 이미지 (written by the image routes, with the
old and new file names) and 점포 공지 (its own route).
`retain_end_date` is the Korean date plus five years, and the history list shows
only rows still inside it.

**점포코드** is `ST` + six digits, the one after the highest code ever issued —
deleted stores included, so a code is never reused — taken under an advisory lock
so two registrations cannot pick the same one. There is no sequence in the schema
to lean on. An insert that bypassed the lock and took the same code turns the
unique violation into a 409 rather than a 500. Since every registration queues on
that lock, the transaction gets more room than Prisma's default (wait 5s, run 15s),
and running out of it is a 503 「잠시 뒤 다시 등록」, not a 500.

# Traps

- **Registering a store also gives it a `DEFAULT` product-list line** on the BP's standard list, under the BP's `products` lock
  taken before the store-code lock ([products](/api/products.md)).

- `GET /stores` was the 근무지 dropdown until 2026-10-14. That moved to
  `/stores/options`, then on 2026-10-30 to `/contracts/store-options`
  (WHALEERP-638), and front's `contracts/new/load-form-data.ts` has to follow each
  time. The old path is removed, so ship api and front back to back — between
  the two the 근로계약 작성 · 이어 쓰기 screens show the error screen.
- The 업태 · 종목 limit is 50 (DB CHECK, ERD); the demo's 30 was not followed.
- The list and excel `keyword` goes through `containsText`: Prisma's `contains`
  passes `%` · `_` · `\` to LIKE as wildcards, so a raw `_` would match every store.
  A NUL in it is a 400 — PostgreSQL refuses NUL in text, which would otherwise be a
  500.
- Contracts have no deletion flag; the in-progress count is by status alone.
- **삭제 vs a new contract is only half closed.** The store side counts the
  in-progress contracts again inside its transaction, after locking the `stores` row
  `FOR UPDATE`. (폐점 no longer counts them: it ends pending contracts itself, and `retireStores`
  works on what it finds after its own locks — the same gap, see 「Closing a store」.) The contract side (`ContractsService.checkStoreOpen`) still reads the
  store's status without a lock, so a contract created in the gap between that read
  and its insert can land on a store that has just closed. Closing it needs the
  contract create / 이어 쓰기 transaction to take `FOR SHARE` on the same row and
  re-check — a 근로계약 change, left for its owner.
- The store scope (`scopeOf`) differs from `AdminScopeService` on purpose: platform
  accounts manage the picked BP's stores here but see no customer staff there.
  Do not merge the two.
- **Nothing in the database limits the status, type and floor codes.** The three
  columns have no CHECK or foreign key, so the constants in `store-format.ts` are the
  only guard; labels fall back to the raw value rather than printing `undefined`.
  A CHECK on the values, and one tying `closed_date` to `CLOSED`, would be 1팀
  migrations to propose.
- The signed image URL carries `Content-Disposition: attachment`: it renders in an
  `<img>`, but opened in a new tab it downloads instead of showing.
- Only a real database proves the locks: concurrent registrations getting distinct
  codes, two verifications of one number leaving one, and concurrent image
  replacement against the partial unique index. They are in
  `test/stores-db.e2e-spec.ts` but **skipped unless `E2E_REAL_POSTGRES=1`** — PGlite,
  which the other DB e2e suites use, has one session, so its connections never wait
  on each other's locks. The rest of that file (code numbering, the `updatedAt` round
  trip, number reuse after 폐점, the image row, mapping scope, excel rows) runs on any
  throwaway database. The unit tests check that the locks are taken, in order, inside
  the transaction, and that every write goes through it — not that they serialize.
- The 국세청 integration must not put request values (the 대표자명 above all) in the
  messages it throws: the service logs that stack. The number itself is logged, and a
  개인사업자 number identifies a person — keep that in mind for log retention.

[^store-management-service]: StoreManagementService (list · detail · histories · transitionCheck · create · update · remove · verifyBusiness · putImage · removeImage · excelCount · excelFile · excelScopeKey)
[^store-excel]: 점포 목록 엑셀 — 화면 [표] 보기와 같은 열 · 서식(정책은 공통 엑셀)
[^stores-controller]: /stores routes and the menu permission per action (`/stores`, MN000002 today)
[^store-closings-service]: StoreClosingsService — 폐점 확인 · 저장(점포 폐점 · 회원 탈퇴 · BP 탈퇴가 같이 씀), retryOnDeadlock
[^store-closing-response]: 폐점 확인 · 결과 응답(점포별 점포명 · 점포코드 + 합계)
[^store-format]: 상태 전환 · 운영 조건 · 진행 중 근로계약 · 이력 보존 기한 · 라벨
[^store-sns-url-notice-migration]: 점포 SNS URL · 점포 공지 — stores 칸 4개 · CHECK 4개
[^store-business-verifier]: STORE_BUSINESS_VERIFIER — 국세청 진위확인 slot
[^nts-store-business-verifier]: NtsStoreBusinessVerifier — 점포 값을 국세청 클라이언트 모양으로
[^stores-db-e2e]: 실제 DB e2e — 동시성은 E2E_REAL_POSTGRES=1 에서만
