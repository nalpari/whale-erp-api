---
type: Reference
title: Naming conventions
description: One Korean term maps to one English identifier across the three repositories; per-layer casing follows from that.
tags: [naming, conventions, database, api, glossary]
status: stable
generated: { by: claude-code/opus-5.5, at: 2026-12-30T08:50:00Z }
verified: { by: human:jaeyoung, at: 2026-10-02T05:18:35Z }
sources:
  - id: naming-raw
    resource: ../../docs/raw/2026-09-30-네이밍-규칙.md
    title: 네이밍 규칙 원자료 (3팀 기획 세션, 2026-12-18 고침)
    last_modified: 2026-12-18T02:12:28Z
---

# Status

**Settled.** 재영 confirmed the whole document (sections 1–5) on 2026-10-01.
New tables, APIs, and types follow it, and review enforces it. The template
samples that used to be the known exceptions were removed on 2026-10-07.

The 1팀 additions of 2026-10-02 (identifier exceptions and the 인증·계정, BP·점포,
설정·시스템관리 tables) come from 1팀's logical ERD (`docs/erd/team1/README.md`)
and its 2026-09-29·30 decisions. They are 1팀's call and not subject to 재영's
confirmation (재영, 2026-10-02) — so their absence from the confirmation line is
by design, not a gap.

# Why this exists

Three repositories name the same concepts: `whale-erp-api`, `whale-erp-front`
(관리자 웹), and `whale-erp-staff` (직원 근무 앱). The Korean side is settled in the
shared glossary (`whale-erp-v2/CLAUDE.md`); this concept holds the **English
identifier** for each 표준 표기, so one thing is not `employee` here and
`staff_member` there.[^naming-raw]

One identifier per term, and the layers share its root:

```
attendance_records  ↔  attendanceRecord  ↔  /attendance-records  ↔  AttendanceRecord
     DB 테이블              JSON·필드              URL 경로              모델·타입
```

Casing then follows each ecosystem — `snake_case` in the database, `camelCase` in
JSON and TypeScript, `kebab-case` in URLs and filenames. Prisma's `@map` /
`@@map` does the conversion, which is why the database keeps its own spelling
without leaking it into responses.

**No abbreviations.** Not `emp`, `ctr`, `att`. The only exceptions are `id`, `url`,
`bp`, `hq`, `faq`, `todo`, `rrn` (주민등록번호), `biz` (사업자), `ceo` (대표자), `admin` (관리자), `sns` (SNS — 점포 SNS URL, 2026-12-18), `pos` (매장 프로그램) and `uid` (`device_uid`, 2026-12-23).

A new concept gets its Korean 표준 표기 into the glossary first, then a row here.

# The samples that disagreed are gone

Until 2026-10-07 the repository carried the template's samples — `items`,
`stock_movements`, and the `staff` / `customers` login — and they broke these
rules in four ways: `GET /items` returned a bare array with `take` · `skip`
paging instead of `{ items, total }` with `page` · `pageSize`, the four tables
used `id` as the primary key, and `customers` stood where 관리자 계정
(`admin_accounts`) belongs. They were left alone while front and staff called
them, then removed with their migrations (재영). Nothing in the code disagrees
with this document now; the worked example for list responses is
`GET /staff-members` ([staff member list](/api/staff-members.md)).

# DB (PostgreSQL + Prisma)

| 대상 | 규칙 | 예 |
|---|---|---|
| 테이블 | snake_case 복수형 | `contracts`, `attendance_records`, `location_access_logs` |
| Prisma 모델 | PascalCase 단수형 + `@@map` | `model Contract { … @@map("contracts") }` |
| 컬럼 | snake_case, Prisma 필드는 camelCase + `@map` | `start_date` ↔ `startDate` |
| 기본키 · 외래키 | `{참조 단수}_id` · `{참조 단수}_id` (기본키도 같은 이름) | `contracts.contract_id`, `staff_members.staff_member_id`, 외래키 `store_id` |
| 역할 외래키 | 사람(관리자)을 가리키는 외래키는 역할을 이름으로 `{역할}_by`. 한 테이블에 관리자 외래키가 여럿일 수 있어서다 (2026-10-06 재영) | `created_by`, `reviewed_by`, `confirmed_by` |
| 시각 | `_at`, `timestamptz` | `signed_at`, `reviewed_at`, `created_at` |
| 날짜만 | `_date` | `start_date`, `birth_date` |
| 참·거짓 | `is_` · `has_` | `is_proxy_entry`, `is_premium_applied` |
| 삭제 표시 | `is_deleted boolean NOT NULL DEFAULT false`. 행을 DELETE 하지 않는다. 삭제가 가능한 테이블에만 둔다 | `contracts.is_deleted` |
| 금액 | `_amount`, 원 단위 정수 | `base_pay_amount` |
| 길이 · 단위 | 단위를 이름 끝에 | `break_minutes`, `radius_m` |
| 상태 값 | Prisma enum, 값은 UPPER_SNAKE | `ContractStatus.PENDING_SIGNATURE` |
| 이력 | 변경 전후는 `_histories`, 사건 기록은 `_logs` | `contract_status_histories`, `payslip_logs` |
| 인덱스 · 키 | `{table}_{cols}_{idx·key·fkey}` | `contracts_staff_member_id_idx` |
| CHECK 제약 | `{table}_{col}_{조건}`, 조건을 이름에 쓴다 | `accounts_phone_format`, `notification_templates_template_code_format` |

CHECK constraint names matter more here than elsewhere: they only exist in
migration SQL, never in `schema.prisma`, so the name is the only handle anyone
has on them.

## Deletion is a flag, and only where deletion is allowed

A row that can be deleted is never `DELETE`d; it gets `is_deleted = true`.
Deleted rows are excluded by `is_deleted = false`, not by `deleted_at IS NULL` —
there is one deletion marker, so a row cannot be half-deleted (flag set, time
missing, or the reverse). When the time of deletion becomes a real need, add
`deleted_at` alongside and tie the two with a CHECK constraint.

