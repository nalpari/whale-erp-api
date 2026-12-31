---
type: API
title: Prices
description: 관리자 웹 기초정보관리 「가격 정보 관리」(MN000018, /prices) — 상품 리스트에 붙는 일반 · 프로모션 가격 리스트와 가격 변경 이력. 가격 저장은 바꾼 상품만 받고 칸마다 이력을 남긴다. 부가서비스별 가격과 기준가격은 프로모션만, 기간이 끝난 프로모션은 고칠 수 없다. 삭제는 쓰는 점포가 없을 때만 되고, 지움 표시와 함께 점포에 저장된 선택을 해제한다.
tags: [admin, base-info, prices, promotions, products, team1]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-30T07:40:00Z }
sources:
  - id: list-in-use
    resource: ../../src/products/list-in-use.ts
    title: 상품 · 카테고리 · 가격 리스트를 쓰는 점포와 409 LIST_IN_USE_BY_STORES
    last_modified: 2026-12-30T07:40:00Z
  - id: prices-service
    resource: ../../src/prices/prices.service.ts
    title: PricesService — 목록 · 선택칸 · 가격 표 · 상세 · 등록 · 가격 저장 · 기간 · 삭제
    last_modified: 2026-12-28T04:20:00Z
  - id: price-histories-service
    resource: ../../src/prices/price-histories.service.ts
    title: PriceHistoriesService — 가격 변경 이력 조회
    last_modified: 2026-12-24T01:40:00Z
  - id: price-history
    resource: ../../src/prices/price-history.ts
    title: 가격 · 가격 리스트 변경 이력 쓰기(묶음 · 그 시각 이름)
    last_modified: 2026-12-24T05:40:00Z
  - id: base-info-histories-migration
    resource: ../../prisma/migrations/20261224131121_team1_base_info_histories/migration.sql
    title: 상품 · 가격 리스트 변경 이력 표 · 가격 변경 이력 칸 · 이관
    last_modified: 2026-12-24T01:40:00Z
  - id: price-rules
    resource: ../../src/prices/price-rules.ts
    title: 바뀐 칸 고르기 · 판매하는 부가서비스 · 이력의 가격 종류
    last_modified: 2026-12-17T05:04:00Z
  - id: price-dto
    resource: ../../src/prices/dto/price.dto.ts
    title: 요청 형식과 상품 1,000개 상한
    last_modified: 2026-12-17T04:34:00Z
  - id: prices-controller
    resource: ../../src/prices/prices.controller.ts
    title: /prices 경로와 메뉴 권한
    last_modified: 2026-12-22T06:30:00Z
  - id: migration
    resource: ../../prisma/migrations/20261217131334_team1_prices_menu/migration.sql
    title: 메뉴 「가격 정보 관리」 켜기
    last_modified: 2026-12-17T05:04:00Z
---

# Where the rules come from

Front's 기초정보 정책서 6장 (PL-30 – 37) with the later decisions in its `okf/master.md`, the 1팀 logical ERD and the demo
screens `master/prices*`. The tables came earlier ([Team 1 physical schema](/domain/team1-physical-schema.md)). 표준가격 is a
field of the [product](/api/products.md); which list a store uses belongs to [점포 상품 관리](/api/store-products.md).
The saved prices are already read by the pickup catalog (`StoreCatalogService`, [pickup orders](/api/pickup-orders.md)): a change to
the price order or to deletion has to be made there too.

# Routes

Three tabs, one menu, `/prices`. The BP is the target BP of `X-Bp-Code-Id`; a platform account without it gets a 400.

| Route | Right | Notes |
|---|---|---|
| `GET /prices?priceListType=` | read | one tab; newest first, 50 · 100 a page, with both tabs' counts |
| `GET /prices/choices` | read | 상품 리스트 (the standard one first) and every 가격 리스트, deleted ones too, for the history filter |
| `GET /prices/choices/:productListId` | read | the registration table: products and the 일반 lists a 프로모션 may use as 기준가격 |
| `GET /prices/histories` | read | one row per changed cell, newest first |
| `GET /prices/:id` | read | header, stores that chose it, every product of the 상품 리스트 |
| `POST /prices` | create | everything in one body |
| `PUT /prices/:id/items` | update | changed products, and the 기준가격 |
| `PUT /prices/:id/period` | update | 프로모션 only |
| `DELETE /prices/:id` | delete | logical |

# Not guessable

- **0 is free, `null` is blank** (PL-33). A blank falls to the next price: 프로모션 → 일반 → 표준가격. `basePriceAmount` must be
  present, so a forgotten field is a 400 and not a cleared price.
- **The save takes changed products only.** A product left out is untouched. Inside a product, `servicePrices` is the full set of
  filled cells — a missing one is cleared — and leaving the field out keeps what is stored.
- **Unchanged values write nothing**, prices and 기간 alike: no history, no 최종수정, and the same `updatedAt` back.
- **`updatedAt` is the list's.** Prices, 기준가격 and 기간 share it, so use the one each save returns. Taking a product with
  prices out of the 상품 리스트 moves it too. DELETE takes it as an optional `?updatedAt=`.
