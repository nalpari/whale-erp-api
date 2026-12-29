---
type: Reference
title: Team 3 physical schema
description: The PostgreSQL schema for 3팀's 88 tables, generated from the logical ERD; what it depends on, what it adds, and what Prisma cannot carry.
tags: [database, schema, erd, postgresql, prisma]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-29T07:23:19Z }
sources:
  - id: payslip-work-breakdown
    resource: ../../prisma/migrations/20261210114237_team3_payslip_work_breakdown/migration.sql
    title: 파트타이머 급여명세서 일자별 근무 내역 payslip_work_days · payslip_work_weeks (WHALEERP-794, PAY-23)
    last_modified: 2026-12-10T02:58:15Z
  - id: contract-templates
    resource: ../../prisma/migrations/20261208110641_team3_contract_templates/migration.sql
    title: 근로계약서 작성 템플릿 contract_templates · contract_template_work_days (WHALEERP-816)
    last_modified: 2026-12-08T02:26:54Z
  - id: contract-end-reason
    resource: ../../prisma/migrations/20261203104252_team3_contract_end_reason/migration.sql
    title: 근로계약 종료 이유 end_reason · 대체한 새 계약 replaced_by_contract_id (WHALEERP-786)
    last_modified: 2026-12-03T05:19:40Z
  - id: account-terms-agreements
    resource: ../../prisma/migrations/20261127105251_team3_account_terms_agreements/migration.sql
    title: 직원 계정 약관 동의 이력 account_terms_agreement_logs · accounts.terms_agreed_at (WHALEERP-774)
    last_modified: 2026-11-27T01:52:51Z
  - id: contract-work-location-comment
    resource: ../../prisma/migrations/20261111091227_team3_contract_work_location_comment/migration.sql
    title: 근무 장소 work_location 설명 — 소속 근무지를 고르면 근무지명으로 채움 (front #250)
    last_modified: 2026-11-11T00:17:00Z
  - id: contract-correction-reason
    resource: ../../prisma/migrations/20261030120000_team3_contract_correction_reason/migration.sql
    title: 수정 요청 사유 correction_reason 추가 · 거부 · 거절 사유 reject_reason 두 칸 삭제 (WHALEERP-635)
    last_modified: 2026-10-30T09:00:00Z
  - id: bulk-exports
    resource: ../../prisma/migrations/20261029134408_team3_bulk_exports/migration.sql
    title: 직원 자료 일괄 저장 bulk_exports · bulk_export_download_logs (WHALEERP-336)
    last_modified: 2026-10-29T02:54:57Z
  - id: account-birth-date-correction
    resource: ../../prisma/migrations/20261026110852_team3_account_birth_date_correction/migration.sql
    title: 계정 변경 이력에 생년월일 · 관리자 정정 값 (WHALEERP-602)
    last_modified: 2026-10-26T02:32:13Z
  - id: location-consent-histories
    resource: ../../prisma/migrations/20261027145728_team3_location_consent_histories/migration.sql
    title: 위치정보 동의 이력 location_consent_histories (ATT-26, 2026-10-23 재영)
    last_modified: 2026-10-23T07:30:00Z
  - id: staff-previous-record
    resource: ../../prisma/migrations/20261023111155_team3_staff_previous_record/migration.sql
    title: 재입사 레코드를 이전 재직 레코드와 잇는 previous_staff_member_id (WHALEERP-615)
    last_modified: 2026-10-23T01:04:39Z
  - id: attendance-review-reasons
    resource: ../../prisma/migrations/20261027145718_team3_attendance_review_reasons/migration.sql
    title: 반경 밖 출근 · 확인 필요 기록 포함 enum 값 (WHALEERP-209, ATT-11)
    last_modified: 2026-10-22T08:58:36Z
  - id: invitation-code-attempts-is-succeeded-comment
    resource: ../../prisma/migrations/20261022142049_team3_invitation_code_attempts_is_succeeded_comment/migration.sql
    title: 초대 코드 입력 시도 is_succeeded 설명을 「다시 세기 기준」으로 (api #93 후속)
    last_modified: 2026-10-22T04:36:04Z
  - id: contract-document-signature
    resource: ../../prisma/migrations/20261021145042_team3_contract_document_signature/migration.sql
    title: 근로계약 문서 종류 서명 이미지 (WHALEERP-145)
    last_modified: 2026-10-21T05:50:42Z
  - id: payslip-sending-started-at
    resource: ../../prisma/migrations/20261021143418_team3_payslip_sending_started_at/migration.sql
    title: 급여명세서 발송 중 표시 (중복 발송 방지)
    last_modified: 2026-10-21T05:34:18Z
  - id: auth-session-push-token
    resource: ../../prisma/migrations/20261224150253_team3_auth_session_push_token/migration.sql
    title: 접속 상태의 앱 푸시 토큰 칸 (WHALEERP-321)
    last_modified: 2026-12-24T06:08:00Z
  - id: auth-session-remember-me
    resource: ../../prisma/migrations/20261020174901_team3_auth_session_remember_me/migration.sql
    title: 접속 상태의 자동 로그인 칸 (끄면 7일)
    last_modified: 2026-10-20T06:20:00Z
  - id: email-change-pins
    resource: ../../prisma/migrations/20261020174900_team3_email_change_pins/migration.sql
    title: 이메일 변경 핀 테이블 (WHALEERP-191)
    last_modified: 2026-10-20T05:58:00Z
  - id: account-hq-sharing-consent
    resource: ../../prisma/migrations/20261020101015_team3_account_hq_sharing_consent/migration.sql
    title: 본사 제공 동의를 직원 레코드에서 계정으로 옮기는 마이그레이션
    last_modified: 2026-10-20T04:17:59Z
  - id: hq-sharing
    resource: ../../src/admin-scope/hq-sharing.ts
    title: 본사 제공 동의를 직원 레코드의 계정에서 읽는 조각
    last_modified: 2026-11-17T07:26:26Z
  - id: post-attachments-file-type
    resource: ../../prisma/migrations/20261019171114_team3_post_attachments_file_type/migration.sql
    title: 공지 첨부 file_type · 자리 1~5 CHECK · 지우지 않은 첨부의 자리 부분 고유 (#272)
    last_modified: 2026-10-19T08:43:06Z
  - id: lead-reply-mail-result
    resource: ../../prisma/migrations/20261019102805_team3_lead_reply_mail_result/migration.sql
    title: 도입문의 마지막 답변 메일 결과 · 시각 (#597)
    last_modified: 2026-10-19T01:52:57Z
  - id: lead-reply-without-name
    resource: ../../prisma/migrations/20261015164811_team3_lead_reply_without_name/migration.sql
    title: EMAIL_LEAD_REPLY 에서 문의자이름을 뺌
    last_modified: 2026-10-16T01:20:15Z
  - id: lead-created-at-index
    resource: ../../prisma/migrations/20261015164900_team3_lead_created_at_index/migration.sql
    title: leads (created_at) 조회 인덱스
    last_modified: 2026-10-15T08:14:00Z
  - id: lead-confirmation-fixed-wording
    resource: ../../prisma/migrations/20261015155556_team3_lead_confirmation_fixed_wording/migration.sql
    title: EMAIL_LEAD_CONFIRMATION 을 변수 없는 고정 문구로
    last_modified: 2026-10-15T07:00:00Z
  - id: lead-reply-mail-template
    resource: ../../prisma/migrations/20261015140832_team3_lead_reply_mail_template/migration.sql
    title: 도입문의 답변 메일 기본 템플릿 EMAIL_LEAD_REPLY (41번째, WHALEERP-588)
    last_modified: 2026-10-15T06:30:00Z
  - id: physical-erd
    resource: ../../docs/raw/2026-10-06-3팀-물리-ERD.md
    title: 3팀 물리 ERD 테이블 정의서
    last_modified: 2026-12-09T01:01:27Z
  - id: physical-sql
    resource: ../../docs/raw/2026-10-06-3팀-schema.sql
    title: 3팀 물리 스키마 DDL
    last_modified: 2026-12-09T01:01:27Z
  - id: physical-model
    resource: ../../docs/erd-physical/_model.py
    title: 물리 결정 (이름 변경 · 나눔 · 추가 · 뺌 · 제약)
    last_modified: 2026-12-09T01:01:27Z
  - id: pos-toss-merchants-migration
    resource: ../../prisma/migrations/20261229160100_team3_pos_toss_merchants/migration.sql
    title: 토스 POS 가맹점 연결 표
    last_modified: 2026-12-29T05:36:00Z
  - id: prisma-schema
    resource: ../../prisma/schema.prisma
    title: Prisma 스키마 (3팀 88개 + 1팀 61개)
    last_modified: 2026-12-29T07:23:19Z
  - id: pickup-recent-request-notes-migration
    resource: ../../prisma/migrations/20261229161152_team3_pickup_recent_request_notes/migration.sql
    title: 픽업 회원 최근 요청사항 표
    last_modified: 2026-12-29T07:23:19Z
  - id: account-status-migration
    resource: ../../prisma/migrations/20261007100000_account_status_withdrawn/migration.sql
    title: 계정 상태에 탈퇴를 더하는 마이그레이션
    last_modified: 2026-10-07T07:40:43Z
  - id: leads-reply-tracking-migration
    resource: ../../prisma/migrations/20261012110123_team3_leads_reply_tracking/migration.sql
    title: 도입문의 답변 관리자 · 답변 일시 · 최근 수정 일시를 더하는 마이그레이션
    last_modified: 2026-10-12T02:05:00Z
  - id: pos-sessions-migration
    resource: ../../prisma/migrations/20261223161555_team3_pos_sessions/migration.sql
    title: 매장 프로그램 접속 · PC · PC 잠금 표
    last_modified: 2026-12-23T09:40:00Z
  - id: admin-scope
    resource: ../../src/admin-scope/admin-scope.service.ts
    title: hidesPersonalData — 본사 제공 동의를 읽는 곳
    last_modified: 2026-11-17T07:26:26Z
  - id: inquiry-lead-processing-start-migration
    resource: ../../prisma/migrations/20261013151714_team3_inquiry_lead_processing_start/migration.sql
    title: 문의사항 · 도입문의 처리 시작 관리자 · 일시를 더하는 마이그레이션
    last_modified: 2026-10-13T05:55:58Z
  - id: notification-related-index-migration
    resource: ../../prisma/migrations/20261015104957_team3_notification_related_index/migration.sql
    title: 알림의 관련 업무 (related_type, related_id) 조회 인덱스
    last_modified: 2026-10-15T01:51:27Z
  - id: contract-reference-indexes-migration
    resource: ../../prisma/migrations/20261103061553_team3_contract_reference_indexes/migration.sql
    title: 근로계약을 가리키는 외래키 칸 인덱스 (WHALEERP-645)
    last_modified: 2026-11-03T06:20:00Z
---

# Status

The 3팀 section holds 88 models. Of the generated ones, 51 were there by 2026-10-27 (with `invitation_code_attempts` — 초대 코드 입력 잠금, JOIN-7, added in
`20261021103042_team3_staff_signup`, `staff_tax_profile_histories` — 신고 정보 변경 이력, WHALEERP-334,
added in `20261021110657_team3_staff_tax_profile_histories`, and `location_consent_histories` — 위치정보 동의 이력
(동의 · 철회 · 잠시 멈춤 · 다시 켜기마다 한 줄, enum `location_consent_action`, 운영 정책 ATT-26 · 2026-10-23 재영), added in
`20261027145728_team3_location_consent_histories` with a backfill of existing consents from their stored times)
are in `prisma/schema.prisma`, and the DDL is the migration
`20261007000000_team3_initial`, which sorts after 1팀's three (`20261006…`)
because every 3팀 table points at 1팀 tables. It was applied to the development
database on 2026-10-07, together with 1팀's three, after the template samples
were dropped (재영) — so it is now frozen. The reference data followed as
`20261007000100_team3_initial_data` — 공통코드 5 groups / 43 codes (sort order
13–17 after 1팀's twelve, all 플랫폼고정, `BP000000`) and the 29 payroll items —
hand-written in 1팀's style, ending in a `DO` block that checks the counts per
group and per category and the exact 비과세 and 시스템 계산 sets, so a truncated
or edited file fails at deploy. The generator does not touch it. The 40 default
notification templates are `20261007000200_team3_notification_templates`
(운영 알림 10 · 앱 푸시 5 · 메일 24 · 알림톡 1, four 메일 switched off); its check
block also proves every `#{…}` in a body or title is in the variable list and
every required variable appears — except one marked `isButtonLink`. A 41st,
`EMAIL_LEAD_REPLY` (도입문의 답변 메일, WHALEERP-588), came later in
`20261015140832_team3_lead_reply_mail_template`, which fills its `default_*` columns in the same
INSERT since the copy-once migration `20261013153521` had already run. Its check block only
proves the row and its defaults exist — the variable-list check of `20261007000200` did not run on it.
A 42nd, `NTF_SIGNUP_UNDER_AGE` (운영 알림, 가입 불가 — 만 19세 미만), came the same way in
`20261021103042_team3_staff_signup` (no 메일 pair), so 운영 알림 is now 11.
`20261015155556_team3_lead_confirmation_fixed_wording` then rewrote `EMAIL_LEAD_CONFIRMATION` (body and `default_body`) to fixed
wording with an empty variable list, since an unauthenticated lead intake must not put submitted text in a
company mail (api #50 review, 2026-10-15). `20261015164811_team3_lead_reply_without_name` did the same to
`EMAIL_LEAD_REPLY`: `#{문의자이름}` is gone from body and variables (default_* too), leaving only `#{답변}`, which the
operator writes (CNT-11 v134).[^prisma-schema]

**The DDL migration was generated until it was applied; changes since are
diff migrations.** `_build_physical.py` wrote `20261007000000_team3_initial`
with the same body as `docs/raw/2026-10-06-3팀-schema.sql`. Applying it fixed its
checksum in `_prisma_migrations` — editing it now makes Prisma refuse to deploy —
so `_model.MIGRATION_APPLIED = True` and the generator leaves that file alone. It
still rewrites `schema.sql`, the table document, the screens, and
`schema.prisma` from the model, and prints a notice when the model has moved
past the applied DDL.

A model change therefore becomes a hand-assembled migration: take the lines
`git diff` adds to `schema.sql` (types, tables, `ALTER TABLE … ADD COLUMN`,
constraints, foreign keys, indexes, comments) into a new folder, then prove it —
apply every migration in order to an empty PGlite, apply 1팀's DDL plus the new
`schema.sql` to another, and diff columns, defaults, constraints, indexes, and
comments (column order aside: `ADD COLUMN` appends). The first one was
`20261007000300_team3_staff_retirement`.

The second was `20261007000300_team3_contract_terms` (근로계약 근무 조건 ·
급여 조건, below), checked the same way. Both share the `…000300` prefix —
Prisma orders by full name, so `contract_terms` runs before `staff_retirement`;
the two touch different tables.

**After the freeze, 탈퇴 joins `account_status`.** Decided
2026-10-07 (노영주, WHALEERP-168): 직원 계정은 퇴직해도 막지 않고 탈퇴하지 않는 한
로그인되는데(ACC-15), `accounts.status` had only `JOINED` and `LINK_HOLD`, so a
withdrawn account could not be told apart. The migration
`20261007100000_account_status_withdrawn` adds `WITHDRAWN` (same word as 1팀's
`ACCOUNT_STATUS`) and nothing else; 휴면 is deliberately **not** a value (ACC-18).
It is additive on purpose — `ALTER TYPE … ADD VALUE` cannot use the new value in
the same transaction, and existing rows are all `JOINED` or `LINK_HOLD`.[^account-status-migration]

**Then a withdrawn account's personal columns go NULL** (WHALEERP-770, 2026-11-24 노영주).
`20261124122247_team3_staff_withdrawal` drops NOT NULL from `accounts.email` · `password_hash` · `real_name` ·
`birth_date` · `phone` (the row stays — staff records, contracts and attendance point at it by `account_id`) and adds
`accounts_personal_required_unless_withdrawn`: `status = 'WITHDRAWN'` or all five are present, so a NULL cannot leak into
a live account. Every existing row satisfies it (the migration's check block counts the ones that do not and aborts).
`accounts_email_lower` · `accounts_phone_format` pass on NULL already and were not touched; the unique e-mail index
lets NULLs repeat, so a withdrawn e-mail can sign up again as a new account. Two default templates, `NTF_STAFF_WITHDRAWN`
(운영 알림, now 12) and `EMAIL_STAFF_WITHDRAW_DONE`, came in the same migration with 임시 wording — see
[My profile](/api/my-profile.md) 「회원 탈퇴」. `_model.py` · `docs/raw` follow by hand (the physical generator needs the
front repo beside this one).

**A 종료 history row can say why** (WHALEERP-786, 2026-12-03 김민식). `20261203104252_team3_contract_end_reason` adds enum
`contract_end_reason` (`REPLACED` 새 계약으로 대체 — one value to start) and two nullable columns to
`contract_status_histories`: `end_reason` and `replaced_by_contract_id` (→ `contracts`, **`ON DELETE SET NULL`** — the
replacing contract can be deleted by a 임시저장 delete, a later 대체 or the 3-year purge, possibly on another record; the
reason stays). Three CHECKs keep the link only with `REPLACED`, never on the row's own contract, and the reason only on a row into `ENDED`; an index covers the FK. The two
columns are in `_model.py` (`ADD` · `ENUMS` · `FK_TARGET` · `CHECKS` · `INDEXES`) and `docs/raw` was regenerated; the migration is the
lines that regeneration added. It is the first foreign key that is not `RESTRICT`, so `_model.FK_ON_DELETE` now maps
(table, column) → `SET NULL`, read by both generators (anything absent stays `RESTRICT`). The same run synced the drifted
`contract_document_kind` (「서명 요청본」, `20261203093241`) and `contracts.status` · `contract_documents.kind` comments
(`_model.NOTE` — the front catalog still has the old words), which docs/raw had missed. `schema.prisma` stays hand-edited
to the generator's output for these models only — re-running `_build_prisma.py` reorders the whole 3팀 section.
Checked by applying every migration to one PGlite and 1팀 + the new 3팀 `schema.sql` to another: `contract_status_histories` ·
`contracts` · `contract_documents` columns, comments, constraints, indexes and the three enums matched.

**직원 계정 약관 동의 has its own log table** (WHALEERP-774, ACC-23, 2026-11-27 김민식).
`20261127105251_team3_account_terms_agreements` adds `accounts.terms_agreed_at` (the time the two required 약관 were agreed;
NULL means the app still asks — every account that existed before is NULL) and `account_terms_agreement_logs`
(`account_id` → `accounts`, `terms_version_id` → 1팀 `terms_versions`, `is_agreed`, `agreed_at`, `channel` — 1팀's enum
`terms_agreement_channel`, `client_address`; index on `account_id`, FKs RESTRICT).[^account-terms-agreements] 1팀's
`terms_agreement_logs` was **not** widened: its `admin_account_id` is NOT NULL and nothing reads it (two writers only, 관리자
가입 · 강제 비밀번호 변경), so a separate table keeps the 1팀 table untouched and matches how 직원 consents already sit by
`account_id` (`location_consents`). Written by hand into the migration and the 3팀 section of `schema.prisma`, like
`bulk_exports` at first; `_model.py` · `docs/raw` · the front logical catalog have not caught up yet.

**근로계약서 작성 템플릿 are two hand-written tables** (WHALEERP-816, 2026-12-08 김민식).
`20261208110641_team3_contract_templates` adds `contract_templates` (`bp_code_id` → 1팀 `bp_codes`, `name` varchar(50) unique per
BP, `store_id` → 1팀 `stores` nullable, the contract's 근로 조건 columns all nullable with the contracts' types and enums,
`created_by` · `modified_by` → 1팀 `admin_accounts`, `created_at` · `modified_at`; no `is_deleted` — nothing points at a template,
so deleting removes the row, and deleting a store deletes its templates in the app — WHALEERP-816 decision) and `contract_template_work_days` (same shape as `contract_work_days`, FK to the template
**`ON DELETE CASCADE`** — the second non-`RESTRICT` foreign key, since the days are part of the template). Twelve CHECKs copy
the contracts' ranges (wage, allowances, hours, 지급일, 수습 and its pair, the work-day time rules, plus a non-blank name).
[^contract-templates] Written by hand into the migration and the 3팀 section of `schema.prisma` (the header counts became
CHECK 90 · 1팀 외래키 43), like `bulk_exports`; `_model.py` · `docs/raw` · the front logical catalog have not caught up yet.
Checked by applying every migration to a PGlite database and running the DB e2e (`contract-templates-db`).

**A part-timer payslip keeps its 일자별 근무 내역** (WHALEERP-794, 운영 정책 PAY-23 · 명세 S-DOVWAR, 2026-12-07 사용자 승인).
`20261210114237_team3_payslip_work_breakdown` adds enum `payslip_weekly_holiday_status` (지급 · 소정 주 15시간 미만 · 소정근로일 결근 ·
근로계약 기간 밖 날 포함 · 앞 달 명세서에서 지급 · 다음 달 명세서에서 셈) and two child tables of `payslips`, both FK RESTRICT like
the other four: `payslip_work_days` (one row per day in the pay period the staff checked in, 0분 included — minutes, overtime minutes,
that day's 시급, 기본분, 연장분, 금액; unique `(payslip_id, work_date)`) and `payslip_work_weeks` (one row per Monday-to-Sunday week the
period touches — 주간 근무 분, 앞 달 근무 연장 분 · 시급 · 가산, 주휴 status · 앞 달 근무 분 · 기준 분 · 시급 · 금액; unique
`(payslip_id, week_start_date)`). The amounts are the won values the calculation used — the three part-timer amounts are their sums.
Ten CHECKs live only in the SQL: `amount = base_amount + overtime_amount`, `overtime_minutes BETWEEN 0 AND worked_minutes`,
non-negative amounts, `week_start_date` is a Monday (`ISODOW = 1`), `weekly_holiday_base_minutes <= 2400`, the 앞 달 연장 시급 is
present exactly when its minutes are, the 주휴 시급 exactly when `PAID`, and a non-`PAID` week has no 주휴 amount · minutes.
Week totals, 주휴 시간 (÷ 5), the period total and the weekday are not stored — the api computes them per response. Rows are written
at draft creation, 「출퇴근으로 다시 계산」 and a 가산 switch save, and never backfilled; the payslip purge deletes them before the
payslip. Written by hand into the migration and the 3팀 section of `schema.prisma` (enum, two models, and the two back-relations on
`Payslip` — a `_build_prisma.py` run before the catalog catches up drops them); `_model.py` · `docs/raw` · the front logical
catalog have not caught up yet. Shared-DB rollout: `pnpm db:deploy` after merge, then replace the container right away — the new
code reads these tables on every payslip detail, draft and recalculation.

**After the freeze, 생년월일 정정 adds two enum values.** `20261026110852_team3_account_birth_date_correction` (WHALEERP-602) adds `BIRTH_DATE` to `account_change_field` and `ADMIN_CORRECTION` to `account_change_channel` (values appended, so the 화면 order is the order added) and rewrites their `COMMENT ON TYPE` plus four column comments. `schema.sql`, `_model.py` and `schema.prisma` were edited by hand to match; the generator was not run (it needs `whale-erp-front` beside this repository).

Two things to know before the next change of this kind. The model source is
`_model.py` `ENUMS`, edited here. (Labels for `GET /enums` were then generated from
it; since 2026-10-12 they come from the enum's `COMMENT ON TYPE` instead — see
[whale-erp-api](/api/whale-erp-api.md).) But `_build_physical.py` needs
`whale-erp-front`'s `docs/erd/_build.py` beside this repository and refuses to
overwrite the applied migration anyway, so `docs/raw/2026-10-06-3팀-schema.sql`
and the 물리 ERD page still list two values (the ERD page's description already
says 탈퇴) until the generator is run again. The raw files are therefore **behind the
database** by this one value, and `prisma/schema.prisma` was edited by hand to
match.

**직원 앱 버전 기준 표도 손으로 썼다** (2026-12-24 재영 확정, 명세 F-WVSHAP). `20261224133506_team3_staff_app_versions` 의 `staff_app_versions` 는
플랫폼(enum `staff_app_platform`)마다 한 행이고 외래키가 없다. CHECK 3개(버전 모양 2 · 최소 ≤ 최신)는 SQL 에만 있다. 값을 바꾸는 법과
주의할 점은 [Staff app versions](/api/staff-app-versions.md) 에 있다. `_model.py` · `docs/raw` · front 논리 카탈로그에는 아직 없다.

**토스 POS 가맹점 연결 표도 손으로 썼다** (2026-12-29 사용자). `20261229160100_team3_pos_toss_merchants` 의 `pos_toss_merchants` 는
토스 가맹점 ID(텍스트 숫자, 기본키) 하나가 점포 하나에 연결된다는 행이다 — 점포 · 연결 때의 사업자등록번호(10자리) · 상호 · 연결한
관리자(`linked_by`) · 시각 · 첫 매출 시각(`first_sale_at`, 기록되면 점포 변경 불가). CHECK 3개와 1팀 외래키 2개(`stores` ·
`admin_accounts`)는 SQL 에만 있고 Prisma 모델은 관계 없이 `Int` 다. 같은 파일이 `pos_sessions.toss_merchant_id`(외래키 → 이 표,
`ON DELETE SET NULL`, 인덱스 — 있으면 접속이 30일)와 종료 사유 `TOSS_MERCHANT_RELINKED` 를 더한다.
`DO` 블록은 기본키 · CHECK · 외래키만 센다 — PostgreSQL 18 은 NOT NULL 도 `pg_constraint` 에 넣어서다. 규칙은
[POS authentication](/api/pos-auth.md) 「토스 POS 플러그인」. `_model.py` · `docs/raw` · front 논리 카탈로그에는 아직 없다.

**픽업 회원 최근 요청사항 표도 손으로 썼다** (2026-12-29, S-PRNOTE). `20261229161152_team3_pickup_recent_request_notes` 의
`pickup_recent_request_notes` 는 회원 · 글마다 한 행(고유 인덱스 `customer_id, note`)이고 마지막으로 쓴 시각(`used_at`)으로 줄 세운다.
CHECK 1개(1~80자)와 회원 외래키(→ `customers`, CASCADE)는 SQL 에만 있고 Prisma 모델은 관계 없이 `Int` 다 — 회원 모델을 고치지 않으려고.
규칙은 [Pickup order creation](/api/pickup-orders.md) 「최근 요청사항」. `_model.py` · `docs/raw` · front 논리 카탈로그에는 아직
없다.[^pickup-recent-request-notes-migration]

**매장 프로그램 표 셋은 손으로 썼다** (2026-12-23, WHALEERP-830). `20261223161555_team3_pos_sessions` 의 `pos_sessions` ·
`pos_devices` · `pos_login_attempts` 와 enum 둘은 픽업 표처럼 생성기 밖이라 `_model.py` · `docs/raw` 에 없다
([POS authentication](/api/pos-auth.md)). `schema.prisma` 에서는 3팀 표시 줄 아래에 있어 `_build_prisma.py` 를 다시
돌리면 삭제된다 — 돌리기 전에 옮기거나 물리 모델에 넣는다.

# Where it comes from

The logical model is `whale-erp-front`'s `docs/erd/README.md` catalog, which this
repository does not own. `docs/erd-physical/_build_physical.py` reads that
catalog, applies the decisions in `_model.py`, and writes three things: the DDL
and the table document in `docs/raw/`, and the HTML screens into front's
`docs/erd/physical/`.[^physical-model] All three are generated — change the
model or the catalog and re-run, never edit the outputs.

The logical names are not always the physical ones. Where the catalog breaks the
[naming conventions](/conventions/naming.md) — primary keys like `history_id`,
booleans like `urgent`, abbreviations like `ci` — `_model.py` renames the column
on the physical side only, and the table document lists every rename with its
reason. A column named one way in the logical ERD and another in the DDL is
expected; the document is where to look it up.

The generator stops on a catalog cell it cannot parse. The 1팀 generator it was
adapted from silently skipped rows like `start_date·end_date`, and a later short
reference block for a table overwrote its full definition — either would have
dropped columns without an error.

# It sits on top of 1팀's schema

3팀 tables point at `stores`, `bp_codes`, and `admin_accounts` by their integer
keys but never create them. Apply 1팀's `schema.sql` first; on an empty database
the 3팀 DDL fails at its first foreign key.[^physical-sql] A foreign key to a
관리자 is named for the role (`created_by`, `reviewed_by`), per the naming
conventions.

Since 2026-11-17 every BP also has a 본사 점포 (`stores.is_hq`, [Team 1 physical
schema](/domain/team1-physical-schema.md)), and 본사 직원 use it like any store: their
contracts, schedules, attendance, payslips and TO-DOs carry its `store_id`. No 3팀 table
changed for it — whether a row is 본사 is read from `stores`, and every account but FM · FA has the 본사 in its scope by permission and mapping.

# The Prisma half

`prisma/schema.prisma` holds the four template models (`Item`, `StockMovement`,
`Staff`, `Customer`) untouched, then a marked 3팀 section generated by
`docs/erd-physical/_build_prisma.py` from the same physical model, then 1팀's
section (generated in another repository). Re-run the 3팀 generator after the
physical generator; it rewrites only its own section — from its banner to the
next section's banner — and running it twice changes nothing. Do not edit the
3팀 section by hand.

That boundary is the trap. The generator first rewrote everything below its
marker, which was correct while the 3팀 section was last in the file; once 1팀's
section was appended after it, one re-run would have deleted all 27 1팀 models
without an error. A third section appended later needs to start with the same
`// ═══` banner line, or the 3팀 generator will treat it as its own.

Checked against the DDL by applying 1팀 then 3팀 `schema.sql` to PostgreSQL
(PGlite) and running `prisma migrate diff` against the schema: on the 3팀 side the
only difference is one constraint Prisma cannot express (below). Columns, types,
defaults, enums, keys, internal relations, uniques, and indexes matched (checked
2026-10-06, at 38 tables; not re-run for the two added on 2026-10-07).

**Never run `pnpm db:migrate` (`prisma migrate dev`) against this schema.**
Diffing a database built from all migration SQL plus the 3팀 DDL against
`schema.prisma`, Prisma wants to drop the 28 foreign keys into 1팀 tables and the
two `NULLS NOT DISTINCT` uniques — all deliberately SQL-only, so a generated
migration would remove real constraints. Migrations here are written from the
DDL and applied with `pnpm db:deploy`.

Until 2026-10-07 the same diff also dropped and re-created eleven 1팀 columns,
and queries filtering or writing them failed with
`type "public.UseStatus" does not exist`: 1팀's eight enums in `schema.prisma`
had no `@@map` while its migration named the types `use_status`, … (an
unfiltered `findMany` worked, which is why it went unnoticed). 3팀 added the
eight `@@map` lines (재영's approval, 1팀 전달 사항 16); after that the diff is the
30 intentional items only and those queries pass — plus, since 2026-10-15, the
no-op `SET DEFAULT now()` on `leads.created_at` (see 「`leads.created_at` is filled
by the database」). The 3팀 Prisma generator
rewrites only its own section, so the lines survive a re-run.

1팀 tables are **not models** — `store_id`, `bp_code_id`, `admin_account_id` and
the `*_by` columns are plain `Int`. That keeps 1팀's tables out of our migrations,
at the cost of `include`: a 3팀 query cannot follow a relation into `stores` or
`admin_accounts`. When 1팀's tables exist, whether to model them (Prisma 7 can mark
them `tables.external`, still experimental) is decided again.

Two things read differently from the DDL. The enum type `payslip_review_reason` is
`PayslipReviewReasonValue` in Prisma, because the table `payslip_review_reasons`
already takes the name `PayslipReviewReason`; the database name is unchanged. And
primary keys show as `@default(autoincrement())` while the SQL says
`GENERATED ALWAYS AS IDENTITY` — Prisma has no identity syntax, so the migration
SQL must keep the SQL form, as `20261007000000_team3_initial` does.

One enum value is kept but no longer written: `attendance_review_reason.ACCURACY_EXCEEDED`
(위치 오차 초과). 쟁점 ATT-4 · ATT-11 (2026-10-20 재영) dropped the accuracy judgement and added
`OUT_OF_RADIUS_CHECKIN`; PostgreSQL cannot drop an enum value without recreating the type, and no
operating data uses it, so `20261027145718_team3_attendance_review_reasons` only adds.

# What Prisma will not carry

99 constraints exist only in SQL and live in the migration SQL — the generator
writes them there, and `db:pull` would lose them. The
34 foreign keys to 1팀 tables are the largest group; the rest:

- **CHECK constraints** (59) — formats, ranges, and cross-column rules such as
  `payslips.net_pay_amount = gross_pay_amount - total_deduction_amount`.
- **Partial unique indexes** (3) — e.g. one active location consent per account
  (`WHERE withdrawn_at IS NULL`), invitation tokens only where present.
- **`NULLS NOT DISTINCT` uniques** (2) — `post_audiences`, so audiences without
  an add-on product cannot repeat either; `payslip_items` (명세서, 항목, 상여 종류
  코드, WHALEERP-796), so lines without a 상여 종류 stay one per item.
- **The overlap exclusion on `work_schedules`** (1) — a staff member's schedules may
  not overlap unless deleted. It needs the `btree_gist` extension, which the DDL
  creates; a migration that forgets the extension fails on that one statement.

**Names longer than 63 bytes are cut silently.** PostgreSQL truncates an
identifier at 63 bytes without an error (PGlite accepted a 71-byte index name),
so the name in the migration SQL and the name in the database would differ, and
anything that later drops or alters the constraint by name misses it. Prisma's
validate rejects such a `map` name, but nothing checks the SQL side, so the
physical generator's self-check now fails on any quoted identifier over 63
bytes. Long table names reach it fast: `notification_template_histories` plus
two columns and `_idx` is already 71.

`db:pull` drops all of these, so `schema.prisma` will never be the whole truth for
these tables. There is no separate list: the constraints themselves are in
`docs/raw/2026-10-06-3팀-schema.sql`, which is what the migration copies from.

# Decisions the physical model makes on its own

Most columns follow the logical ERD. These do not, and each has a reason in the
table document:

- **Invitations can go out by 앱 푸시** (`invitation_channel` gains `PUSH`,
  2026-10-08, `20261008000900_team3_invitation_channel_push`). 소속 추가 확인 ·
  복귀 확인 reach the existing account by push, not by a token link, and
  `invitations.channel` is NOT NULL — before this value they had nothing to
  store.

- **근무 장소 is its own column** (`contracts.work_location`, text, 2026-10-08,
  `20261008000500_team3_contract_work_location`). It is the text of the
  contract's 근무 장소 clause. It started as an address typed by the 관리자,
  separate from 근무지 `store_id`; since 2026-11-10 (front #250) 관리자 웹 fills it
  with the 근무지명 when a 근무지 is picked and the 관리자 may edit it, and a
  missing (null) value still becomes that day's 점포명 at 발송 · 날인 — an empty
  string does not (`?? storeName`), so 관리자 웹 omits a blank field. The column comment
  was rewritten to match by `20261111091227_team3_contract_work_location_comment`
  (comment only). The naming table has no row for 근무 장소 yet; the source
  belongs to the 기획 세션.
- **임금 · 근로시간 · 연차휴가 · 퇴직금 clauses are columns on `contracts`**
  (2026-10-12, `20261012182445_team3_contract_allowances_hours_terms`), all
  NULL allowed like the rest of the table. 비과세 수당 식대 · 자가운전보조금 ·
  육아수당 are won integers (`meal_allowance_amount` · `car_allowance_amount` ·
  `childcare_allowance_amount`), right after `wage_amount`. Monthly hours are
  `numeric(5,1)` because shifts move in 30 minutes: 기본시간 `base_hours`, 월간
  연장근무 `monthly_overtime_hours`, 기본시간 중 야간근무 `base_night_hours`,
  기본시간 중 휴일근무 `base_holiday_hours`, 월간 추가 휴일근무
  `monthly_extra_holiday_hours` (Prisma `Decimal`; `_build_prisma.py` now maps
  `numeric(p,s)`). Amounts and hours carry `>= 0` CHECKs
  (`contracts_<column>_nonnegative`). 연차휴가 · 퇴직금 wording is
  `annual_leave_terms` · `severance_pay_terms` (text, after `pay_day`): the
  작성 screen fills the default (근로기준법 제50조 연차휴가 · 1년에 30일분
  퇴직금) and the 관리자 may edit it; the database has no default. The naming
  table has no rows for these yet.
- **`contracts.wage_amount` is always the 시급** (2026-10-12), whatever the 고용
  형태; 월급 is worked out from the hours and is not stored. 정직원 rows saved
  before held a 월급 there, so the same migration sets their `wage_amount` to
  NULL (PR #12 review): converting would need a 월 소정근로시간 rule (주휴 ·
  rounding) that is not settled, and the 관리자 types the 시급 again. The
  logical ERD note (front `docs/erd`) still
  reads 「정직원은 월급, 파트타이머는 시급」; the physical comment is overridden
  through `_model.NOTE`, which `_build_physical.py` now reads.
- **본사 제공 동의 lives on the account** (`accounts`, moved 2026-10-20 노영주,
  `20261020101015_team3_account_hq_sharing_consent`; it started on the staff
  record — #137, 2026-10-12 재영, `20261013091102_team3_staff_member_hq_sharing_consent`):
  `is_hq_sharing_consented` (boolean, NOT NULL, default false) ·
  `hq_sharing_consent_version` · `hq_sharing_agreed_at` ·
  `hq_sharing_withdrawn_at`, after `address_detail`. It decides whether a 가맹 점포
  직원 is shown to BP 마스터 · BP 관리자. **One answer per person**: a 직원 working
  at two 가맹 점포 does not consent at one and refuse at the other, so it applies to
  every 소속 at once. The move copies no values: nothing wrote the staff
  columns yet, so every account starts at the default (not consented), and with
  one value per account there is no rule for choosing among a person's records.
  The four staff columns and their CHECKs were left unread for a while (an older
  Prisma client puts every column into a select-less read or `update`, so dropping
  them at once would 500 any api built before #78 — PR #78 review) and are dropped by
  `20261020140331_team3_drop_staff_member_hq_sharing` (민식, who owns
  `staff_members`). It locks the table ACCESS EXCLUSIVE, stops if any staff row
  still holds a consent or a withdrawal, then drops the CHECKs and the columns. Apply
  it only after the shared server and every local api run #78 or later. A staff record not yet joined has
  no account and counts as **not consented** — there is nobody to ask yet, and
  masking is the safe side. An account can belong to several BPs, so the one
  value holds across BPs too, but each 본사 sees only the person's records in its
  own BP's stores — scope still stops at the BP, and no other 소속 is revealed
  (2026-10-20 노영주). 운영 정책 ATT-30 still says 「직원 레코드별」; the wording
  change waits for 재영 (2026-10-20). Code reads it through `src/admin-scope/hq-sharing.ts`
  (`HQ_SHARING_SELECT` · `HQ_SHARING_CONSENTED` · `hqSharingConsentedOf`), and the
  rule stays in one place, `hidesPersonalData` in
  `src/admin-scope/admin-scope.service.ts`: BP 마스터 · BP 관리자 see a consented
  가맹 점포 직원 like a 직영 one, both in the [staff member list](/api/staff-members.md)
  and on the per-staff routes (`canManageStaffMember`) — but not for account
  actions: the password reset link stays per store (`canManageStaffAccount`,
  2026-10-14 재영). Only the boolean decides —
  a withdrawn row keeps its version and dates, so keying on `hq_sharing_agreed_at`
  would show it again. Names follow the naming table (본사 제공 동의
  `hq_sharing_consent`, 동의 문구 버전 `consent_version`) and the
  `location_consents` pair `agreed_at` · `withdrawn_at`. Three CHECKs keep the
  four in step: while consented the version and 동의 시각 are set and 철회 시각 is
  empty (`accounts_hq_sharing_consent_fields`); while not consented the
  three are either all empty (never agreed) or all set (withdrawn), so a
  withdrawal never loses its time or what was agreed to
  (`accounts_hq_sharing_not_consented_fields`); a 철회 시각 needs a 동의 시각
  at or before it (`accounts_hq_sharing_withdrawn_after_agreed`). A new agreement
  overwrites the previous agreement and withdrawal (A안, 2026-10-13 재영). The
  hiring ERD got layout fixes in `_build_physical.py` (account → hold line and
  staff → retirement line) when the staff box grew.
- **Regenerating from a drifted front.** The front logical ERD has moved on
  since the generated files were last written, and no front commit reproduces
  them byte for byte. The 2026-10-20 move was generated twice against the same
  front copy — once from the unchanged model, once from the changed one — and
  only the difference between the two was applied to `schema.sql`, the table
  document and `schema.prisma`. The migrated database then matched the new
  `schema.sql` for `accounts` and `staff_members` (columns, defaults,
  constraints, comments), apart from the long-standing `accounts.status` comment.
- **도입문의 records who answered and when** (`leads.replied_by` → `admin_accounts`,
  `leads.replied_at`, both nullable; 2026-10-12 재영, Plane #274,
  `20261012110123_team3_leads_reply_tracking`). `leads` also gets `updated_at`
  (NOT NULL, default now) so a save can be rejected when another 관리자 changed
  the row since it was read. Prisma marks it `@updatedAt`, which only fires
  through Prisma — a raw `UPDATE` must set it, or the conflict check sees no
  change. `replied_by` is a 1팀 foreign key, so it exists only in the SQL.
- **도입문의 keeps the last reply mail's result and time** (`leads.reply_mail_result`
  — new enum `reply_mail_result` 성공 · 실패 — and `reply_mail_attempted_at`, both
  nullable — a time without a result means the outcome is not known yet, because
  starting a send clears the result; WHALEERP-597, 2026-10-19 재영, `20261019102805_team3_lead_reply_mail_result`). It
  is a separate enum from 1팀's `process_result` with the same values: the generator
  emits `CREATE TYPE` for every enum in `_model.ENUMS`, so reusing a 1팀 type would
  not survive regeneration. These two columns are written by raw `UPDATE` on
  purpose — the opposite of the warning above — so a mail result does not move
  `updated_at` and turn the 관리자's next save into a 409.
- **문의사항 · 도입문의 record who moved them to 처리중 and when**
  (`processing_started_by` → `admin_accounts`, `processing_started_at`, both
  nullable, after `status` on `inquiries` and `leads`; 2026-10-13, Plane #274,
  `20261013151714_team3_inquiry_lead_processing_start`). An answer may skip
  처리중, so both stay NULL then. The only CHECK is that the two are set or empty
  together (`inquiries_processing_started_pair`, `leads_processing_started_pair`);
  「`IN_PROGRESS` implies set」 is deliberately not enforced, because rows already
  in 처리중 before this migration have neither and would block the deploy. The API
  must fill both in the same `UPDATE` that sets `IN_PROGRESS`. The foreign keys
  point into 1팀, so like `replied_by` they exist only in the SQL.
- **`contracts` keeps NOT NULL on its keys only** (2026-10-08). So a 근로계약서
  can be saved half-filled as 임시저장, every column but the primary key and the
  foreign keys `staff_member_id` · `store_id` · `created_by` accepts NULL —
  booleans and `created_at` · `updated_at` included; their defaults stay. The
  generator does this per table through `_model.KEYS_ONLY_NOT_NULL`, which
  overrides its usual "booleans and timestamps are always NOT NULL". **What is
  required at each save step is now the app's job**, with one exception: a
  `SIGNED` contract must have `start_date` (CHECK
  `contracts_start_date_required_when_signed`, 재영 2026-10-08). 근무스케줄 and
  출퇴근 are accepted only on a day inside a `SIGNED`, undeleted contract's
  period (`end_date` NULL means open-ended), and a start date is what makes that
  period decidable. Migration
  `20261008000700_team3_contracts_start_date_required_when_signed`. The migration
  `20261008000400_team3_contracts_keys_only_not_null` relaxes `work_terms` ·
  `wage_terms` only if they exist, because a branch that replaces them with
  columns has already reached the development database.
- **임시저장 is a contract status** (`DRAFT`, first in order, 2026-10-08) —
  `20261008001000_team3_contract_status_draft` adds it with `ADD VALUE … BEFORE
  'PENDING_SEND'`. The name follows 게시 상태's 임시저장; 「초안」 is still
  `PENDING_SEND`. Readers that hide drafts from 직원 by excluding
  `PENDING_SEND` alone now let `DRAFT` through.
- **Contract terms are not JSON** (2026-10-07, not yet confirmed by 3팀). The
  logical ERD left "one JSON cell or columns" to physical design. 근무 조건 is
  `contract_work_days` — one row per working weekday (PK `contract_id` +
  `weekday`), 시업 · 종업 · 휴게 시작 · 휴게 종료 as `time`, with CHECKs for
  end after start, 30-minute steps, and a break inside the shift. Shifts past
  midnight cannot be stored; the 1차 mockup has none. 급여 조건 is
  `contracts.wage_amount` · `pay_month` (당월 · 익월) · `pay_day` (1–31, 31 =
  말일). There is no wage-type column: 정직원 is 월급 and 파트타이머 is 시급, so
  `employment_type` already says which `wage_amount` is. The migration refuses
  to run if `contracts` has rows — the old JSON had no agreed shape to copy from.

- **Payroll items are a table, not 공통코드** (재영, 2026-10-07).
  `payslip_item_masters` holds the 29 items (`item_code`, `name`, `category`
  지급 · 기본 공제 · 추가 공제 · 원천징수, `is_tax_free`, `is_system_calculated`,
  `sort_order`, `is_active`) because each item carries attributes a 공통코드 row
  has no place for. Its codes are not 공통코드, so the 20-character limit does
  not apply (`EMPLOYMENT_INSURANCE_SETTLEMENT` is 31).
- **Snapshots on issued documents.** `payslip_items` points at
  `payslip_item_masters` and also stores `item_name`, `item_category`, and
  `is_tax_free` as they were. 플랫폼 관리자 edits the item table; a payslip already
  sent must keep showing what it said. The line's category uses the same
  four-value enum as the item table — it is a copy of it.
- **`is_deleted` only where rows may be removed.** Added to `work_schedules` and
  `post_attachments`; never on `*_histories` or `*_logs`. Every read of a table
  with the flag must filter `is_deleted = false` — forgetting it returns deleted
  rows without an error.
- **Money is `integer` won.** Not `bigint`: the api serialises ids and amounts
  with `JSON.stringify`, which throws on `BigInt`.
- **Columns the logical ERD lacked**: 주휴일 `contracts.weekly_holiday` (kept by
  재영's decision of 2026-10-06; the admin picks it since 2026-10-15), 급여 지급 방식
  `contracts.pay_method` (계좌 · 현금) and 수습 `contracts.probation_months` (1–3) ·
  `probation_wage_reduction_rate` (0–10 %, filled together — 노무사 확인
  2026-10-14), the original name of a 종이 계약 file `contract_documents.file_name` (2026-10-15), the
  admin-entered 성별 `contract_parties.entered_gender` (enum `gender`, 남 · 여) and 외국인 여부
  `contract_parties.is_foreigner` for 본인 대조 (2026-10-16), the 직원-entered 성별
  `accounts.gender` and 외국인 여부 `accounts.is_foreigner` they are compared with (직원 앱 가입,
  2026-10-20), 3.3% `payslips.is_withholding_applied`, 발송 중 표시
  `payslips.sending_started_at` (중복 발송 방지, api #96 2026-10-21), the 재입사 link
  `staff_members.previous_staff_member_id` (a self foreign key to the same person's previous 재직 record,
  WHALEERP-615 2026-10-22), location
  pause `location_consents.paused_at`, the 사용자 칸 fixed at 날인 `contract_parties.employer_*` ·
  `employer_fixed_at` and 제2조 `fixed_work_location` · `fixed_job_title` (2026-10-30) and the 발송 a generated file belongs to `contract_documents.sent_at` (partial unique
  `(contract_id, kind, sent_at)` for 보낸 원본 · 처리 완료본 — WHALEERP-131, 2026-10-29, migration
  `20261030095715_team3_contract_files`), and `auth_sessions.refresh_token_hash` /
  `last_used_at` for multi-device logins kept 30 days after last use.
- **`notification_templates` is the source of the wording, 알림톡 included**
  (재영, 2026-10-07). The 42 default rows are inserted by migration (40 at first, `EMAIL_LEAD_REPLY` and `NTF_SIGNUP_UNDER_AGE` later), the same way
  1팀 seeds its data; operators register more and edit every field afterwards;
  the code-side `ALIMTALK_TEMPLATES` registry was removed on 2026-10-08
  ([Alimtalk](/api/alimtalk.md)). The system keeps no Kakao approval state: an
  unapproved body is rejected by Bizppurio at send time, which the delivery
  record shows. CHECKs tie the columns to the channel: `kakao_template_code` is
  required for 알림톡 and absent otherwise,
  `title` is required for the other three and absent for 알림톡, and `body` is
  required for all four.
- **A template is identified by its code, not by a 공통코드** (재영,
  2026-10-07). The `NOTIFICATION_TYPE` and `SEND_PURPOSE` groups were dropped:
  a template is its channel plus a `template_name` (「근로계약 날인 알림」) plus a
  `template_code`, and everything that points at a template does so by that
  code. Callers send by it (`send('EMAIL_SIGNUP_DONE', vars)`); `notifications`
  records it per row (`template_code`, not a foreign key — the text is a record
  of what was sent, and a later rename does not rewrite history); 1팀's
  `mail_send_logs.mail_type_code` holds it too (1팀's column, changed on their
  side). 1팀's eight mail kinds are ordinary `EMAIL` templates, and nothing stops
  two templates sharing a channel — the old one-per-(channel, type) rule went
  with the types.
- **`template_code` is an editable name, so only its format is checked.**
  Registration fills in the channel prefix (`NTF` · `PUSH` · `EMAIL` · `TALK`)
  and operators finish and may later change it; the 42 defaults start as
  `NTF_CONTRACT_SIGNED`, `PUSH_PAYSLIP_SENT`, `EMAIL_SIGNUP_DONE`, …. The CHECK
  is `^[A-Z][A-Z0-9_]*$` plus a unique index.
- **Staff opt-outs are by 수신 설정 묶음 (`preference_category`), not by template.**
  `CONTRACT` · `SCHEDULE` · `TODO` · `PAYSLIP` — 근로계약서 · 근무스케줄 · TO-DO ·
  급여명세서 (enum `preference_category`, glossary term 「수신 설정 묶음」) — is
  set on every 앱 푸시 template and on no other (CHECK), and
  `notification_preferences` is keyed by it per account. 근로계약서 and 급여명세서
  cannot be turned off (운영 정책 NTF-14) — a CHECK refuses `is_enabled = false`
  for those two, so the rule holds even if the screen forgets it.
- **Templates are switched off, never deleted.** `is_active` (the same name as
  `terms_versions.is_active` on 1팀's side) — sent notifications and mail logs
  carry the template code.
- **The variable list is one JSON column** (재영, 2026-10-07):
  `notification_templates.variables` = `[{name, label, isRequired, sampleValue, isButtonLink?}]`,
  array order being display order. A separate table was modelled first and
  dropped: the list is always saved together with its template, history
  already stores it as JSON, and a table would have needed `is_deleted`, a
  partial unique, and an `is_deleted` filter on every read just to let a list
  shrink. The database checks only that the value is an array
  (`jsonb_typeof = 'array'`); element shape, the name rule (no `#`, braces, or
  whitespace — Korean names such as `#{고객명}` are allowed because Kakao
  templates use them), and 「every `#{…}` in body and title is in the list」 are
  checked by the api when saving.
- **A link the mail frame or the 알림톡 button adds is marked, not named.**
  `#{링크}` is required in 21 default templates but never in their body: the
  common mail layout renders it as a button, and the 알림톡 button carries it.
  Such a variable carries `isButtonLink: true` in `variables`, and that flag —
  not the name 「링크」 — is what exempts it from 「a required variable must
  appear in the body or title」. An operator can rename the variable, and an
  exemption keyed on a Korean name would silently stop applying.
- **Retirement is an event log, one row per shortened contract** (재영,
  2026-10-07; 운영 정책 CTR-24 · CTR-25). `staff_member_retirement_logs` records
  `RETIRE` and `CANCEL` (enum `retirement_action`) with the date and
  `processed_by`. A `RETIRE` writes a row per 체결 완료 contract whose end date it
  pulled forward, keeping `previous_contract_end_date`, all with the same
  `processed_at` — renewal can leave two signed contracts overlapping, so one
  pair of columns per retirement would not do. With nothing pulled forward it is
  one row with `contract_id` NULL. `CANCEL` restores from the latest `RETIRE`
  group; CHECKs keep the contract columns on `RETIRE` rows only. Unassigning a
  retiring 직원's personal TO-DO deletes the `todo_assignees` row — the one table
  excepted from the never-`DELETE` rule — and records
  `todo_status_histories.unassigned_staff_member_id`.
- **A password-reset pin has no cooldown; five misses close it** (재영,
  2026-10-08; 운영 정책 ACC-08 · ACC-09). A pin lives 10 minutes from
  `issued_at`, on one clock. `cooldown_step` / `cooldown_expires_at` were dropped
  (`20261008000000_team3_password_reset_pin`); "closed after five wrong tries" is
  not a column — `attempt_count = 5` is the closed state, and the existing CHECK
  keeps it from going higher. Saving the new password verifies the pin again,
  which is when `used_at` is set.
- **A session remembers whether 자동 로그인 was on** (2026-10-20 노영주).
  `auth_sessions.is_remembered` (boolean, NOT NULL, default `true`, a physical-only
  `_model.ADD` column, `20261020174901_team3_auth_session_remember_me`)[^auth-session-remember-me]
  lets refresh extend an off session by 7 days instead of 30 days. The default
  keeps every earlier session at 30 days. The `expires_at` and `last_used_at`
  comments still say 30 days; correcting them takes a `COMMENT ON COLUMN` in a
  migration (and the `_model.ADD` remark for `last_used_at`), left as is for now.
- **A session holds the app push token** (WHALEERP-321, 2026-12-24 재영).
  `auth_sessions.push_token` · `push_platform` (enum `staff_app_platform`), both
  nullable, added by hand in `20261224150253_team3_auth_session_push_token`.[^auth-session-push-token]
  SQL-only: two CHECKs (both or neither; none on a revoked row) and the partial
  unique index on `push_token`. A plain index (`device_identifier`,
  `auth_session_id`) finds the other sessions on one device.
  `_model.py` · `docs/raw` · the front logical catalog do not have them yet. The
  rules are in [Authentication](/api/auth.md).
- **Finding pushes to send** (WHALEERP-261, 2026-12-24). `20261224161445_team3_push_pending_index` adds the partial
  index `notification_deliveries_pending_idx` (`WHERE result IS NULL`), SQL-only — the
  sender looks every 10 seconds. No column changed; how `sent_at` · `result` move is in
  [Notifications API](/api/notifications-api.md).
- **직원 자료 일괄 저장 tables came in by hand, then joined the generator** (WHALEERP-336,
  2026-10-29). `bulk_exports` (one row per request: BP, requester, role type `BM`/`FM` by CHECK,
  sorted non-empty `store_ids int[]`, `scope_key`, packed `staff_member_ids int[]`, enum `bulk_export_status`, file key/name/size,
  attempts, timestamps) and `bulk_export_download_logs` (`bulk_export_id`, `downloaded_by`,
  `downloaded_at`) were first written straight into `20261029134408_team3_bulk_exports` and the end of the
  3팀 section of `schema.prisma`.[^bulk-exports] The same day they went into the front logical catalog (new
  chapter 「직원 자료 일괄 저장」, slug `export`) and `_model.py` (ENUMS · PHYS `integer[]` · REQUIRED · FK_TARGET
  `bulk_export_id` · `downloaded_by` · CHECKS 5 · UNIQUES · INDEXES 3). The generated `schema.sql` matches the
  migration statement for statement (41 statements, comments included). The partial unique index needs an
  expression, `(bp_code_id, md5(scope_key)) WHERE status IN ('PENDING','PROCESSING')`, so `_model.KEY_EXPR` maps a
  unique-index column to an expression; an all-stores scope key can pass btree's row size limit (about 2.7KB).
  `_build_prisma.py` now maps `integer[]` to `Int[]` and the `'{}'` default to `@default([])`. `schema.prisma` itself
  was not regenerated: on main it already drifts from the generator (model and enum order, a few remarks), so the
  hand-written blocks stay until someone regenerates the whole 3팀 section on purpose.
- **수정 요청 사유 replaced the two 거부 · 거절 사유 columns** (WHALEERP-635, 2026-10-30 김민식). The 직원 앱 no longer
  asks for a reason when rejecting a contract or an 소속 추가 확인, and asks for one (required, 1–100 chars) on a
  수정 요청. `20261030120000_team3_contract_correction_reason` drops `contracts.reject_reason` and
  `invitations.reject_reason` and adds `contracts.correction_reason` (text, comment 「수정 요청 사유 — 직원이 쓴 글,
  100자」); old reasons are not moved — renaming would have shown an old 거부 사유 as a 수정 요청 사유. It went through
  the generator the 2026-10-20 way: a copy of front's catalog was generated before and after the change (the only drift
  was line endings), and the difference (`schema.sql` three lines, the table document) was applied here, with
  `schema.prisma` edited by hand (two fields) and front's `docs/erd/README.md` and physical screens changed in the
  front PR. Prisma lists every column in a query without `select`, so after this migration an old build fails on
  `reject_reason` and before it a new build fails on `correction_reason` — reads and writes of `contracts` ·
  `invitations` are 500 (42703) in between. Swap the container right after `db:deploy`, and any other local api on
  the shared dev DB must pull main and run `prisma generate` again.
- **The e-mail change pin is its own table, ahead of the logical ERD**
  (WHALEERP-191, 2026-10-20 노영주). `email_change_pins` keeps the same rules as
  the reset pin (hash only, five misses close it, 1-minute interval, 10 a day)
  plus `new_email` — the address the pin went to, lowercase by CHECK
  (`email_change_pins_new_email_lower`) — and lives 15 minutes, as the
  `EMAIL_CHANGE_PIN` wording says.[^email-change-pins] It is a separate table so
  the reset code never has to filter "no new e-mail" out of every query. The
  front logical catalog does not have it yet: the table was generated by adding it
  to a **copy** of the catalog, running both generators before and after, and
  moving only that difference here (`20261020174900_team3_email_change_pins`,
  `_model.py`, `schema.sql`, the table document, `schema.prisma`; the header's
  CHECK count moved by three from the repository's own value). The same table
  block was sent to 재영 for front `docs/erd/README.md`; until it lands, the next
  regeneration against front drops the model — re-add the block to the copy as
  above rather than editing the generated files by hand. The logical drawing
  (front `_build.py` layout) also lacks it, which the generator's self-check
  reports as 누락 1건.
- **Inquiry attachments cannot be removed, and the limit of five is the
  database's** (재영, 2026-10-08; 운영 정책 CNT-18). `inquiry_attachments` mirrors
  `post_attachments` (file name, size, storage key, order) plus `file_type`
  (enum `attachment_file_type` JPG · PNG · PDF — the api sets it from the file's
  magic bytes, not its extension), but has no `is_deleted`: files are attached
  only when the 문의 is registered and never added or removed after, so nothing
  should delete them. 10 MB is a CHECK on `size_bytes`. "Five per inquiry" is
  enforced without a trigger: `sort_order` must be 1–5 and is unique per
  inquiry, so a sixth row fails one or the other. The api still checks first, to
  answer with a readable 400. Downloads go through the api (문의자 본인 and 플랫폼
  운영자 only); `storage_key` is never a public URL.
- **Notice attachments can be removed, so the limit of five is a partial
  unique** (WHALEERP-272, 2026-10-19 재영; 운영 정책 CNT-18 v144,
  `20261019171114_team3_post_attachments_file_type`). `post_attachments` gained
  `file_type` (the same `attachment_file_type` enum — not a second type) and
  `sort_order` lost its default 0: it is now a slot, 1–5 by CHECK, unique per
  post among rows with `is_deleted = false`. Unlike inquiry attachments these
  are added and removed when a notice is edited, and a removed one is only
  marked deleted, so a plain (`post_id`, `sort_order`) unique would block
  reusing a removed one's slot — hence the `WHERE "is_deleted" = false`. Display
  order is `post_attachment_id`, not the slot. The migration refuses to run if
  `post_attachments` already has rows (no API wrote them before; `file_type` is
  NOT NULL with nothing to fill it). FAQ attachments are refused by the api, not
  the schema. Prisma cannot express the partial unique; it is SQL-only and does
  not show in `prisma migrate diff`.
- **Notifications carry their own title** (NOTIFY-12, 2026-10-13 재영).
  `notifications.title` (NOT NULL) holds the template title as rendered when the
  notification was made, `body` the second line; the inbox list and the bell
  popover show the title (`20261013144718_team3_notification_title`). The table
  had no rows when the column was added, so it has no default.
- **The business side decides where a notification leads** (NOTIFY-16,
  2026-10-13 재영). `notifications.link` (nullable) is the 관리자 웹 path the
  caller of `notify` passes; CHECK `link_internal_path` keeps it inside the web
  (starts with `/`, not `//`, no backslash or whitespace)
  (`20261013150113_team3_notification_link`).
- **알림톡 has its own send log** (2026-10-08). `alimtalk_send_logs` gets one row
  per Bizppurio attempt — `SUCCEEDED` when accepted, `FAILED` with the code,
  HTTP status and message — written by `AlimtalkService`
  (`20261008000200_team3_alimtalk_send_logs`). It is not
  `notification_deliveries`: that table hangs off `notification_recipients`, so
  it cannot hold a 가입 초대 sent to someone with no account. The recipient is
  the digits-only number (CHECK `to_phone_format`, `^01[0-9]{8,9}$`) plus an
  optional `related_type` · `related_id`, a polymorphic reference with no foreign
  key that CHECK `related_pair` keeps both-or-neither. `kakao_template_code` is
  copied at send time because the template row can be edited later.
  `reference_key` is unique — it is ours, and a result report is matched on it —
  while `message_key` has a plain index: Bizppurio does not document it as unique,
  and a collision under a unique index would fail the INSERT and silently lose the
  row (PR #6 팀 리뷰).
- **`notifications` points at its 업무 the same way, and is looked up by it**
  (2026-10-15). `related_type` · `related_id` have no foreign key, so deleting
  or purging a 도입문의 finds its 운영 알림 by that pair (`deleteLeadNotifications`,
  CNT-11). Index `notifications_related_type_related_id_idx`
  (`20261015104957_team3_notification_related_index`) keeps that from scanning the
  whole table. `leads_created_at_idx` (`20261015164900_team3_lead_created_at_index`)
  does the same for the 접수 확인 메일 hourly cap, which counts the last hour's
  도입문의 on every intake. Both were added to `_model.py` with only their line
  copied into the generated files. Re-running `_build_physical.py` (2026-10-15)
  rewrites `docs/raw/2026-10-06-3팀-schema.sql` with `inquiries.processing_started_*`
  twice, reorders some CHECKs and column comments, and on a Windows console dies at
  its closing Korean `print` (cp949); `_build_prisma.py` then carries the duplicate
  fields into `schema.prisma`, which fails validation. Until the duplicate is fixed
  in `_model.py`, copy lines by hand.
- **The columns that point at a contract are indexed** (2026-11-03, WHALEERP-645).
  `payslips.contract_id`, `work_schedules.source_contract_id`,
  `contracts.previous_contract_id` and `staff_member_retirement_logs.contract_id` had
  no index, so every contract the 퇴직자 근로계약 파기 deletes made the RESTRICT checks
  scan those tables whole. `20261103061553_team3_contract_reference_indexes` adds one index each; like the
  notification index they were added to `_model.py` with only their lines copied into
  the generated files.
- **`leads.created_at` is filled by the database, not by Prisma** (2026-10-15,
  api #50 리뷰). Prisma 7 evaluates `@default(now())` in the app process
  (`new Date`) and sends the value, so the DDL's `DEFAULT CURRENT_TIMESTAMP` never
  runs for rows written through Prisma. The 도입문의 10-minute repeat check and the
  hourly mail cap count against DB `now()`, so this one column is
  `@default(dbgenerated("now()"))` — `_model.py`'s `DB_CLOCK` set, which
  `_build_prisma.py` reads. `dbgenerated` is the only way to make Prisma leave the
  column to the database, and Prisma always reads it as different from the
  database's `now()` default — whatever the string inside — so every
  `migrate diff` shows one no-op `ALTER TABLE "leads" ALTER COLUMN "created_at"
  SET DEFAULT now();`. That line is an intended difference, not drift to fix
  (api #55 재리뷰; switching the column to `transaction_timestamp()` would hide it
  at the cost of a migration, and was not taken). No migration: the column default was already
  `CURRENT_TIMESTAMP`. Every other `created_at` is still the app clock.
- **Reset links and email-find attempts keep only keys** (재영 승인, 2026-10-08;
  노영주 요청, 운영 정책 ACC-19). `password_reset_links` holds the sha256 of the
  token (unique, `^[0-9a-f]{64}$`), expires 24 hours after issue, and is always
  issued by an 관리자 (`requested_by` NOT NULL). Being used and being replaced by a
  newer link both just set `closed_at` — there is no reason column, so a closed
  link cannot tell which happened. `email_find_attempts` stores the phone number
  only as an HMAC `phone_key`, with `failed_count` and `lock_expires_at`
  (`20261008000600_team3_password_reset_links_email_find`). The same migration
  rewords `staff_member_retirement_logs.previous_contract_end_date` as a reference
  value: 퇴직 처리 취소 no longer restores it.
- **Work schedules have no confirmation step** (재영, 2026-10-08; 운영 정책
  PAY-14 v90). Saving a schedule publishes it to the 직원 근무 앱 at once, so
  `work_schedules.confirm_status` and its enum were dropped
  (`20261008000300_team3_work_schedule_confirm_drop`). The push that follows a
  save — once per save, only to the 직원 whose rows that save added, changed, or
  removed — is api behavior, not schema. The same migration renames the
  default template `PUSH_SCHEDULE_CHANGED` from 「근무스케줄 주요 변경」 to
  「근무스케줄 변경」, only where the old name is still there — an operator's own
  rename is left alone.
- **History keeps the whole row before each change**, the list included, in
  `notification_template_histories`.
- **Templates carry their own default copy** (NOTIFY-17 · 18, 2026-10-13 재영).
  `default_title` · `default_body` · `default_variables` hold the copy the 40
  seeded templates had when nobody had edited them yet
  (`20261013153521_team3_notification_template_defaults` copied it and checks
  the count is 40; the 41st and 42nd, `EMAIL_LEAD_REPLY` and `NTF_SIGNUP_UNDER_AGE`, fill their own in their INSERTs). 「기본 문구로 되돌리기」 puts back title, body and variable
  list only — code, name, channel and on/off stay. A template an operator
  registers has no defaults and so no restore. CHECK `defaults_together`: body
  and variables are both there or both absent, and the title is absent when the
  body is.
- **The physical generator stops on a column listed twice in one table.**
  It used to pass with zero errors while emitting a `CREATE TABLE` PostgreSQL
  rejects — what happens when the logical catalog gains a column that
  `_model.ADD` was still adding. The self-check only reported it and the files
  were still written, so `transform` now exits before writing anything; move
  the physical remark to `_model.NOTE` and drop the `ADD` entry (2026-10-21:
  `post_attachments.file_type`, `inquiries` and `leads` processing · reply
  columns, `leads.updated_at`). Unique index names can be set in
  `_model.KEY_NAMES` when the default `{table}_{cols}_key` would pass 63 bytes.
- **Polymorphic references split.** `inquiries.scope_id` (BP or 점포) became
  `bp_code_id` + `store_id` so both can carry foreign keys.

`post_audiences.service_code` (was `addon_code`) holds a value of 1팀's
`SERVICE` group; which of its twelve values count as 부가서비스 is still being
asked of 1팀.

Enum values come from the [naming conventions](/conventions/naming.md) mapping
table where it has them; the rest (`invitation_channel`,
`notice_type`, …) are proposals marked as such in the document.

[^physical-erd]: 3팀 물리 ERD 테이블 정의서
[^physical-sql]: 3팀 물리 스키마 DDL
[^physical-model]: 물리 결정 (이름 변경 · 나눔 · 추가 · 뺌 · 제약)
[^prisma-schema]: Prisma 스키마 (3팀 88개 + 1팀 61개)
[^pickup-recent-request-notes-migration]: 픽업 회원 최근 요청사항 표
[^email-change-pins]: 이메일 변경 핀 테이블 (WHALEERP-191)
[^auth-session-push-token]: 접속 상태의 앱 푸시 토큰 칸 (WHALEERP-321)
[^auth-session-remember-me]: 접속 상태의 자동 로그인 칸 (끄면 7일)
[^account-status-migration]: 계정 상태에 탈퇴를 더하는 마이그레이션 (2026-10-07)
[^bulk-exports]: 직원 자료 일괄 저장 테이블 (WHALEERP-336)
[^account-terms-agreements]: 직원 계정 약관 동의 이력 (WHALEERP-774)
[^contract-templates]: 근로계약서 작성 템플릿 (WHALEERP-816)
