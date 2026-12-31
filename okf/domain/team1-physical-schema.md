---
type: Reference
title: Team 1 physical schema
description: The PostgreSQL schema for 1팀's 58 tables (auth · BP · stores · facilities · base info — products · categories · prices · system settings) and the migrations that load its reference data; what Prisma cannot carry and why the platform master has no password.
tags: [database, schema, erd, postgresql, prisma, seed]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-30T08:50:00Z }
sources:
  - id: categories-soft-delete-migration
    resource: ../../prisma/migrations/20261230171706_team1_categories_soft_delete/migration.sql
    title: 분류 지움 표시 — categories.is_deleted
    last_modified: 2026-12-30T08:20:00Z
  - id: category-lists-soft-delete-migration
    resource: ../../prisma/migrations/20261230160928_team1_category_lists_soft_delete/migration.sql
    title: 카테고리 리스트 지움 표시 — 칸 2개 · CHECK 넓힘 · 리스트명 부분 고유
    last_modified: 2026-12-30T07:40:00Z
  - id: store-sns-url-notice-migration
    resource: ../../prisma/migrations/20261218102353_team1_store_sns_url_notice/migration.sql
    title: 점포 SNS URL · 점포 공지 — stores 칸 4개 · CHECK 4개
    last_modified: 2026-12-16T20:53:17Z
  - id: product-badges-drop-class-migration
    resource: ../../prisma/migrations/20261216150714_team1_product_badges_drop_class/migration.sql
    title: 상품 뱃지 분류 칸 · enum 삭제, 고치지 않은 기본 뱃지 EVENT → 추천
    last_modified: 2026-12-16T06:11:38Z
  - id: base-info-histories-migration
    resource: ../../prisma/migrations/20261224131121_team1_base_info_histories/migration.sql
    title: 상품 · 가격 리스트 변경 이력 표 · 가격 변경 이력 칸 · 이관
    last_modified: 2026-12-24T04:30:00Z
  - id: products-api-migration
    resource: ../../prisma/migrations/20261217091151_team1_products_api/migration.sql
    title: 기초정보 채번 표 · 기존 BP 와 점포의 표준 행 · 상품 정보 관리 메뉴
    last_modified: 2026-12-16T08:28:06Z
  - id: categories-menu-migration
    resource: ../../prisma/migrations/20261217103515_team1_categories_menu/migration.sql
    title: 메뉴 「카테고리 정보 관리」 켜기
    last_modified: 2026-12-17T01:55:00Z
  - id: prices-menu-migration
    resource: ../../prisma/migrations/20261217131334_team1_prices_menu/migration.sql
    title: 메뉴 「가격 정보 관리」 켜기
    last_modified: 2026-12-17T04:34:00Z
  - id: base-info-products-migration
    resource: ../../prisma/migrations/20261216140127_team1_base_info_products/migration.sql
    title: 기초정보관리 나머지 표 22개(CHECK 44 · 부분 고유 4 · EXCLUDE 1 · NULLS NOT DISTINCT 고유 1)
    last_modified: 2026-12-16T05:39:31Z
  - id: option-products-badges-migration
    resource: ../../prisma/migrations/20261216095746_team1_option_products_badges/migration.sql
    title: 옵션 상품 · 즐겨찾기 · 상품 뱃지 표와 메뉴 · 기본 뱃지
    last_modified: 2026-12-16T01:12:18Z
  - id: team1-migration
    resource: ../../prisma/migrations/20261006000000_team1_initial/migration.sql
    title: 1팀 27 테이블 마이그레이션 (제약의 진실)
    last_modified: 2026-10-06T09:00:00Z
  - id: team1-data-migration
    resource: ../../prisma/migrations/20261006000100_team1_initial_data/migration.sql
    title: 1팀 초기 기준 데이터 245행 (마이그레이션 INSERT)
    last_modified: 2026-10-07T00:30:00Z
  - id: prisma-schema
    resource: ../../prisma/schema.prisma
    title: Prisma 스키마 (3팀 87개 + 1팀 61개)
    last_modified: 2026-12-30T07:40:00Z
  - id: base-dates-migration
    resource: ../../prisma/migrations/20261228134011_team1_product_list_schedule_base_dates/migration.sql
    title: 기본 줄에 시작일 · 종료일 — CHECK 넓힘 · 종료일 없는 기본 하나
    last_modified: 2026-12-24T08:30:00Z
  - id: store-product-settings-per-list-migration
    resource: ../../prisma/migrations/20261228134013_team1_store_product_settings_per_list/migration.sql
    title: 점포 상품 설정에 상품 리스트 칸 · 고유 키 교체 · 리스트별 복제
    last_modified: 2026-12-28T04:20:00Z
  - id: base-list-history-migration
    resource: ../../prisma/migrations/20261228134012_team1_product_list_schedule_histories/migration.sql
    title: 상품 리스트 일정 변경 이력 표 · CHECK 3 · 외래키 5
    last_modified: 2026-12-28T04:20:00Z
  - id: team1-raw-schema
    resource: ../../docs/raw/2026-10-12-1팀-schema.sql
    title: 1팀 DDL (front 생성기가 쓴 원본, 3팀 raw 와 같은 자리)
    last_modified: 2026-10-12T02:10:00Z
  - id: holiday-migration
    resource: ../../prisma/migrations/20261006000200_team1_public_holidays/migration.sql
    title: 공식 휴일 1346행 (규칙 명세는 머리말에)
    last_modified: 2026-10-07T01:30:00Z
  - id: menus-url-unique-migration
    resource: ../../prisma/migrations/20261021112158_team1_menus_active_url_unique/migration.sql
    title: 사용 중 메뉴 url 부분 유니크 인덱스(menus_url_active_key)
    last_modified: 2026-10-21T01:46:17Z
  - id: stores-phone-migration
    resource: ../../prisma/migrations/20261023103403_team1_stores_phone_twelve_digits/migration.sql
    title: 점포 연락처 CHECK 9~12자리(050X 평생번호)
    last_modified: 2026-10-23T01:43:16Z
  - id: phone-twelve-migration
    resource: ../../prisma/migrations/20261027131104_team1_phone_twelve_digits/migration.sql
    title: 관리자 계정 · 점포 대표자 연락처 CHECK 9~12자리
    last_modified: 2026-10-27T04:12:31Z
  - id: holiday-periods-migration
    resource: ../../prisma/migrations/20261026135250_team1_bp_holiday_store_periods/migration.sql
    title: BP 휴일 대상 · 예외 점포를 기간 행으로(기본키 · 부분 고유 · CHECK)
    last_modified: 2026-10-26T06:06:05Z
  - id: excel-download-logs-migration
    resource: ../../prisma/migrations/20261028140448_team1_excel_download_logs/migration.sql
    title: 엑셀 다운로드 이력(부분 고유 · CHECK 4 · 외래키 3)
    last_modified: 2026-10-29T03:30:00Z
  - id: holiday-api-names-migration
    resource: ../../prisma/migrations/20261030153929_team1_public_holiday_api_names/migration.sql
    title: 규칙 계산 공식 휴일 이름을 공공 API 표기로(2000~2100 전체)
    last_modified: 2026-10-30T07:56:44Z
  - id: facilities-migration
    resource: ../../prisma/migrations/20261111153316_team1_facilities/migration.sql
    title: 시설물·장비 2표(CHECK 16 · 부분 고유 1 · SQL 외래키 4) · 공통코드 4그룹 · 메뉴 /facilities
    last_modified: 2026-11-11T06:30:00Z
  - id: facility-company-phone-migration
    resource: ../../prisma/migrations/20261113105855_team1_facility_company_phone/migration.sql
    title: 시설물 구매처 · A/S센터 전화번호 CHECK 에 대표번호 8자리(15xx · 16xx · 18xx)
    last_modified: 2026-11-13T02:40:20Z
  - id: facility-document-codes-migration
    resource: ../../prisma/migrations/20261116112631_team1_facility_document_codes/migration.sql
    title: 시설물 문서 종류 enum → 플랫폼고정 공통코드 FACILITY_DOCUMENT(TEXT · 모양 CHECK)
    last_modified: 2026-11-16T04:00:00Z
  - id: hq-stores-migration
    resource: ../../prisma/migrations/20261117150907_team1_hq_stores/migration.sql
    title: 본사 점포 stores.is_hq(부분 고유 · 직영 CHECK) · BP 상호명 · 사업자정보를 본사 사업자정보로 옮기고 bp_codes 칸 삭제
    last_modified: 2026-11-17T06:50:00Z
  - id: store-operation-info-migration
    resource: ../../prisma/migrations/20261202001826_team1_store_operation_info/migration.sql
    title: 점포 운영정보 — stores.introduction · 대표/서브 이미지(EXCLUDE DEFERRABLE) · store_business_hours · store_amenities
    last_modified: 2026-12-02T01:32:00Z
  - id: terms-version-management-migration
    resource: ../../prisma/migrations/20261203144259_team1_terms_version_management/migration.sql
    title: 이용약관 관리 — terms_versions.is_reagreement_required · 버전 모양 · 제목 길이 CHECK · 메뉴 /terms-versions
    last_modified: 2026-12-03T00:56:34Z
  - id: store-business-hours-overnight-migration
    resource: ../../prisma/migrations/20261210153925_team1_store_business_hours_overnight/migration.sql
    title: 점포 영업시간 24시간 영업 · 익일 마감 — store_business_hours 칸 2개 · CHECK 2개 · open_close_pair · break_pair 다시 걸기
    last_modified: 2026-12-10T07:00:00Z
  - id: terms-demo-migration
    resource: ../../prisma/migrations/20261019124121_team1_terms_demo_content/migration.sql
    title: 약관 v1.0 6건 제목 · 본문을 목업 데모 문구로 (출시 전 예외 UPDATE)
    last_modified: 2026-10-19T03:41:21Z
  - id: mail-send-logs-account-staff-migration
    resource: ../../prisma/migrations/20261113151224_team3_mail_send_logs_account_staff_member/migration.sql
    title: 메일 발송 이력 수신 계정 칸 이름 변경(account_id · FK 제거) · 직원 칸(staff_member_id, ON DELETE SET NULL)
    last_modified: 2026-11-13T07:05:00Z