**The column is a statement about the table.** Tables whose rows must survive —
every `*_logs` / `*_histories` table — do not get it. They
are the evidence behind numbers already reported, and a column saying "this can
be deleted" would invite exactly that. A table without `is_deleted` is one
nothing should remove — with four exceptions. The link table `todo_assignees` has no
`is_deleted` and its rows are `DELETE`d; an unassignment is recorded in
`todo_status_histories` instead (retirement unassign, 2026-10-07 재영). And deleting a 임시저장 (`DRAFT`) contract `DELETE`s the `contracts` row:
it was never sent, so there is nothing to keep (2026-10-13 재영); contracts from 발송 대기 on are never removed.
The link table `post_audiences` (공지사항·FAQ 노출 대상) is also `DELETE`d and
re-inserted on every edit; the change is recorded as the post's last editor and time (2026-10-13 재영, api #18).
1팀's 기초정보관리 tables are a fourth, by its ERD: mappings, 옵션 SET and option lines, and price
lines are `DELETE`d when removed, and a product only while it was never activated — its price history goes
with it, the one case where a `*_histories` row is deleted (2026-12-16 사용자 결정, [Team 1 physical schema](/domain/team1-physical-schema.md)).
The three lists are flagged, not removed: 상품 리스트 and 가격 리스트 always had `is_deleted`, and 카테고리 리스트 got it on
2026-12-30 (사용자 결정 — a deleted list's past days must still show in 점포 상품 관리, so its 분류 and assignments stay;
[categories](/api/categories.md)). So are 분류 (2026-12-30, the same decision — PL-27 deleted them for real before). Deleting a 상품 리스트
keeps its 적용 점포 mappings for the same reason.

Two consequences come with the flag, and both bite silently:

- **Every read must filter `is_deleted = false`.** Forgetting it does not fail;
  it returns deleted rows as if they were live. List queries, lookups by id,
  `count` for `total`, and existence checks before an insert all need it.
- **Unique constraints have to ignore deleted rows.** A plain unique index on
  `sku` or `email` keeps holding the value after deletion, so re-creating the
  same `sku` fails with 409. Use a partial unique index —
  `CREATE UNIQUE INDEX … ON stores (store_code) WHERE NOT is_deleted` — which Prisma's
  schema language cannot express. Like CHECK constraints, it lives only in
  migration SQL and disappears from `schema.prisma` on `db:pull`.

## Primary keys are named after the table

From the first new table on, the primary key takes the same name every foreign
key to it will carry: `contracts.contract_id`, referenced as
`work_schedules.contract_id`. The column means the same thing on both sides of a
join, so it is spelled the same on both sides.

The one exception is a foreign key to a person (an 관리자 계정). It is named for
the role — `created_by`, `reviewed_by`, `confirmed_by` — because one table can
point at several 관리자 at once, and `admin_account_id` could only name one of
them. Reading such a column, the join target is `admin_accounts`, not something
named `created`.

Through the other layers this is mechanical: the Prisma field is
`contractId Int @id @default(autoincrement()) @map("contract_id")`, and the JSON
field is `contractId` by the camelCase rule above — responses for new resources
carry `contractId`, not `id`.

## Identifier exceptions (1팀)

Deliberate departures from the table above. Two of them override rules stated
there — the composite and code-named primary keys override 「기본키」, and
공통코드 values override 「상태 값」: they are `code_items` rows, not Prisma enums.

| 대상 | 1팀 규칙 | 이유 |
|---|---|---|
| 공통코드 기본키 | `code_groups`는 `group_code`, `code_items`는 (`group_code`, `item_code`, `bp_code`) 복합 PK | 코드 자체가 식별자다. 셋 다 필수이고 등록 뒤 바꾸지 않는다 |
| BP 기본키 | `bp_codes`는 PK `bp_code_id` 와 별도로 `bp_code`(BP+6자리)를 고유 식별자로 쓴다 | 화면 표기는 `bp_code` 다. API 경로·파라미터는 다른 자원처럼 `bpCodeId` 로 받고, 호출 측이 id 를 알 수 없을 때(로그인 전 화면 · 환경마다 같아야 하는 값, 예 `GET /public-bp-codes/BP000000/code-items`)와 검색 조건만 `bpCode` 로 받는다. 응답에는 둘 다 싣는다. 로그인한 관리자의 자기 BP 는 받지 않고 토큰의 계정에서 정한다 (2026-10-13) |
| 사람이 읽는 코드 | `{자원}_code` + 접두 6자리 | `bp_code`(BP), `store_code`(ST), `menu_code`(MN), `role_code`(유형코드, 예 BM000001). 자동 채번, 변경 불가 |
| 공통코드 값 컬럼 | 논리 타입 `code`, 이름은 `{그룹 코드 소문자}_code` | `role_type_code`, `account_status_code`, `store_type_code`, `manage_owner_code` |
| 상세코드 값 | 영문 대문자·숫자·밑줄 20자, 등록 후 변경 불가 | Prisma enum이 아니라 `code_items` 행이다 — 2장의 「상태 값」 규칙을 쓰지 않는다 |

ERD names that mix singular and plural (`attendance`, `schedule_history`) get
pluralised at the next ERD regeneration.

# API (NestJS)

| 대상 | 규칙 | 예 |
|---|---|---|
| 경로 | kebab-case 복수 명사, 동사 금지 | `GET /staff-members/:id/contracts` |
| 픽업오더 경로 | 코드는 `src/pickup/` 아래, 경로는 `/pickup/` 아래(나중에 서버를 나눌 수 있게). 운영에서는 `PICKUP_API_ENABLED=true` 일 때만 열린다. 매장 프로그램(POS) 코드는 `src/pos/` 아래이고 경로는 `/pickup/pos/` 다 | `GET /pickup/stores/:storeId/menus` |
| 상태를 바꾸는 동작 | 하위 경로 + POST | `POST /contracts/:id/resend`, `POST /payslips/:id/cancel-confirmation` |
| 쿼리 파라미터 | camelCase | `?storeId=3&from=2026-09-01` |
| JSON 필드 | camelCase, DB 컬럼명을 그대로 노출하지 않음 | `{ startDate, isProxyEntry }` |
| 모듈 폴더 | 자원 복수 kebab | `src/payslips/`, `src/staff-members/` |
| 파일 | `{자원}.{역할}.ts` | `payslips.service.ts` |
| DTO | 파일 `create-payslip.dto.ts` · 클래스 `CreatePayslipDto` | 응답 `payslip.response.dto.ts` · `PayslipResponseDto` |