- **A line appears when a price is first saved** (PL-18): a product added to the 상품 리스트 shows as blank. Saving a product no
  longer in the 상품 리스트 is a 409. A line cleared again stays, with its 최종수정.
- **일반 has no 부가서비스별 price, 기간 or 기준가격** (2026-12-01 user decision — the 정책서's PL-32 text is older), and the 표준
  상품 리스트 takes 프로모션 only, since its 일반 price is the 표준가격.
- **기준가격 changes no selling price.** It is the base for the screen's bulk discount and 「기준가 대비 %」. It must be a live 일반
  list of the same 상품 리스트, and a product without a price there uses its 표준가격. The api does no discount arithmetic.
- **An ended 프로모션 cannot be edited** (409), but can be deleted. Its state is computed from the Korean date. Saving a past
  종료일 is allowed, as in the demo, and locks the list at once.
- **A history search with `from` after `to` is a 400**, not an empty page.
- **Send `?updatedAt=` when deleting from the detail screen.** It is optional only so the call works without a loaded screen;
  without it a delete does not see another admin's save.
- **Overlapping 프로모션 and repeated names are allowed** — the overlap is open question Q8, and the ERD asks for no unique name.
- **There is no rename.** Neither the demo nor the 정책서 has one; name, type and 상품 리스트 stay as registered.
- **A list in use cannot be deleted** (user decision 2026-12-22). Its 쓰는 점포 are the stores — not closed, not deleted — of the
  schedule lines that chose it as 일반 or 프로모션 and whose 적용 기간 has not ended by the Korean date — a 기본 (`DEFAULT`) line counts
  unless a copy 「익일부터」 ended it before today (2026-12-24, base lines got dates) — and so does a line changed today, for any value it
  held today that covered today (today's history rows and the value at today's KST start — it may have priced an order earlier today;
  2026-12-24 — since 2026-12-30 a future period added and removed today no longer counts). A line whose period has ended does not
  block, and after the delete that day still shows the deleted list's prices in [store products](/api/store-products.md). While there are any, `DELETE` answers 409 `{ code: 'LIST_IN_USE_BY_STORES', message, stores }`, and the
  detail carries them as `inUseStores` (unlike `stores`, which lists every store that ever chose it, closed ones included).
- **Deleting clears what points at the list** — the choice left on the base and running lines that the in-use check does not see
  (closed or deleted stores; replaced with history, [store products](/api/store-products.md)), and other 프로모션's 기준가격 (their
  `updatedAt` moves). The foreign keys cannot see a logical delete, so without this the deleted prices would go on applying.
  **Ended period lines keep the deleted list** (user decision 2026-12-24) — they are the record of past days, and 점포 상품 관리
  shows them with 「(삭제)」.
  Lines and history stay. Taking a product out of the 상품 리스트 later writes no history for a deleted list.
- **Changes are kept for developers, not shown** (2026-12-24 user decision). Besides `price_change_histories`, a 가격 리스트's
  등록 (every non-empty field), 삭제 (one event row) and changes of 기간 · 기준가격 go to `price_list_histories`, one row per changed field —
  not renames (there is no rename route), not price saves. Deleting a list also records the 기준가격 it clears on other 프로모션 as their `UPDATE` rows, and
  deleting a 상품 리스트 records a `DELETE` for each live list on it. One save shares one `change_batch_id` across the three
  history tables (상품 · 가격 · 가격 리스트), and each row copies the names as they were. `price_change_histories` gained
  `change_type`: `CREATE` for a product's first 표준가격 and a new list's first prices, `DELETE` for the lines removed when a product is taken out of a 상품 리스트,
  `UPDATE` otherwise (every row before 2026-12-24), `MIGRATION` for the state copied by the migration (no `changed_by`).
  **`GET /prices/histories` leaves out `MIGRATION` rows and the product-create 표준가격 row**, so the screen shows what it showed
  before. There is no API to read the other tables. **New code reading `price_change_histories` must leave out `MIGRATION` rows
  too** — they are a copy of the state, not a change, and have no `changed_by`. Deleting a list records the 기준가격 it clears on
  live 프로모션 only; a list already deleted gets no more rows.
- **`SalesService` is five of the twelve `SERVICE` codes** — the ones that sell. Labels come from `GET /enums`, because the
  공통코드 labels differ from the screen's (Table Order · 테이블오더).
- **A save holds at most 1,000 products**, which fits the 500KB body limit with every cell filled. A larger registration sends the
  rest through the price save.

# Rollout

`20261224131121_team1_base_info_histories` (change histories) fills the three tables with the current state as `MIGRATION` rows
and refuses to finish if any product, option SET, option line, live list, 표준가격, list price or 부가서비스 price is left without
one. **Old and new api cannot share the database**: after the migration an old build's price saves (가격 저장, 표준가격 수정, 상품
리스트에서 빼기) fail on the new NOT NULL columns, and before it a new build fails on the missing ones. `pnpm db:deploy` after merge,
then replace the api container at once; any other local api on the shared DB must pull main and run `prisma generate`.

The migration only turns MN000018 on, with all rights for PM000001 · BM000001. Put the screen out first — 관리자 웹 draws
every menu it gets — then `pnpm db:deploy`, then replace the api container. Other role groups get the menu from 권한 관리.