---

# Status

27 models are in `prisma/schema.prisma` from the start — 28 since the excel download log
(`20261028140448`, below), 30 since the facilities (`20261111153316`, below), 32 since the store
operation info (`20261202001826`, below), 35 since the option products and badges
(`20261216095746`, below), 57 since the rest of 기초정보관리 (`20261216140127`, below), 58 since the code counters (`20261217091151`, below), 60 since the change histories (`20261224131121`, below), 61 since the schedule history (`20261228134012`, below) — and three
migrations carry the first 27 —
`20261006000000_team1_initial` for the DDL, `20261006000100_team1_initial_data`
for the 245 constant rows, and `20261006000200_team1_public_holidays` for the 1346
public holidays.[^team1-migration][^team1-data-migration][^holiday-migration]
All three were applied to the shared development database (`whale-erp`) on
2026-10-07, ahead of [3팀's](/domain/team3-physical-schema.md)
`20261007000000_team3_initial`, after the template samples were dropped (재영).
**They are now frozen**: `_prisma_migrations` holds their checksums, so editing one
makes `pnpm db:deploy` refuse — a change is a new migration. Before that they were
verified on PostgreSQL 18 under PGlite, which also confirmed that the CHECK
constraints and partial unique indexes reject what they are meant to.

# Where it comes from

The logical model lives in `whale-erp-new-front`: `docs/erd/team1/README.md` is
the catalog and its `_build_physical.py` generates the DDL. Since 2026-10-12 that
generator writes the DDL and a table-definition document here, next to 3팀's —
`docs/raw/2026-10-12-1팀-schema.sql` and `docs/raw/2026-10-12-1팀-물리-ERD.md` —
instead of `docs/erd/team1/schema.sql` in front (재영). The migration is a copy of
that DDL with a new header, and **the copy is the truth for this database** — an
applied migration is never regenerated. When the ERD changes, write the next migration rather than
re-running the generator over this file.

The Prisma section was derived from the same DDL, so the two agreed on columns,
types, defaults, enums, keys, the 74 internal foreign keys, 7 full unique indexes
and 21 lookup indexes. Later migrations moved it on: since
`20261026135250_team1_bp_holiday_store_periods` the two holiday link tables differ from
the raw DDL (identity keys, period columns, 23 lookup indexes), and `schema.prisma` was
edited by hand to match the migration, not regenerated.

# What Prisma will not carry

150 constraints exist only in the migration SQL — 37 from the initial DDL, one partial
unique index added later, four from the holiday period migration, five from the excel
download log, seventeen from the facilities, one from the facility document codes and two from
the 본사 점포 migration, six from the store operation info, two from the terms version management and two from
the store business hours overnight migration and nine from the option products and badges and fifty from the rest of 기초정보관리 and two from the code counters and four from the store SNS URL · notice and three from the schedule history and nine from the change histories and one from the category list soft delete, less the four of the initial DDL's
that the 본사 점포 migration dropped with their `bp_codes` columns and the one (one live image per store)
that the store operation info replaced (foreign keys not counted; the excel log's three
and four of the facilities' six are SQL-only too); six CHECKs were
later widened and one narrowed in place, not added
(the `schema.prisma` header still counts the initial DDL's
37).[^team1-migration][^menus-url-unique-migration][^holiday-periods-migration][^facility-company-phone-migration][^facility-document-codes-migration][^hq-stores-migration][^store-operation-info-migration][^terms-version-management-migration][^store-business-hours-overnight-migration][^option-products-badges-migration][^base-info-products-migration][^products-api-migration][^store-sns-url-notice-migration][^base-info-histories-migration] `db:pull` drops all of them, so `schema.prisma` will never be the whole truth for these tables —
the same trap as 3팀's, whose CHECKs live only in their DDL migration.

- **CHECK constraints** (32) — code formats (`^BP[0-9]{6}$`, `^MN[0-9]{6}$`,
  `role_code` as `^[A-Z]{2}[0-9]{6}$`), length limits, coordinate ranges, and
  `admin_accounts.email = lower(email)`.
- **Partial unique indexes** (5) — these carry business rules, not just
  uniqueness, and are the ones most easily lost:
  - one platform BP (`bp_codes (is_platform) WHERE is_platform`);
  - 사업자등록번호 unique only among live customer BPs (`WHERE is_platform = false
    AND is_deleted = false AND account_status_code <> 'WITHDRAWN'`) — **dropped** by the 본사
    점포 migration with the column (below); BP numbers are no longer unique in the database;
  - `admin_accounts.email` unique among non-withdrawn accounts, while `login_id`
    is unique **including** withdrawn and deleted rows (a full index) — an id is
    never reissued, an address may be;
  - one undeleted 대표 이미지 per store — replaced by `store_image_files_store_id_main_key` (MAIN only)
    in `20261202001826` (below);
  - 권한명 unique per (BP, 관리계정) with `NULLS NOT DISTINCT`, so two groups with
    no manager cannot share a name either.
- **One more partial unique index, added later** —
  `menus_url_active_key` (`menus (url) WHERE NOT is_deleted AND status = 'ACTIVE'
  AND url IS NOT NULL`, `20261021112158_team1_menus_active_url_unique`). The
  `@MenuPermission` guard finds a route's menu by `menus.url`, so the URL of an
  active menu is a permission key and must be unique even against a migration or
  hand-written SQL; prefix overlaps are still only refused by 플랫폼 메뉴 관리
  ([platform menus](/api/platform-menus.md)).[^menus-url-unique-migration] The
  `schema.prisma` header still counts the initial DDL's five, as its text says.
- **One CHECK widened later** — `stores_phone_format` went from `^[0-9]{9,11}$` to
  `^[0-9]{9,12}$` for 050X 평생번호 (`20261023103403_team1_stores_phone_twelve_digits`,
  dropped and re-added under the same name, with the column comment). The initial DDL
  still shows the old range; the newer migration is the truth.[^stores-phone-migration]
  1팀's generator in front has carried 9–12 since, and the raw DDL and 물리 ERD in `docs/raw`
  were regenerated from it on 2026-10-28.
- **Two more phone CHECKs widened to match** — `admin_accounts_phone_format` and
  `store_business_profiles_biz_ceo_phone_format` went from `^[0-9]{10,11}$` to
  `^[0-9]{9,12}$` (`20261027131104_team1_phone_twelve_digits`, same names, with column
  comments), so every 1팀 연락처 — 회원가입, 내 정보, BP · 플랫폼 관리자, BP · 점포 대표자 —
  takes the 점포 연락처 range.[^phone-twelve-migration] `bp_codes.biz_ceo_phone` had no
  CHECK; only its DTO changed (the column moved to the 본사 점포's `store_business_profiles` on
  2026-11-17, where `store_business_profiles_biz_ceo_phone_format` now covers the BP number too). Unlike `stores_phone_format`, 1팀's generator has not carried
  these two yet, so the raw DDL and 물리 ERD regenerated on 2026-10-28 still say 10–11 for them.
- **The holiday link tables became period rows** —
  `20261026135250_team1_bp_holiday_store_periods` gave `holiday_store_mappings` an
  `effective_start_date` and `holiday_excluded_stores` an `effective_end_date`, replaced
  both `(bp_holiday_id, store_id)` primary keys with identity keys
  (`holiday_store_mapping_id`, `holiday_excluded_store_id`), and added two partial unique
  indexes (one open period per holiday and store) and two CHECKs (end not before start) —
  four more SQL-only constraints. Past dates of a BP holiday never change, so re-adding a
  store is a new row ([BP holidays](/api/bp-holidays.md)).[^holiday-periods-migration]
  1팀's generator in front carries the period rows, and `docs/raw` was regenerated from it on
  2026-10-28.
- **엑셀 다운로드 이력 `excel_download_logs`** (`20261028140448_team1_excel_download_logs`,
  [Excel exports](/api/excel-exports.md)) — added to 1팀's ERD in front first and copied
  from the regenerated DDL. Five SQL-only constraints: the partial unique index
  `excel_download_logs_requested_by_menu_id_key (requested_by, menu_id) WHERE status IN
  ('PENDING', 'PROCESSING')` (one export in progress per admin and screen — the app's lock
  answers 409 first, the index is the last line) and four CHECKs: counts not negative; a
  finished 예약 생성 has its storage key and expiry; **a `PROCESSING` row has `started_at`**
  (without it the stuck-job cleanup never matches the row and that screen stays 409 for good);
  a 바로 받기 is never `PENDING` (the queue would build it as a 예약 생성 and mail it). Its three
  foreign keys (`admin_accounts`, `menus`, `bp_codes`) are SQL-only too — the Prisma model
  keeps plain `Int` columns so the three referenced models need no back-relation fields.
- **시설물·장비 `facilities` · `facility_documents`** (`20261111153316_team1_facilities`,
  [Facilities](/api/facilities.md)) — written here first, **not yet in 1팀's ERD generator** in
  front, and `schema.prisma` was edited by hand to match. Seventeen SQL-only constraints: sixteen
  CHECKs (name 1–100, the two groups, text lengths, every phone `^[0-9]{9,12}$` (구매처 · A/S센터 widened below), unit price ≥ 0, quantity 1–9,999,
  **총금액 = 단가 × 수량 or both null**, 설치일 ≥ 구매일, A/S센터 우편번호 5 digits, 우편번호 and 기본주소 together with
  상세주소 only beside them, document size ≤ 10MB and name ≤ 255) and the partial unique index
  `facility_documents_facility_id_document_kind_key (facility_id, document_kind) WHERE NOT
  is_deleted` (one live document per kind). The full unique index on `facility_documents.storage_key` (one row per stored file) is in Prisma as `@@unique`. Four foreign keys are SQL-only — `manager_staff_member_id`
  into 3팀 `staff_members` and the three `*_by` into `admin_accounts` stay plain `Int`; only the
  store and document relations are in Prisma. Amounts are `NUMERIC(10,0)` / `NUMERIC(14,0)`
  (Prisma `Decimal`), not `bigint`. The migration also adds the enum `facility_document_kind`
  with its `COMMENT ON TYPE` (dropped by `20261116112631`, below), four 공통코드 groups, and turns menu MN000022 into `/facilities`.
- **The facilities phone CHECK widened later** — `facilities_phone_format` lets `vendor_phone` and
  `service_center_phone` also hold a 전국 대표번호, `^([0-9]{9,12}|(15|16|18)[0-9]{6})$`
  (`20261113105855_team1_facility_company_phone`, dropped and re-added under the same name, with the two
  column comments; user decision 2026-11-13). The two people's numbers (`sales_representative_phone`,
  `manager_phone`) keep `^[0-9]{9,12}$`. Widened in place, so the count above does not change; the
  initial facilities migration still shows the old range — the newer one is the truth.[^facility-company-phone-migration]
- **The facility document kind became a 공통코드** — `20261116112631_team1_facility_document_codes`
  (WHALEERP-718, user decisions 2026-11-16) dropped the enum `facility_document_kind` and made
  `facility_documents.document_kind` `TEXT` holding an item code of the new 플랫폼고정 group
  `FACILITY_DOCUMENT` (시설물 문서 종류; the same three codes, platform rows only). The column keeps
  its name instead of `{group}_code`, as the API field `documentKind` does. One more SQL-only CHECK,
  `facility_documents_document_kind_format` (`^[A-Z][A-Z0-9_]{0,19}$`, the item-code shape); no
  foreign key, as for every 공통코드 value column. The one-live-document-per-kind partial unique index
  was rebuilt by the type change with the same name and condition. `GET /enums` lost
  `FacilityDocumentKind`.[^facility-document-codes-migration]
- **본사 점포 `stores.is_hq`** — `20261117150907_team1_hq_stores` (user decisions 2026-11-17)
  gives every BP one 본사 점포 and moves the BP's 상호명 and 사업자정보 off `bp_codes` into that
  store's `store_business_profiles` row (`biz_trade_name` is now the source of the BP name; a new
  `biz_ceo_email` column is used by 본사 rows only). It creates a 본사 for **every** `bp_codes` row
  — the platform BP and deleted BPs included, so a deleted BP keeps its name: a deleted BP's 본사
  is `is_deleted` and `CLOSED`, a withdrawn BP's is `CLOSED`, every other one starts
  `NOT_OPERATING` (no coordinates yet). The business address is copied into the 본사's own address,
  each 본사 gets a 「등록」 store history row, and a `DO` block refuses to finish unless every BP
  has exactly one 본사 whose profile matches the old columns. Two SQL-only constraints are added —
  the partial unique index `stores_bp_code_id_is_hq_key (bp_code_id) WHERE is_hq AND NOT
  is_deleted` (one live 본사 per BP) and `stores_is_hq_direct` (a 본사 is `DIRECT`) — and four are
  dropped: `bp_codes_biz_registration_number_key` and the length CHECKs on `trade_name`,
  `biz_category` and `biz_item`, which went with their columns. **The database no longer keeps
  BP 사업자등록번호 unique**: like store numbers, that is now the duplicate check plus the per-number
  advisory lock (below). Reading a BP's name now means joining its
  본사 (`HQ_PROFILE_SELECT` in `src/bp-codes/hq-profile.ts`, live 본사 first, the deleted one for a
  deleted BP).[^hq-stores-migration] Not in 1팀's ERD generator in front, and the naming raw doc
  still lists the `bp_codes` biz columns.