The DTO filename rule is not cosmetic: the Swagger CLI plugin only reads files
ending `.dto.ts` or `.entity.ts`, so a response class named anything else gets no
schema at all.

<a id="api-list-responses"></a>

## API list responses

The one part of this document 재영 has confirmed (2026-10-01).

| 항목 | 규칙 |
|---|---|
| 목록 응답 | `{ items, total }` |
| total 구하기 | `findMany` + `count` (같은 `where`, `$transaction`) |
| 페이지 파라미터 | `page`(1부터), `pageSize`(기본 20, 최대 200) |
| 정렬 | 기본 정렬 + 마지막에 `id` |
| 빈 결과 · 마지막 페이지를 넘긴 요청 | `{ items: [], total }` |
| 오류 응답 | Nest 기본 `{ statusCode, message, error }` 유지 |

Three of these carry a trap worth naming.

**`$transaction` does not pin a snapshot.** It sends both queries over one
connection, but under PostgreSQL's default READ COMMITTED each statement still
reads its own snapshot, so a row inserted or deleted between them can leave the
page and `total` off by one. List screens accept that; pinning both to one
snapshot would need `isolationLevel: 'RepeatableRead'`, which this rule does not
ask for. What does matter is the same `where` on both, or `total` counts a
different set than the page shows.

**`id` last in the sort order** is what makes paging stable. Ordering by a
non-unique column alone (a date, a name) leaves rows with equal values in an
undefined order, so the same row can appear on page 1 and again on page 2 while
another is never shown. Appending `id` breaks every tie the same way each time.

**Going past the last page returns `{ items: [], total }`, not a 404.** An empty
page is a valid answer to a valid question, and `total` is the only thing telling
the caller how far it overshot.


# FRONT (Next.js)

Recorded here because the API's route and resource names are what the two
frontends mirror; the frontends are not this repository's code.

| 대상 | 규칙 | 예 |
|---|---|---|
| 라우트 폴더 | kebab-case 영문, API 자원 이름과 같게 | `app/staff-members/[id]/contracts/new/` |
| 파일 | kebab-case | `contract-form.tsx`, `use-payslips.ts` |
| 컴포넌트 | PascalCase | `ContractForm`, `PayslipStatusBadge` |
| 훅 | `use` + 명사 | `usePayslips`, `useStoreScope` |
| API 함수 · 서버 액션 | 동사 + 자원 | `getPayslips`, `createContract`, `resendContract` |
| 이벤트 핸들러 | `handle` 접두 | `handleSubmit`, `handleProxyEntryClick` |
| 쿼리 키 | `[자원, 범위, 조건]` | `['payslips', 'list', { storeId, month }]` |
| 타입 | 자원 PascalCase 단수, enum은 API 값 그대로 | `Payslip`, `PayslipStatus` |
| 화면 문구 | enum 한글은 `getEnum(name)` 으로 받은 `label` 을 쓴다. front·staff 에 상수 대응표를 두지 않는다 | `labelOf(await getEnum('PayslipStatus'), row.status)` |

## Enum values are fetched; request and response types are generated

Decided 2026-10-06 (재영). Two things are shared with `whale-erp-front` and
`whale-erp-staff`, by two different routes:

- **Enum values and their Korean labels come from the api at runtime** —
  `GET /enums` and `GET /enums/{name}`. When an enum changes, front and staff do
  no work at all; they pick it up the next time `version` changes. That is the
  whole point, and it is why the earlier plan the same day (a generated label file
  committed into each client) was dropped. There is no label constant table on the
  client side.
- **Request and response *shapes* are generated** from the committed
  `openapi/openapi.json`. Those types say where an enum sits in a payload, not
  which values it has.

| 항목 | 규칙 |
|---|---|
| enum 원본 | api 가 관리한다. 값은 Prisma·DB enum 이다. DB enum 의 한글은 enum 타입 설명(`COMMENT ON TYPE "타입" IS '한글 · 한글'`, 값 순서대로)이 유일한 출처이고 api 가 `pnpm enums:generate` 로 읽어 만든다. enum 을 만들거나 값을 더하는 마이그레이션은 같은 파일에 이 설명을 전체 목록으로 다시 쓴다(api CLAUDE.md 「Migration rules」 6, 2026-10-12 1팀 합의). API 전용 enum 의 한글은 그 목록에 적는다 |
| enum 조회 | front·staff 는 `GET /enums`(전체)·`GET /enums/{name}`(하나)로 값·한글·순서를 받아 쓴다. 응답 `{ version, enums: { ContractStatus: [{ value, label, order }] } }`. enum 이 바뀌어도 front·staff 는 따로 작업하지 않는다 |
| front·staff 캐시 | 데이터 접근 계층 한 곳(`getEnum(name)`)에서 Next 서버 캐시로 받는다. enum 은 api 배포 때만 바뀌므로 오래 두고, `version` 이 바뀌면 새로 받는다 |
| 화면 | 등록 화면 선택지와 목록·상세의 한글 표시는 조회한 목록으로 그린다. 특정 값에 따라 동작이 갈리는 코드(예: 서명 대기일 때만 재발송)는 값을 코드에 적고, 새 값이 생기면 그 코드는 고친다 |
| 공통코드 | enum 과 같은 모양으로 조회한다(`getCodes(group)`). 운영 중에 바뀌므로 플랫폼 관리자가 고치면 캐시를 비운다. 조회 API 는 1팀 공통코드와 맞춰 정한다 |
| 요청·응답 타입 | api 가 `pnpm openapi:export` 로 `openapi/openapi.json` 을 커밋하고, front·staff 는 `openapi-typescript` 로 경로·입력·응답 타입을 생성한다(`WHALE_API_DIR`, 기본 `../whale-erp-api`). enum 필드에는 `@ApiProperty({ enum, enumName })` 를 단다. 이 타입은 enum 값 목록이 아니라 API 모양을 맞추는 데 쓴다 |

**Fetching values does not remove every hard-coded value.** A screen that lists
choices or shows a label renders from the fetched list. Code that *branches* on a
value — resend only while 서명 대기 — still names that value, and a new value
means touching that code. Fetching only removes the label-and-list kind of change.

