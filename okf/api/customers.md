---
type: API
title: Customers
description: 관리자 웹 「회원 정보 관리」(MN000202, /customers) — 플랫폼 계정이 픽업오더 회원을 보기만 한다. 목록은 개인정보를 가리고, 상세는 가리지 않는 대신 연 관리자를 기록한다.
tags: [admin, customers, privacy, pickup]
status: draft
generated: { by: claude-code/opus-5.6, at: 2026-12-24T07:21:18Z }
sources:
  - id: customers-controller
    resource: ../../src/customers/customers.controller.ts
    title: CustomersController — GET /customers · GET /customers/:id
    last_modified: 2026-12-24T06:30:00Z
  - id: customers-service
    resource: ../../src/customers/customers.service.ts
    title: 검색 조건 · 가림 · 열람 기록
    last_modified: 2026-12-24T06:30:00Z
  - id: customer-view-logs
    resource: ../../prisma/migrations/20261224153000_team3_customer_view_logs/migration.sql
    title: 열람 기록 표와 메뉴 켜기
    last_modified: 2026-12-24T06:30:00Z
---

# 경로

| 경로 | 하는 일 |
|---|---|
| `GET /customers` | 가입 일시 최신순 목록. 이름 · 이메일 · 휴대폰번호를 가린다[^customers-service] |
| `GET /customers/:id` | 가리지 않은 상세. `customer_view_logs` 에 연 관리자와 시각을 기록한다[^customers-service] |

둘 다 `/customers` 메뉴의 조회 권한과 플랫폼 계정(`platformOnly`)이 필요하다[^customers-controller]. 등록 · 수정 · 강제 탈퇴 · 엑셀은 없다.

# 규칙

- 회원코드는 일치, 이름 · 이메일 · 휴대폰번호는 포함으로 찾는다. 뒤의 셋은 이용중 회원에서만 찾는다 — 탈퇴 회원은 회원코드로만 찾는다.
- 탈퇴 회원의 이름 · 이메일 · 휴대폰번호 · 수신 동의는 `null` 이다.
- 상세의 약관은 `PICKUP_SERVICE` · `PICKUP_PRIVACY` · `PICKUP_THIRD_PARTY` 마다 최근 동의 하나다. 만 14세 이상 확인은 가입의 필수 조건이라
  저장하지 않는다 — 가입 일시가 확인한 일시다.
- 열람 기록을 저장하지 못하면 상세도 주지 않는다. 회원 행은 삭제 배치([Pickup customers](/api/pickup-customers.md))가 삭제할 수 있지만 기록은 유지해야
  하므로 `customer_view_logs.customer_id` 에는 외래키가 없다[^customer-view-logs].

# 아직 없는 것

- 열람 기록을 보는 화면과 보존 기간이 지난 기록의 삭제. 보존 기간은 법무 확인 대기다(PL-MEMBER MBR-56).

[^customers-controller]: CustomersController
[^customers-service]: CustomersService
[^customer-view-logs]: 열람 기록 마이그레이션