- **점포 운영정보** — `20261202001826_team1_store_operation_info` (front request 2026-12-02,
  [stores](/api/stores.md)) — not in 1팀's ERD generator in front; `schema.prisma` edited by hand
  (models `StoreBusinessHour` · `StoreAmenity`, enums `StoreImageKind` · `StoreAmenityValue` — the
  model took the plain name, so the enum is `…Value` in Prisma while `GET /enums` says `StoreAmenity`).
  `stores.introduction` (500자 CHECK `stores_introduction_length`). `store_image_files` gets `image_kind`
  (`MAIN` · `SUB`, old rows `MAIN`) and `display_order`; the initial partial unique 「one undeleted
  image per store」 (`store_image_files_store_id_key`) is **dropped** and replaced by
  `store_image_files_store_id_main_key` (one undeleted MAIN), plus CHECK
  `store_image_files_display_order_range` (MAIN ↔ NULL, SUB ↔ 1–9) and
  `store_image_files_store_id_display_order_excl` — an **`EXCLUDE USING btree … DEFERRABLE INITIALLY
  IMMEDIATE`**, not a unique index, so one `UPDATE` can swap sub image orders. New tables
  `store_business_hours` (PK `store_id` × `day_of_week` of enum `weekday`, TIME columns, CHECKs
  `store_business_hours_open_close_pair` · `store_business_hours_break_pair` — pairs, end after start,
  so nothing past midnight — until 2026-12-10, when the overnight migration widened both, below) and `store_amenities` (PK store × enum `store_amenity`, 17 values with
  `COMMENT ON TYPE`; no `is_deleted`, replaced as a set like `post_audiences`). Six SQL-only
  constraints in all, one dropped; the `*_by` foreign keys into `admin_accounts` are SQL-only and stay
  plain `Int`.[^store-operation-info-migration]