**`enumName` still matters, for a different reason.** The generated types need a
named schema (`components.schemas.ContractStatus`) to refer to; the Swagger
plugin's `@IsIn` enum is inline and unnamed. The same name is the key in
`GET /enums`, so the two meet on the client. Do not take the name from Prisma:
the enum for `payslip_review_reason` is `PayslipReviewReasonValue` there because
a model took the plain name ([Team 3 physical schema](/domain/team3-physical-schema.md)).

Until 1팀 agrees, this applies to 3팀 code only. Who builds the 공통코드 lookup is
still to be settled with 1팀.

# 영문 식별자 대응표

새 테이블·API·타입은 이 이름을 쓴다.

DB 테이블은 복수형, 모델·타입은 PascalCase 단수형으로 바꿔 쓴다.

## 사람 · 조직

| 표준 표기 | 영문 식별자 | 비고 |
|---|---|---|
| 플랫폼 마스터 / 플랫폼 관리자 | `PM` / `PA` | 공통코드 `ROLE_TYPE` 의 상세코드. DB 저장값이자 화면 표시값이고, `role_groups.role_code` 의 2글자 접두로도 쓴다(`PM000001`). `role_code` CHECK 제약이 `^[A-Z]{2}[0-9]{6}$` 라 2글자가 아니면 저장되지 않는다 |
| BP 마스터 / BP 관리자 | `BM` / `BA` | 같은 공통코드. `BM000001` · `BA000001` |
| 가맹마스터 / 가맹관리자 | `FM` / `FA` | 같은 공통코드. `FM000001` · `FA000001` |
| BP | `bp` | |
| 본사 | `hq` | |
| 점포 · 근무지 | `store` | 근무지는 직원 레코드의 `store_id` |
| 직영 / 가맹 | `DIRECT` / `FRANCHISE` | `store_type` |
| 계정 | `account` | 직원 근무 앱 로그인 주체(3팀 `accounts`). 직원 레코드 `staff_members` 와 다른 것이다. 견본 인증 테이블 `staff` 는 2026-10-07 에 지웠다 |
| 관리자 계정 | `admin_account` | 관리자 웹 로그인 주체. 아래 「인증 · 계정」 참고 |
| 직원 레코드 | `staff_member` | 계정 1 : 레코드 N |
| 직무 | `job_title` | 직원 레코드 칸. 근로계약서 초안 필수 |
| 정직원 / 파트타이머 | `FULL_TIME` / `PART_TIME` | `employment_type` |
| 업무 범위 · 범위 선택기 | `scope` · `ScopeSelector` | |

## 채용 · 계약

| 표준 표기 | 영문 식별자 | 비고 |
|---|---|---|
| 근로계약(서) | `contract` | 초안은 상태 `PENDING_SEND`인 계약. 다 쓰기 전에 저장해 둔 것은 `DRAFT`(임시저장) |
| 근로계약 상태 7종 | `DRAFT` · `PENDING_SEND` · `PENDING_SIGNATURE` · `SIGNED` · `REJECTED` · `EXPIRED` · `ENDED` | 임시저장 · 발송 대기 · 서명 대기 · 체결 완료 · 거부 · 만료 · 종료. 임시저장은 초대·계약서를 보내지 않는다 (2026-10-12 재영) |
| 전자계약 / 종이 계약 | `ELECTRONIC` / `PAPER` | `contract_method` |
| 임금계약서 | `wage_contract` | 종이 계약에서 따로 날인한 임금 약정 문서 |
| 계약서 파일 구분 | `SENT_ORIGINAL` · `SIGNED_COPY` · `PAPER_EMPLOYMENT_CONTRACT` · `WAGE_CONTRACT` · `SIGNATURE` | `contract_documents.kind` — 발송 원본 · 날인 완료본 · 종이 계약 근로계약서 · 임금계약서 · 서명 이미지(WHALEERP-145) |
| 4대보험 가입 여부 | `is_health_pension_insured` · `is_employment_injury_insured` | 근로계약 칸 두 개 — 건강보험·국민연금 / 고용보험·산재보험 |
| 날인 · 필기 서명 · 날인 기한 | `sign` · `handwritten_signature` · `sign_deadline_at` | |
| 재발송 | `resend` | |
| 초대 · 초대 토큰 | `invitation` · `invitation_token` | |
| 초대 유형 4종 | `SIGNUP` · `REINVITE` · `AFFILIATION_CONFIRM` · `RETURN_CONFIRM` | 가입 초대 · 재초대 · 소속 추가 확인 · 복귀 확인 |
| 가입 불가(만 19세 미만) | `REJECTED_UNDER_AGE` | 초대 상태 값 |
| 연결 보류 · 가입 연결 확인 | `link_hold` · `approve_link` | |
| 본인인증 | `identity_verification` | |
| 신고 정보 | `tax_profile` | |
| 주민등록번호 · 급여 계좌 | `rrn` · `payroll_account` | |
| 주휴일 | `weekly_holiday` | 요일 값 |

## 근무 · 출퇴근

| 표준 표기 | 영문 식별자 | 비고 |
|---|---|---|
| 근무스케줄 | `work_schedule` | |
| 출퇴근 기록 · 출퇴근 현황 | `attendance_record` · `attendance` | 현황은 화면·경로 이름 |
| 출근 / 퇴근 | `CHECK_IN` / `CHECK_OUT` | |
| 보정 | `correction` | |
| 대신 등록 | `proxy_entry` | `entry_method = PROXY` |
| 확인 필요 · 사유 | `needs_review` · `review_reason` | |
| 사유 3종 | `ACCURACY_EXCEEDED` · `OUT_OF_RADIUS_CHECKOUT` · `MOCK_LOCATION` | 위치 오차 초과 · 반경 밖 퇴근 · 위치 조작 감지 |
| 이상 없음 | `mark_reviewed` | 검토만 마치고 값은 그대로 |
| 근무지 반경 | `radius_m` | |
| 위치정보 동의 · 일시 중지 | `location_consent` · `paused_at` | |
| 확인자료 | `location_access_log` | |
| 본사 제공 동의 | `hq_sharing_consent` | |
| 약관·동의 문구 버전 | `terms_version` · `consent_version` | |
| TO-DO | `todo` | |
| 배정 대상 · 수행 방식 | `assignee` · `execution_mode` (`EACH` / `ANY_ONE`) | 각자 수행 / 한 명 수행 |
| 수행 예정 일시 · 긴급 | `due_date` · `due_time` · `is_urgent` | |
| TO-DO 상태 | `PENDING` · `IN_PROGRESS` · `DONE` | 대기 · 진행 중 · 완료 |