- **영업시간 24시간 영업 · 익일 마감** — `20261210153925_team1_store_business_hours_overnight` (front request
  2026-12-10, [stores](/api/stores.md)) — `schema.prisma` edited by hand (`StoreBusinessHour.isOpen24Hours` ·
  `closesNextDay`). Adds `store_business_hours.is_open_24_hours` and `closes_next_day` (boolean NOT NULL default false,
  old rows false — the `DO` block checks), **widens** `store_business_hours_open_close_pair` in place (dropped and re-added
  under the same name: close < open is allowed when `closes_next_day`, still close > open otherwise — the store operation
  info migration shows the old body, this one is the truth), widens `store_business_hours_break_pair` the same way (end ≠
  start instead of end > start — a break whose end is earlier crosses midnight, user decision 2026-12-10; that it only
  sits on 익일 · 24시간 days is the app's), and adds two SQL-only CHECKs:
  `store_business_hours_is_open_24_hours_fields` (24시간 → no times and not 익일, so the two are never both true) and
  `store_business_hours_closes_next_day_fields` (익일 → times present). Comments on `close_time`, `break_end_time` and the two columns. The
  rule across rows — the previous day's next-day close not past today's open — is the app's
  (`planBusinessHours`). Checked on PGlite: every migration applies, the stores e2e passes, and inserts of each bad
  combination hit the named CHECK.[^store-business-hours-overnight-migration]
- **상품 리스트 일정 변경 이력** — `20261228134012_team1_product_list_schedule_histories` (1팀 decisions 2026-12-23 · 24, PL-3 · PL-5,
  [store products](/api/store-products.md)). `product_list_schedules` gets no column; the new `product_list_schedule_histories` gets one
  row per 등록 · 수정 · 삭제 of a schedule row — `change_type` (enum `product_list_schedule_change_type` `CREATE` · `UPDATE` · `DELETE`,
  `COMMENT ON TYPE` 등록 · 수정 · 삭제), `product_list_schedule_id` (no foreign key — a deleted row is still named), `list_role`, list, both
  price lists, dates (the value after the change, or the deleted row's), `created_at` (when it changed) and `created_by` (nullable: the
  standard base the code makes). Value at time T: per schedule row, its latest row with `created_at <= T`, none if that is a `DELETE`
  (user decision 2026-12-24 — the 12-23 version stored the value before the change with `applied_at`). The migration writes a `CREATE` for
  every existing schedule row (its values, `created_at`, `created_by`) and a `DO` block checks the count. `schema.prisma` edited by hand
  (`ProductListScheduleHistory`, `ProductListScheduleChangeType`). Three SQL-only CHECKs — `_list_role_fields` (as on
  `product_list_schedules`), `_price_lists_not_same` and `_created_by_required` (empty only on a base `CREATE`) — and the foreign key
  `created_by` → `admin_accounts`; the store, product list and both price lists are Prisma relations, all `RESTRICT`. Indexes
  `(store_id, created_at)` and `(product_list_schedule_id, created_at)`. Never applied to a shared database, so it was rewritten in place
  each time (no conversion of old history rows) and renamed to sort after main's last migration (`20261224174348`, 2026-12-28). Checked on PGlite:
  every migration applies and the store products · products e2e pass.[^base-list-history-migration]
- **기본 줄에 시작일 · 종료일** — `20261228134011_team1_product_list_schedule_base_dates` (user decision 2026-12-24, [store products](/api/store-products.md)). Sales read the
  schedule table by date only, so a copy 「익일부터」 ends today's base row today and starts the new one tomorrow instead of writing a
  future `created_at`. `product_list_schedules_list_role_fields` is widened in place (a DEFAULT row may have dates, end not before start)
  and `product_list_schedules_store_id_default_key` is rebuilt with `AND end_date IS NULL` (one open base per store) — same counts. That
  base rows join without gap or overlap is the app's (`isBaseChain`). The history table's `_list_role_fields` was widened the same way in
  `20261228134012` itself, which was not applied anywhere yet. Every existing row already fits. Checked on PGlite: every migration applies
  and the store products e2e passes.[^base-dates-migration]
- **점포 상품 설정을 상품 리스트별로** — `20261228134013_team1_store_product_settings_per_list` (user decision 2026-12-24, [store products](/api/store-products.md)).
  `store_product_settings.product_list_id` (NOT NULL, foreign key to `product_lists`, a Prisma relation, `RESTRICT`, standard list
  included) and the unique `store_product_settings_store_list_product_option_key (store_id, product_list_id, product_id,
  product_option_id) NULLS NOT DISTINCT` replace the old `(store_id, product_id, product_option_id)` one — same count of SQL-only
  constraints. The data move keeps today's behaviour: each old row became the standard list's row, and a copy (channels too) was made
  for every live (not deleted) list mapped to that store that holds the product; the `DO` block counts the planned copies first and
  refuses to finish if the settings or channel rows differ (a lost copy would lift a sold-out on the day that list sells).
  `schema.prisma` edited by hand. Checked on PGlite with old-shape rows (a mapped live list, a mapped deleted list, a store without
  mappings — 2026-12-28: one row became the standard and the live list's with channels, none for the deleted list) and the store
  products e2e.[^store-product-settings-per-list-migration]
- **점포 SNS URL · 점포 공지** — `20261218102353_team1_store_sns_url_notice` (2026-12-16, S-STRINF). Adds
  `stores.sns_url`, `notice_content`, `notice_start_date` and `notice_end_date`, all nullable, with four SQL-only CHECKs named as in
  front's ERD generator: `stores_sns_url_format`, `stores_notice_content_length` (1–200),
  `stores_notice_dates_with_content` (`num_nulls(…) IN (0, 3)` — the three go together) and
  `stores_notice_end_date_after_start` (same day allowed). Checked on PGlite: every migration applies and a bad
  value hits each named CHECK.[^store-sns-url-notice-migration]
- **기초정보 변경 이력** — `20261224131121_team1_base_info_histories` (2026-12-24, user decisions: kept for developers, no screen and
  no API, 5 years). New tables `product_change_histories` (one row per changed field of a product, option SET or option line, or one
  event row for 사용 · 미사용 · 삭제; product code and every name copied as they were; SET · line · option product ids without foreign
  keys, since those rows can be deleted) and `price_list_histories` (가격 리스트 등록 · 삭제 · 기간 · 기준가격). `price_change_histories`
  gains `change_type` · `change_batch_id` · `product_name` · `price_list_name`, and its `changed_by` becomes nullable. Four enums with
  `COMMENT ON TYPE`. Nine SQL-only CHECKs: a `changed_by` unless `MIGRATION` (all three tables), an event row has no field name and a
  field row has one, values only beside a field name, the target ids match the target type, and `price_list_name` exactly when there is
  a list. Old `price_change_histories` rows become `UPDATE`, grouped into one batch per (`changed_at`, `changed_by`), with today's names.
  The current state of every product, SET, line, live list and price is copied as `MIGRATION` rows in one batch, and a `DO` block
  refuses to finish if a product, SET, line, live list, 표준가격, list price or 부가서비스 price has none. Old and new api cannot
  share the database across it (NOT NULL columns): replace the container right after `pnpm db:deploy`. `changed_by` foreign keys are SQL-only; the product and list relations are in Prisma, `RESTRICT`
  (a never-activated product's histories are deleted with it). Checked on PGlite: applies to an empty database and to one with data
  (backfill rows as expected), and the products · prices e2e pass.[^base-info-histories-migration]
- **이용약관 관리** — `20261203144259_team1_terms_version_management` ([이용약관 관리](/api/terms-version-management.md)) —
  not in 1팀's ERD generator in front; `schema.prisma` edited by hand (`TermsVersion.isReagreementRequired`). Adds
  `terms_versions.is_reagreement_required` (재동의 여부, default false) and two SQL-only CHECKs:
  `terms_versions_version_format` (`^v[0-9]{1,4}\.[0-9]{1,4}$`) and `terms_versions_title_length` (1–100). The
  `(terms_type_code, version)` full unique index already kept a deleted version's number from being reused. The same file inserts the
  PLATFORM menu 「이용약관 관리」(`/terms-versions`, under MN000212, menu code = the largest code + 1) and its PM000001 row, with a `DO`
  block that checks the menu, URL overlap and permission.[^terms-version-management-migration]
- **옵션 상품 · 즐겨찾기 · 상품 뱃지** — `20261216095746_team1_option_products_badges` ([API](/api/option-products.md)) — in
  1팀's logical ERD, not yet in its generated DDL; `schema.prisma` edited by hand (`OptionProduct` ·
  `OptionProductFavorite` · `ProductBadge`). Nine SQL-only constraints: six CHECKs (code
  `^OP[0-9]{6}$`, name 1–30 and 1–10, price 0–999,999,999, favorite order 1–10, colour `#rrggbb` lowercase), one
  `EXCLUDE … DEFERRABLE INITIALLY DEFERRED` (one `display_order` per BP, checked at commit) and two
  partial uniques on an **expression** — `(bp_code_id, lower(regexp_replace(name, '\s+', '', 'g'))) WHERE NOT
  is_deleted` — which the app's duplicate check must repeat exactly (`src/base-info/name-key.ts`). Foreign keys into
  `bp_codes` and `admin_accounts` are SQL-only too. `product_badges.created_by` is nullable: the five default badges
  (inserted here for every undeleted customer BP, 탈퇴 included) have no author. It also turns the parent menu MN000016
  기초정보관리 **on** — an inactive parent hides its children — leaving its four older children off (MN000017, MN000019 and MN000018 came on later, in `20261217091151`, `20261217103515_team1_categories_menu` and `20261217131334_team1_prices_menu`), and adds
  「옵션 상품 관리」 · 「상품 뱃지 관리」 with all rights for PM000001 · BM000001 only.[^option-products-badges-migration]
  `20261216150714_team1_product_badges_drop_class` then dropped `product_badges.badge_class` and the enum
  `product_badge_class` (no constraint depended on them, so the counts stay) and renamed the untouched default badge EVENT
  to 추천.[^product-badges-drop-class-migration]
- **기초정보관리 — 상품 · 상품 리스트 · 카테고리 · 가격 · 점포 적용** — `20261216140127_team1_base_info_products`, 22 tables from 1팀's
  logical ERD (not yet in its generated DDL), models appended by hand at the end of `schema.prisma`. The migration is tables only; the
  [product](/api/products.md), [category](/api/categories.md) and [price](/api/prices.md) APIs write all but the per-store settings. Fifty SQL-only constraints: 44 CHECKs, four partial uniques (one live image per
  product, one standard 상품 리스트 and one 표준 카테고리 per BP, one `DEFAULT` line per store), one deferred `EXCLUDE` (one
  default option per SET, checked at commit so the default can move in any save order) and one `NULLS NOT DISTINCT` unique (`store_product_settings`: store · product ·
  option, where NULL is the product's own line). Foreign keys into `bp_codes` and `admin_accounts` are SQL-only;
  `stores` and the tables among themselves are Prisma relations, all `RESTRICT`. What the API work must know:
  - **The standard rows are made by code and migration, not by anyone.** A BP gets its standard 상품 리스트 and 표준 카테고리 when it
    is created and a store other than the 본사 its `DEFAULT` `product_list_schedules` line ([products](/api/products.md)); `20261217091151` filled in
    the BPs and open stores that existed. `created_by` is nullable on those three tables for this, and only there (CHECK).
  - **Deleting a never-activated product (PL-14) deletes its `price_change_histories` too** (user decision 2026-12-16) — nothing
    was ever sold. It is the one exception to PL-37, which otherwise never deletes the history; the rows point at the product
    with `RESTRICT`, so they go first, in the same transaction.
  - **Every foreign key is `RESTRICT`, so deletes go from the outside in.** An option line, option SET or 연결 상품: first the
    `store_product_service_settings` and `store_product_settings` that point at the options. A 분류 and a 카테고리 리스트 are
    only marked deleted since 2026-12-30 (below), so their `store_category_settings` and `category_products` stay. A price line: first its
    `price_list_item_service_prices`. A product: every row that points at it — **including `product_image_files` already marked
    deleted and lines left in logically deleted lists**, which a usual `is_deleted = false` read misses; a product that is a
    연결 상품 of another 세트 cannot be deleted.
  - **`RESTRICT` does nothing for a logical delete.** Deleting a `price_lists` row must also clear the schedules'
    `general_price_list_id` · `promotion_price_list_id` and other promotions' `reference_price_list_id` in the same transaction,
    or the deleted list's prices keep applying. Saving price lines must touch the parent's `updated_at` · `updated_by` by hand —
    `@updatedAt` does not follow children.
  - **A code is never reissued, not even a deleted one** (user decision 2026-12-16, as for option products). `products`,
    `category_lists` and `categories` lose the row, so "largest code + 1" would reissue the last one: number from `base_info_code_counters` (below)
    under the BP lock. 분류 코드 unique across a BP's lists rests on that too; the database holds it per list.
  - `store_product_settings` cannot be `upsert`ed through Prisma (its unique is SQL-only): use raw `ON CONFLICT (store_id,
    product_id, product_option_id)`. Name the product's own line with `productOptionId: null`; `undefined` drops the filter and
    updates every option line too.
  - `product_options` refuses `createMany({ skipDuplicates: true })` (55000: a deferrable constraint cannot arbitrate
    `ON CONFLICT`), as does `option_product_favorites`. A second default option fails at **commit** with 23P01, which Prisma
    does not turn into P2002; a second `DEFAULT` schedule line fails at once, so update the old line instead of adding one.
  - A 세트's `productOptionSets` holds its own SETs and those of its 연결 상품 together; `productComponentId: null` gives its own.
  - Turning a default option off must clear `default_quantity` in the same update (CHECK).
  - 카테고리 리스트 names are unique as typed, unlike option products and badges, which ignore spaces and case (front ERD and demo).
  - Not guarded by the database, so the app checks (every 「앱 검사」 in the migration's comments), among others: every pair belongs
    to one BP, a 세트 holds 단일 상품 only, an option SET's component line is its own product's, a 2단계 분류's parent is a 1단계 of
    the same list, no 본사 점포 and no new row for a 폐점 점포 (earlier rows stay, PL-3), no 카테고리 리스트 · 일반 price list · store
    mapping on the standard 상품 리스트, price lines and 분류 assignments only for products in that 상품 리스트, per-service prices on
    promotions only, a schedule's list is the standard one or mapped to the store and its price lists are that list's and of the
    right type, a promotion's reference is a 일반 list of the same 상품 리스트, a store setting's option is that product's.
  - Two limits are not in the ERD: translated names up to 100 characters, and amounts up to 999,999,999 (the demo's input
    width, as `option_products` already does).
  - `store_master_data_settings` holds only who saved last; whether to keep it is an open question in the ERD.
- **카테고리 리스트 지움 표시** — `20261230160928_team1_category_lists_soft_delete` (user decision 2026-12-30, [categories](/api/categories.md)).
  A deleted 상품 리스트 or 카테고리 리스트 must still show its past days in 점포 상품 관리, so a 카테고리 리스트 is no longer deleted for real
  (PL-27 still holds for a single 분류). `category_lists` gets `is_deleted` (NOT NULL, false) and `deleted_product_list_id` (foreign key to
  `product_lists`, a Prisma relation, `RESTRICT`, indexed): a deleted list clears `product_list_id` and keeps the 상품 리스트 there, so the full
  unique `category_lists_product_list_id_key` — and with it Prisma's 1:1 `ProductList.categoryList` — holds among live lists and a surviving
  상품 리스트 can get a new one. `category_lists_is_standard_product_list_id` is widened in place (standard: neither column and never deleted;
  deleted: only `deleted_product_list_id`; otherwise only `product_list_id`), and `category_lists_bp_code_id_name_key` is rebuilt as a partial
  unique `WHERE NOT is_deleted` — one more SQL-only constraint, since the full one was a Prisma `@@unique`. A `DO` block checks the columns are
  empty and the constraints exist. `schema.prisma` edited by hand. Checked on embedded PostgreSQL: every migration applies, and the
  products · categories · prices · store products e2e pass.[^category-lists-soft-delete-migration]
- **분류 지움 표시** — `20261230171706_team1_categories_soft_delete` (same user decision, [categories](/api/categories.md)). `categories` gets
  `is_deleted` (NOT NULL, false, with a column comment); a deleted 1단계 takes its 2단계 along (the app's), so the row's own flag decides.
  No constraint is added or changed, so the counts stay. The `DO` block checks no row starts deleted. `schema.prisma` edited by hand.
  Checked on embedded PostgreSQL: every migration applies, and the categories · products · prices · store products · pickup e2e pass.
- **기초정보 채번 표** — `20261217091151_team1_products_api` adds `base_info_code_counters` (PK `bp_code_id` × `code_prefix`, the last
  number used; two SQL-only CHECKs and a SQL-only foreign key), makes the standard rows for existing BPs and open stores, and turns
  on MN000017 상품 정보 관리 with all rights for PM000001 · BM000001. It also narrows `products_description_length` in place, from 200 to 50 characters, and makes the column nullable (상품소개 is optional, front request). Not in front's logical ERD yet. SC and CL codes are
  four digits (`categories_category_code_format`), PD and CT six.[^products-api-migration]
- **One lock now guards every business number** — with the database unique gone, uniqueness is the
  duplicate check run inside the write transaction under
  `pg_advisory_xact_lock(hashtext('stores:biz:<번호>'))`. Every path that writes a number takes the
  same key: signup, platform BP registration and edit, 마이페이지 BP 사업자정보, and store saves —
  a path that skipped it would race the others into two holders of one number. The CHECK (32) and
  partial unique (5) lists above count the initial DDL: the HQ migration dropped one of those
  partial uniques (`bp_codes_biz_registration_number_key`) and three of those CHECKs
  (`bp_codes_trade_name_length`, `bp_codes_biz_category_length`, `bp_codes_biz_item_length`), and the
  store operation info replaced one more partial unique (`store_image_files_store_id_key`).

The `'WITHDRAWN'` literal in two of those was a placeholder while the
`ACCOUNT_STATUS` code value was undecided; the initial-data migration fixes it as
`WITHDRAWN`, so the conditions now match the data.

# Relations stop at the team boundary

1팀 tables relate to each other through Prisma, but in Prisma the boundary with
3팀 is integer columns. 3팀's models hold `store_id`, `bp_code_id`,
`admin_account_id` and `*_by` as plain `Int` by an earlier decision (`ae1e472`),
so a 3팀 query still cannot `include` into `stores`. In the database the boundary
is real: 3팀's `20261007000000_team3_initial` creates 28 foreign keys into these
tables, and they exist only in that SQL.

**Do not run `pnpm db:migrate`.** It diffs against `schema.prisma`, which holds
neither this schema's SQL-only constraints (listed above) nor 3팀's foreign keys into it, so the
migration it writes drops them. `pnpm db:deploy` is the only way migrations are
applied. Until 2026-10-07 the diff also rebuilt eleven 1팀 columns, and queries
filtering on them failed: the eight 1팀 enums had no `@@map`, so Prisma looked for
types named `UseStatus` and so on instead of the database's `use_status`. 3팀 added
the eight `@@map` lines (`78e6f5b`, 1팀 전달 사항 16). **A new 1팀 enum needs its
`@@map` from the start.**

# Initial data is migrations, not a seed

All of 1팀's initial data is loaded by migrations; there is no seed script.

245 rows are plain constants and live in a second migration,
`20261006000100_team1_initial_data`: the platform BP `BP000000`, 12 공통코드 groups
and 52 detail codes, 64 menus, three fixed role groups (`PM000001` · `BM000001` ·
`FM000001`), their 106 menu permissions, the first 플랫폼 마스터, and the 6 약관
versions.[^team1-data-migration] Putting them in a migration means Prisma's
`_prisma_migrations` guarantees a single execution — no idempotency logic — and
**"the schema is applied" now implies "the app can boot"**; there is no second step
to forget that would otherwise leave the menu and permission tables empty.

Of the specification's 13 공통코드 groups, `MAIL_TYPE` (메일 유형, 8 detail codes) is
left out: 메일 유형 is managed by the mail templates instead (재영, 2026-10-07),
since a second list in 공통코드 would drift from the templates the sending code
actually uses. The eight are ordinary `EMAIL` rows of 3팀's
`notification_templates` (`20261007000200_team3_notification_templates`), keeping
the old codes — `EMAIL_SIGNUP_DONE` through `EMAIL_WITHDRAW_DONE`. Who receives
each is not stored; the 1팀 sending code decides it.

`mail_send_logs.mail_type_code` holds the template's `template_code` as text, with
no foreign key: operators can rename a code, and a log records what was sent. Its
column comment still names 공통코드 `MAIL_TYPE`; the migration that wrote it is
frozen, so correcting it takes a new migration's `COMMENT ON COLUMN`.

3팀 changed `mail_send_logs` (`20261113151224_team3_mail_send_logs_account_staff_member`, WHALEERP-676, 노영주 · 1팀 협의 2026-11-13): (1) `admin_account_id` is renamed `account_id` (values kept), its FK `mail_send_logs_admin_account_id_fkey` is dropped and the index becomes `mail_send_logs_account_id_sent_at_idx` — the column is the 수신 계정: an `admin_accounts` id for mail to an 관리자, an `accounts.account_id` for mail to a 직원 (the 관리자 초기화 reset link), told apart by `mail_type_code`; (2) `staff_member_id` INT NULL, FK `mail_send_logs_staff_member_id_fkey` → `staff_members` `ON DELETE SET NULL` (직원 records can be deleted by contract cleanup; the log stays), index `(staff_member_id, sent_at)` — the 수신 직원 that 직원 상세 발송 이력 reads. `sent_by`'s FK stays. Older rows have `staff_member_id` NULL. `schema.prisma` declares both columns but not the `staff_member_id` relation (`StaffMember` belongs to the generated 3팀 section — like `facilities.manager_staff_member_id`, a 1팀 table → 3팀 `staff_members` FK is SQL only) and no longer has the `AdminAccount` ↔ `MailSendLog` `account_id` relation. `docs/raw/2026-10-12-1팀-*` copies 1팀's own deliverable and was not changed.

Five of the templates (`EMAIL_BP_REGISTER`, `EMAIL_PLAT_ADMIN_CREATE`,
`EMAIL_BP_ADMIN_CREATE`, `EMAIL_PASSWORD_RESET`, `EMAIL_TEMP_PASSWORD`) put
`#{임시비밀번호}` in the body, and `mail_send_logs.body` keeps the filled body for a
year. **The sending code must mask that value before logging**, or every DB reader
can read live temporary passwords.

Identity keys are unknown at write time, so child rows join on the code columns
(`bp_code`, `menu_code`, `role_code`) instead of ids, and menu parents are set by a
follow-up `UPDATE … FROM (VALUES …)`. 약관 bodies are dollar-quoted (`$terms$`,
tagged so it cannot collide with the `$$` of the check block); none of the six
contains a dollar sign, backslash or apostrophe, and they total 5.5 KB. The
시행일 is the literal `DATE '2026-10-01'` (서비스 오픈일) — it does not vary by
environment and is not a secret.

A `DO` block at the end asserts every count, so a truncated file fails the
migration rather than loading half the data. It also checks that every
`terms_versions.terms_type_code` exists in `code_items` under `TERMS_TYPE`: that is
a code column with no foreign key, so a typo would otherwise leave one 약관 silently
absent from the screen.

The 공식 휴일 go in a third migration, `20261006000200_team1_public_holidays` — 1346
rows, 84 KB. **There is no seed script**, so installing is `pnpm db:deploy` and
nothing else, with no environment variables anywhere.

That file is not hand-written: it is computed output.[^holiday-migration] The
generator was a one-off and is **not kept in the tree** — nothing would call it, so
instead **the whole rule set is written into the migration's header comment**: the
ten solar holidays with their start and end years, the three lunar ones and the
2050 ceiling, and the 대체공휴일 phase-in years with the "next weekday" search. That
comment is the specification if the calculation ever has to be rebuilt; the 84 KB of
`VALUES` states the dates but the header states the reasoning.

Computing the dates in SQL instead was never an option. The solar holidays would be
easy with `generate_series`, but 설날·부처님오신날·추석 need the 한국천문연구원 lunar
table, which PostgreSQL has no function for — so a SQL version would still carry
~357 literal dates, and the 대체공휴일 search would have to be re-expressed on top.

The cost of the migration form: the table can no longer be corrected by re-running
anything. A change means a new migration, because an applied one is never edited.
That matches where this table went — since 2026-10-28 the monthly 공공 API 동기화
(`public-holiday-sync`, [platform holidays](/api/public-holidays.md)) rewrites 올해 · 다음 해
from the API, deleting rule rows the API does not return. It was built **without** the
calculation: the API only answers years it has published, so 2051–2100's lunar holidays are not
filled that way for decades — those years stay solar-only (below). Filling them early, or
reporting where the API and the rule disagree, would still need the rule (and a lunar conversion
dependency) back — nothing calls for that yet.

## The platform master has no password

`admin_accounts.password_hash` is NOT NULL, and PostgreSQL cannot produce a hash in
this service's format anyway — `scrypt$N$r$p$salt$key`, while pgcrypto's `crypt()`
offers only bcrypt, md5 and des. So the column gets `'!'`: `verifyPassword` checks
the stored value's format, and for anything that is not a scrypt hash it spends one
derivation on the dummy hash and returns false, so `'!'` matches no input (empty
string, `'!'` itself and a real password were all confirmed to return false). It is
the `/etc/shadow` convention for a locked account. Until WHALEERP-392 (2026-10-22) it
returned false without the derivation, which made such an account's login answer
faster than any other.

**Nothing secret is in the migration.** The first sign-in goes through 비밀번호
찾기's 임시 비밀번호 발급 instead, so `login_id` and `email` being written in the
file are not credentials — the credential is the mailbox. Put plainly: this
account's security equals the security of `rjy1537@interplug.co.kr`. The exposure
window that a committed hash would create, between applying the migration and the
first password change, does not exist.

`phone` stays NULL because the operator's mobile number has no reason to be in the
repository; `email` cannot, since it is where the temporary password arrives, and
`admin_accounts_email_lower` requires it lowercase. The `DO` block asserts
`password_hash = '!'`, so a later attempt to commit a real hash fails the migration.

**The first sign-in goes through 비밀번호 찾기** (`POST /auth/admin/temporary-passwords`,
2026-10-13): name, login id and the mailbox above get a one-hour temporary password.
Needing that mailbox is a better state than a working password living in git
history. To set one locally without real mail,
generate a hash with the one-liner in the migration comment and `UPDATE` the row —
without committing the value.

약관 본문 started as a one-line-per-article summary of the Manyfast 기능명세서
「약관 콘텐츠」 (`F-OFBCVL`). `20261019124121_team1_terms_demo_content` replaced the
title and body of all six `v1.0` rows with the 관리자 웹 mockup's demo wording
(`auth.js` `TERMS`, as Markdown) — not reviewed legal text; four of the six (all
but `STAFF_TERMS_SERVICE` and `MARKETING`) still carry `[ ]` placeholders in the
body. The two 이용약관's 부칙 (a placeholder 시행일) were left out: the 시행일
is not decided yet, so `effective_date` keeps 2026-10-01 and is the only place a
date appears — the screen shows that, and the body cannot contradict it.[^terms-demo-migration] **From then on the database is the source of
the wording**; editing the mockup changes nothing here.

That migration `UPDATE`s rows agreement logs point at, which the rule below
forbids. It is the pre-launch exception (2026-10-19): version and 시행일 stay,
existing agreements stay valid, and nobody has to agree again. After launch,
changing wording means stacking a new version and lowering the old one's
`is_active`, never editing a row an agreement log points at — which is also why
the bodies sit in migrations rather than somewhere a re-run could overwrite them.
The screens read them through [the public 약관 API](/api/terms-versions.md).

# Lunar 공식 휴일 stop at 2050; the table runs to 2100

The 1346 rows follow 관공서의 공휴일에 관한 규정: ten solar holidays with their
start and end years, 설날·부처님오신날·추석 from the lunar calendar, and the
대체공휴일 rules phased in over 2014 · 2021 · 2023 — 189 of the rows are
substitutes. The full rule set is in the migration's header comment.[^holiday-migration]

Lunar conversion followed 한국천문연구원, whose 음양력 변환 table ends at **2050**.
So 2051–2100 hold solar holidays only (487 of the rows). The expectation was that the 공공 API 동기화
would fill the rest, but it only fetches 올해 · 다음 해, so those years stay without 설날 · 부처님오신날 · 추석
for decades. They are kept and shown on purpose (2026-10-30, 재영 — a deletion and then a 2050 cap on the
query were tried and dropped the same day): the CHECK stays 2000~2100, the query API and BP 휴일 달력 show
their solar days. The synchronization stays the only source for
임시공휴일 and 선거일 — neither is derivable from a rule, so the migrations never invent them.

`20261030153929_team1_public_holiday_api_names` renamed every rule row (2000–2100) to the 공공 API's spelling so a year reads the same whether
the synchronization has covered it or not: 신정 → 1월1일, 성탄절 → 기독탄신일, 설 · 추석 앞뒤 날 → 설날 ·
추석, and a substitute is named 「대체공휴일(본 휴일)」 with 비고 NULL instead of keeping the base name and
「대체공휴일 — …」 in 비고. Its `DO` block refuses to finish if a rule row with 비고 or an old name is left, if
any row that had 비고 before is not named 「대체공휴일(…)」 now, or if a sample is missing — 2024-02-12
대체공휴일(설날), 2024-09-17 추석, 2025-12-25 기독탄신일, 2100-12-25 기독탄신일. The rule header of
`20261006000200` still uses the old names; a rebuilt calculation must follow these, not that header.[^holiday-api-names-migration]

`public_holidays` has a unique index on `holiday_date`, so two holidays on one day
are one row with both names joined (`어린이날 · 부처님오신날`, 2025-05-05). The
substitute-day search skips weekends, existing holidays, and days already taken by
another substitute; 설날 and 추석 shift for a Sunday or a collision, 어린이날 for
either of those or a Saturday, and the rest for a weekend only.

The migration's `DO` block checks the counts and samples the real calendar:
2024-02-12, 2025-05-06 and 2025-10-08 must be substitutes, 임시공휴일 2025-01-27
must be absent, and no lunar holiday may appear after 2050.

[^team1-migration]: 1팀 27 테이블 마이그레이션 (제약의 진실)
[^team1-data-migration]: 1팀 초기 기준 데이터 245행 (마이그레이션 INSERT)
[^prisma-schema]: Prisma 스키마 (3팀 87개 + 1팀 61개)
[^category-lists-soft-delete-migration]: 카테고리 리스트 지움 표시 — 칸 2개 · CHECK 넓힘 · 리스트명 부분 고유
[^base-info-histories-migration]: 상품 · 가격 리스트 변경 이력 표 · 가격 변경 이력 칸 4개 · CHECK 9개 · 지금 값 이관
[^base-list-history-migration]: 상품 리스트 일정 변경 이력 표 — 등록 · 수정 · 삭제마다 바뀐 뒤 값, CHECK 3 · 외래키 5
[^store-product-settings-per-list-migration]: 점포 상품 설정에 상품 리스트 칸 · 고유 키 교체 · 리스트별 복제
[^base-dates-migration]: 기본 줄에 시작일 · 종료일 — CHECK 넓힘 · 종료일 없는 기본 하나
[^products-api-migration]: 기초정보 채번 표 · 기존 BP 와 점포의 표준 행 · 상품 정보 관리 메뉴
[^base-info-products-migration]: 기초정보관리 나머지 표 22개
[^store-operation-info-migration]: 점포 운영정보 — 소개 · 대표/서브 이미지 · 영업시간 · 편의시설
[^terms-version-management-migration]: 이용약관 관리 — 재동의 여부 칸 · 버전 모양 · 제목 길이 CHECK · 메뉴
[^store-business-hours-overnight-migration]: 점포 영업시간 24시간 영업 · 익일 마감 — 칸 2개 · CHECK 2개 · open_close_pair · break_pair 넓힘
[^store-sns-url-notice-migration]: 점포 SNS URL · 점포 공지 — stores 칸 4개 · CHECK 4개
[^holiday-migration]: 공식 휴일 1346행 (규칙 명세는 머리말에)
[^holiday-api-names-migration]: 규칙 계산 공식 휴일 이름을 공공 API 표기로(2000~2100 전체)
[^menus-url-unique-migration]: 사용 중 메뉴 url 부분 유니크 인덱스(menus_url_active_key)
[^terms-demo-migration]: 약관 v1.0 6건 제목 · 본문을 목업 데모 문구로 (출시 전 예외 UPDATE)
[^stores-phone-migration]: 점포 연락처 CHECK 9~12자리(050X 평생번호)
[^phone-twelve-migration]: 관리자 계정 · 점포 대표자 연락처 CHECK 9~12자리
[^holiday-periods-migration]: BP 휴일 대상 · 예외 점포를 기간 행으로(기본키 · 부분 고유 · CHECK)
[^facility-company-phone-migration]: 시설물 구매처 · A/S센터 전화번호 CHECK 에 대표번호 8자리(15xx · 16xx · 18xx)
[^facility-document-codes-migration]: 시설물 문서 종류 enum → 플랫폼고정 공통코드 FACILITY_DOCUMENT(TEXT · 모양 CHECK)
[^product-badges-drop-class-migration]: 상품 뱃지 분류 삭제 · 고치지 않은 기본 뱃지 EVENT → 추천
[^option-products-badges-migration]: 옵션 상품 · 즐겨찾기 · 상품 뱃지 표와 메뉴 · 기본 뱃지
[^hq-stores-migration]: 본사 점포 stores.is_hq(부분 고유 · 직영 CHECK) · BP 상호명 · 사업자정보를 본사 사업자정보로 옮기고 bp_codes 칸 삭제