## 급여

| 표준 표기 | 영문 식별자 | 비고 |
|---|---|---|
| 급여명세서 | `payslip` | |
| 상태 4종 | `DRAFTING` · `REVIEWING` · `CONFIRMED` · `SENT` | 작성 중 · 검토 중 · 확정 · 발송 완료 |
| 확정 취소 · 처리 이력 | `cancel_confirmation` · `payslip_log` | |
| 검토 대기 사유 5종 | `MISSING_ATTENDANCE` · `AFTER_CONTRACT_END` · `CONTRACT_CHANGED` · `DEDUCTION_MISSING` · `ATTENDANCE_NEEDS_REVIEW` | 이 순서로 보인다. `DEDUCTION_MISSING` 은 사유 행 없이 공제 칸으로 판정(운영 정책 v221 PAY-06) |
| 지급 항목 / 공제 항목 | `earning` / `deduction` | 줄 하나는 `payslip_item` |
| 기본 공제 / 추가 공제 | `BASIC` / `ADDITIONAL` | |
| 비과세 | `is_tax_free` | |
| 3.3% 원천징수 | `business_income_withholding` | 적용 여부 `is_withholding_applied` |
| 연장·야간·휴일 가산 적용 여부 | `is_premium_applied` | |
| 일괄 저장 | `bulk_export` | |
| 급여 항목 | `payslip_item_master` | 공통코드가 아니라 전용 표. 항목 코드 `item_code`, 구분 `category`, 비과세 `is_tax_free`, 시스템 계산 `is_system_calculated`, 사용 여부 `is_active`. 플랫폼 관리자가 관리(PAY-21) |
| 급여 항목 구분 4종 | `EARNING` · `BASIC` · `ADDITIONAL` · `WITHHOLDING` | 지급 · 기본 공제 · 추가 공제 · 원천징수. 기본·추가 공제 값은 위 줄과 같다 |

### 급여 항목 코드 (2026-10-07 재영)

| 구분 | 코드값 | 표준 표기 |
|---|---|---|
| 지급 11 | `BASE_PAY` · `WEEKLY_HOLIDAY_PAY` · `OVERTIME_PAY` · `NIGHT_WORK_PAY` · `HOLIDAY_WORK_PAY` · `EXTRA_WORK_PAY` · `ANNUAL_LEAVE_PAY` · `BONUS` · `MEAL_ALLOWANCE` · `CAR_ALLOWANCE` · `CHILDCARE_ALLOWANCE` | 기본급 · 주휴수당 · 연장근로수당 · 야간근로수당 · 휴일근로수당 · 추가근로수당 · 연차수당 · 상여 · 식대 · 자가운전보조금 · 육아수당. 앞의 셋은 시스템 계산, 끝의 셋은 비과세 |
| 기본 공제 6 | `NATIONAL_PENSION` · `HEALTH_INSURANCE` · `EMPLOYMENT_INSURANCE` · `LONG_TERM_CARE_INSURANCE` · `INCOME_TAX` · `LOCAL_INCOME_TAX` | 국민연금 · 건강보험 · 고용보험 · 장기요양보험 · 소득세 · 지방소득세 |
| 추가 공제 10 | `YEAR_END_SETTLEMENT` · `YEAR_END_INCOME_TAX` · `YEAR_END_LOCAL_TAX` · `HEALTH_INSURANCE_SETTLEMENT` · `LONG_TERM_CARE_SETTLEMENT` · `EMPLOYMENT_INSURANCE_SETTLEMENT` · `NATIONAL_PENSION_SETTLEMENT` · `LONG_TERM_CARE_ASSESSMENT` · `RETIREMENT_RESERVE` · `STOCK_OPTION` | 연말(중도)정산 · 연말(중도)정산 소득세 · 연말(중도)정산 주민세 · 건강보험정산 · 장기요양보험정산 · 고용보험정산 · 국민연금정산 · 장기요양보험산정 · 퇴사자유보금 · 스톡옵션 |
| 원천징수 2 | `BUSINESS_INCOME_TAX` · `BUSINESS_LOCAL_INCOME_TAX` | 사업소득세(3%) · 지방소득세(0.3%). 3.3% 원천징수 |

## 고객지원 · 알림

| 표준 표기 | 영문 식별자 | 비고 |
|---|---|---|
| 공지사항 · FAQ · 문의사항 · 도입문의 | `notice` · `faq` · `inquiry` · `lead` | |
| 노출 대상 · 부가서비스 | `audience` · `service_code` | 부가서비스는 1팀 공통코드 `SERVICE` |
| 게시 상태 | `PUBLISHED` · `DRAFT` · `PRIVATE` | 게시 · 임시저장 · 비공개 |
| 문의 답변 상태 | `RECEIVED` · `IN_PROGRESS` · `ANSWERED` | 접수 · 처리중 · 답변완료 |
| 운영 알림 · 앱 푸시 | `notification` · `push` | |
| 알림 템플릿 | `notification_template` | 발송 채널 + 템플릿 이름 + 템플릿 코드로 구분하는 제목·본문 틀. 변경 이력은 `notification_template_history`. 기본 템플릿 50건은 기본 제목 · 본문 · 변수 목록(`default_title` · `default_body` · `default_variables`)을 따로 두어 되돌리기에 쓴다. 운영자가 등록한 것은 비어 있다(NOTIFY-17 · 18, 2026-10-13) |
| 발송 채널 4종 | `NOTIFICATION` · `PUSH` · `EMAIL` · `ALIMTALK` | 운영 알림 · 앱 푸시 · 메일 · 알림톡. enum `NotificationTemplateChannel` |
| 템플릿 코드 | `template_code` | 등록할 때 채널 접두(`NTF` · `PUSH` · `EMAIL` · `TALK`)를 채우고 플랫폼 운영자가 정하며 고칠 수 있다. 형식 `^[A-Z][A-Z0-9_]*$`, 고유. 개발자는 이 코드로 템플릿을 불러 발송하고, 알림 기록(`notifications.template_code`)과 1팀 `mail_send_logs.mail_type_code` 도 이 값을 담는다. 알림톡의 카카오 템플릿 코드는 `kakao_template_code` 로 따로 둔다 |
| 템플릿 사용 여부 · 변수 목록 | `is_active` · `variables` | 지우지 않고 `is_active = false` 로 끈다. 변수 목록은 JSON 배열 `[{ name, label, isRequired, sampleValue, isButtonLink? }]`. `isButtonLink: true` 인 변수는 메일 공통 틀의 버튼이나 알림톡 버튼이 붙이므로 「필수 변수는 제목·본문에 있어야 한다」 검사에서 뺀다. 키가 없으면 false. 변수 이름이 아니라 이 표시로 가른다 (2026-10-07 재영) |
| 템플릿 이름 | `template_name` | 운영자가 붙이는 이름(예: 근로계약 날인 알림). 알림 유형·발송 용도 공통코드 대신 쓴다 |
| 수신 설정 묶음 4종 | `CONTRACT` · `SCHEDULE` · `TODO` · `PAYSLIP` | 근로계약서 · 근무스케줄 · TO-DO · 급여명세서. 앱 푸시 템플릿만 하나 고르고, 직원 알림 수신 설정(`notification_preferences`)이 이 묶음으로 켜고 끈다 |

### 기본 템플릿 코드 (2026-10-07 재영)

마이그레이션으로 넣는 기본 템플릿 50건의 코드다(운영 알림 12 · 앱 푸시 5 · 메일 30 · 알림톡 3). 운영자가 고칠 수 있지만, 발송 코드는 이 값으로 부르므로 고치면 발송 코드도 바꿔야 한다. 화면·문서에서 지어 쓰지 말고 이 값을 쓴다.

| 채널 | 템플릿 코드 | 템플릿 이름 |
|---|---|---|
| 운영 알림 12 | `NTF_INQUIRY_RECEIVED` · `NTF_LEAD_RECEIVED` · `NTF_INQUIRY_ANSWERED` · `NTF_LEAD_ANSWERED` · `NTF_CONTRACT_SIGNED` · `NTF_CONTRACT_REJECTED` · `NTF_CONTRACT_EXPIRED` · `NTF_LINK_HOLD` · `NTF_AFFILIATION_REJECTED` · `NTF_CONTRACT_RENEWAL_DUE` · `NTF_SIGNUP_UNDER_AGE` · `NTF_STAFF_WITHDRAWN` | 문의사항 접수 · 도입문의 접수 · 문의사항 답변 · 도입문의 처리 상태 변경 · 근로계약 날인 · 근로계약 거부 · 근로계약 만료 · 가입 연결 보류 · 소속 추가 확인 거절 · 계약 갱신 예정 · 가입 불가(만 19세 미만, 2026-10-21 · 메일 짝 없음) · 직원 앱 회원 탈퇴(근무지 관리자에게, WHALEERP-770 · 임시 문구 · 메일은 `EMAIL_STAFF_WITHDRAW_DONE` 이 직원에게 따로) |
| 앱 푸시 5 | `PUSH_CONTRACT_SENT` · `PUSH_SCHEDULE_CHANGED` · `PUSH_TODO_DUE_SOON` · `PUSH_PAYSLIP_SENT` · `PUSH_PAYSLIP_RESENT` | 근로계약서 발송 · 근무스케줄 변경 · TO-DO 수행 임박 알림(옛 `PUSH_TODO_ASSIGNED` TO-DO 배정, 2026-10-19 재영) · 급여명세서 발송 · 급여명세서 다시 발송 |
| 메일 · 운영 알림과 같은 이름 10 | `EMAIL_` + 운영 알림 열 코드(예 `EMAIL_CONTRACT_SIGNED`) | 운영 알림과 같은 이름. 운영 알림이 붙여 보내지 않고 업무 쪽이 필요할 때 따로 부른다(운영 정책 NTF-03, 2026-10-13) |
| 메일 · 3팀 10 | `EMAIL_STAFF_PASSWORD_PIN` · `EMAIL_STAFF_RESET_LINK` · `EMAIL_CHANGE_PIN` · `EMAIL_LEAD_CONFIRMATION` · `EMAIL_LEAD_REPLY` · `EMAIL_PAYSLIP_SENT` · `EMAIL_PAYSLIP_RESENT` · `EMAIL_STAFF_AFFILIATION_REQUEST` · `EMAIL_SCHEDULE_CHANGED` · `EMAIL_STAFF_WITHDRAW_DONE` | 비밀번호 찾기 핀 · 관리자 초기화 재설정 링크 · 로그인 이메일 변경 핀 · 도입문의 접수 확인 · 도입문의 답변 메일 · 급여명세서 발송 메일 · 급여명세서 다시 발송 메일 · 소속 추가 확인 요청(직원에게, WHALEERP-130) · 근무스케줄 변경 메일(가입한 직원에게, WHALEERP-639) · 직원 앱 회원 탈퇴 완료(탈퇴한 직원에게, WHALEERP-770 · 임시 문구) |
| 메일 · 1팀 8 | `EMAIL_SIGNUP_DONE` · `EMAIL_SIGNUP_ALERT` · `EMAIL_BP_REGISTER` · `EMAIL_PLAT_ADMIN_CREATE` · `EMAIL_BP_ADMIN_CREATE` · `EMAIL_PASSWORD_RESET` · `EMAIL_TEMP_PASSWORD` · `EMAIL_WITHDRAW_DONE` | 회원가입 완료 · 신규 BP 가입 알림 · BP 신규 등록 · 플랫폼 관리자 계정 생성 · BP 관리자 계정 생성 · 비밀번호 초기화 · 임시 비밀번호 발급 · 회원 탈퇴 완료. 뒤 코드는 1팀 옛 MAIL_TYPE 값 그대로 |
| 메일 · 공통 엑셀 2 | `EMAIL_EXCEL_READY` · `EMAIL_EXCEL_FAILED` | 엑셀 파일 준비 완료 · 엑셀 파일 생성 실패(1만 건 이상 예약 생성, 2026-10-28) |
| 알림톡 3 | `TALK_STAFF_INVITATION` · `TALK_STAFF_AFFILIATION_REQUEST` · `TALK_STAFF_CONTRACT_SENT` | 가입 초대 · 소속 추가 확인 요청(WHALEERP-130 — 카카오 템플릿 코드 `TALK_STAFF_AFFILIATION_V2` 로 [요청 확인하기] 버튼과 함께 다시 등록, 2026-11-24 승인 · WHALEERP-738 · 745. 변수 근무지 · 고용형태 · 링크) · 근로계약서 발송 알림톡(가입한 직원에게, WHALEERP-619 — 카카오 템플릿 코드가 `PUSH_CONTRACT_SENT` 라 앱 푸시 템플릿 코드와 글자만 같다. 우리 코드는 `TALK_` 그대로, `kakao_template_code` 에만 그 값) |

## 인증 · 계정

| 표준 표기 | 영문 식별자 | 비고 |
|---|---|---|
| 관리자 계정 | `admin_account` · 테이블 `admin_accounts` | 관리자 웹 로그인 주체. 3팀 `accounts`(직원 앱 계정)·`staff_members`(직원 레코드)와 다른 테이블이다. PK·FK 는 `admin_account_id` — 3팀 ERD 가 쓰던 `admin_id` 도 같이 맞췄다 |
| 관리자 로그인ID | `login_id` | 영문·숫자 4~20자, 탈퇴·삭제 포함 고유, 변경 불가 |
| 권한 유형 | `role_type_code` | 공통코드 `ROLE_TYPE` 6종. 등록 뒤 변경 불가 |
| 계정 상태 | `account_status_code` | 공통코드 `ACCOUNT_STATUS`(사용 · 미사용 · 탈퇴) |
| 가입경로 | `join_path_code` | 공통코드 `JOIN_PATH`(회원가입 · 플랫폼등록). 모든 계정 필수, 변경 불가 |
| 탈퇴 사유 | `withdraw_reason_code` · `withdraw_reason_detail` | 공통코드 `WITHDRAW_REASON`(`WD_CLOSE` 등). 직접입력은 500자 |
| 관리 점포 범위 | `is_all_stores` | true면 소속 BP 전체 점포, false면 `admin_store_mappings` 의 점포 |
| 관리자 점포 매핑 | `admin_store_mapping` | (`admin_account_id`, `store_id`) 복합 PK |
| 약관 버전 · 약관 유형 | `terms_version` · `terms_type_code` | 공통코드 `TERMS_TYPE` 6종(`TERMS_SERVICE` · `PRIVACY_COLLECT` BP 회원가입용, `STAFF_TERMS_SERVICE` · `STAFF_PRIVACY` 직원 앱 회원가입용, `MARKETING` · `LOCATION`) |
| 약관 동의 이력 | `terms_agreement_log` | 동의 경로 `channel`(회원가입 · 최초 로그인 · 재동의 · 약관변경) |
| 관리자 접속 상태 | `admin_session` | 접근 토큰 1시간, 갱신 토큰은 마지막 사용 후 1시간 |
| 임시 비밀번호 | `temp_password` | 발급 용도 `purpose`(임시비밀번호 · 초기비밀번호 · 비밀번호초기화), 모두 1시간 만료 |
| 관리자 로그인 이력 | `admin_login_log` | 실패 사유 `failure_reason`(불일치 · 잠금 · 미사용 · 탈퇴). 보존 1년 |
| 메일 발송 이력 · 메일 유형 | `mail_send_log` · `mail_type_code` | 알림 템플릿의 `template_code`(1팀 8종 `EMAIL_SIGNUP_DONE` 등)를 글자로 담는다. 외래키 없음. 보존 1년 |
| 관리자 변경 이력 | `admin_change_history` | 보존 5년 |

The `admin_session` lifetimes above (access 1 hour, refresh 1 hour after last
use) are not what the api issues today: `src/auth/auth.service.ts` signs access
tokens for 15 minutes and refresh tokens for 7 days, for both clients. 직원 근무 앱
keeps a login for 30 days after last use (2026-09-17). **The three stay
different — not something to align (재영, 2026-10-02).** Do not "fix" one to
match another.
| 매장 프로그램 접속 · PC · PC 잠금 | `pos_session` · `pos_device` · `pos_login_attempt` | 새 표는 `pos_*`(2026-12-23). PC 는 `device_uid` |

## BP · 점포

| 표준 표기 | 영문 식별자 | 비고 |
|---|---|---|
| BP | `bp_code` · 테이블 `bp_codes` | PK는 `bp_code_id`, 외부 식별자는 `bp_code`(BP+6자리). 3팀은 참조만 한다 |
| 플랫폼 BP | `is_platform` | `bp_codes` 에 한 행(BP000000)만. 고객 BP 대상 조회·배포·배치·중복검사에서 빠진다 |
| BP 상태 | `account_status_code` | 공통코드 `ACCOUNT_STATUS`. BP 마스터 계정 상태와 같은 트랜잭션에서 함께 바뀐다 |
| 사업자정보 | `biz_` 접두 | `biz_registration_number`, `biz_ceo_name`, `biz_open_date`, `biz_category`, `biz_item`, `biz_verified_at` 등 |
| BP 변경 이력 | `bp_change_history` | 보존 5년 |
| 점포 | `store` · `store_code` | 점포코드는 ST+6자리, 자동 채번, 변경 불가 |
| 점포 유형 | `store_type_code` | 공통코드 `STORE_TYPE`(`DIRECT` 직영점포 · `FRANCHISE` 가맹점포), 변경 불가 |
| 점포 상태 | `store_status_code` | 공통코드 `STORE_STATUS`(미운영 · 운영 · 폐점) |
| 점포 층별정보 · 층수 구분 | `store_floor` · `floor_type_code` | 공통코드 `FLOOR_TYPE`(`GROUND` 지상 · `BASEMENT` 지하) |
| 점포 대표 이미지 | `store_image_file` | |
| 점포 사업자정보 | `store_business_profile` | 테이블 이름은 `info` 로 줄이지 않는다. 컬럼은 BP 사업자정보와 같은 `biz_` 접두 |
| 점포 변경 이력 | `store_change_history` | 보존 5년 |
| 시설물·장비 | `facility` · 테이블 `facilities` | 점포 하나에 속한다(`store_id`, 등록 뒤 변경 불가). 기본 정보와 관리 정보(제품 · 구매 · 기한 · 관리 · A/S)를 한 행에 둔다. 논리 삭제 |
| 시설물 운영상태 | `facility_status_code` | 공통코드 `FACILITY_STATUS`(플랫폼고정: `OPERATING` 운영 · `STORED` 보관 · `DISPOSED` 폐기) |
| 시설물 그룹 · 분류 | `facility_group_code` · `facility_category_code` | 그룹은 공통코드 그룹 `STORE_FACILITY`(점포 시설물) · `STORE_EQUIPMENT`(점포 장비), 분류는 고른 그룹의 상세 코드(플랫폼제공) |
| 시설물 점검 주기 | `inspection_cycle_code` | 공통코드 `INSPECTION_CYCLE`(플랫폼제공: `DAILY` 매일 · `WEEKLY` 매주 · `MONTHLY` 매월 · `AS_NEEDED` 수시). 제안 `FACILITY_INSPECTION_CYCLE` 은 25자라 그룹 코드 20자 제약에 걸린다 |
| 관리 담당자 | `manager_staff_member_id` · `manager_phone` | 그 점포의 재직 직원. 전화번호는 담당자 없이도 둘 수 있다 |
| 구매처 · 영업사원 | `vendor_name` · `sales_representative_name` | 전화번호는 `_phone`. `rep` 으로 줄이지 않는다 |
| 단가 · 수량 · 총금액 · 부가세 포함 | `unit_price_amount` · `quantity` · `total_amount` · `is_vat_included` | 총금액 = 단가 × 수량(서버 계산) |
| 구매일 · 설치일 · 사용 유효기한 · 품질 보증기한 | `purchase_date` · `installation_date` · `usage_expiry_date` · `warranty_expiry_date` | 설치일은 구매일보다 앞서지 않는다 |
| A/S센터 | `service_center_` 접두 | `service_center_zip_code` · `service_center_address` · `service_center_address_detail` · `service_center_phone` |
| 시설물 문서 · 문서 종류 | `facility_document` · `document_kind` | enum `facility_document_kind`(`USER_MANUAL` 사용 매뉴얼 · `PRECAUTION` 주의사항 · `WARRANTY` 제품 보증서), 종류마다 1개 |

`is_vat_included` keeps `vat`, which is outside the closed abbreviation list above — it is a
common abbreviation and the user chose to keep it (2026-11-11); whether to add it to the list is
for the 기획 세션 to confirm.

## 설정 · 시스템관리

| 표준 표기 | 영문 식별자 | 비고 |
|---|---|---|
| 권한 그룹 · 권한 코드 | `role_group` · `role_code` | 유형코드+6자리(`BM000001` 등), 고유, 변경 불가 |
| 권한 메뉴 | `role_group_menu` | 메뉴별 CRUD 권한 |
| 공통코드 그룹 | `code_group` · `group_code` | 대문자 밑줄(예 `EMP_TYPE`). 삭제한 그룹의 코드도 다시 쓰지 않는다 |
| 상세 코드 | `code_item` · `item_code` · `label` | 플랫폼 원본 행과 BP별 행을 한 테이블에 담는다 |
| 관리 주체 | `manage_owner_code` | 공통코드 `MANAGE_OWNER`(플랫폼고정 · 플랫폼제공 · BP전용). 등록 뒤 변경 불가 |
| BP 적용 여부 | `is_bp_applied` | 플랫폼제공 그룹만. 적용으로 바꾸면 사용 중 모든 BP에 복사되고 되돌릴 수 없다 |
| 메뉴 · 메뉴 코드 | `menu` · `menu_code` | MN+6자리, 자동 채번, 변경 불가. 최대 3단계(`parent_menu_id`, `depth`) |
| 서비스 | `service_code` | 공통코드 `SERVICE`. 플랫폼고정 그룹이다 |
| BP 휴일 | `bp_holiday` | 규칙을 한 줄로 저장하고 실제 날짜는 볼 때 계산한다 |
| 휴일 유형 | `holiday_type_code` | 공통코드 `HOLIDAY_TYPE`(`DAY` 하루 · `PERIOD` 기간 · `REPEAT` 반복) |
| 휴일 반복 유형 | `holiday_repeat_type_code` | 공통코드 `HOLIDAY_REPEAT_TYPE`(`DAILY` · `WEEKLY` · `MONTHLY` · `YEARLY`) |
| 반복 종료 조건 | `repeat_end_type` · `repeat_end_date` · `repeat_count` | 없음 · 날짜 · 횟수 |
| 휴일 적용 범위 | `is_all_stores` | 관리자 계정의 관리 점포 범위와 같은 이름을 쓴다 |
| 휴일 점포 매핑 · 예외 점포 | `holiday_store_mapping` · `holiday_excluded_store` | 예외는 `effective_start_date` 부터 적용해 지난 날짜를 보존한다 |
| 플랫폼 공식 휴일 | `public_holiday` | 출처 `source`(규칙 계산 · 공식 API) |
| 공식 휴일 동기화 이력 | `public_holiday_synchronization_log` | |
| BP 휴일 변경 이력 | `bp_holiday_change_history` | 보존 5년 |
| 엑셀 다운로드 이력 | `excel_download_log` | 모든 화면 공통 한 테이블. 생성 방식 `DIRECT`(바로 받기) · `SCHEDULED`(예약 생성), 상태 `PENDING` · `PROCESSING` · `SUCCEEDED` · `FAILED`. 보존 2년 (2026-10-28) |

# Changing it

The source of this document is the 기획 세션's, and it is **one file edited in
place**: `docs/raw/2026-09-30-네이밍-규칙.md`, kept identical in all three
repositories. The date in its name is when it was created, not its version — each
change adds a 「고침」 line to its header instead. When it changes, each repository
re-runs `/okf-ingest`, and this concept's `sources[].last_modified` moves with it.

Because the file keeps its name, a concept that has not been re-ingested looks
current from the file listing alone. Compare the source's 「고침」 lines with
`okf/log.md` rather than trusting that the filename is the latest.

[^naming-raw]: 네이밍 규칙 원자료 (3팀 기획 세션, 2026-12-18 고침)
